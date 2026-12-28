/**
 * Reads the chat endpoint's SSE body into typed events.
 *
 * The page always asks for protocol 2 (named events: meta, reasoning,
 * token, usage, error, done). A v1 body, `data: {"response":…}` ending in
 * `data: [DONE]`, is still understood and mapped onto the same events, so
 * an older Worker or a cached response cannot leave the reply blank.
 *
 * Frames can split anywhere across network chunks; nothing is emitted until
 * a frame's terminating blank line arrives. Unknown event names and
 * malformed JSON are skipped rather than thrown, because one bad frame
 * should not cost the rest of the reply.
 */
import type { ErrorPayload, SearchMeta, StreamEvent, StreamEventName, WebSource } from "../../../src/shared/stream";
import { MAX_COMPARE_LANES, STREAM_EVENT_NAMES } from "../../../src/shared/stream";

export type { StreamEvent } from "../../../src/shared/stream";

const KNOWN = new Set<string>(STREAM_EVENT_NAMES);

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Turn one complete frame (its event and data lines) into an event. */
export function parseFrame(eventName: string | null, data: string): StreamEvent | null {
	if (data === "[DONE]") return { type: "done", data: {} };

	let parsed: unknown;
	try {
		parsed = JSON.parse(data);
	} catch {
		return null;
	}
	if (!isRecord(parsed)) return null;

	// v1: no event line, a `response` string.
	if (eventName === null) {
		return typeof parsed.response === "string" ? { type: "token", data: { text: parsed.response } } : null;
	}

	if (!KNOWN.has(eventName)) return null;
	const name = eventName as StreamEventName;
	// Compare (M5.4): which reply the event belongs to. Only a small
	// non-negative integer is taken; anything else reads as no lane.
	const lane =
		typeof parsed.lane === "number" && Number.isInteger(parsed.lane) && parsed.lane >= 0 && parsed.lane < MAX_COMPARE_LANES
			? { lane: parsed.lane }
			: {};

	switch (name) {
		case "token":
		case "reasoning":
			return typeof parsed.text === "string" ? { type: name, data: { text: parsed.text, ...lane } } : null;
		case "error":
			// With `activity`, a refusal after the stream opened carries its HTTP status and fields.
			return typeof parsed.message === "string"
				? { type: "error", data: { ...(typeof parsed.status === "number" ? (parsed as unknown as ErrorPayload) : {}), message: parsed.message, ...lane } }
				: null;
		case "plan":
		case "activity":
			// Checked where they are shown (chat/activity.ts), which loads apart from the page.
			return { type: name, data: parsed } as unknown as StreamEvent;
		case "usage":
			return {
				type: "usage",
				data: {
					...lane,
					...(typeof parsed.promptTokens === "number" ? { promptTokens: parsed.promptTokens } : {}),
					...(typeof parsed.completionTokens === "number" ? { completionTokens: parsed.completionTokens } : {}),
				},
			};
		case "credits":
			return typeof parsed.charged === "number" && typeof parsed.balance === "number"
				? { type: "credits", data: { charged: parsed.charged, balance: parsed.balance, ...lane } }
				: null;
		case "meta": {
			// Saved-chat ids are only taken as non-empty strings: they go back
			// into later requests and URL paths.
			const id = (value: unknown) => typeof value === "string" && value.length > 0 && value.length <= 64;
			return {
				type: "meta",
				data: {
					protocol: 2,
					...(typeof parsed.model === "string" ? { model: parsed.model } : {}),
					...(parsed.tier === "fast" || parsed.tier === "smart" || parsed.tier === "reasoning"
						? { tier: parsed.tier }
						: {}),
					...(id(parsed.conversationId) ? { conversationId: parsed.conversationId as string } : {}),
					...(id(parsed.userMessageId) ? { userMessageId: parsed.userMessageId as string } : {}),
					...(id(parsed.assistantMessageId) ? { assistantMessageId: parsed.assistantMessageId as string } : {}),
					...(id(parsed.compareGroup) ? { compareGroup: parsed.compareGroup as string } : {}),
					...(parsed.contained === true ? { contained: true as const } : {}),
					...(typeof parsed.trimmed === "number" && parsed.trimmed > 0 ? { trimmed: parsed.trimmed } : {}),
					...searchMeta(parsed.search),
					...(parsed.codeCheck === true ? { codeCheck: true as const } : {}),
					...lane,
				},
			};
		}
		case "done":
			return { type: "done", data: { ...lane } };
	}
}

/**
 * Yield events from an SSE body until it ends, a `done` arrives, or the
 * signal aborts. Aborting cancels the underlying reader, which closes the
 * connection so the Worker stops generating.
 */
export async function* readEvents(
	body: ReadableStream<Uint8Array>,
	signal?: AbortSignal,
): AsyncGenerator<StreamEvent, void, undefined> {
	const reader = body.getReader();
	const decoder = new TextDecoder();
	let buffer = "";
	let eventName: string | null = null;
	let dataLines: string[] = [];

	const onAbort = () => {
		void reader.cancel().catch(() => {});
	};
	signal?.addEventListener("abort", onAbort, { once: true });

	try {
		for (;;) {
			if (signal?.aborted) return;
			const { done, value } = await reader.read();
			if (done) break;
			buffer += decoder.decode(value, { stream: true });

			let newline: number;
			while ((newline = buffer.indexOf("\n")) >= 0) {
				const line = buffer.slice(0, newline).replace(/\r$/, "");
				buffer = buffer.slice(newline + 1);

				if (line === "") {
					// End of a frame.
					if (dataLines.length) {
						const event = parseFrame(eventName, dataLines.join("\n"));
						if (event) {
							yield event;
							// A lane's done ends that reply only; the stream ends at a done without one.
							if (event.type === "done" && event.data.lane === undefined) return;
						}
					}
					eventName = null;
					dataLines = [];
					continue;
				}
				if (line.startsWith(":")) continue; // comment / keep-alive
				if (line.startsWith("event:")) {
					eventName = line.slice(6).trim();
				} else if (line.startsWith("data:")) {
					dataLines.push(line.slice(5).replace(/^ /, ""));
				}
			}
		}
		// A body that ends without a trailing blank line still has a frame.
		if (dataLines.length) {
			const event = parseFrame(eventName, dataLines.join("\n"));
			if (event) yield event;
		}
	} finally {
		signal?.removeEventListener("abort", onAbort);
		reader.releaseLock();
	}
}

/** meta.search, taken only in the shape the server sends: a known status, strings, at most six sources. */
function searchMeta(value: unknown): { search?: SearchMeta } {
	if (!value || typeof value !== "object") return {};
	const raw = value as Record<string, unknown>;
	if (raw.status !== "used" && raw.status !== "limited" && raw.status !== "failed") return {};
	const search: SearchMeta = { status: raw.status };
	if (typeof raw.query === "string") search.query = raw.query.slice(0, 200);
	if (Array.isArray(raw.sources)) {
		search.sources = raw.sources
			.filter(
				(s): s is { title: string; url: string } =>
					!!s && typeof s === "object" && typeof (s as WebSource).title === "string" && typeof (s as WebSource).url === "string",
			)
			.slice(0, 6)
			.map((s) => ({ title: s.title.slice(0, 200), url: s.url.slice(0, 2_000) }));
	}
	return { search };
}
