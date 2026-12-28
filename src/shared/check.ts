/**
 * The code checker's contract (2026-12): what the page and src/api/check.ts
 * say to each other, and which code in a reply is worth checking.
 *
 *   POST /api/v1/code/checks             tests, written from the request
 *   POST /api/v1/code/checks/:id/review  a verdict, given the test results
 *   POST /api/v1/code/checks/:id/fix     a corrected reply
 *   POST /api/v1/code/checks/:id/finish  whether it replaces the draft
 *
 * The tests run in the reader's browser, between the steps.
 */

/** Shorter code is a one-liner or a command: nothing to check. */
export const MIN_CHECK_LINES = 8;
export const MAX_TESTS = 6;
/** The longest reply that is checked. */
export const MAX_ANSWER_CHARS = 40_000;
export const MAX_REQUEST_CHARS = 12_000;

export interface CheckTest {
	name: string;
	/** The body of an async function; it may use the helpers of check-program.ts. */
	code: string;
}
export interface TestResult {
	ok: boolean;
	error?: string;
}
export interface CheckIssue {
	severity: "serious" | "minor";
	text: string;
}
export interface CheckStart {
	id: string;
	/** Empty when the code cannot run in the sandbox: it is only reviewed. */
	tests: CheckTest[];
}
export interface CheckReview {
	/** False: no verdict could be had, and the draft stays unmarked. */
	judged: boolean;
	issues: CheckIssue[];
	/** Tests the judge found to be wrong themselves. */
	setAside: number[];
	/** Something is worth correcting. */
	fix: boolean;
}
export interface CheckFix {
	revision: string;
}
export interface CheckFinish {
	replaced: boolean;
	/** What is still wrong with the reply that stays. */
	issues: CheckIssue[];
}

export interface CodeBlock {
	lang: string;
	source: string;
	/** The fence never closed: the reply was cut off. */
	cut: boolean;
}

export function codeBlocks(answer: string): CodeBlock[] {
	const blocks: CodeBlock[] = [];
	let open: { fence: string; lang: string; lines: string[] } | null = null;
	for (const line of answer.split("\n")) {
		const mark = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)/.exec(line);
		if (!open) {
			if (mark) open = { fence: mark[1]!, lang: (mark[2] ?? "").split(":")[0]!.toLowerCase(), lines: [] };
		} else if (mark && mark[1]!.startsWith(open.fence) && !mark[2]) {
			blocks.push({ lang: open.lang, source: open.lines.join("\n"), cut: false });
			open = null;
		} else {
			open.lines.push(line);
		}
	}
	if (open) blocks.push({ lang: open.lang, source: open.lines.join("\n"), cut: true });
	return blocks;
}

/** Fences that hold output, data or commands rather than a program. */
const NOT_CODE = new Set(["", "text", "txt", "plaintext", "json", "yaml", "yml", "toml", "xml", "csv", "diff", "patch", "markdown", "md", "bash", "sh", "shell", "zsh", "console", "powershell", "ps1", "ini", "env", "log", "mermaid", "svg"]);
const RUNS = new Map<string, "js" | "jsx" | "ts" | "tsx">([
	["js", "js"], ["javascript", "js"], ["mjs", "js"], ["cjs", "js"], ["node", "js"], ["jsx", "jsx"], ["ts", "ts"], ["typescript", "ts"], ["tsx", "tsx"],
]);

export interface CheckTarget {
	/** The main block: the longest. */
	source: string;
	/** How to compile it for the sandbox, or null for a language that is only reviewed. */
	extension: "js" | "jsx" | "ts" | "tsx" | null;
	cut: boolean;
}

/** The code in a reply worth checking, or null. */
export function checkTarget(answer: string): CheckTarget | null {
	if (answer.length > MAX_ANSWER_CHARS) return null;
	const blocks = codeBlocks(answer).filter((block) => !NOT_CODE.has(block.lang));
	const lines = (block: CodeBlock) => block.source.split("\n").filter((line) => line.trim()).length;
	const main = blocks.reduce<CodeBlock | null>((best, block) => (!best || lines(block) > lines(best) ? block : best), null);
	if (!main || lines(main) < MIN_CHECK_LINES) return null;
	const extension = RUNS.get(main.lang) ?? null;
	return { source: main.source, extension, cut: blocks.some((block) => block.cut) };
}
