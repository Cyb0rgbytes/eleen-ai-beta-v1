/**
 * Artifacts (2026-12) through the real Worker: the sandboxed preview frame,
 * the chat request's `artifact` kind, and the Library's index.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { FRAME_CSP } from "../../src/artifacts/frame";
import { CODE_FRAME_CSP } from "../../src/sandbox/frame";
import { ARTIFACT_MAX_TOKENS } from "../../src/artifacts/prompt";
import { setTestAuthenticator } from "../../src/lib/auth";
import { APP_ORIGIN } from "../../src/lib/hosts";
import type { ArtifactSummary } from "../../src/shared/artifacts";
import { TEST_USER_HEADER, api, chat, fakeAi, send } from "./helpers";

const ALICE = "user_art_alice";
const BOB = "user_art_bob";

const REPLY = [
	"Here is your deck.\n",
	'<artifact kind="slides" title="Launch plan">\n<!DOCTYPE html><html><body>',
	"<section>Slide one</section></body></html>\n</artifact>\n",
	"Use the arrow keys.",
];

beforeAll(() => setTestAuthenticator((request) => request.headers.get(TEST_USER_HEADER)));
afterAll(() => setTestAuthenticator(null));

beforeEach(async () => {
	await env.DB.prepare("DELETE FROM users").run();
	await env.DB.prepare("DELETE FROM usage_counters").run();
});

async function historyOn(user: string) {
	const { status } = await api("PUT", "/api/v1/consent", user, { history: true, memory: false });
	expect(status).toBe(200);
}

describe("GET /artifact-frame", () => {
	it("is a blank document with the sandbox policy, frameable by this origin only", async () => {
		const { response } = await send(`${APP_ORIGIN}/artifact-frame`, null);
		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toContain("text/html");
		expect(response.headers.get("content-security-policy")).toBe(FRAME_CSP);
		expect(response.headers.get("x-frame-options")).toBe("SAMEORIGIN");
		const html = await response.text();
		expect(html).toContain('event.source !== parent');
		expect(html).toContain("eleen:frame-ready");
	});
});

describe("GET /code-frame", () => {
	it("is a sealed document: no network, no origin, frameable by this origin only", async () => {
		const { response } = await send(`${APP_ORIGIN}/code-frame`, null);
		expect(response.status).toBe(200);
		const csp = response.headers.get("content-security-policy")!;
		expect(csp).toBe(CODE_FRAME_CSP);
		for (const rule of ["default-src 'none'", "connect-src 'none'", "frame-ancestors 'self'"]) expect(csp).toContain(rule);
		expect(csp).toMatch(/sandbox allow-scripts$/);
		expect(csp).not.toMatch(/https?:|unsafe-eval|allow-same-origin/);
		const html = await response.text();
		// The harness is a string in the script: it must not be able to close it.
		expect(html.match(/<\/script>/g)).toHaveLength(1);
	});
});

describe("chat with an artifact kind", () => {
	it("is refused for a guest, and an unknown kind is a 422", async () => {
		const { ai } = fakeAi();
		const guest = await send("/api/chat/guest", null, {
			method: "POST",
			body: JSON.stringify({ protocol: 2, artifact: "slides", messages: [{ role: "user", content: "A deck" }] }),
		}, ai);
		expect(guest.response.status).toBe(403);

		const bad = await send("/api/chat", ALICE, {
			method: "POST",
			body: JSON.stringify({ protocol: 2, artifact: "poster", messages: [{ role: "user", content: "x" }] }),
		}, ai);
		expect(bad.response.status).toBe(422);
	});

	it("adds the artifact instructions, room for a whole file, and indexes what comes back", async () => {
		await historyOn(ALICE);
		const { ai, chatCalls } = fakeAi({ reply: REPLY });
		const result = await chat(
			ALICE,
			{ protocol: 2, parentId: null, artifact: "slides", messages: [{ role: "user", content: "A launch deck" }] },
			ai,
		);
		expect(result.status).toBe(200);
		const call = chatCalls()[0]!;
		expect(String(call.input.messages?.[0]?.content)).toContain("ARTIFACT MODE");
		expect(String(call.input.messages?.[0]?.content)).toContain('<artifact kind="slides"');
		expect(call.input.max_tokens).toBeGreaterThanOrEqual(ARTIFACT_MAX_TOKENS);

		const listed = await api<{ artifacts: ArtifactSummary[] }>("GET", "/api/v1/artifacts", ALICE);
		expect(listed.status).toBe(200);
		expect(listed.body.artifacts).toHaveLength(1);
		expect(listed.body.artifacts[0]).toMatchObject({ kind: "slides", title: "Launch plan", position: 0 });
		expect(listed.body.artifacts[0]!.conversationId).toBe(result.meta?.conversationId);

		// Another user sees none of it.
		const other = await api<{ artifacts: ArtifactSummary[] }>("GET", "/api/v1/artifacts", BOB);
		expect(other.body.artifacts).toEqual([]);

		// A follow-up in the same chat, without the kind, still edits the deck.
		const follow = fakeAi({ reply: ["Done."] });
		await chat(
			ALICE,
			{
				protocol: 2,
				conversationId: result.meta?.conversationId,
				parentId: result.meta?.assistantMessageId,
				messages: [{ role: "user", content: "Make the title bigger" }],
			},
			follow.ai,
		);
		expect(String(follow.chatCalls()[0]!.input.messages?.[0]?.content)).toContain('<artifact kind="slides"');
	});

	it("leaves a plain chat without artifact instructions", async () => {
		const { ai, chatCalls } = fakeAi({ reply: ["Hi."] });
		await chat(ALICE, { protocol: 2, messages: [{ role: "user", content: "Hello" }] }, ai);
		expect(String(chatCalls()[0]!.input.messages?.[0]?.content)).not.toContain("ARTIFACT MODE");
	});

	it("drops a chat's artifacts from the list once the chat is deleted", async () => {
		await historyOn(ALICE);
		const { ai } = fakeAi({ reply: REPLY });
		const result = await chat(ALICE, { protocol: 2, parentId: null, artifact: "slides", messages: [{ role: "user", content: "Deck" }] }, ai);
		const id = String(result.meta?.conversationId);
		expect((await api("DELETE", `/api/v1/conversations/${id}`, ALICE)).status).toBe(204);
		const listed = await api<{ artifacts: ArtifactSummary[] }>("GET", "/api/v1/artifacts", ALICE);
		expect(listed.body.artifacts).toEqual([]);
	});

	it("is 401 signed out", async () => {
		expect((await api("GET", "/api/v1/artifacts", null)).status).toBe(401);
	});
});
