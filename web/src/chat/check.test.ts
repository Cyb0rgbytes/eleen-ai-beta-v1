/** The page's side of the code checker (check.ts), with the server and the sandbox stood in for. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { testProgram, parseResult } from "../../../src/shared/check-program";

const { request, runCode } = vi.hoisted(() => ({ request: vi.fn(), runCode: vi.fn() }));
vi.mock("../api/client", () => ({ request }));
vi.mock("./run", async (original) => ({ ...(await original<typeof import("./run")>()), runCode }));
import { checkReply, requestText, runTests, usableTests } from "./check";
import { compile } from "./run";
import { CHECK_STRINGS } from "../i18n/check";

const SOURCE = "function add(a, b) {\n  // 1\n  // 2\n  // 3\n  // 4\n  // 5\n  return a + b;\n}";
const ANSWER = `Here:\n\`\`\`js\n${SOURCE}\n\`\`\``;
const FIXED = ANSWER.replace("// 1", "// fixed");
const TARGET = { source: SOURCE, extension: "js" as const, cut: false };
const TESTS = [{ name: "adds <b>", code: "equal(add(1, 2), 3);" }];

/** Runs the program for real, in place of the sandbox. */
const here = async (program: string, onLog: (log: { level: string; text: string; cut: boolean }) => void) => {
	const lines: string[] = [];
	const fake = { log: (text: string) => lines.push(text), warn: () => {}, error: () => {} };
	try {
		await new Function("console", "require", "module", "exports", `return (async () => {${program}\n})()`)(fake, () => {}, {}, {});
	} catch (error) {
		for (const text of lines) onLog({ level: "log", text, cut: false });
		return { status: "failed", ms: 1, name: "Error", message: (error as Error).message };
	}
	for (const text of lines) onLog({ level: "log", text, cut: false });
	return { status: "done", ms: 1 };
};
const reply = (body: unknown) => ({ json: async () => body });

let root: HTMLElement;
beforeEach(() => {
	runCode.mockImplementation(here);
	root = document.createElement("div");
	root.innerHTML = '<div class="message-body"><p>x</p><div class="message-actions"></div></div>';
	document.body.append(root);
});
afterEach(() => {
	vi.resetAllMocks();
	root.remove();
});

const check = (replace = vi.fn(() => true), signal = new AbortController().signal) =>
	checkReply({ root, answer: ANSWER, model: "m", turns: [{ role: "user", content: "add two numbers" }], signal, replace }).then(() => replace);
const said = () => root.querySelector(".code-check-status")?.textContent;

describe("the test program", () => {
	const run = (source: string, tests: { name: string; code: string }[]) => runTests({ ...TARGET, source }, tests, new AbortController().signal);
	const t = (code: string) => ({ name: "t", code });

	it("reports each test, whatever the code prints or names its own things", async () => {
		const source = "const equal = 1, assert = 2, tests = 3;\nconsole.log('hi', { a: 1 });\nexport const twice = (n) => n * 2;";
		const results = await run(source, [
			t("equal(twice(2), 4);"),
			t("equal(twice(2), 5);"),
			t("equal(printed(), 'hi {\"a\":1}');"),
			t("equal([1, { a: new Set([1]) }], [1, { a: new Set([1]) }]);"),
			t("await throws(() => missing());"),
			t("near(0.1 + 0.2, 0.3); assert(1 === 1, 'x');"),
		]);
		expect(results!.map((r) => r.ok)).toEqual([true, false, true, true, true, true]);
		expect(results![1]!.error).toBe("expected 5, got 4");
	});
	it("takes the ways models write tests: a helper's result asserted, the error kept", async () => {
		const source = "function half(n) { if (n % 2) throw new RangeError('odd'); return n / 2; }";
		const results = await run(source, [
			t("assert(equal(half(4), 2), 'halves'); assert(near(half(2), 1)); assert(assert(true));"),
			t("const error = await throws(() => half(3)); assert(error instanceof RangeError); equal(error.message, 'odd');"),
			t("assert(equal(half(4), 3));"),
			t("const error = await throws(() => half(4)); assert(error);"),
		]);
		expect(results!.map((r) => r.ok)).toEqual([true, true, false, false]);
	});
	it("fails every test when the code does not compile or falls over first", async () => {
		expect((await run("const = 1;", [t("assert(true);")]))![0]!.error).toContain("does not compile");
		expect((await run("throw new Error('early');", [t("assert(true);")]))![0]!.error).toContain("early");
	});
	it("says nothing of code the sandbox cannot run", async () => {
		runCode.mockResolvedValue({ status: "failed", ms: 1, name: "Error", message: "x", missing: "express" });
		expect(await run("x", [t("assert(true);")])).toBeNull();
		runCode.mockResolvedValue({ status: "failed", ms: 1, message: "document is not defined" });
		expect(await run("x", [t("assert(true);")])).toBeNull();
	});
	it("does not take a line the code printed for a result", () => {
		expect(parseResult('{"i":0,"ok":true}', "r1:")).toBeNull();
		expect(parseResult('r1:{"i":0,"ok":true}', "r1:")).toEqual({ index: 0, result: { ok: true } });
		expect(() => compile(testProgram(SOURCE, TESTS, "r1:"), "ts")).not.toThrow();
	});
	it("drops a test that does not parse", () => {
		expect(usableTests([t("equal(1, 1);"), t("equal(1,"), t("await throws(() => x);")])).toHaveLength(2);
	});
});

