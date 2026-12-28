/**
 * The program that tests a reply's code in the sandbox: the code itself, then
 * each test as a function beside it, so a test can name what the code
 * declares whether or not it is exported.
 *
 * What the code prints is kept for printed() and shown to nobody. Each result
 * goes out as one line behind a marker made up for the run.
 */
import type { CheckTest, TestResult } from "./check";

/**
 * On one line, before the code: `__` keeps clear of the code's own names. The
 * helpers return something, since models write `assert(equal(a, b))` and
 * `const error = await throws(...)`, which would fail on code that is right.
 */
const PRELUDE = `const __out = console.log.bind(console), __said = []; for (const __k of Object.keys(console)) console[__k] = (...a) => { if (__said.length < 5000) __said[__said.length] = a.map((v) => typeof v === "string" ? v : v && typeof v === "object" ? JSON.stringify(v) : String(v)).join(" "); };
const __same = (a, b) => { if (Object.is(a, b) || a === b) return true; if (!a || !b || typeof a !== "object" || typeof b !== "object") return false; if (a instanceof Date && b instanceof Date) return +a === +b; if (Array.isArray(a) !== Array.isArray(b)) return false; if (a instanceof Map && b instanceof Map || a instanceof Set && b instanceof Set) return a.size === b.size && __same([...a], [...b]); const k = Object.keys(a), n = Object.keys(b); return k.length === n.length && k.every((x) => Object.hasOwn(b, x) && __same(a[x], b[x])); };
const __show = (v) => { try { return typeof v === "string" ? JSON.stringify(v) : v instanceof Map || v instanceof Set ? JSON.stringify([...v]) : v && typeof v === "object" ? JSON.stringify(v) : String(v); } catch { return String(v); } };
const __fail = (text) => { throw new Error(text); };
const __help = { assert: (ok, why) => { if (!ok) __fail(why || "assertion failed"); return true; }, equal: (a, b) => { if (!__same(a, b)) __fail("expected " + __show(b) + ", got " + __show(a)); return true; }, near: (a, b, by = 1e-6) => { if (!(Math.abs(a - b) <= by)) __fail("expected about " + b + ", got " + __show(a)); return true; }, throws: async (run) => { try { await run(); } catch (e) { return e; } __fail("expected an error, got none"); }, printed: () => __said.join("\\n") };
const __check = async (i, run) => { let error; try { await Promise.race([run(__help), new Promise((_, no) => setTimeout(() => no(new Error("timed out")), 700))]); } catch (e) { error = String(e && e.message || e).slice(0, 300); } __out("__MARK__" + JSON.stringify({ i, ok: error === undefined, error })); };
`.replace(/\n(?=.)/g, " ");

/** `marker` is letters and digits; the caller makes a new one for each run. */
export function testProgram(source: string, tests: readonly CheckTest[], marker: string): string {
	const calls = tests.map((test, i) => `\n;await __check(${i}, async ({ assert, equal, near, throws, printed }) => {\n${test.code}\n});`);
	return `${PRELUDE.trimEnd().replace("__MARK__", marker)}\n${source}\n${calls.join("")}`;
}

export function parseResult(line: string, marker: string): { index: number; result: TestResult } | null {
	if (!line.startsWith(marker)) return null;
	try {
		const { i, ok, error } = JSON.parse(line.slice(marker.length)) as { i: unknown; ok: unknown; error?: unknown };
		if (typeof i !== "number") return null;
		return { index: i, result: { ok: ok === true, ...(typeof error === "string" ? { error } : {}) } };
	} catch {
		return null;
	}
}
