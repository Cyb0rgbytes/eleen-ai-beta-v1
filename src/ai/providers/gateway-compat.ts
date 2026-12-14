/**
 * Third-party models (OpenAI, Anthropic, Google) through AI Gateway, paid
 * from the owner's Cloudflare credits with Unified Billing (2026-12).
 *
 * The binding runs `author/model` ids; the gateway adds the provider
 * credentials, so nothing here holds or sends a provider key. Each provider
 * takes its own request body (passed as-is, never wrapped in `input`), and
 * the gateway rejects fields a model doesn't accept, so the body is built
 * per wire format:
 *
 *   openai     Chat Completions: messages, max_completion_tokens, usage in
 *              the last chunk with stream_options.include_usage
 *   anthropic  Messages: top-level system, required max_tokens; streams
 *              Anthropic events with usage in message_start/message_delta
 *   google     Gemini: contents + systemInstruction + generationConfig
 *
 * The parser for every shape is in src/ai/parse.ts. These models are only
 * reached once Unified Billing is switched on (registry.isAvailable).
 */
import { ChatMessage, Env } from "../../types";
import { gatewayOptions } from "../gateway";
import { ModelSpec } from "../registry";
import { ChatRun, ImagePart, ProviderRequest } from "./types";

function lastUserIndex(messages: readonly ChatMessage[]): number {
	let last = -1;
	messages.forEach((m, i) => {
		if (m.role === "user") last = i;
	});
	return last;
}

/**
 * The messages in the Chat Completions schema, with any images as
 * `image_url` parts (data URLs) on the newest user turn.
 */
export function withImages(req: Pick<ProviderRequest, "messages" | "images">): unknown[] {
	const images = req.images ?? [];
	if (!images.length) return req.messages;
	const last = lastUserIndex(req.messages);
	return req.messages.map((message, i) =>
		i === last
			? {
					role: "user",
					content: [
						{ type: "text", text: message.content },
						...images.map((image) => ({ type: "image_url", image_url: { url: `data:${image.mimeType};base64,${image.data}` } })),
					],
				}
			: message,
	);
}

/** System messages joined, for providers that take the system prompt apart from the turns. */
function systemText(messages: readonly ChatMessage[]): string {
	return messages
		.filter((m) => m.role === "system")
		.map((m) => m.content)
		.join("\n\n");
}

/**
 * Turns for providers that need strict user/assistant alternation: system
 * messages removed, and neighbours of the same role merged.
 */
function alternating(messages: readonly ChatMessage[]): { role: "user" | "assistant"; content: string; index: number }[] {
	const out: { role: "user" | "assistant"; content: string; index: number }[] = [];
	messages.forEach((m, index) => {
		if (m.role === "system") return;
		const role = m.role === "assistant" ? "assistant" : "user";
		const previous = out[out.length - 1];
		if (previous && previous.role === role) {
			previous.content += `\n\n${m.content}`;
			previous.index = index;
		} else out.push({ role, content: m.content, index });
	});
	// Both providers want the conversation to open with the user.
	if (out[0]?.role === "assistant") out.unshift({ role: "user", content: "(conversation continues)", index: -1 });
	return out;
}

function anthropicBody(req: ProviderRequest): Record<string, unknown> {
	const turns = alternating(req.messages);
	const lastUser = lastUserIndex(req.messages);
	const images = req.images ?? [];
	const system = systemText(req.messages);
	return {
		...(system ? { system } : {}),
		messages: turns.map((turn) =>
			images.length && turn.role === "user" && turn.index === lastUser
				? {
						role: "user",
						content: [
							...images.map((image: ImagePart) => ({
								type: "image",
								source: { type: "base64", media_type: image.mimeType, data: image.data },
							})),
							{ type: "text", text: turn.content },
						],
					}
				: { role: turn.role, content: turn.content },
		),
		max_tokens: req.maxTokens,
		stream: true,
	};
}

function googleBody(req: ProviderRequest): Record<string, unknown> {
	const turns = alternating(req.messages);
	const lastUser = lastUserIndex(req.messages);
	const images = req.images ?? [];
	const system = systemText(req.messages);
	return {
		...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
		contents: turns.map((turn) => ({
			role: turn.role === "assistant" ? "model" : "user",
			parts: [
				...(images.length && turn.role === "user" && turn.index === lastUser
					? images.map((image: ImagePart) => ({ inlineData: { mimeType: image.mimeType, data: image.data } }))
					: []),
				{ text: turn.content },
			],
		})),
		generationConfig: { maxOutputTokens: req.maxTokens },
		stream: true,
	};
}

function openaiBody(req: ProviderRequest): Record<string, unknown> {
	return {
		messages: withImages(req),
		// GPT-5 models take max_completion_tokens; max_tokens is refused.
		max_completion_tokens: req.maxTokens,
		stream: true,
		stream_options: { include_usage: true },
	};
}

/** The request body for a third-party model. Exported for tests. */
export function compatBody(spec: ModelSpec, req: ProviderRequest): Record<string, unknown> {
	switch (spec.wire) {
		case "anthropic":
			return anthropicBody(req);
		case "google":
			return googleBody(req);
		default:
			return openaiBody(req);
	}
}

export async function runGatewayCompat(env: Env, spec: ModelSpec, req: ProviderRequest): Promise<ChatRun> {
	if (spec.provider === "workers-ai") {
		throw new Error(`Not a third-party model: ${spec.id}`);
	}
	const stream = await env.AI.run(
		spec.id as Parameters<Ai["run"]>[0],
		compatBody(spec, req) as never,
		gatewayOptions(env, { route: req.route, model: spec.id, userId: req.userId, plan: req.plan }),
	);
	return { stream: stream as unknown as ReadableStream<Uint8Array>, spec };
}
