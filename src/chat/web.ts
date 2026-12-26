/**
 * The web part of a chat turn (2026-12): a search when the user pressed
 * Search or the utility model judges the message needs current facts, and
 * the pages the message links to. Both run at once, count once against the
 * `search` rate limit, and become untrusted context (src/ai/search.ts,
 * src/ai/browse.ts). Nothing here can fail the turn: the reply is made
 * without web results instead, and meta.search says why.
 */
import type { Env } from "../types";
import type { SearchMeta, WebSource } from "../shared/stream";
import { GEMINI_TEXT_MODEL } from "../ai/gemini";
import { extractUrls, pagesContext, readPage } from "../ai/browse";
import { MAX_QUERY_CHARS, MAX_SOURCES, SearchUnavailable, groundedSearch, needsSearch, searchContext, type WebContext } from "../ai/search";
import { checkRateLimit } from "../lib/ratelimit";
import { SILENT, type ActivityReporter } from "./activity";
import { logUsage } from "../db/usage-logs";

export interface WebTurn {
	/** System-role messages for just before the newest user turn. */
	messages: { role: "system"; content: string }[];
	harden: boolean;
	matched: string[];
	meta: SearchMeta;
}

export interface WebTurnInput {
	env: Env;
	ctx: ExecutionContext;
	request: Request;
	userId: string;
	/** The newest user message, as written. */
	text: string;
	/** The user pressed Search. */
	forced: boolean;
	/** The utility model may decide to search. Off for artifact and file turns. */
	auto: boolean;
	nonce: string;
	/** Live activity: a step for the search and one for the pages. */
	report?: ActivityReporter;
}

/** Null when the turn needs nothing from the web. */
export async function webForTurn(input: WebTurnInput): Promise<WebTurn | null> {
	const { env, ctx, request, userId, text, nonce, report = SILENT } = input;
	const urls = extractUrls(text);
	const query = input.forced
		? text.trim().replace(/\s+/g, " ").slice(0, MAX_QUERY_CHARS)
		: input.auto
			? await needsSearch(env, text, nonce)
			: null;
	if (!query && !urls.length) return null;

	const limit = await checkRateLimit(request, env, ctx, "search", userId);
	if (!limit.allowed) {
		return { messages: [], harden: false, matched: [], meta: { status: "limited", ...(query ? { query } : {}) } };
	}

	const searching = query ? report.start("search", query) : null;
	const reading = urls.length ? report.start("read", String(urls.length)) : null;
	const [search, pages] = await Promise.all([
		query
			? groundedSearch(env, query)
					.catch((error: unknown) => {
						console.warn("Web search failed:", error instanceof SearchUnavailable ? error.message : "unknown");
						return null;
					})
					.then((result) => {
						searching?.end(result ? "done" : "failed");
						return result;
					})
			: Promise.resolve(null),
		Promise.all(urls.map((url) => readPage(url))).then((read) => {
			reading?.end(read.some((page) => page.text !== null) ? "done" : "failed");
			return read;
		}),
	]);

	if (query) {
		ctx.waitUntil(
			logUsage(env.DB, {
				id: `search:${crypto.randomUUID()}`,
				userId,
				kind: "utility",
				model: `${GEMINI_TEXT_MODEL}:search`,
				units: 1,
				costMicros: 0,
				credits: 0,
			}).catch(() => {}),
		);
	}

	const parts: WebContext[] = [];
	if (search) parts.push(searchContext(search, query!, nonce));
	if (pages.length) parts.push(pagesContext(pages, nonce));

	const read = pages.filter((p) => p.text !== null);
	if (!search && !read.length) {
		return {
			messages: parts.flatMap((p) => (p.message ? [p.message] : [])),
			harden: false,
			matched: [],
			meta: { status: "failed", ...(query ? { query } : {}) },
		};
	}

	const sources: WebSource[] = [];
	const seen = new Set<string>();
	for (const source of [...read.map((p) => p.source), ...(search?.sources ?? [])]) {
		if (seen.has(source.url)) continue;
		seen.add(source.url);
		sources.push(source);
	}
	const withheld = parts.some((p) => p.withheld);
	return {
		messages: parts.flatMap((p) => (p.message ? [p.message] : [])),
		harden: parts.some((p) => p.harden),
		matched: parts.flatMap((p) => p.matched),
		meta: {
			status: "used",
			...(query ? { query } : {}),
			...(withheld ? {} : { sources: sources.slice(0, MAX_SOURCES) }),
		},
	};
}
