/**
 * WebMCP registration, shared by the app (./webmcp.ts) and the landing page
 * (./landing.ts).
 *
 * https://webmachinelearning.github.io/webmcp/
 *
 * The current API is document.modelContext.registerTool(tool, { signal }),
 * one call per tool, each returning a Promise; aborting the signal
 * unregisters the tool. Earlier Chrome builds exposed navigator.modelContext,
 * and earlier still a single provideContext({ tools }) call; both are kept as
 * fallbacks. Where none exists this is a silent no-op.
 */

export interface ToolResult {
	content: { type: "text"; text: string }[];
	isError?: boolean;
}

export interface WebMcpTool {
	name: string;
	description: string;
	inputSchema: Record<string, unknown>;
	// Arguments arrive as untrusted JSON; each tool validates its own. Method
	// syntax, so a tool may declare the argument shape it expects.
	execute(args: Record<string, unknown>): ToolResult | Promise<ToolResult>;
}

interface ModelContext {
	registerTool?: (tool: WebMcpTool, options?: { signal?: AbortSignal }) => Promise<unknown> | unknown;
	provideContext?: (context: { tools: WebMcpTool[] }) => void;
}

export const text = (value: string): ToolResult => ({ content: [{ type: "text", text: value }] });
export const failure = (message: string): ToolResult => ({ content: [{ type: "text", text: message }], isError: true });

function modelContext(): ModelContext | undefined {
	return (
		(document as Document & { modelContext?: ModelContext }).modelContext ??
		(navigator as Navigator & { modelContext?: ModelContext }).modelContext
	);
}

/**
 * Register tools with the browser's model context. Returns the controller
 * whose abort() unregisters them, or null when the page has no WebMCP API.
 */
export function registerTools(tools: WebMcpTool[]): AbortController | null {
	const ctx = modelContext();
	if (!ctx) return null;

	if (typeof ctx.registerTool === "function") {
		const controller = new AbortController();
		for (const tool of tools) {
			// One tool failing (a duplicate name, a schema the browser rejects)
			// must not stop the rest from registering.
			try {
				void Promise.resolve(ctx.registerTool.call(ctx, tool, { signal: controller.signal })).catch((error) =>
					console.warn(`WebMCP: ${tool.name} was not registered:`, error),
				);
			} catch (error) {
				console.warn(`WebMCP: ${tool.name} was not registered:`, error);
			}
		}
		return controller;
	}

	if (typeof ctx.provideContext === "function") {
		try {
			ctx.provideContext.call(ctx, { tools });
		} catch (error) {
			console.warn("WebMCP registration failed:", error);
		}
		return new AbortController();
	}

	return null;
}

const MAX_QUERY = 200;

/** search_site: the site-wide search endpoint (src/agent/search.ts), as a tool. */
export function searchSiteTool(): WebMcpTool {
	return {
		name: "search_site",
		description:
			"Search EleenAI's documentation, authentication guide and agent skills. Returns ranked results in Markdown, each linking to its source section.",
		inputSchema: {
			type: "object",
			properties: {
				query: { type: "string", description: "Keywords or a natural-language question." },
			},
			required: ["query"],
			additionalProperties: false,
		},
		execute: async (args: { query?: unknown }) => {
			const query = typeof args?.query === "string" ? args.query.trim().slice(0, MAX_QUERY) : "";
			if (!query) return failure("query is required.");
			try {
				const response = await fetch(`/.well-known/search?q=${encodeURIComponent(query)}`, {
					headers: { accept: "text/markdown" },
				});
				if (!response.ok) return failure(`Search failed (HTTP ${response.status}).`);
				return text(await response.text());
			} catch (error) {
				return failure(error instanceof Error ? error.message : "Search failed.");
			}
		},
	};
}
