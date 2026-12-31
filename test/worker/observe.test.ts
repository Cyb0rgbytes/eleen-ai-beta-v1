/** /relay and Sentry through the real Worker, with every provider call caught. */
import { waitOnExecutionContext } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { sentryOptions } from "../../src/observe/sentry";
import { ORIGIN, send } from "./helpers";

const DSN = "https://abc123@o1.ingest.de.sentry.io/42";
const outgoing = () => vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response("{}"));
const textOf = async (call: Parameters<typeof fetch>) => new TextDecoder().decode(await new Response((call[0] as Request).body ?? (call[1]?.body as BodyInit)).arrayBuffer());

afterEach(() => vi.restoreAllMocks());

describe("relay", () => {
	it("is off by default, and carries the security headers", async () => {
		const { response } = await send("/relay/config", null);
		expect(await response.json()).toEqual({ events: false, errors: null });
		expect(response.headers.get("content-security-policy")).toContain("default-src 'self'");
	});

	it("answers on the app's host too", async () => {
		expect((await send("https://app.eleenai.xyz/relay/config", null)).response.status).toBe(200);
	});

	it("passes an event on", async () => {
		const fetched = outgoing();
		const { response, ctx } = await send(
			"/relay/e",
			null,
			{ method: "POST", headers: { origin: ORIGIN }, body: JSON.stringify({ batch: [{ event: "$pageview" }] }) },
			undefined,
			{ POSTHOG_KEY: "phc_ours" },
		);
		await waitOnExecutionContext(ctx);
		expect(response.status).toBe(204);
		expect(fetched).toHaveBeenCalledTimes(1);
	});
});

describe("Sentry", () => {
	const broken = {
		ASSETS: {
			fetch: async () => {
				await scheduler.wait(1);
				throw new Error("assets broke for a@b.example");
			},
		},
		BUILD_SHA: "deadbeef",
	};

	it("reports an uncaught error without the visitor", async () => {
		const fetched = outgoing();
		const headers = { cookie: "__session=private-session", "user-agent": "private-agent", "cf-connecting-ip": "203.0.113.9" };
		await expect(send("https://app.eleenai.xyz/some-page?q=private-query", null, { headers }, undefined, { ...broken, SENTRY_DSN: DSN })).rejects.toThrow("assets broke");
		await vi.waitFor(() => expect(fetched).toHaveBeenCalled(), { timeout: 5000 });
		const text = (await Promise.all(fetched.mock.calls.map(textOf))).join("\n");
		expect(text).toContain("assets broke for [email]");
		expect(text).toContain("deadbeef");
		expect(text).not.toMatch(/private-|203\.0\.113|b\.example/);
	});

	it("never starts without a DSN", async () => {
		const fetched = outgoing();
		await expect(send("https://app.eleenai.xyz/some-page", null, {}, undefined, broken)).rejects.toThrow("assets broke");
		expect(fetched).not.toHaveBeenCalled();
	});

	it("adds no trace headers to our requests to other services", () => {
		expect(sentryOptions({ SENTRY_DSN: DSN }).tracePropagationTargets).toEqual([]);
	});
});
