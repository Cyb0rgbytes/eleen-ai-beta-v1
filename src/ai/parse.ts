/**
 * Provider chunk parsing.
 *
 * Every provider streams something different. Workers AI's native models send
 * `{"response": "…"}`; OpenAI-compatible providers (and newer Workers AI
 * models) send `{"choices":[{"delta":{"content":"…","reasoning_content":"…"}}]}`;
 * Models that put their reasoning inline as `<think>…</think>` text use "think-tags".
 * Before this module the stream filter read only `.response`, so a model using
 * either of the other shapes came back silently empty.
 *
 * Third-party models through AI Gateway (2026-12) add two more: Anthropic's
 * events (`content_block_delta` with a `text_delta` or `thinking_delta`,
 * usage in `message_start` and `message_delta`) and Gemini's candidates
 * (`candidates[0].content.parts`, a part with `thought: true` is reasoning,
 * usage in `usageMetadata`). One parser takes every shape; a chunk says by
 * its own fields which one it is.
 *
 * The parser turns any of those into a flat list of events, each either
 * visible text or reasoning, so everything downstream — the output filter, the
 * SSE encoders — is provider-neutral.
 */
import { ReasoningFormat } from "./registry";

export interface ModelEvent {
	type: "text" | "reasoning";
	text: string;
}

/** The fields any supported provider might put in one chunk. */
interface RawChunk {
	response?: unknown;
	choices?: Array<{ delta?: { content?: unknown; reasoning_content?: unknown; reasoning?: unknown } }>;
	/** OpenAI-style usage, on the final chunk; Anthropic's message_delta carries output_tokens here. */
	usage?: { prompt_tokens?: number; completion_tokens?: number; input_tokens?: number; output_tokens?: number };
	/** Anthropic event type. */
	type?: unknown;
	delta?: { type?: unknown; text?: unknown; thinking?: unknown };
	message?: { usage?: { input_tokens?: number; output_tokens?: number } };
	/** Gemini. */
	candidates?: Array<{ content?: { parts?: Array<{ text?: unknown; thought?: unknown }> } }>;
	usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
}

const count = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) ? value : undefined);

export interface ParsedUsage {
	promptTokens?: number;
	completionTokens?: number;
}

export interface ChunkParser {
	/** Events from one decoded JSON payload. */
	parse(payload: unknown): ModelEvent[];
	/** Anything still held back at end of stream. */
	flush(): ModelEvent[];
	/** Token counts, if the provider reported them. */
	usage(): ParsedUsage | null;
}

const OPEN = "<think>";
const CLOSE = "</think>";

/**
 * Split `<think>` blocks out of a text stream that may cut a tag anywhere.
 *
 * Holds back any trailing partial tag ("<thi", "</th") until the next chunk
 * shows whether it completes, so a tag split across chunks is still caught
 * and ordinary text containing "<" is passed through once it is clear it is
 * not a tag.
 */
function createThinkSplitter() {
	let inThink = false;
	let pending = "";

	function isTagPrefix(s: string): boolean {
		return OPEN.startsWith(s) || CLOSE.startsWith(s);
	}

	return {
		push(text: string): ModelEvent[] {
			const events: ModelEvent[] = [];
			let buf = pending + text;
			pending = "";

			while (buf.length > 0) {
				const tag = inThink ? CLOSE : OPEN;
				const at = buf.indexOf(tag);

				if (at >= 0) {
					const before = buf.slice(0, at);
					if (before) events.push({ type: inThink ? "reasoning" : "text", text: before });
					inThink = !inThink;
					buf = buf.slice(at + tag.length);
					continue;
				}

				// No complete tag. Hold back a tail that could be the start of one.
				let hold = 0;
				for (let n = Math.min(tag.length - 1, buf.length); n > 0; n--) {
					const tail = buf.slice(buf.length - n);
					if (isTagPrefix(tail)) {
						hold = n;
						break;
					}
				}
				const emit = buf.slice(0, buf.length - hold);
				pending = buf.slice(buf.length - hold);
				if (emit) events.push({ type: inThink ? "reasoning" : "text", text: emit });
				buf = "";
			}

			return events;
		},
		flush(): ModelEvent[] {
			if (!pending) return [];
			const out: ModelEvent[] = [{ type: inThink ? "reasoning" : "text", text: pending }];
			pending = "";
			return out;
		},
	};
}

export function createChunkParser(format: ReasoningFormat): ChunkParser {
	const splitter = format === "think-tags" ? createThinkSplitter() : null;
	let usage: ParsedUsage | null = null;

	function text(value: unknown): string {
		return typeof value === "string" ? value : "";
	}

	function record(promptTokens: number | undefined, completionTokens: number | undefined): void {
		if (promptTokens === undefined && completionTokens === undefined) return;
		usage = {
			...usage,
			...(promptTokens !== undefined ? { promptTokens } : {}),
			...(completionTokens !== undefined ? { completionTokens } : {}),
		};
	}

	return {
		parse(payload: unknown): ModelEvent[] {
			if (!payload || typeof payload !== "object") return [];
			const chunk = payload as RawChunk;
			const events: ModelEvent[] = [];

			// Usage, merged field by field: Anthropic sends input and output
			// counts in different events, so a later one must not erase the other.
			if (chunk.usage && typeof chunk.usage === "object") {
				record(count(chunk.usage.prompt_tokens) ?? count(chunk.usage.input_tokens), count(chunk.usage.completion_tokens) ?? count(chunk.usage.output_tokens));
			}
			if (chunk.message?.usage && typeof chunk.message.usage === "object") {
				record(count(chunk.message.usage.input_tokens), count(chunk.message.usage.output_tokens));
			}
			if (chunk.usageMetadata && typeof chunk.usageMetadata === "object") {
				const out = count(chunk.usageMetadata.candidatesTokenCount);
				const thoughts = count(chunk.usageMetadata.thoughtsTokenCount);
				record(count(chunk.usageMetadata.promptTokenCount), out === undefined && thoughts === undefined ? undefined : (out ?? 0) + (thoughts ?? 0));
			}

			let content = text(chunk.response);
			let reasoning = "";

			const delta = chunk.choices?.[0]?.delta;
			if (delta) {
				content = content || text(delta.content);
				reasoning = text(delta.reasoning_content) || text(delta.reasoning);
			}

			// Anthropic: text and thinking arrive as content_block_delta events.
			if (chunk.type === "content_block_delta" && chunk.delta && typeof chunk.delta === "object") {
				if (chunk.delta.type === "text_delta") content = content || text(chunk.delta.text);
				else if (chunk.delta.type === "thinking_delta") reasoning = reasoning || text(chunk.delta.thinking);
			}

			// Gemini: parts of the first candidate; a `thought` part is reasoning.
			const parts = Array.isArray(chunk.candidates) ? chunk.candidates[0]?.content?.parts : undefined;
			if (Array.isArray(parts)) {
				for (const part of parts) {
					if (!part || typeof part !== "object") continue;
					if (part.thought === true) reasoning += text(part.text);
					else content += text(part.text);
				}
			}

			if (reasoning) events.push({ type: "reasoning", text: reasoning });

			if (content) {
				if (splitter) events.push(...splitter.push(content));
				else events.push({ type: "text", text: content });
			}

			return events;
		},
		flush(): ModelEvent[] {
			return splitter ? splitter.flush() : [];
		},
		usage(): ParsedUsage | null {
			return usage;
		},
	};
}
