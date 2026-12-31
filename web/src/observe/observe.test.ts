import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const send = vi.fn();
vi.mock("./failures", () => ({ send }));

const DSN = "https://abc@o1.ingest.de.sentry.io/42";
const posts: { url: string; body: { batch: { event: string; properties: Record<string, unknown> }[] } }[] = [];

async function load(config: object, path = "/s/AbCdEfGh1234567?utm_source=x&secret=1") {
	vi.resetModules();
	history.replaceState({}, "", path);
	vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
		if (url === "/relay/config") return Response.json(config);
		posts.push({ url, body: JSON.parse(String(init?.body)) });
		return new Response(null, { status: 204 });
	});
	const module = await import(".");
	await module.start();
	return module;
}
const signals = (given: object) =>
	vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Windows NT 10.0) Chrome/150.0", language: "en-US", doNotTrack: null, ...given });
const flush = () => window.dispatchEvent(new Event("pagehide"));

type Report = (metric: { name: string; value: number }) => void;
const vitals: Record<string, Report> = {};
vi.mock("web-vitals", () => {
	const on = (name: string) => (report: Report) => void (vitals[name] = report);
	return { onLCP: on("LCP"), onINP: on("INP"), onCLS: on("CLS"), onFCP: on("FCP") };
});

// Each test loads its own copy of the module; the last one's listeners go with it.
const added: Parameters<typeof window.removeEventListener>[] = [];
const add = window.addEventListener.bind(window);
afterEach(() => added.splice(0).forEach((args) => window.removeEventListener(...args)));

beforeEach(() => {
	vi.stubGlobal("addEventListener", (...args: Parameters<typeof add>) => {
		added.push(args);
		add(...args);
	});
	posts.length = 0;
	send.mockClear();
	window.earlyErrors = [];
	signals({});
});

describe("page counts", () => {
	it("counts the page without its query or its secret, and stores nothing", async () => {
		const { track } = await load({ events: true, errors: null });
		track("chat_started");
		flush();
		const events = posts.flatMap((post) => post.body.batch);
		expect(events.map((e) => e.event).slice(0, 2)).toEqual(["$pageview", "chat_started"]);
		expect(events[0]!.properties).toMatchObject({
			distinct_id: "$posthog_cookieless",
			$cookieless_mode: true,
			$process_person_profile: false,
			$pathname: "/s/[token]",
			utm_source: "x",
		});
		expect(JSON.stringify(posts)).not.toMatch(/AbCdEfGh|secret=1/);
		expect([document.cookie, localStorage.length, sessionStorage.length]).toEqual(["", 0, 0]);
	});

	it("sends the load's Core Web Vitals once, for the page they were measured on", async () => {
		await load({ events: true, errors: null });
		vitals.LCP!({ name: "LCP", value: 1234.56 });
		vitals.CLS!({ name: "CLS", value: 0.01234 });
		history.replaceState(null, "", "/somewhere-else");
		flush();
		flush();
		const sent = posts.flatMap((post) => post.body.batch).filter((e) => e.event === "$web_vitals");
		expect(sent).toHaveLength(1);
		expect(sent[0]!.properties).toMatchObject({ $web_vitals_LCP_value: 1235, $web_vitals_CLS_value: 0.012, $pathname: "/s/[token]" });
	});

	it.each([{ doNotTrack: "1" }, { globalPrivacyControl: true }])("respects %o", async (signal) => {
		signals(signal);
		await load({ events: true, errors: null });
		flush();
		expect(posts).toEqual([]);
	});

	it("does nothing when switched off", async () => {
		const { track } = await load({ events: false, errors: null });
		track("chat_started");
		flush();
		expect(posts).toEqual([]);
	});
});

describe("errors", () => {
	const inbox = () => window.earlyErrors as { push(event: ErrorEvent): unknown };
	const at = (filename: string) => new ErrorEvent("error", { error: new Error("boom"), filename });

	it("sends errors from before and after it loaded, but not another site's, and stops at ten", async () => {
		window.earlyErrors = [at(`${location.origin}/assets/a.js`), at("chrome-extension://x/y.js")] as never;
		await load({ events: false, errors: { dsn: DSN, environment: "test" } });
		await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
		for (let i = 0; i < 20; i++) inbox().push(at(""));
		await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(10));
	});

	it("loads nothing extra while errors are off", async () => {
		await load({ events: true, errors: null });
		inbox().push(at(""));
		expect(send).not.toHaveBeenCalled();
	});
});
