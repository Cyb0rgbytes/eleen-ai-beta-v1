/**
 * /relay: the first-party door for product analytics (PostHog) and browser
 * error reports (Sentry). See docs/INTEGRATIONS.md.
 *
 *   GET  /relay/config  what the browser may switch on (public values only)
 *   POST /relay/e       analytics events, forwarded to PostHog
 *   POST /relay/s       Sentry envelopes, forwarded to Sentry
 *
 * The browser talks only to us, so the CSP needs no third-party host and our
 * cookies never leave: each forwarded request is built from scratch. Without
 * POSTHOG_KEY and SENTRY_DSN everything here answers 204 and sends nothing.
 */

export interface RelayEnv {
	/** PostHog project API key (phc_…). Public by design. */
	POSTHOG_KEY?: string;
	/** PostHog ingestion origin. Default: EU cloud. */
	POSTHOG_HOST?: string;
	/** Sentry DSN. Public by design. */
	SENTRY_DSN?: string;
	/** "production" unless set. */
	SENTRY_ENVIRONMENT?: string;
	/** The deployed commit (scripts/deploy.mjs), used as the Sentry release. */
	BUILD_SHA?: string;
}

export interface RelayOptions {
	/** False when this caller is over the limit. */
	allow?: (key: string) => Promise<boolean>;
	waitUntil?: (work: Promise<unknown>) => void;
	fetcher?: typeof fetch;
}

export const RELAY_PREFIX = "/relay/";
const DEFAULT_POSTHOG_HOST = "https://eu.i.posthog.com";
const MAX_EVENTS_BYTES = 64 * 1024;
const MAX_ENVELOPE_BYTES = 200 * 1024;
const MAX_EVENTS = 20;
const TIMEOUT_MS = 5000;

export interface Dsn {
	origin: string;
	project: string;
	key: string;
}

/** Local runs read production's public values from wrangler.jsonc, and must not report to its accounts. */
export const isLocal = (url: string) => /^(localhost|127\.0\.0\.1|\[::1\])$/.test(new URL(url).hostname);

/** The parts of a DSN, or null when it isn't an https Sentry DSN. */
export function parseDsn(dsn: string | undefined): Dsn | null {
	try {
		const url = new URL(dsn ?? "");
		const project = url.pathname.slice(1);
		if (url.protocol !== "https:" || !url.username || !/^\d+$/.test(project)) return null;
		return { origin: url.origin, project, key: url.username };
	} catch {
		return null;
	}
}

const empty = (status: number) => new Response(null, { status, headers: { "cache-control": "no-store" } });

/** The body, or null once it passes `max` bytes (whatever Content-Length says). */
async function readCapped(request: Request, max: number): Promise<Uint8Array<ArrayBuffer> | null> {
	if (Number(request.headers.get("content-length") ?? 0) > max || !request.body) return null;
	const reader = request.body.getReader();
	const chunks: Uint8Array[] = [];
	let size = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		size += value.byteLength;
		if (size > max) {
			await reader.cancel();
			return null;
		}
		chunks.push(value);
	}
	const out = new Uint8Array(size);
	let at = 0;
	for (const chunk of chunks) {
		out.set(chunk, at);
		at += chunk.byteLength;
	}
	return out;
}

/** Events as PostHog's own SDK posts them, for our project only. */
function eventsRequest(body: Uint8Array, request: Request, env: RelayEnv): Request | null {
	let batch: unknown;
	try {
		batch = (JSON.parse(new TextDecoder().decode(body)) as { batch?: unknown }).batch;
	} catch {
		return null;
	}
	if (!Array.isArray(batch) || batch.length === 0 || batch.length > MAX_EVENTS) return null;
	const headers = new Headers({ "content-type": "application/json" });
	// Cookieless mode counts visitors by a daily hash of address and browser,
	// made by PostHog, which then drops the address.
	const ip = request.headers.get("cf-connecting-ip");
	if (ip) headers.set("x-forwarded-for", ip);
	const agent = request.headers.get("user-agent");
	if (agent) headers.set("user-agent", agent);
	return new Request(`${new URL(env.POSTHOG_HOST || DEFAULT_POSTHOG_HOST).origin}/e/`, {
		method: "POST",
		headers,
		body: JSON.stringify({ api_key: env.POSTHOG_KEY, batch, sent_at: new Date().toISOString() }),
	});
}

/** An envelope for our own Sentry project. The visitor's address is not passed on. */
function envelopeRequest(body: Uint8Array<ArrayBuffer>, dsn: Dsn): Request | null {
	const end = body.indexOf(10);
	try {
		const header = JSON.parse(new TextDecoder().decode(end === -1 ? body : body.subarray(0, end))) as { dsn?: string };
		const target = parseDsn(header.dsn);
		if (!target || target.origin !== dsn.origin || target.project !== dsn.project) return null;
	} catch {
		return null;
	}
	return new Request(`${dsn.origin}/api/${dsn.project}/envelope/?sentry_version=7&sentry_key=${dsn.key}`, {
		method: "POST",
		headers: { "content-type": "application/x-sentry-envelope" },
		body,
	});
}

/** Answers /relay/*, or null for any other path. */
export async function handleRelay(request: Request, env: RelayEnv, options: RelayOptions = {}): Promise<Response | null> {
	const url = new URL(request.url);
	if (!url.pathname.startsWith(RELAY_PREFIX)) return null;
	if (isLocal(request.url)) env = {};
	const dsn = parseDsn(env.SENTRY_DSN);

	if (url.pathname === "/relay/config") {
		if (request.method !== "GET") return empty(405);
		return Response.json(
			{
				events: Boolean(env.POSTHOG_KEY),
				errors: dsn ? { dsn: env.SENTRY_DSN, environment: env.SENTRY_ENVIRONMENT || "production", release: env.BUILD_SHA } : null,
			},
			{ headers: { "cache-control": "private, max-age=300" } },
		);
	}

	const kind = url.pathname === "/relay/e" ? "e" : url.pathname === "/relay/s" ? "s" : null;
	if (!kind) return empty(404);
	if (request.method !== "POST") return empty(405);
	// Browsers always send Origin on a POST; anything else isn't our page.
	if (request.headers.get("origin") !== url.origin) return empty(403);
	if (kind === "e" ? !env.POSTHOG_KEY : !dsn) return empty(204);
	const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
	if (options.allow && !(await options.allow(`relay:${ip}`))) return empty(429);

	const body = await readCapped(request, kind === "e" ? MAX_EVENTS_BYTES : MAX_ENVELOPE_BYTES);
	if (!body) return empty(413);
	const outgoing = kind === "e" ? eventsRequest(body, request, env) : envelopeRequest(body, dsn as Dsn);
	if (!outgoing) return empty(400);

	// The visitor never waits on, or sees, a provider's bad day.
	const work = (options.fetcher ?? fetch)(outgoing, { signal: AbortSignal.timeout(TIMEOUT_MS) }).then(
		(response) => {
			if (!response.ok) console.warn("Relay refused", { kind, status: response.status });
			return response.body?.cancel();
		},
		() => console.warn("Relay failed", { kind }),
	);
	if (options.waitUntil) options.waitUntil(work);
	else await work;
	return empty(204);
}
