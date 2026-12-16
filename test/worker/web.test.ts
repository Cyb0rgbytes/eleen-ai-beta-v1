/**
 * Web search and linked pages in chat (src/chat/web.ts), through the real
 * Worker. Gemini and the linked pages are a stubbed fetch; the chat model is
 * fakeAi, whose non-streaming answer (`facts`) is also the classifier's.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { env } from "cloudflare:workers";
import { ORIGIN, TEST_USER_HEADER, chat, fakeAi } from "./helpers";
import { extractUrls, htmlText } from "../../src/ai/browse";
import { setTestAuthenticator } from "../../src/lib/auth";
import { RULES, rateLimitKey } from "../../src/lib/ratelimit";

beforeAll(() => setTestAuthenticator((request) => request.headers.get(TEST_USER_HEADER)));

/** A user of its own per test, so the search allowance is never shared. */
const user = () => `web-${crypto.randomUUID()}`;

/** Spend a user's whole search allowance, as ratelimit.ts counts it. */
async function exhaustSearch(userId: string): Promise<void> {
	const { key, windowStart } = await rateLimitKey(new Request(ORIGIN), "search", userId);
	await env.DB.prepare("INSERT INTO usage_counters (key, window_start, units, expires_at) VALUES (?, ?, ?, ?)")
		.bind(key, windowStart, RULES.search.user.limit, windowStart + 7200)
		.run();
}

const KEY = { GEMINI_API_KEY: "test-key" };

const GROUNDED = {
	candidates: [
		{
			content: { parts: [{ text: "Node.js 26 is the current release." }] },
			groundingMetadata: { groundingChunks: [{ web: { uri: "https://nodejs.org/en", title: "Node.js" } }] },
		},
	],
};

function stubFetch(routes: { gemini?: Response | (() => Response); pages?: Record<string, Response> }) {
	const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
		const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
		if (url.startsWith("https://generativelanguage.googleapis.com/")) {
			const gemini = typeof routes.gemini === "function" ? routes.gemini() : routes.gemini;
			return gemini ?? Response.json(GROUNDED);
		}
		const page = routes.pages?.[url];
		if (page) return page;
		return new Response("not found", { status: 404 });
	});
	vi.stubGlobal("fetch", fetchMock);
	return fetchMock;
}

function lastChatMessages(calls: ReturnType<typeof fakeAi>["calls"]) {
	return calls.filter((c) => c.input.stream).at(-1)!.input.messages!;
}

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("web search in chat", () => {
	it("searches when the user pressed Search, and cites the results", async () => {
		stubFetch({});
		const { ai, calls } = fakeAi();
		const result = await chat(user(), { messages: [{ role: "user", content: "latest node version" }], protocol: 2, search: true }, ai, undefined, KEY);

		expect(result.status).toBe(200);
		expect(result.meta?.search).toEqual({
			status: "used",
			query: "latest node version",
			sources: [{ title: "Node.js", url: "https://nodejs.org/en" }],
		});
		expect(result.meta?.contained).toBe(true);

		const messages = lastChatMessages(calls);
		const webIndex = messages.findIndex((m) => m.role === "system" && m.content.startsWith("WEB RESULTS"));
		const lastUser = messages.map((m) => m.role).lastIndexOf("user");
		expect(webIndex).toBeGreaterThan(0);
		expect(webIndex).toBeLessThan(lastUser);
		expect(messages[webIndex]!.content).toContain("[1] Node.js: https://nodejs.org/en");
	});

	it("searches when the classifier says so, and not when it says NO", async () => {
		stubFetch({});
		const yes = fakeAi({ facts: "SEARCH: node.js latest release" });
		const searched = await chat(user(), { messages: [{ role: "user", content: "What's the newest Node.js?" }], protocol: 2 }, yes.ai, undefined, KEY);
		expect(searched.meta?.search).toMatchObject({ status: "used", query: "node.js latest release" });

		const fetchMock = stubFetch({});
		const no = fakeAi({ facts: "NO" });
		const plain = await chat(user(), { messages: [{ role: "user", content: "Write a haiku about the rain" }], protocol: 2 }, no.ai, undefined, KEY);
		expect(plain.meta?.search).toBeUndefined();
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("answers without results when Google refuses the search", async () => {
		stubFetch({ gemini: () => new Response('{"error":{"code":402}}', { status: 402 }) });
		const { ai, calls } = fakeAi();
		const result = await chat(user(), { messages: [{ role: "user", content: "latest node version" }], protocol: 2, search: true }, ai, undefined, KEY);

		expect(result.status).toBe(200);
		expect(result.meta?.search).toEqual({ status: "failed", query: "latest node version" });
		expect(result.events.some((e) => e.event === "token")).toBe(true);
		expect(lastChatMessages(calls).some((m) => m.content.startsWith("WEB RESULTS"))).toBe(false);
	});

	it("stops searching once the hourly allowance is spent, and still answers", async () => {
		const fetchMock = stubFetch({});
		const id = user();
		await exhaustSearch(id);
		const body = { messages: [{ role: "user", content: "latest node version" }], protocol: 2, search: true };
		const limited = await chat(id, body, fakeAi().ai, undefined, KEY);
		expect(fetchMock).not.toHaveBeenCalled();
		expect(limited.status).toBe(200);
		expect(limited.meta?.search).toEqual({ status: "limited", query: "latest node version" });
		expect(limited.events.some((e) => e.event === "token")).toBe(true);
	});

	it("reads a linked page as untrusted context", async () => {
		stubFetch({
			pages: {
				"https://blog.example/post": new Response(
					"<html><head><title>A post</title><script>var secret = 1;</script></head><body><nav>Menu</nav><p>The launch is on Friday.</p></body></html>",
					{ headers: { "content-type": "text/html; charset=utf-8" } },
				),
			},
		});
		const { ai, calls } = fakeAi();
		const result = await chat(user(), { messages: [{ role: "user", content: "Summarise https://blog.example/post." }], protocol: 2 }, ai, undefined, KEY);

		expect(result.meta?.search).toEqual({ status: "used", sources: [{ title: "A post", url: "https://blog.example/post" }] });
		const page = lastChatMessages(calls).find((m) => m.role === "system" && m.content.includes("The user linked to a web page"))!;
		expect(page.content).toContain("The launch is on Friday.");
		expect(page.content).not.toContain("secret");
		expect(page.content).not.toContain("Menu");
	});

	it("rejects a non-boolean search flag", async () => {
		const result = await chat(user(), { messages: [{ role: "user", content: "hello there" }], protocol: 2, search: "yes" }, fakeAi().ai, undefined, KEY);
		expect(result.status).toBe(422);
	});
});

describe("browse helpers", () => {
	it("extracts at most two http(s) links, without trailing punctuation or credentials", () => {
		const urls = extractUrls("see https://a.example/x), http://b.example/y. and https://u:p@c.example/ and https://d.example/");
		expect(urls.map((u) => u.href)).toEqual(["https://a.example/x", "http://b.example/y"]);
	});

	it("keeps visible text, decodes entities, and reads the title", async () => {
		const html = new TextEncoder().encode(
			"<title>T &amp; U</title><style>.a{}</style><h1>Head</h1><p>One&nbsp;two &#8212; three</p><footer>bye</footer>",
		);
		const { title, text } = await htmlText(html);
		expect(title).toBe("T & U");
		expect(text).toBe("Head\nOne two — three");
	});
});
