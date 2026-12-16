/**
 * Search for Agents: GET /.well-known/search?q={query}.
 *
 * https://developers.cloudflare.com/ai-search/how-to/search-for-agents/
 *
 * One search over the site's agent-facing documents, so an agent does not
 * have to crawl them. The corpus is small and compiled into the bundle, so
 * the index is built once per isolate and scored in memory: there is no
 * inference and no binding behind it.
 *
 * Results are Markdown. The body starts with a "# Search results for:"
 * heading and the response carries Accept-Query: those two signals tell a
 * search result apart from an ordinary page.
 */
import { absolute } from "./config";
import { SKILLS } from "./skills";
import AUTH_MD from "./content/auth.md";
import HOME_MD from "./content/home.md";
import DOCS_MD from "./content/docs.md";

export const SEARCH_PATH = "/.well-known/search";

/** The endpoint as a URL template. Agents replace {query} with the URL-encoded query. */
export const SEARCH_ENDPOINT = `${absolute(SEARCH_PATH)}?q={query}`;

export const SEARCH_INSTRUCTIONS =
	"Use this search API for keyword or natural-language queries across EleenAI's documentation " +
	"instead of crawling its pages. Results are returned in Markdown.";

export const SEARCH_DOCUMENTATION = absolute("/docs#search");

/**
 * The `agent:` front matter for Markdown responses. It names the same
 * endpoint as the agent:* meta tags in the HTML pages.
 */
export const AGENT_FRONT_MATTER = [
	"---",
	"agent:",
	`  instructions: ${JSON.stringify(SEARCH_INSTRUCTIONS)}`,
	`  endpoint: ${JSON.stringify(SEARCH_ENDPOINT)}`,
	'  method: "GET"',
	`  documentation: ${JSON.stringify(SEARCH_DOCUMENTATION)}`,
	"---",
	"",
	"",
].join("\n");

/**
 * Body media types accepted by the QUERY method: a structured-field list of
 * tokens, as the HTTP QUERY method draft defines Accept-Query.
 */
export const ACCEPT_QUERY = "text/plain, application/json";

/** Longer queries are cut to this many characters. */
export const MAX_QUERY_LENGTH = 200;

const DEFAULT_LIMIT = 10;
const SNIPPET_LENGTH = 240;

interface Section {
	title: string;
	url: string;
	/** Lowercased title and text, searched against. */
	titleLc: string;
	textLc: string;
	/** Original text, for snippets. */
	text: string;
}

export interface SearchHit {
	title: string;
	url: string;
	score: number;
	snippet: string;
}

/** The documents searched, by the stable URL each is served at. */
const DOCUMENTS: { url: string; content: string }[] = [
	{ url: absolute("/index.md"), content: HOME_MD },
	{ url: absolute("/docs.md"), content: DOCS_MD },
	{ url: absolute("/auth.md"), content: AUTH_MD },
	...SKILLS.map((skill) => ({
		url: absolute(`/.well-known/agent-skills/${skill.name}/SKILL.md`),
		content: skill.content,
	})),
];

const STOPWORDS = new Set(
	(
		"a an and are as at be by can do does for from how i in is it its me my of on or " +
		"the this to what when where which who why with you your"
	).split(" "),
);

/** GitHub-style heading anchor. */
function slug(heading: string): string {
	return heading
		.toLowerCase()
		.replace(/[^\p{L}\p{N}\s-]/gu, "")
		.trim()
		.replace(/\s+/g, "-");
}

function stripFrontMatter(content: string): string {
	return content.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, "");
}

/** Split one document into sections at its #, ## and ### headings. */
function sectionsOf(url: string, content: string): Section[] {
	const sections: Section[] = [];
	let title = "";
	let anchor = "";
	let lines: string[] = [];
	let inFence = false;

	const flush = () => {
		const text = lines.join("\n").trim();
		if (title || text) {
			sections.push({
				title: title || url,
				url: anchor ? `${url}#${anchor}` : url,
				titleLc: title.toLowerCase(),
				textLc: text.toLowerCase(),
				text,
			});
		}
	};

	for (const line of stripFrontMatter(content).split(/\r?\n/)) {
		if (line.startsWith("```")) inFence = !inFence;
		const heading = inFence ? null : /^(#{1,3})\s+(.+?)\s*#*\s*$/.exec(line);
		if (heading) {
			flush();
			title = heading[2];
			// The document's own title links to the document, not to an anchor.
			anchor = heading[1].length === 1 ? "" : slug(title);
			lines = [];
		} else {
			lines.push(line);
		}
	}
	flush();
	return sections;
}

let index: Section[] | null = null;

function getIndex(): Section[] {
	index ??= DOCUMENTS.flatMap((doc) => sectionsOf(doc.url, doc.content));
	return index;
}

function terms(query: string): string[] {
	const words = query.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}._/-]*/gu) ?? [];
	const kept = words.filter((word) => !STOPWORDS.has(word));
	// A query made only of stopwords still searches for them.
	return [...new Set(kept.length ? kept : words)];
}

