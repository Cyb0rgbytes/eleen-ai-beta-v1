import { describe, expect, it } from "vitest";
import { createThinking, webSources } from "./render";

describe("webSources", () => {
	it("lists each source as a numbered chip opening in a new tab", () => {
		const root = webSources({
			status: "used",
			query: "q",
			sources: [
				{ title: "Node.js", url: "https://www.nodejs.org/en" },
				{ title: "Bad", url: "javascript:alert(1)" },
				{ title: "Blog", url: "https://blog.example/post" },
			],
		})!;
		expect(root.querySelector(".web-sources-label")?.textContent).toBe("Searched the web");
		const links = [...root.querySelectorAll<HTMLAnchorElement>("a.web-source")];
		expect(links.map((a) => a.href)).toEqual(["https://www.nodejs.org/en", "https://blog.example/post"]);
		expect(links[0]!.textContent).toBe("1nodejs.org");
		expect(links[0]!.title).toBe("Node.js");
		expect(links.every((a) => a.target === "_blank" && a.rel === "noopener noreferrer")).toBe(true);
	});

	it("says when the search was not made", () => {
		expect(webSources({ status: "limited" })!.textContent).toContain("limit reached");
		expect(webSources({ status: "failed" })!.textContent).toContain("didn't work");
	});
});

describe("createThinking", () => {
	it("names the web search while one runs", () => {
		expect(createThinking({ searching: true }).querySelector(".thinking-label")?.textContent).toBe("Searching the web…");
		expect(createThinking().querySelector(".thinking-label")).toBeNull();
	});
});
