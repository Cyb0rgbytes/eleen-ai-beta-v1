/**
 * Live activity (src/chat/activity.ts, src/chat/plan.ts) through the real
 * Worker: a client that asks sees each step as it happens, one that does not
 * gets what it always did, and stopping never costs more than it did.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { env } from "cloudflare:workers";
import { waitOnExecutionContext } from "cloudflare:test";
import { setTestAuthenticator } from "../../src/lib/auth";
import { createStepReader } from "../../src/chat/activity";
import { parsePlan, planCandidate } from "../../src/chat/plan";
import type { ConversationDetail } from "../../src/shared/history";
import { TEST_USER_HEADER, api, chat, chatThenStop, fakeAi, send } from "./helpers";

const DEEPSEEK = "@cf/deepseek-ai/deepseek-v4.1-flash-1017";
const BUILD = "Build a small todo app in JavaScript";
const PLAN = JSON.stringify({ summary: "A small todo app.", tasks: ["Write the markup", "Write the script"] });
const REPLY = ["[STEP:1]\nMarkup here. [ST", "EP:2]\nScript here."];

let next = 0;
const user = () => `activity-${++next}-${crypto.randomUUID().slice(0, 8)}`;
const ask = (content: string, extra: Record<string, unknown> = {}) => ({
	protocol: 2,
	messages: [{ role: "user", content }],
	...extra,
});
const text = (events: { event: string; data: Record<string, unknown> }[]) =>
	events.filter((e) => e.event === "token").map((e) => e.data.text).join("");
const steps = (events: { event: string; data: Record<string, unknown> }[]) =>
	events.filter((e) => e.event === "activity").map((e) => `${e.data.kind}:${e.data.state}`);

async function ledger(userId: string) {
	const { results } = await env.DB.prepare("SELECT kind, COUNT(*) AS n FROM credit_ledger WHERE user_id = ? GROUP BY kind").bind(userId).all<{ kind: string; n: number }>();
	return Object.fromEntries(results.map((r) => [r.kind, r.n]));
}

beforeAll(() => setTestAuthenticator((request) => request.headers.get(TEST_USER_HEADER)));
afterAll(() => setTestAuthenticator(null));
afterEach(() => vi.unstubAllGlobals());

describe("without activity", () => {
	it("sends no new events and makes no plan call", async () => {
		const fake = fakeAi({ plan: PLAN, reply: ["Hello"] });
		for (const extra of [{}, { activity: false }, { protocol: 1 }]) {
			const result = await chat(user(), ask(BUILD, extra), fake.ai);
			expect(result.status).toBe(200);
			expect(result.raw).not.toMatch(/event: (plan|activity)/);
		}
		expect(JSON.stringify(fake.calls)).not.toContain("Another assistant is about to answer");
	});

	it("leaves a marker in the reply alone, as there is no plan to mark", async () => {
		const result = await chat(user(), ask("Hi"), fakeAi({ reply: ["a [STEP:1] b"] }).ai);
		expect(text(result.events)).toBe("a [STEP:1] b");
	});

	it("is refused outside protocol 2", async () => {
		const result = await chat(user(), ask("Hi", { protocol: 1, activity: true }), fakeAi().ai);
		expect(result.status).toBe(422);
	});
});

describe("with activity", () => {
	it("sends the plan and ticks tasks as the model reaches them, without the markers", async () => {
		const result = await chat(user(), ask(BUILD, { activity: true }), fakeAi({ plan: PLAN, reply: REPLY }).ai);
		expect(result.status).toBe(200);
		expect(result.events.find((e) => e.event === "plan")?.data).toEqual(JSON.parse(PLAN));
		expect(text(result.events)).toBe("Markup here. Script here.");
		expect(result.events.filter((e) => e.event === "activity" && e.data.kind === "task").map((e) => `${e.data.id}:${e.data.state}`)).toEqual([
			"task-1:running",
			"task-1:done",
			"task-2:running",
		]);
		expect(result.events.at(-1)?.event).toBe("done");
	});

	it("plans nothing for a short question", async () => {
		const fake = fakeAi({ plan: PLAN });
		const result = await chat(user(), ask("Hi", { activity: true }), fake.ai);
		expect(result.events.some((e) => e.event === "plan")).toBe(false);
		expect(steps(result.events)).toEqual(["write:running"]);
		expect(text(result.events)).toBe("Hello there.");
	});

	it("reports a failed page honestly and still answers", async () => {
		vi.stubGlobal("fetch", vi.fn(async () => new Response("no", { status: 404 })));
		const result = await chat(user(), ask("Look at https://example.com/a", { activity: true }), fakeAi().ai);
		expect(steps(result.events)).toContain("read:failed");
		expect(text(result.events)).toBe("Hello there.");
	});

	it("turns a late refusal into an error event with its status", async () => {
		const missing = crypto.randomUUID();
		const body = ask("Read this", { files: [missing] });
		const plain = await chat(user(), body, fakeAi().ai);
		const live = await chat(user(), { ...body, activity: true }, fakeAi().ai);
		expect(plain.status).toBeGreaterThanOrEqual(400);
		expect(live.status).toBe(200);
		expect(live.events.find((e) => e.event === "error")?.data.status).toBe(plain.status);
		expect(live.events.at(-1)?.event).toBe("done");
	});

	it("keeps the finished list with a saved reply, and none of the markers", async () => {
		const id = user();
		const result = await chat(id, ask(BUILD, { activity: true, parentId: null }), fakeAi({ plan: PLAN, reply: REPLY }).ai);
		const { body } = await api<ConversationDetail>("GET", `/api/v1/conversations/${result.meta!.conversationId}`, id);
		const reply = body.messages.find((m) => m.role === "assistant")!;
		expect(reply.content).toBe("Markup here. Script here.");
		expect(reply.activity?.plan).toEqual(JSON.parse(PLAN));
		expect(reply.activity?.steps.every((s) => s.state === "done")).toBe(true);
	});
});

describe("stopping and charging", () => {
	const usage = { prompt_tokens: 1000, completion_tokens: 500 };

	it("charges once, the same as without activity", async () => {
		const [plain, live] = [user(), user()];
		await chat(plain, ask(BUILD, { model: DEEPSEEK }), fakeAi({ usage }).ai);
		await chat(live, ask(BUILD, { model: DEEPSEEK, activity: true }), fakeAi({ usage, plan: PLAN }).ai);
		const expected = await ledger(plain);
		expect(expected.charge).toBe(1);
		expect(await ledger(live)).toEqual(expected);
	});

	it("saves a reply stopped while it was being written, and settles its hold", async () => {
		const id = user();
		const result = await chatThenStop(id, ask(BUILD, { model: DEEPSEEK, activity: true, parentId: null }), fakeAi({ reply: ["A".repeat(150)], end: "hang" }).ai);
		const row = await env.DB.prepare("SELECT status FROM messages WHERE id = ?").bind(result.meta!.assistantMessageId as string).first<{ status: string }>();
		expect(row?.status).toBe("stopped");
		const kinds = await ledger(id);
		expect(kinds.hold).toBe(1);
		expect((kinds.charge ?? 0) + (kinds.release ?? 0)).toBe(1);
	});

	it("holds, saves and runs nothing when stopped before the model starts", async () => {
		const id = user();
		let release!: () => void;
		const gate = new Promise<void>((resolve) => (release = resolve));
		vi.stubGlobal("fetch", vi.fn(async () => (await gate, new Response("no", { status: 404 }))));
		const fake = fakeAi();
		const { response, ctx } = await send(
			"/api/chat",
			id,
			{ method: "POST", body: JSON.stringify(ask("Look at https://example.com/a", { model: DEEPSEEK, activity: true, parentId: null })) },
			fake.ai,
		);
		const reader = response.body!.getReader();
		expect(new TextDecoder().decode((await reader.read()).value)).toContain("event: activity");
		await reader.cancel();
		release();
		await waitOnExecutionContext(ctx);
		expect(fake.chatCalls()).toHaveLength(0);
		expect((await ledger(id)).hold).toBeUndefined();
		const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM messages WHERE user_id = ?").bind(id).first<{ n: number }>();
		expect(row?.n).toBe(0);
	});
});

describe("the plan and its markers", () => {
	it("plans work, not chat", () => {
		expect(planCandidate("hello there")).toBe(false);
		expect(planCandidate("What is the capital of France?")).toBe(false);
		expect(planCandidate(BUILD)).toBe(true);
		expect(planCandidate("اكتب لي تطبيق مهام صغير بلغة جافاسكربت")).toBe(true);
	});

	it("reads only a usable plan", () => {
		expect(parsePlan("```json\n" + PLAN + "\n```")).toEqual(JSON.parse(PLAN));
		for (const bad of ["", "no", "{", '{"summary":"","tasks":[]}', '{"summary":"x","tasks":["one"]}', '{"tasks":"x"}']) expect(parsePlan(bad)).toBeNull();
	});

	it("removes a marker however it is split, and loses no other text", () => {
		const source = "a [link] [STEP:1]\nb [S [STEP:2] c [STEP";
		for (let size = 1; size <= source.length; size++) {
			const seen: number[] = [];
			const reader = createStepReader((n) => seen.push(n));
			let out = "";
			for (let i = 0; i < source.length; i += size) out += reader.push(source.slice(i, i + size));
			out += reader.flush();
			expect(seen, `size ${size}`).toEqual([1, 2]);
			expect(out, `size ${size}`).toBe("a [link] b [S c [STEP");
		}
	});
});
