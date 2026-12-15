import { describe, expect, it } from "vitest";
import { gatewayOptions } from "../src/ai/gateway";
import type { Env } from "../src/types";

const env = { AI_GATEWAY_ID: "eleenai-gateway" } as Env;

describe("gatewayOptions", () => {
	it("keeps Cloudflare's own models off the gateway and its Unified Billing credits", () => {
		expect(gatewayOptions(env, { route: "chat", model: "@cf/google/gemma-4-26b-a4b-it" })).toEqual({});
		expect(gatewayOptions(env, { route: "voice", model: "@cf/openai/whisper-large-v3-turbo" })).toEqual({});
	});

	it("routes third-party models through the gateway with their metadata", () => {
		expect(gatewayOptions(env, { route: "chat", model: "openai/gpt-5.5", userId: "user_1", plan: "pro" })).toEqual({
			gateway: { id: "eleenai-gateway", skipCache: true, metadata: { route: "chat", model: "openai/gpt-5.5", userId: "user_1", plan: "pro" } },
		});
	});

	it("does nothing without a gateway id", () => {
		expect(gatewayOptions({} as Env, { route: "chat", model: "openai/gpt-5.5" })).toEqual({});
	});
});
