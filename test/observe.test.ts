import { describe, expect, it, vi } from "vitest";
import { sendEmail } from "../src/lib/email";
import { handleRelay, parseDsn, type RelayEnv } from "../src/observe/relay";
import { scrubEvent, scrubText } from "../src/observe/scrub";

const ORIGIN = "https://eleenai.xyz";
const DSN = "https://abc123@o1.ingest.de.sentry.io/42";
const ENV: RelayEnv = { POSTHOG_KEY: "phc_ours", SENTRY_DSN: DSN, BUILD_SHA: "deadbeef" };
const post = (path: string, body: string, headers: Record<string, string> = {}) =>
	new Request(ORIGIN + path, {
		method: "POST",
		body,
		headers: { origin: ORIGIN, cookie: "__session=secret", authorization: "Bearer secret", "cf-connecting-ip": "203.0.113.9", "user-agent": "UA", ...headers },
	});
const provider = (status = 200) => vi.fn<typeof fetch>(async () => new Response("{}", { status }));
const envelope = (dsn: string) => `${JSON.stringify({ dsn })}\n{"type":"event"}\n{}`;

describe("relay", () => {
	it("leaves every other path alone", async () => {
		expect(await handleRelay(new Request(`${ORIGIN}/api/chat`), ENV)).toBeNull();
	});

	it("tells the browser only what is switched on", async () => {
		const on = await handleRelay(new Request(`${ORIGIN}/relay/config`), ENV);
		expect(await on!.json()).toEqual({ events: true, errors: { dsn: DSN, environment: "production", release: "deadbeef" } });
		const off = await handleRelay(new Request(`${ORIGIN}/relay/config`), {});
		expect(await off!.json()).toEqual({ events: false, errors: null });
	});

	it("sends nothing from a local run, even with keys", async () => {
		const fetcher = provider();
		const local = "http://localhost:8787";
		const config = await handleRelay(new Request(`${local}/relay/config`), ENV);
		expect(await config!.json()).toEqual({ events: false, errors: null });
		const event = new Request(`${local}/relay/e`, { method: "POST", body: '{"batch":[{}]}', headers: { origin: local } });
		expect((await handleRelay(event, ENV, { fetcher }))!.status).toBe(204);
		expect(fetcher).not.toHaveBeenCalled();
	});

	it("sends nothing without keys", async () => {
		const fetcher = provider();
		for (const path of ["/relay/e", "/relay/s"]) expect((await handleRelay(post(path, "{}"), {}, { fetcher }))!.status).toBe(204);
		expect(fetcher).not.toHaveBeenCalled();
	});

	it("forwards events for our project, without cookies or credentials", async () => {
		const fetcher = provider();
		const batch = [{ event: "$pageview", properties: { distinct_id: "$posthog_cookieless" } }];
		const response = await handleRelay(post("/relay/e", JSON.stringify({ api_key: "phc_theirs", batch })), ENV, { fetcher });
		expect(response!.status).toBe(204);
		const sent = fetcher.mock.calls[0]![0] as Request;
		expect(sent.url).toBe("https://eu.i.posthog.com/e/");
		expect(sent.headers.get("cookie")).toBeNull();
		expect(sent.headers.get("authorization")).toBeNull();
		expect(sent.headers.get("x-forwarded-for")).toBe("203.0.113.9");
		expect(await sent.json()).toMatchObject({ api_key: "phc_ours", batch });
	});

	it("forwards an envelope only to our own Sentry project, without the address", async () => {
		const fetcher = provider();
		expect((await handleRelay(post("/relay/s", envelope(DSN)), ENV, { fetcher }))!.status).toBe(204);
		const sent = fetcher.mock.calls[0]![0] as Request;
		expect(sent.url).toBe("https://o1.ingest.de.sentry.io/api/42/envelope/?sentry_version=7&sentry_key=abc123");
		expect([...sent.headers.keys()]).toEqual(["content-type"]);
		for (const other of ["https://abc123@o1.ingest.de.sentry.io/43", "https://abc123@evil.example/42", "nonsense"])
			expect((await handleRelay(post("/relay/s", envelope(other)), ENV, { fetcher }))!.status).toBe(400);
		expect(fetcher).toHaveBeenCalledTimes(1);
	});

	it("refuses other sites, floods, oversized and malformed bodies", async () => {
		const fetcher = provider();
		const status = async (request: Request, allow = async () => true) => (await handleRelay(request, ENV, { fetcher, allow }))!.status;
		expect(await status(post("/relay/e", "{}", { origin: "https://evil.example" }))).toBe(403);
		expect(await status(post("/relay/e", "{}"), async () => false)).toBe(429);
		expect(await status(post("/relay/e", "x".repeat(70_000)))).toBe(413);
		expect(await status(post("/relay/e", "not json"))).toBe(400);
		expect(await status(post("/relay/e", JSON.stringify({ batch: Array(21).fill({}) })))).toBe(400);
		expect(await status(new Request(`${ORIGIN}/relay/e`))).toBe(405);
		expect(await status(new Request(`${ORIGIN}/relay/other`))).toBe(404);
		expect(fetcher).not.toHaveBeenCalled();
	});

	it("answers the page the same when a provider is down", async () => {
		vi.spyOn(console, "warn").mockImplementation(() => {});
		const down = vi.fn<typeof fetch>(async () => Promise.reject(new Error("down")));
		const body = JSON.stringify({ batch: [{}] });
		expect((await handleRelay(post("/relay/e", body), ENV, { fetcher: down }))!.status).toBe(204);
		expect((await handleRelay(post("/relay/e", body), ENV, { fetcher: provider(500) }))!.status).toBe(204);
	});

	it("accepts only a real DSN", () => {
		expect(parseDsn(DSN)).toEqual({ origin: "https://o1.ingest.de.sentry.io", project: "42", key: "abc123" });
		for (const bad of [undefined, "", "http://a@b/1", "https://b/1", "https://a@b/x"]) expect(parseDsn(bad)).toBeNull();
	});
});

