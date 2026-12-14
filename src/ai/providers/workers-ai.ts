/**
 * Workers AI provider: `@cf/` models, through the gateway.
 *
 * Returns the model's raw SSE bytes. Parsing and screening happen in
 * src/ai/stream.ts, which is shared with every other provider.
 */
import { ChatMessage, Env } from "../../types";
import { gatewayOptions } from "../gateway";
import { ModelSpec, thinkingOffInput } from "../registry";
import { ChatRun, ProviderRequest } from "./types";

/** The request body for a Workers AI chat model. Exported for tests. */
export function workersAiBody(spec: ModelSpec, req: ProviderRequest): Record<string, unknown> {
	return {
		messages: req.messages as ChatMessage[],
		max_tokens: req.maxTokens,
		stream: true,
		// Usage on the last chunk, which is what the meter charges from.
		stream_options: { include_usage: true },
		// Models that think by default spend their whole budget on it unless
		// told not to (checked live 2026-12-14; reasoning_effort is ignored).
		...thinkingOffInput(spec),
	};
}

export async function runWorkersAi(env: Env, spec: ModelSpec, req: ProviderRequest): Promise<ChatRun> {
	if (spec.provider !== "workers-ai") {
		throw new Error(`Not a Workers AI model: ${spec.id}`);
	}

	const stream = await env.AI.run(
		spec.id as Parameters<Ai["run"]>[0],
		workersAiBody(spec, req) as never,
		gatewayOptions(env, { route: req.route, model: spec.id, userId: req.userId, plan: req.plan }),
	);

	return { stream: stream as unknown as ReadableStream<Uint8Array>, spec };
}
