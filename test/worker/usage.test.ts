/**
 * GET /api/v1/usage (2026-12): the account menu's quotas and credit balance,
 * read from the same counters the rate limiter writes.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { readUsage } from "../../src/api/usage";
import { setTestAuthenticator } from "../../src/lib/auth";
import { RULES } from "../../src/lib/ratelimit";
import { USAGE_BUCKETS, usagePercent, type Usage } from "../../src/shared/account";
import { TEST_USER_HEADER, api, chat, fakeAi } from "./helpers";

const turn = (content: string) => ({ protocol: 2, messages: [{ role: "user", content }] });
const ALICE = "user_usage_alice";
const BOB = "user_usage_bob";

beforeAll(() => setTestAuthenticator((request) => request.headers.get(TEST_USER_HEADER)));
afterAll(() => setTestAuthenticator(null));

beforeEach(async () => {
	await env.DB.prepare("DELETE FROM users").run();
	await env.DB.prepare("DELETE FROM usage_counters").run();
});

describe("GET /api/v1/usage", () => {
	it("is 401 signed out", async () => {
		const { status } = await api("GET", "/api/v1/usage", null);
		expect(status).toBe(401);
	});

	it("lists every quota at the signed-in limits, unused, on the free plan", async () => {
		const { status, body } = await api<{ usage: Usage }>("GET", "/api/v1/usage", ALICE);
		expect(status).toBe(200);
		expect(body.usage.quotas.map((q) => q.bucket)).toEqual([...USAGE_BUCKETS]);
		for (const quota of body.usage.quotas) {
			expect(quota).toEqual({ bucket: quota.bucket, used: 0, limit: RULES[quota.bucket].user.limit });
		}
		expect(body.usage.plan).toBe("free");
		// Free's monthly allowance, granted on this first read.
		expect(body.usage).toMatchObject({ credits: 100, allowance: 100, allowanceTotal: 100, purchased: 0 });
		expect(body.usage.renewsAt).toBeGreaterThan(Date.now());
		expect(body.usage.resetSeconds).toBeGreaterThan(0);
		expect(body.usage.resetSeconds).toBeLessThanOrEqual(3600);
	});

	it("counts the caller's chats this hour, and only theirs", async () => {
		const { ai } = fakeAi();
		await chat(ALICE, turn("hi"), ai);
		await chat(ALICE, turn("again"), ai);
		await chat(BOB, turn("hello"), ai);

		const alice = await readUsage(env as unknown as Env, ALICE);
		expect(alice.quotas.find((q) => q.bucket === "chat")?.used).toBe(2);
		const bob = await readUsage(env as unknown as Env, BOB);
		expect(bob.quotas.find((q) => q.bucket === "chat")?.used).toBe(1);
	});
});

describe("usagePercent", () => {
	it("is the fullest quota, rounded and capped at 100", () => {
		expect(usagePercent({ quotas: [] })).toBe(0);
		expect(
			usagePercent({
				quotas: [
					{ bucket: "chat", used: 50, limit: 200 },
					{ bucket: "image", used: 10, limit: 50 },
				],
			}),
		).toBe(25);
		expect(usagePercent({ quotas: [{ bucket: "upload", used: 31, limit: 30 }] })).toBe(100);
	});
});
