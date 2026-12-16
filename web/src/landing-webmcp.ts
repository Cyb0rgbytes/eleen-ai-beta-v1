/**
 * WebMCP on the landing page (web/landing.html, served at https://eleenai.xyz/).
 *
 * The chat's own tools live in the app (./webmcp.ts), on app.eleenai.xyz. An
 * agent that lands on the main domain gets these instead: search the site,
 * read the API documentation, and go to the chat or another page.
 */
import { failure, registerTools, searchSiteTool, text, type WebMcpTool } from "./webmcp-core";

/** The chat, as the page's own "Start chatting" link names it (src/lib/hosts.ts APP_ORIGIN). */
function chatUrl(): string {
	return document.querySelector<HTMLAnchorElement>("a.cta[href]")?.href || "https://app.eleenai.xyz/";
}

/** Pages an agent may open from here, by name. */
export const LANDING_PAGES: Record<string, string> = {
	docs: "/docs",
	auth: "/auth.md",
	privacy: "/privacy",
	terms: "/terms",
	cookies: "/cookies",
};

/** Navigate after the tool has returned, so its result is delivered first. */
function goTo(url: string): void {
	setTimeout(() => location.assign(url), 0);
}

export function landingTools(): WebMcpTool[] {
	return [
		searchSiteTool(),
		{
			name: "get_api_docs",
			description:
				"Return EleenAI's HTTP API documentation as Markdown: endpoints, tiers, errors, the MCP server and agent discovery files.",
			inputSchema: { type: "object", properties: {}, additionalProperties: false },
			execute: async () => {
				try {
					const response = await fetch("/docs.md", { headers: { accept: "text/markdown" } });
					if (!response.ok) return failure(`Could not load the documentation (HTTP ${response.status}).`);
					return text(await response.text());
				} catch (error) {
					return failure(error instanceof Error ? error.message : "Could not load the documentation.");
				}
			},
		},
		{
			name: "open_chat",
			description: "Open the EleenAI chat assistant, where a conversation can be started as a guest.",
			inputSchema: { type: "object", properties: {}, additionalProperties: false },
			execute: () => {
				const url = chatUrl();
				goTo(url);
				return text(`Opening the chat at ${url}.`);
			},
		},
		{
			name: "open_page",
			description:
				"Open one of EleenAI's pages: the API docs, the authentication guide for agents, or the privacy, terms or cookie policy.",
			inputSchema: {
				type: "object",
				properties: { page: { type: "string", enum: Object.keys(LANDING_PAGES) } },
				required: ["page"],
				additionalProperties: false,
			},
			execute: (args: { page?: unknown }) => {
				const page = typeof args?.page === "string" ? args.page : "";
				const path = Object.hasOwn(LANDING_PAGES, page) ? LANDING_PAGES[page] : undefined;
				if (!path) return failure(`Unknown page: ${page}`);
				goTo(path);
				return text(`Opening ${path}.`);
			},
		},
	];
}

export function registerLandingWebMcp(): void {
	registerTools(landingTools());
}
