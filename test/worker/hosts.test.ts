/**
 * The host split through the real Worker (src/lib/hosts.ts): the landing page
 * on eleenai.xyz, the chat on app.eleenai.xyz, and the API, MCP and discovery
 * documents answering on both without a redirect.
 */
import { describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { createExecutionContext } from "cloudflare:test";
import worker from "../../src/index";
import type { Env } from "../../src/types";

const APEX = "https://eleenai.xyz";
const APP = "https://app.eleenai.xyz";

function fetchAs(url: string, init: RequestInit = {}, split = "on") {
	const testEnv = { ...env, HOST_SPLIT: split, BURST: undefined } as unknown as Env;
	return worker.fetch(new Request(url, init), testEnv, createExecutionContext());
}

describe("host split on", () => {
	it("serves the landing page, not the chat, at the main domain's /", async () => {
		const response = await fetchAs(`${APEX}/`, { headers: { accept: "text/html" } });
		expect(response.status).not.toBe(308);
		expect(response.headers.get("vary")).toContain("Accept");
		expect(response.headers.get("link")).toBeTruthy();
	});

	it("still answers agents asking / for markdown", async () => {
		const response = await fetchAs(`${APEX}/`, { headers: { accept: "text/markdown" } });
		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toContain("text/markdown");
	});

	it("sends /studio on the main domain to the app, uncached", async () => {
		const response = await fetchAs(`${APEX}/studio?x=1`);
		expect(response.status).toBe(308);
		expect(response.headers.get("location")).toBe(`${APP}/studio?x=1`);
		expect(response.headers.get("cache-control")).toBe("no-store");
	});

	it("sends the policy on the app host back to the main domain", async () => {
		const response = await fetchAs(`${APP}/privacy`);
		expect(response.status).toBe(308);
		expect(response.headers.get("location")).toBe(`${APEX}/privacy`);
	});

	it.each(["terms", "cookies"])("sends /%s on the app host to the main domain, and serves it there", async (page) => {
		const response = await fetchAs(`${APP}/${page}`);
		expect(response.status).toBe(308);
		expect(response.headers.get("location")).toBe(`${APEX}/${page}`);
		expect((await fetchAs(`${APEX}/${page}`)).status).not.toBe(308);
	});

	it.each([APEX, APP])("never redirects POST /mcp or the API on %s", async (origin) => {
		const mcp = await fetchAs(`${origin}/mcp`, {
			method: "POST",
			headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
			body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
		});
		expect(mcp.status).not.toBe(308);

		const keys = await fetchAs(`${origin}/api/v1/consent`);
		expect(keys.status).toBe(401);
	});

	it("names the app host in its own protected-resource document and challenge", async () => {
		const doc = await fetchAs(`${APP}/.well-known/oauth-protected-resource/mcp`);
		expect(((await doc.json()) as { resource: string }).resource).toBe(`${APP}/mcp`);

		const apexDoc = await fetchAs(`${APEX}/.well-known/oauth-protected-resource/mcp`);
		expect(((await apexDoc.json()) as { resource: string }).resource).toBe(`${APEX}/mcp`);

		const challenge = await fetchAs(`${APP}/api/v1/consent`);
		expect(challenge.headers.get("www-authenticate")).toContain(`${APP}/.well-known/oauth-protected-resource`);
	});

	it("allows CORS from the app origin", async () => {
		const response = await fetchAs(`${APP}/api/chat/guest`, {
			method: "OPTIONS",
			headers: { origin: APP, "access-control-request-method": "POST" },
		});
		expect(response.status).toBe(204);
		expect(response.headers.get("access-control-allow-origin")).toBe(APP);
	});
});

describe("host split off", () => {
	it("leaves every host serving everything", async () => {
		const studio = await fetchAs(`${APEX}/studio`, {}, "");
		expect(studio.status).not.toBe(308);
		const privacy = await fetchAs(`${APP}/privacy`, {}, "");
		expect(privacy.status).not.toBe(308);
	});
});