describe("a check", () => {
	it("marks a good draft as tested", async () => {
		request.mockResolvedValueOnce(reply({ id: "c", tests: TESTS })).mockResolvedValueOnce(reply({ judged: true, issues: [], setAside: [], fix: false }));
		const replace = await check();
		expect(said()).toBe("Tested: 1 of 1 tests passed");
		expect(replace).not.toHaveBeenCalled();
		expect(root.querySelector(".code-check-tests")!.textContent).toContain("adds <b>");
		expect(root.querySelector(".code-check b")).toBeNull();
		expect(root.querySelector(".code-check")!.nextElementSibling!.className).toBe("message-actions");
	});
	it("shows a correction, with the first draft to hand", async () => {
		const issues = [{ severity: "serious", text: "Wrong for 0." }];
		request
			.mockResolvedValueOnce(reply({ id: "c", tests: TESTS }))
			.mockResolvedValueOnce(reply({ judged: true, issues, setAside: [], fix: true }))
			.mockResolvedValueOnce(reply({ revision: FIXED }))
			.mockResolvedValueOnce(reply({ replaced: true, issues: [] }));
		const replace = await check();
		expect(replace).toHaveBeenCalledWith(FIXED);
		expect(said()).toBe("Corrected after checking: 1 of 1 tests pass");
		expect(root.querySelector(".code-check-draft")!.textContent).toBe(ANSWER);
	});
	it("keeps the draft and says what was found when a correction is no better, or fails", async () => {
		const issues = [{ severity: "serious", text: "Wrong for 0." }];
		for (const last of [reply({ replaced: false, issues: [] }), new Error("down")]) {
			request
				.mockReset()
				.mockResolvedValueOnce(reply({ id: "c", tests: [] }))
				.mockResolvedValueOnce(reply({ judged: true, issues, setAside: [], fix: true }))
				.mockResolvedValueOnce(reply({ revision: FIXED }));
			if (last instanceof Error) request.mockRejectedValueOnce(last);
			else request.mockResolvedValueOnce(last);
			const replace = await check();
			expect(replace).not.toHaveBeenCalled();
			expect(said()).toBe("Checking found possible problems");
			expect(root.querySelector(".code-check-issues")!.textContent).toBe("Wrong for 0.");
			root.querySelector(".code-check")!.remove();
		}
	});
	it("never claims a check that did not happen", async () => {
		request.mockRejectedValueOnce(new Error("429"));
		await check();
		expect(said()).toBe("The code was not checked");
	});
	it("goes away when skipped or overtaken", async () => {
		request.mockImplementation((_path: string, { signal }: { signal: AbortSignal }) => new Promise((_, no) => signal.addEventListener("abort", () => no(new Error("aborted")))));
		const skipped = check();
		root.querySelector<HTMLButtonElement>(".code-check-skip")!.click();
		await skipped;
		expect(root.querySelector(".code-check")).toBeNull();
		const next = new AbortController();
		const overtaken = check(vi.fn(() => true), next.signal);
		next.abort();
		await overtaken;
		expect(root.querySelector(".code-check")).toBeNull();
	});
	it("gives a follow-up the turns before it", () => {
		const text = requestText([{ role: "user", content: "Make a counter" }, { role: "assistant", content: "```js\n1\n```" }, { role: "user", content: "add a reset" }]);
		expect(text).toMatch(/Make a counter[\s\S]*```js[\s\S]*The request to answer:\nadd a reset$/);
		expect(requestText([{ role: "user", content: "Make a counter" }])).toBe("Make a counter");
	});
	it("has every string in both languages", () => {
		for (const key of Object.keys(CHECK_STRINGS.en) as (keyof typeof CHECK_STRINGS.en)[]) {
			const names = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();
			expect(names(CHECK_STRINGS.ar[key])).toEqual(names(CHECK_STRINGS.en[key]));
		}
	});
});