describe("scrub", () => {
	it("removes addresses, tokens, keys, queries and secret paths", () => {
		const text = "for a.b+c@mail.example at https://x.test/s/AbCdEfGh1234?sig=1 Bearer abc.def eyJhbGci.eyJzdWIi.sig sk_live_1234567890";
		const out = scrubText(text);
		for (const secret of ["mail.example", "AbCdEfGh1234", "sig=1", "abc.def", "eyJ", "1234567890"]) expect(out).not.toContain(secret);
	});

	it("keeps the error and drops the person", () => {
		const event = scrubEvent({
			user: { id: "u" },
			extra: { arguments: ["private"] },
			breadcrumbs: [{}],
			request: { url: "https://x.test/s/AbCdEfGh1234?q=1", method: "GET", headers: { cookie: "c" }, data: "private" },
			exception: { values: [{ value: "no user a@b.example" }] },
		} as Parameters<typeof scrubEvent>[0]);
		expect(event).toEqual({ request: { url: "https://x.test/s/[token]", method: "GET" }, exception: { values: [{ value: "no user [email]" }] } });
	});
});

describe("email", () => {
	const env = { RESEND_API_KEY: "re_test", EMAIL_FROM: "EleenAI <hello@eleenai.xyz>" };
	const email = { to: "a@b.example", subject: "Hi\r\nBcc: x@y.example", text: "Body", idempotencyKey: "k/1" };
	const wait = async () => {};

	it("does nothing until configured", async () => {
		const fetcher = provider();
		expect(await sendEmail({}, email, fetcher)).toBe("off");
		expect(await sendEmail({ RESEND_API_KEY: "re_test" }, email, fetcher)).toBe("off");
		expect(fetcher).not.toHaveBeenCalled();
	});

	it("sends once with an idempotency key and a one-line subject", async () => {
		const fetcher = provider();
		expect(await sendEmail(env, email, fetcher, wait)).toBe("sent");
		const init = fetcher.mock.calls[0]![1]!;
		expect(new Headers(init.headers).get("idempotency-key")).toBe("k/1");
		expect(JSON.parse(init.body as string)).toEqual({ from: env.EMAIL_FROM, to: ["a@b.example"], subject: "Hi Bcc: x@y.example", text: "Body" });
	});

	it("retries a busy provider with the same key, not a refusal", async () => {
		const log = vi.spyOn(console, "error").mockImplementation(() => {});
		const busy = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response("", { status: 429 })).mockResolvedValueOnce(new Response("{}"));
		expect(await sendEmail(env, email, busy, wait)).toBe("sent");
		expect(busy).toHaveBeenCalledTimes(2);
		const refused = provider(422);
		expect(await sendEmail(env, email, refused, wait)).toBe("failed");
		expect(refused).toHaveBeenCalledTimes(1);
		expect(JSON.stringify(log.mock.calls)).not.toContain("b.example");
	});
});
