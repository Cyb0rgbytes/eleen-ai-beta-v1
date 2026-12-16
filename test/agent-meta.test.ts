/**
 * Every HTML page advertises Search for Agents and the ARD catalog in its
 * <head>. The values are mirrored from src/agent/search.ts, which cannot be
 * imported here (it pulls in Markdown through the Worker's module rules).
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const PAGES = ["index", "landing", "studio", "privacy", "terms", "cookies"];

const EXPECTED: Record<string, string> = {
	"agent:endpoint": "https://eleenai.xyz/.well-known/search?q={query}",
	"agent:method": "GET",
	"agent:documentation": "https://eleenai.xyz/docs#search",
	"agent:instructions":
		"Use this search API for keyword or natural-language queries across EleenAI's documentation " +
		"instead of crawling its pages. Results are returned in Markdown.",
};

describe("agent meta tags", () => {
	const search = readFileSync(new URL("../src/agent/search.ts", import.meta.url), "utf8");

	it("mirror the constants in src/agent/search.ts", () => {
		expect(search).toContain('"Use this search API for keyword or natural-language queries across EleenAI\'s documentation " +');
		expect(search).toContain('"instead of crawling its pages. Results are returned in Markdown."');
		expect(search).toContain('absolute("/docs#search")');
		expect(search).toContain('`${absolute(SEARCH_PATH)}?q={query}`');
	});

	for (const page of PAGES) {
		it(`are in the head of web/${page}.html`, () => {
			const html = readFileSync(new URL(`../web/${page}.html`, import.meta.url), "utf8");
			const head = html.slice(0, html.indexOf("</head>"));
			for (const [name, content] of Object.entries(EXPECTED)) {
				expect(head).toContain(`<meta name="${name}" content="${content}">`);
			}
			expect(head).toContain('<link rel="ai-catalog" href="/.well-known/ai-catalog.json">');
		});
	}
});
