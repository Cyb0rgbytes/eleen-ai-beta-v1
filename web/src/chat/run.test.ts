/** Running a reply's code (run.ts): what is compiled, and what the reader is told. The sandbox itself is tested in e2e/code-run.spec.ts. */
import { afterEach, describe, expect, it } from "vitest";
import { compile, describe as sentence, runCode, toggleRun } from "./run";
import { finishBlock } from "./code-tools";

afterEach(() => document.body.replaceChildren());

function blockOf(source: string, lang: string): HTMLElement {
	const block = document.createElement("div");
	block.className = "code-block";
	const copy = document.createElement("button");
	copy.className = "code-copy";
	const pre = document.createElement("pre");
	const code = document.createElement("code");
	code.dataset.lang = lang;
	code.textContent = source;
	pre.append(code);
	block.append(copy, pre);
	document.body.append(block);
	return block;
}
const frame = () => document.querySelector<HTMLIFrameElement>('iframe[src="/code-frame"]');
const say = (data: unknown, source: unknown = frame()!.contentWindow) =>
	window.dispatchEvent(new MessageEvent("message", { data, source: source as Window }));

describe("compile", () => {
	it("keeps every line where it was", () => {
		const out = compile('import a from "a";\ninterface X {\n  a: 1;\n}\nconst x: X = { a: 1 };\nboom(x);', "ts");
		expect(out.split("\n")[5]).toContain("boom(x)");
		expect(out).not.toContain("interface");
	});
	it("refuses code that does not parse", () => {
		expect(() => compile("const = 1;", "js")).toThrow(/\(1:\d+\)/);
	});
});

describe("the Run button", () => {
	it.each([["js", 1], ["ts", 1], ["tsx", 1], ["python", 0], ["bash", 0], ["html", 0]])("%s: %i", (lang, count) => {
		const block = blockOf("a", lang);
		finishBlock(block);
		expect(block.querySelectorAll(".code-run-button")).toHaveLength(count);
	});
});

describe("a run", () => {
	it("frames a sealed page and listens to that frame only", async () => {
		const logs: string[] = [];
		const run = runCode("1", (log) => logs.push(log.text), new AbortController().signal);
		expect(frame()!.getAttribute("sandbox")).toBe("allow-scripts");
		say({ type: "eleen:run-log", text: "from elsewhere" }, window);
		say({ type: "eleen:run-end", status: "done" }, window);
		say({ type: "eleen:run-log", level: "log", text: "mine" });
		say({ type: "eleen:run-end", status: "done", ms: 3 });
		expect(await run).toMatchObject({ status: "done", ms: 3 });
		expect(logs).toEqual(["mine"]);
		expect(frame()).toBeNull();
	});

	it("shows output as text, stops on a second press, and starts afresh", async () => {
		const block = blockOf("console.log(1)", "js");
		const busy: boolean[] = [];
		const first = toggleRun(block, "js", (on) => busy.push(on));
		say({ type: "eleen:run-log", level: "log", text: "<b>x</b>" });
		await toggleRun(block, "js", () => {});
		await first;
		expect(block.querySelector(".code-run-output")!.textContent).toBe("<b>x</b>");
		expect(block.querySelector("b")).toBeNull();
		expect(block.querySelector<HTMLElement>(".code-run")!.dataset.status).toBe("stopped");
		expect(busy).toEqual([true, false]);

		const second = toggleRun(block, "js", () => {});
		say({ type: "eleen:run-end", status: "done", ms: 1 });
		await second;
		expect(block.querySelectorAll(".code-run")).toHaveLength(1);
	});

	it("says what is missing instead of blaming the code", () => {
		const failed = (message: string, missing?: string) => sentence({ status: "failed", ms: 1, name: "ReferenceError", message, missing, line: 2 }, false);
		expect(failed("x", "express")).toContain("express");
		expect(failed("document is not defined")).toContain("web page");
		expect(failed("process is not defined")).toContain("Node.js");
		expect(failed("foo is not defined")).toContain("line 2");
	});
});
