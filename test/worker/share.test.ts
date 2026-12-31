/**
 * Public links to saved chats (src/api/share.ts), through the real Worker and
 * a migrated D1. What matters most: a link shows one branch up to one message
 * and nothing else about its owner, and it dies when it should.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { env } from "cloudflare:workers";
import { setTestAuthenticator } from "../../src/lib/auth";
import { SHARE_TOKEN, type ShareInfo, type SharedChat } from "../../src/shared/share";
import { TEST_USER_HEADER, api, chat, fakeAi, send } from "./helpers";

const ALICE = "user_alice";
const BOB = "user_bob";
const NIL_ID = "00000000-0000-4000-8000-000000000000";

beforeAll(() => setTestAuthenticator((request) => request.headers.get(TEST_USER_HEADER)));
afterAll(() => setTestAuthenticator(null));
beforeEach(async () => {
	await env.DB.prepare("DELETE FROM users").run();
	await env.DB.prepare("DELETE FROM usage_counters").run();
});

type Meta = { conversationId: string; userMessageId: string; assistantMessageId: string };

async function turn(user: string, content: string, extra: Record<string, unknown> = { parentId: null }, reply = ["A reply."]): Promise<Meta> {
	const result = await chat(user, { protocol: 2, messages: [{ role: "user", content }], ...extra }, fakeAi({ reply }).ai);
	expect(result.status).toBe(200);
	return result.meta as Meta;
}

const next = (user: string, meta: Meta, content: string, reply?: string[]) =>
	turn(user, content, { conversationId: meta.conversationId, parentId: meta.assistantMessageId }, reply);

const sharePath = (id: string) => `/api/v1/conversations/${id}/share`;

async function share(user: string, id: string, leafId?: string): Promise<ShareInfo> {
	const { status, body } = await api<{ share: ShareInfo }>("POST", sharePath(id), user, leafId ? { leafId } : undefined);
	expect(status).toBe(200);
	return body.share;
}

const tokenOf = (info: ShareInfo) => info.url.split("/s/")[1]!;
const read = (token: string) => api<SharedChat>("GET", `/api/v1/shared/${token}`, null);

describe("sharing a chat", () => {
	it("is private until shared, then readable without signing in", async () => {
		const meta = await turn(ALICE, "Pick a colour", undefined, ["Indigo."]);
		expect((await api<{ share: null }>("GET", sharePath(meta.conversationId), ALICE)).body).toEqual({ share: null });

		const info = await share(ALICE, meta.conversationId);
		expect(info.url).toMatch(/^https:\/\/eleenai\.xyz\/s\//);
		expect(tokenOf(info)).toMatch(SHARE_TOKEN);
		expect(info).toMatchObject({ leafId: meta.assistantMessageId, outdated: false });

		const { status, body } = await read(tokenOf(info));
		expect(status).toBe(200);
		expect(body.messages).toEqual([
			{ role: "user", content: "Pick a colour" },
			{ role: "assistant", content: "Indigo." },
		]);
	});

	it("names the main domain whichever host the app called", async () => {
		const meta = await turn(ALICE, "Hi");
		const { response } = await send(`https://app.eleenai.xyz${sharePath(meta.conversationId)}`, ALICE, { method: "POST" });
		expect(((await response.json()) as { share: ShareInfo }).share.url).toMatch(/^https:\/\/eleenai\.xyz\/s\//);
	});

	it("keeps later messages private until the link is updated, and keeps the link", async () => {
		const first = await turn(ALICE, "One");
		const info = await share(ALICE, first.conversationId);
		const second = await next(ALICE, first, "Two, in confidence");

		expect(JSON.stringify((await read(tokenOf(info))).body)).not.toContain("in confidence");
		const now = await api<{ share: ShareInfo }>("GET", sharePath(first.conversationId), ALICE);
		expect(now.body.share).toMatchObject({ outdated: true, leafId: first.assistantMessageId });

		const updated = await share(ALICE, first.conversationId);
		expect(updated).toMatchObject({ url: info.url, outdated: false, leafId: second.assistantMessageId });
		expect((await read(tokenOf(info))).body.messages.map((m) => m.content)).toEqual(["One", "A reply.", "Two, in confidence", "A reply."]);
	});

	it("shows only the shared branch", async () => {
		const first = await turn(ALICE, "One");
		const kept = await next(ALICE, first, "The branch to show");
		await next(ALICE, first, "The branch to keep private");
		const info = await share(ALICE, first.conversationId, kept.assistantMessageId);
		const text = JSON.stringify((await read(tokenOf(info))).body);
		expect(text).toContain("The branch to show");
		expect(text).not.toContain("keep private");
	});

	it("tells a reader nothing about the owner, the files or the model's thinking", async () => {
		const meta = await turn(ALICE, "Read this");
		await env.DB.prepare("UPDATE messages SET files = ? WHERE id = ?")
			.bind(JSON.stringify([{ id: NIL_ID, name: "salary-2026.pdf", type: "application/pdf", size: 9, kind: "document" }]), meta.userMessageId)
			.run();
		await env.DB.prepare("UPDATE messages SET reasoning = 'private thinking', activity = '{\"x\":\"private activity\"}' WHERE id = ?")
			.bind(meta.assistantMessageId)
			.run();
		const { body } = await read(tokenOf(await share(ALICE, meta.conversationId)));
		expect(Object.keys(body).sort()).toEqual(["messages", "sharedAt", "title"]);
		expect(body.messages[0]).toEqual({ role: "user", content: "Read this", attachments: 1 });
		const text = JSON.stringify(body);
		for (const secret of [ALICE, meta.conversationId, meta.userMessageId, meta.assistantMessageId, "salary", NIL_ID, "private"]) {
			expect(text).not.toContain(secret);
		}
	});

	it("shows the title as it was when shared", async () => {
		const meta = await turn(ALICE, "Hi");
		await api("PATCH", `/api/v1/conversations/${meta.conversationId}`, ALICE, { title: "Before" });
		const token = tokenOf(await share(ALICE, meta.conversationId));
		await api("PATCH", `/api/v1/conversations/${meta.conversationId}`, ALICE, { title: "After, private" });
		expect((await read(token)).body.title).toBe("Before");
	});
});

describe("ending a link", () => {
	it("stops at once when revoked, and sharing again makes another link", async () => {
		const meta = await turn(ALICE, "Hi");
		const old = tokenOf(await share(ALICE, meta.conversationId));
		expect((await api("DELETE", sharePath(meta.conversationId), ALICE)).status).toBe(204);
		expect((await read(old)).status).toBe(404);
		const again = tokenOf(await share(ALICE, meta.conversationId));
		expect(again).not.toBe(old);
		expect((await read(old)).status).toBe(404);
	});

	it("follows the chat: dead while deleted, back when restored, gone when purged", async () => {
		const meta = await turn(ALICE, "Hi");
		const path = `/api/v1/conversations/${meta.conversationId}`;
		const token = tokenOf(await share(ALICE, meta.conversationId));
		await api("DELETE", path, ALICE);
		expect((await read(token)).status).toBe(404);
		expect((await send(`/s/${token}`, null)).response.status).toBe(404);
		await api("POST", `${path}/restore`, ALICE);
		expect((await read(token)).status).toBe(200);
		await api("DELETE", `${path}?purge=1`, ALICE);
		expect((await read(token)).status).toBe(404);
		expect((await env.DB.prepare("SELECT count(*) AS n FROM shares").first<{ n: number }>())!.n).toBe(0);
	});

	it.each(["DELETE FROM users WHERE user_id = 'user_alice'", "DELETE FROM conversations WHERE user_id = 'user_alice'"])("goes with %s", async (sql) => {
		const token = tokenOf(await share(ALICE, (await turn(ALICE, "Hi")).conversationId));
		await env.DB.prepare(sql).run();
		expect((await read(token)).status).toBe(404);
	});
});

describe("who may share what", () => {
	it.each(["GET", "POST", "DELETE"])("%s needs a signed-in user", async (method) => {
		expect((await api(method, sharePath(NIL_ID), null)).status).toBe(401);
	});

	it.each(["GET", "POST", "DELETE"])("%s on another user's chat is a 404 that changes nothing", async (method) => {
		const meta = await turn(ALICE, "Alice's");
		const token = tokenOf(await share(ALICE, meta.conversationId));
		expect((await api(method, sharePath(meta.conversationId), BOB)).status).toBe(404);
		expect((await read(token)).status).toBe(200);
	});

	it("refuses a message from another chat, the caller's own or not", async () => {
		const mine = await turn(ALICE, "Mine");
		const other = await turn(ALICE, "My other chat");
		const bobs = await turn(BOB, "Bob's");
		for (const leafId of [other.assistantMessageId, bobs.assistantMessageId, NIL_ID]) {
			expect((await api("POST", sharePath(mine.conversationId), ALICE, { leafId })).status).toBe(404);
		}
		expect((await api("POST", sharePath(mine.conversationId), ALICE, { leafId: "x" })).status).toBe(422);
	});

	it("waits for a reply that is still being written, but not for one that was lost", async () => {
		const meta = await turn(ALICE, "Hi");
		const mark = (at: number) =>
			env.DB.prepare("UPDATE messages SET status = 'streaming', created_at = ? WHERE id = ?").bind(at, meta.assistantMessageId).run();
		await mark(Date.now());
		expect((await api("POST", sharePath(meta.conversationId), ALICE)).status).toBe(409);
		await mark(Date.now() - 10 * 60_000);
		expect((await api("POST", sharePath(meta.conversationId), ALICE)).status).toBe(200);
	});

	it("has nothing to share in an empty chat", async () => {
		const { body } = await api<{ conversation: { id: string } }>("POST", "/api/v1/conversations", ALICE, { title: "Empty" });
		expect((await api("POST", sharePath(body.conversation.id), ALICE)).status).toBe(409);
	});
});

describe("the public side", () => {
	it.each(["short", "a".repeat(23), "%27%20OR%201=1--%20aaaaaa", NIL_ID])("answers 404 for %s", async (token) => {
		expect((await read(token)).status).toBe(404);
		expect((await send(`/s/${token}`, null)).response.status).toBe(404);
	});

	it("is never cached or indexed, found or not", async () => {
		const token = tokenOf(await share(ALICE, (await turn(ALICE, "Hi")).conversationId));
		for (const path of [`/api/v1/shared/${token}`, `/s/${token}`, `/api/v1/shared/${"a".repeat(22)}`, `/s/${"a".repeat(22)}`]) {
			const { response } = await send(path, null);
			expect(response.headers.get("cache-control"), path).toBe("no-store");
			expect(response.headers.get("x-robots-tag"), path).toContain("noindex");
			expect(response.headers.get("referrer-policy"), path).toBe("no-referrer");
			await response.body?.cancel();
		}
	});

	it("puts the title in the page, escaped, under the site's policy", async () => {
		const meta = await turn(ALICE, "Hi");
		await api("PATCH", `/api/v1/conversations/${meta.conversationId}`, ALICE, { title: `Tea "<script>alert(1)</script>` });
		const token = tokenOf(await share(ALICE, meta.conversationId));
		const { response } = await send(`/s/${token}`, null, { headers: { "if-none-match": "*" } });
		expect(response.status).toBe(200);
		expect(response.headers.get("content-security-policy")).toContain("script-src 'self'");
		expect(response.headers.get("etag")).toBeNull();
		const html = await response.text();
		expect(html).toMatch(/<title>Tea "&lt;script&gt;alert\(1\)&lt;\/script&gt; - EleenAI<\/title>/);
		// Inside a quoted attribute only the quote could end it.
		expect(html).toMatch(/property="og:title" content="Tea &quot;<script>alert\(1\)<\/script>">/);
	});

	it("answers HEAD, and the page's own file name, without a chat", async () => {
		const token = tokenOf(await share(ALICE, (await turn(ALICE, "Hi")).conversationId));
		const { response } = await send(`/s/${token}`, null, { method: "HEAD" });
		expect(response.status).toBe(200);
		expect(await response.text()).toBe("");
		expect((await send("https://app.eleenai.xyz/share", null)).response.status).toBe(404);
	});

	it("limits how many chats one network opens in an hour", async () => {
		const path = `/api/v1/shared/${"a".repeat(22)}`;
		await send(path, null);
		await env.DB.prepare("UPDATE usage_counters SET units = 300 WHERE key LIKE 'share:%'").run();
		expect((await send(path, null)).response.status).toBe(429);
	});
});

describe("reporting a chat", () => {
	const mail = { RESEND_API_KEY: "re_test", EMAIL_FROM: "EleenAI <hello@mail.eleenai.xyz>", OWNER_EMAIL: "owner@eleenai.xyz" };
	afterEach(() => vi.restoreAllMocks());

	it("emails the owner the link, once a day per chat, and nothing from the chat", async () => {
		const sent = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response("{}"));
		const info = await share(ALICE, (await turn(ALICE, "In confidence")).conversationId);
		const path = `/api/v1/shared/${tokenOf(info)}/report`;
		for (let i = 0; i < 2; i++) expect((await send(path, null, { method: "POST" }, undefined, mail)).response.status).toBe(204);
		const [first, second] = sent.mock.calls.map(([, init]) => init!);
		expect(String(first!.body)).toContain(info.url);
		expect(String(first!.body)).not.toContain("confidence");
		const key = (init: RequestInit) => new Headers(init.headers).get("idempotency-key");
		expect(key(first!)).toBe(key(second!));
	});

	it("says so when email is off, and 404s a link that isn't live", async () => {
		const sent = vi.spyOn(globalThis, "fetch");
		const token = tokenOf(await share(ALICE, (await turn(ALICE, "Hi")).conversationId));
		expect((await send(`/api/v1/shared/${token}/report`, null, { method: "POST" })).response.status).toBe(503);
		expect((await send(`/api/v1/shared/${"x".repeat(token.length)}/report`, null, { method: "POST" }, undefined, mail)).response.status).toBe(404);
		expect(sent).not.toHaveBeenCalled();
	});
});