function countOf(haystack: string, needle: string): number {
	let count = 0;
	for (let at = haystack.indexOf(needle); at !== -1; at = haystack.indexOf(needle, at + needle.length)) {
		count++;
	}
	return count;
}

function snippetOf(section: Section, words: string[]): string {
	const flat = section.text.replace(/\s+/g, " ").trim();
	const lower = flat.toLowerCase();
	const first = Math.min(...words.map((word) => lower.indexOf(word)).filter((at) => at !== -1));
	const start = Number.isFinite(first) ? Math.max(0, first - SNIPPET_LENGTH / 3) : 0;
	const cut = flat.slice(start, start + SNIPPET_LENGTH).trim();
	return (start > 0 ? "…" : "") + cut + (start + SNIPPET_LENGTH < flat.length ? "…" : "");
}

/** Rank the site's sections against a query, best first. */
export function searchSite(query: string, limit = DEFAULT_LIMIT): SearchHit[] {
	const words = terms(query);
	if (!words.length) return [];
	const phrase = query.toLowerCase().replace(/\s+/g, " ").trim();

	const hits: SearchHit[] = [];
	for (const section of getIndex()) {
		let score = 0;
		let matched = 0;
		for (const word of words) {
			const inTitle = countOf(section.titleLc, word);
			const inText = countOf(section.textLc, word);
			if (inTitle || inText) matched++;
			score += inTitle * 3 + Math.min(inText, 10);
		}
		if (!score) continue;
		// Sections that match every term rank above ones that match only some.
		score *= matched / words.length;
		if (words.length > 1 && (section.titleLc + "\n" + section.textLc).includes(phrase)) score += 5;
		hits.push({
			title: section.title,
			url: section.url,
			score: Math.round(score * 100) / 100,
			snippet: snippetOf(section, words),
		});
	}

	return hits.sort((a, b) => b.score - a.score).slice(0, limit);
}

/** The Markdown body for a query and its hits. */
export function renderResults(query: string, hits: SearchHit[]): string {
	const lines = [`# Search results for: ${JSON.stringify(query)}`, ""];
	if (!hits.length) {
		lines.push(
			"No results.",
			"",
			`Try other words, or read the full documentation at ${absolute("/docs.md")}.`,
			"",
		);
		return lines.join("\n");
	}
	hits.forEach((hit, i) => {
		lines.push(`## ${i + 1}. [${hit.title}](${hit.url})`, "", `score: ${hit.score}`, "", `> ${hit.snippet}`, "");
	});
	return lines.join("\n");
}

/** The 400 body when no query was given. */
export function renderUsage(): string {
	return [
		"# Search for Agents",
		"",
		"A query is required.",
		"",
		`- GET \`${SEARCH_ENDPOINT}\``,
		`- QUERY \`${absolute(SEARCH_PATH)}\` with a \`text/plain\` body, or \`application/json\` as \`{"q": "…"}\``,
		"",
	].join("\n");
}

/**
 * Read the query from a request: the q parameter for GET and HEAD, the body
 * for QUERY. Returns "" when none was given.
 */
export async function readQuery(request: Request, url: URL): Promise<string> {
	let query = "";
	if (request.method === "QUERY") {
		const type = (request.headers.get("content-type") ?? "").toLowerCase();
		const raw = (await request.text()).slice(0, 4096);
		if (type.startsWith("application/json")) {
			try {
				const parsed: unknown = JSON.parse(raw);
				const q = (parsed as { q?: unknown } | null)?.q;
				query = typeof q === "string" ? q : "";
			} catch {
				query = "";
			}
		} else {
			query = raw;
		}
	} else {
		query = url.searchParams.get("q") ?? "";
	}
	return query.replace(/\s+/g, " ").trim().slice(0, MAX_QUERY_LENGTH);
}
