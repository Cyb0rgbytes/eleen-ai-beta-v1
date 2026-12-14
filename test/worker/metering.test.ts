/**
 * Metering through the real Worker and a migrated D1 (2026-12): the plan
 * check, the context cap, the credit hold before a model runs and the charge
 * when it ends (src/ai/meter.ts). No model is reached; env.AI is the fake
 * from helpers.ts.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { setTestAuthenticator } from "../../src/lib/auth";
import { balance, hold } from "../../src/lib/credits";
import { creditsFor } from "../../src/ai/meter";
import { MODELS } from "../../src/ai/registry";
import { TEST_USER_HEADER, chat, chatThenStop, fakeAi } from "./helpers";

// The credit ledger is append-only, so each test gets a user of its own.
let ALICE = "";
let next = 0;
const DEEPSEEK = "@cf/deepseek-ai/deepseek-v4.1-flash-1017";
const SONNET = "anthropic/claude-sonnet-5.5";
const BILLING_ON = { UNIFIED_BILLING: "on" };
const spec = (id: string) => MODELS.find((m) => m.id === id)!;

beforeAll(() => setTestAuthenticator((request) => request.headers.get(TEST_USER_HEADER)));
afterAll(() => setTestAuthenticator(null));

beforeEach(async () => {
	ALICE = `user_meter_${++next}_${crypto.randomUUID().slice(0, 8)}`;
	for (const table of ["usage_counters", "usage_logs", "subscriptions"]) {
		await env.DB.prepare(`DELETE FROM ${table}`).run();
	}
});

const ask = (model: string, extra: Record<string, unknown> = {}) => ({
	protocol: 2,
	model,
	messages: [{ role: "user", content: "Hi" }],
	...extra,
});

async function logs() {
	return (await env.DB.prepare("SELECT model, input_tokens, output_tokens, cost_micros, credits FROM usage_logs").all<Record<string, number | string>>())
		.results;
}

async function openHolds(): Promise<number> {
	const row = await env.DB.prepare(
		"SELECT COUNT(*) AS n FROM credit_ledger h WHERE h.user_id = ?1 AND h.kind = 'hold' AND NOT EXISTS (SELECT 1 FROM credit_ledger e WHERE e.reference = h.reference AND e.kind IN ('charge', 'release'))",
	)
		.bind(ALICE)
		.first<{ n: number }>();
	return row?.n ?? 0;
}

describe("charging a reply", () => {
	it("charges what the provider reports, sends a credits event, and logs the cost", async () => {
		const fake = fakeAi({ usage: { prompt_tokens: 1000, completion_tokens: 500 } });
		const result = await chat(ALICE, ask(DEEPSEEK), fake.ai);
		expect(result.status).toBe(200);

		const charged = creditsFor(spec(DEEPSEEK), 1000, 500);
		expect(charged).toBeGreaterThan(0);
		const credits = result.events.find((e) => e.event === "credits");
		expect(credits?.data).toEqual({ charged, balance: 100 - charged });
		expect(result.events.at(-1)?.event).toBe("done");

		expect(await balance(env.DB, ALICE)).toBe(100 - charged);
		expect(await logs()).toEqual([
			expect.objectContaining({ model: DEEPSEEK, input_tokens: 1000, output_tokens: 500, credits: charged }),
		]);
		expect(await openHolds()).toBe(0);
	});

	it("charges nothing for a free model, and still logs its cost", async () => {
		const result = await chat(ALICE, ask("fast"), fakeAi({ usage: { prompt_tokens: 50, completion_tokens: 10 } }).ai);
		expect(result.status).toBe(200);
		expect(result.events.some((e) => e.event === "credits")).toBe(false);
		const [row] = await logs();
		expect(row).toMatchObject({ credits: 0, input_tokens: 50, output_tokens: 10 });
		expect(Number(row!.cost_micros)).toBeGreaterThan(0);
	});

	it("gives the hold back when the model will not start", async () => {
		const fake = fakeAi({ byModel: { [DEEPSEEK]: { reject: true } } });
		const result = await chat(ALICE, ask(DEEPSEEK), fake.ai);
		expect(result.status).toBe(502);
		expect(await balance(env.DB, ALICE)).toBe(100);
		expect(await openHolds()).toBe(0);
	});

	it("charges for what was produced before Stop", async () => {
		// Long enough to pass the output filter before the model hangs.
		const result = await chatThenStop(ALICE, ask(DEEPSEEK), fakeAi({ reply: ["A".repeat(150)], end: "hang" }).ai);
		expect(result.status).toBe(200);
		expect(await openHolds()).toBe(0);
		expect(await balance(env.DB, ALICE)).toBeLessThan(100);
		expect(await logs()).toHaveLength(1);
	});

	it("refuses with a 402, runs nothing, and leaves no hold, when the credits can't cover it", async () => {
		// The first request grants the month's allowance; then spend all of it.
		await chat(ALICE, ask("fast"), fakeAi().ai);
		await hold(env.DB, ALICE, await balance(env.DB, ALICE), "test:drain");

		const fake = fakeAi();
		const result = await chat(ALICE, ask(DEEPSEEK), fake.ai);
		expect(result.status).toBe(402);
		expect(JSON.parse(result.raw)).toMatchObject({ reason: "insufficient-credits", model: DEEPSEEK, balance: 0 });
		expect(fake.chatCalls()).toHaveLength(0);
		expect(await openHolds()).toBe(1); // only the drain

		// A free model still answers.
		expect((await chat(ALICE, ask("fast"), fakeAi().ai)).status).toBe(200);
	});
});

describe("plans", () => {
	it("asks a Free user to upgrade for a Pro model, before any call", async () => {
		const fake = fakeAi();
		const result = await chat(ALICE, ask(SONNET), fake.ai, "/api/chat", BILLING_ON);
		expect(result.status).toBe(403);
		expect(JSON.parse(result.raw)).toMatchObject({ reason: "upgrade", minTier: "pro", model: SONNET });
		expect(fake.chatCalls()).toHaveLength(0);
	});

	it("lets a Pro subscriber run it, with the month's Pro allowance", async () => {
		const now = Date.now();
		await env.DB.prepare(
			"INSERT INTO subscriptions (user_id, provider, provider_sub_id, tier, status, period_start, period_end, updated_at) VALUES (?1, 'paddle', 'sub_1', 'pro', 'active', ?2, ?3, ?2)",
		)
			.bind(ALICE, now - 1000, now + 30 * 86_400_000)
			.run();
		const fake = fakeAi({ usage: { prompt_tokens: 100, completion_tokens: 100 } });
		const result = await chat(ALICE, ask(SONNET), fake.ai, "/api/chat", BILLING_ON);
		expect(result.status).toBe(200);
		expect(fake.chatCalls()[0]!.model).toBe(SONNET);
		const charged = result.events.find((e) => e.event === "credits")?.data.charged as number;
		expect(charged).toBe(spec(SONNET).minCredits);
		expect(await balance(env.DB, ALICE)).toBe(2000 - charged);
	});

	it("refuses a third-party model to everyone while Unified Billing is off", async () => {
		const fake = fakeAi();
		const result = await chat(ALICE, ask("anthropic/claude-haiku-5.5"), fake.ai, "/api/chat", { UNIFIED_BILLING: undefined });
		expect(result.status).toBe(403);
		expect(JSON.parse(result.raw)).toMatchObject({ reason: "unavailable" });
		expect(fake.chatCalls()).toHaveLength(0);
	});
});

describe("context cap", () => {
	it("leaves out the oldest turns past the plan's cap, and says how many", async () => {
		const long = (n: number) => `turn ${n} ` + "x".repeat(6000);
		const messages = Array.from({ length: 10 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: long(i) }));
		messages.push({ role: "user", content: "and now?" });
		const fake = fakeAi();
		const result = await chat(ALICE, { protocol: 2, model: "fast", messages }, fake.ai);
		expect(result.status).toBe(200);
		expect(result.meta?.trimmed).toBeGreaterThan(0);

		const sent = fake.chatCalls()[0]!.input.messages!;
		expect(sent[0]!.role).toBe("system");
		expect(sent[1]!.role).toBe("user");
		expect(JSON.stringify(sent)).not.toContain("turn 0 ");
		expect(JSON.stringify(sent)).toContain("and now?");
	});
});
