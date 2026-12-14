/**
 * Third-party models through AI Gateway with Unified Billing (2026-12),
 * without spending anything: a fake AI binding records exactly what the
 * Worker hands the gateway, so each wire format's body and the gateway
 * options are checked with no network call and no provider bill.
 *
 * What this cannot check is the far side: that the gateway accepts the body
 * and bills the owner's credits. That needs one live call (.probe.mjs).
 */
import { describe, expect, it } from "vitest";
import { MODELS, type ModelSpec } from "../src/ai/registry";
import { compatBody, runGatewayCompat } from "../src/ai/providers/gateway-compat";
import { workersAiBody } from "../src/ai/providers/workers-ai";
import type { ProviderRequest } from "../src/ai/providers/types";
import type { Env } from "../src/types";

interface Recorded {
	model: string;
	input: Record<string, unknown>;
	options: { gateway?: { id: string; skipCache?: boolean; metadata?: Record<string, string> }; extraHeaders?: Record<string, string> };
}

function fakeEnv() {
	const calls: Recorded[] = [];
	const env = {
		AI_GATEWAY_ID: "eleenai-gateway",
		AI: {
			run: async (model: string, input: Record<string, unknown>, options: Recorded["options"]) => {
				calls.push({ model, input, options });
				return new ReadableStream();
			},
		},
	} as unknown as Env;
	return { env, calls };
}

const byId = (id: string) => MODELS.find((m) => m.id === id) as ModelSpec;

const request = (extra: Partial<ProviderRequest> = {}): ProviderRequest => ({
	messages: [
		{ role: "system", content: "Be brief." },
		{ role: "user", content: "hello" },
		{ role: "assistant", content: "hi" },
		{ role: "user", content: "what is this?" },
	],
	maxTokens: 256,
	route: "chat",
	userId: "user_1",
	plan: "pro",
	...extra,
});

const IMAGE = { mimeType: "image/png", data: "iVBORw0KGgo=" };

describe("third-party calls through the gateway", () => {
	it("send no provider key and carry the caller in the gateway metadata", async () => {
		const { env, calls } = fakeEnv();
		const spec = byId("anthropic/claude-haiku-5.5");
		await runGatewayCompat(env, spec, request());

		expect(calls).toHaveLength(1);
		const call = calls[0]!;
		expect(call.model).toBe(spec.id);
		expect(call.options.extraHeaders).toBeUndefined();
		expect(call.options.gateway?.id).toBe("eleenai-gateway");
		expect(call.options.gateway?.skipCache).toBe(true);
		expect(call.options.gateway?.metadata).toEqual({ route: "chat", model: spec.id, userId: "user_1", plan: "pro" });
	});

	it("will not run a Workers AI model through this path", async () => {
		const { env, calls } = fakeEnv();
		await expect(runGatewayCompat(env, byId("@cf/google/gemma-4-26b-a4b-it"), request())).rejects.toThrow();
		expect(calls).toHaveLength(0);
	});
});

describe("request bodies by wire format", () => {
	it("openai: Chat Completions with max_completion_tokens and usage on the last chunk", () => {
		const body = compatBody(byId("openai/gpt-5.5"), request({ images: [IMAGE] }));
		expect(body.max_completion_tokens).toBe(256);
		expect(body).not.toHaveProperty("max_tokens");
		expect(body.stream).toBe(true);
		expect(body.stream_options).toEqual({ include_usage: true });
		const messages = body.messages as { role: string; content: unknown }[];
		expect(messages[0]).toEqual({ role: "system", content: "Be brief." });
		// The image rides on the newest user turn only.
		expect(JSON.stringify(messages.at(-1)!.content)).toContain("data:image/png;base64,iVBORw0KGgo=");
		expect(typeof messages[1]!.content).toBe("string");
	});

	it("anthropic: top-level system, alternating turns, max_tokens, base64 image blocks", () => {
		const body = compatBody(byId("anthropic/claude-haiku-5.5"), request({ images: [IMAGE] }));
		expect(body.system).toBe("Be brief.");
		expect(body.max_tokens).toBe(256);
		const messages = body.messages as { role: string; content: unknown }[];
		expect(messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
		expect(messages.at(-1)!.content).toEqual([
			{ type: "image", source: { type: "base64", media_type: "image/png", data: "iVBORw0KGgo=" } },
			{ type: "text", text: "what is this?" },
		]);
	});

	it("anthropic: merges same-role neighbours and opens with the user", () => {
		const body = compatBody(
			byId("anthropic/claude-haiku-5.5"),
			request({
				messages: [
					{ role: "assistant", content: "earlier" },
					{ role: "user", content: "a" },
					{ role: "user", content: "b" },
				],
			}),
		);
		const messages = body.messages as { role: string; content: string }[];
		expect(messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
		expect(messages.at(-1)!.content).toBe("a\n\nb");
		expect(body).not.toHaveProperty("system");
	});

	it("google: contents with model turns, systemInstruction, inline image data", () => {
		const body = compatBody(byId("google/gemini-3.8-flash"), request({ images: [IMAGE] }));
		expect(body.systemInstruction).toEqual({ parts: [{ text: "Be brief." }] });
		expect(body.generationConfig).toEqual({ maxOutputTokens: 256 });
		const contents = body.contents as { role: string; parts: unknown[] }[];
		expect(contents.map((c) => c.role)).toEqual(["user", "model", "user"]);
		expect(contents.at(-1)!.parts).toEqual([{ inlineData: { mimeType: "image/png", data: "iVBORw0KGgo=" } }, { text: "what is this?" }]);
	});
});

describe("Workers AI bodies", () => {
	it("ask for usage, and switch thinking off only for models that think by default", () => {
		const gemma = workersAiBody(byId("@cf/google/gemma-4-26b-a4b-it"), request());
		expect(gemma.stream_options).toEqual({ include_usage: true });
		expect(gemma.chat_template_kwargs).toEqual({ enable_thinking: false });
		const deepseek = workersAiBody(byId("@cf/deepseek-ai/deepseek-v4.1-flash-1017"), request());
		expect(deepseek).not.toHaveProperty("chat_template_kwargs");
	});
});
