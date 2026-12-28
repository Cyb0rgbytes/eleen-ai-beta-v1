/** The code checker's rules (src/shared/check.ts, src/harness): what is checked, what counts as a verdict, and when a correction wins. */
import { describe, expect, it } from "vitest";
import { isBetter, needsFix, standing, type Standing } from "../src/harness/decide";
import { parseVerdict } from "../src/harness/judge";
import { judgeFor } from "../src/harness/model";
import { outline, parseTests } from "../src/harness/tester";
import { checkTarget, codeBlocks } from "../src/shared/check";

const body = (n: number) => Array.from({ length: n }, (_, i) => `const a${i} = ${i};`).join("\n");

describe("checkTarget", () => {
	it("takes the longest block, and says how to run it", () => {
		const answer = `Install:\n\`\`\`bash\n${body(20)}\n\`\`\`\n\`\`\`ts src/a.ts\n${body(9)}\n\`\`\`\n\`\`\`python\n${body(12)}\n\`\`\``;
		expect(checkTarget(answer)).toMatchObject({ extension: null, cut: false });
		expect(checkTarget(answer.replace("python", "json"))).toMatchObject({ extension: "ts", source: body(9) });
	});
	it("leaves short code and prose alone", () => {
		expect(checkTarget("Just words.")).toBeNull();
		expect(checkTarget(`\`\`\`js\n${body(7)}\n\`\`\``)).toBeNull();
		expect(checkTarget(`\`\`\`\n${body(30)}\n\`\`\``)).toBeNull();
		expect(checkTarget(`\`\`\`constructor\n${body(9)}\n\`\`\``)?.extension).toBeNull();
	});
	it("notices code that was cut off, and fences inside longer fences", () => {
		expect(checkTarget(`\`\`\`js\n${body(9)}`)?.cut).toBe(true);
		expect(codeBlocks("````md\n```js\nx\n```\n````\nafter")).toEqual([{ lang: "md", source: "```js\nx\n```", cut: false }]);
	});
});

describe("the tester", () => {
	it("sees names and signatures, not how they work", () => {
		const seen = outline(`export function add(a: number, b: number): number {\n  return a + b;\n}\nconst LIMIT = 42;\nconst twice = (n: number) => n * 2;\nclass Box {\n  put(item: string): void {\n    if (this.full) {\n    }\n  }\n}`);
		expect(seen).toContain("export function add(a: number, b: number): number { ... }");
		expect(seen).toContain("const twice = (n: number) => ...");
		expect(seen).toContain("put(item: string): void { ... }");
		expect(seen).not.toMatch(/42|a \+ b|\* 2|this\.full/);
	});
	it("takes at most six well-formed tests", () => {
		const tests = Array.from({ length: 9 }, (_, i) => ({ name: `t${i}`, code: "assert(true);" }));
		expect(parseTests(`Sure!\n${JSON.stringify({ tests: [{ name: 1 }, ...tests] })}`)).toHaveLength(6);
		expect(parseTests("no json")).toEqual([]);
	});
});

describe("a verdict", () => {
	const good = { correctness: 5, completeness: 5, security: 4, clarity: 4, issues: [{ severity: "minor", text: "a" }, { severity: "serious", text: "b" }], wrongTests: [2, 9, "x"] };
	it("is read strictly", () => {
		expect(parseVerdict(JSON.stringify(good), 3)).toMatchObject({ score: 18, setAside: [1], issues: [{ text: "b" }, { text: "a" }] });
		expect(parseVerdict(JSON.stringify({ ...good, correctness: 11 }), 3)).toBeNull();
		expect(parseVerdict(JSON.stringify({ ...good, correctness: "5" }), 3)).toBeNull();
		expect(parseVerdict(JSON.stringify({ ...good, issues: [{ severity: "huge", text: "a" }] }), 3)).toBeNull();
		expect(parseVerdict("Looks great, 10/10!", 3)).toBeNull();
	});
	it("never comes from the model that wrote the answer", () => {
		for (const author of ["@cf/openai/gpt-oss-120b", "smart", "@cf/google/gemma-4-26b-a4b-it", "unknown"]) {
			expect(judgeFor(author).id).not.toBe(author);
		}
		expect(judgeFor("smart").id).not.toBe("@cf/openai/gpt-oss-120b");
	});
});

describe("keeping or replacing", () => {
	const at = (passed: number | null, score: number, serious: number): Standing => ({ passed, score, serious, counted: 5, setAside: [] });
	it.each([
		["more tests pass", at(3, 12, 1), at(5, 12, 0), true],
		["more tests pass but a new serious issue", at(3, 12, 0), at(5, 12, 1), false],
		["a test that passed now fails", at(5, 10, 1), at(4, 20, 0), false],
		["same tests, a serious issue gone", at(5, 12, 1), at(5, 16, 0), true],
		["same tests, only a nicer score", at(5, 12, 0), at(5, 20, 0), false],
		["could be tested, now cannot", at(2, 12, 1), at(null, 20, 0), false],
		["never ran: serious issues gone", at(null, 12, 1), at(null, 16, 0), true],
		["never ran: only a nicer score", at(null, 12, 0), at(null, 20, 0), false],
	])("%s", (_name, before, after, expected) => expect(isBetter(before, after)).toBe(expected));

	it("does not count tests the judge set aside", () => {
		const verdict = { correctness: 5, score: 20, issues: [], setAside: [0] };
		const now = standing(verdict, [{ ok: false }, { ok: true }], [0]);
		expect(now).toMatchObject({ passed: 1, counted: 1 });
		expect(needsFix(now, 5, false)).toBe(false);
		expect(needsFix(standing(verdict, [{ ok: false }, { ok: true }], []), 5, false)).toBe(true);
	});
});
