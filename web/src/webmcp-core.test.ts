import { afterEach, describe, expect, it, vi } from "vitest";
import { registerTools, searchSiteTool, type WebMcpTool } from "./webmcp-core";
import { landingTools } from "./landing-webmcp";

const tool = (name: string): WebMcpTool => ({
	name,
	description: name,
	inputSchema: { type: "object", properties: {} },
	execute: () => ({ content: [{ type: "text", text: name }] }),
});

function setContext(target: object, value: unknown): void {
	Object.defineProperty(target, "modelContext", { value, configurable: true, writable: true });
}

afterEach(() => {
	delete (document as { modelContext?: unknown }).modelContext;
	delete (navigator as { modelContext?: unknown }).modelContext;
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe("registerTools", () => {
	it("calls document.modelContext.registerTool once per tool, with an abort signal", async () => {
		const registerTool = vi.fn(() => Promise.resolve());
		setContext(document, { registerTool });

		const controller = registerTools([tool("a"), tool("b")]);

		expect(controller).toBeInstanceOf(AbortController);
		expect(registerTool).toHaveBeenCalledTimes(2);
		expect(registerTool.mock.calls.map((call) => (call as unknown as [WebMcpTool])[0].name)).toEqual(["a", "b"]);
		const options = (registerTool.mock.calls[0] as unknown as [WebMcpTool, { signal: AbortSignal }])[1];
		expect(options.signal).toBe(controller?.signal);
	});

	it("keeps registering after one tool is refused", async () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		const registerTool = vi
			.fn()
			.mockImplementationOnce(() => {
				throw new Error("duplicate");
			})
			.mockImplementationOnce(() => Promise.reject(new Error("bad schema")))
			.mockImplementation(() => Promise.resolve());
		setContext(document, { registerTool });

		registerTools([tool("a"), tool("b"), tool("c")]);
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(registerTool).toHaveBeenCalledTimes(3);
		expect(warn).toHaveBeenCalledTimes(2);
	});

	it("falls back to navigator.modelContext", () => {
		const registerTool = vi.fn(() => Promise.resolve());
		setContext(navigator, { registerTool });
		registerTools([tool("a")]);
		expect(registerTool).toHaveBeenCalledTimes(1);
	});

	it("falls back to the legacy provideContext", () => {
		const provideContext = vi.fn();
		setContext(document, { provideContext });
		const tools = [tool("a"), tool("b")];
		expect(registerTools(tools)).not.toBeNull();
		expect(provideContext).toHaveBeenCalledWith({ tools });
	});

	it("is a no-op without a model context", () => {
		expect(registerTools([tool("a")])).toBeNull();
	});
});

describe("search_site", () => {
	it("fetches the search endpoint with the encoded query and returns its markdown", async () => {
		const fetchMock = vi.fn(async () => new Response('# Search results for: "a b"\n', { status: 200 }));
		vi.stubGlobal("fetch", fetchMock);

		const result = await searchSiteTool().execute({ query: "  a b&c " });

		expect(fetchMock).toHaveBeenCalledTimes(1);
		expect((fetchMock.mock.calls[0] as unknown as [string])[0]).toBe("/.well-known/search?q=a%20b%26c");
		expect(result.isError).toBeUndefined();
		expect(result.content[0]?.text).toContain("# Search results for:");
	});

	it("refuses an empty query without fetching", async () => {
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);
		const result = await searchSiteTool().execute({ query: "  " });
		expect(result.isError).toBe(true);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("reports an HTTP failure as a tool error", async () => {
		vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 503 })));
		const result = await searchSiteTool().execute({ query: "mcp" });
		expect(result.isError).toBe(true);
		expect(result.content[0]?.text).toContain("503");
	});
});

describe("landing tools", () => {
	it("are named, described and schema'd", () => {
		const tools = landingTools();
		expect(tools.map((t) => t.name)).toEqual(["search_site", "get_api_docs", "open_chat", "open_page"]);
		for (const t of tools) {
			expect(t.description.length).toBeGreaterThan(20);
			expect(t.inputSchema.type).toBe("object");
		}
	});

	it("open_page refuses a page it does not know, including inherited keys", async () => {
		const openPage = landingTools().find((t) => t.name === "open_page")!;
		expect((await openPage.execute({ page: "admin" })).isError).toBe(true);
		expect((await openPage.execute({ page: "constructor" })).isError).toBe(true);
	});
});
