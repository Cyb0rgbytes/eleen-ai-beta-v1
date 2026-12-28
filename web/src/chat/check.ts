/**
 * Checks the code in a finished reply (contract in src/shared/check.ts): a
 * second model writes tests from the request, they run in the sandbox here,
 * it judges the result, and a correction replaces the draft only when the
 * server finds it better. Loaded only when the server offers a check.
 *
 * A courtesy, never a gate: any failure, or the reader's next message, leaves
 * the reply as it was. Everything shown is model output and goes in as text.
 */
import {
	checkTarget,
	MAX_REQUEST_CHARS,
	type CheckFinish,
	type CheckFix,
	type CheckIssue,
	type CheckReview,
	type CheckStart,
	type CheckTarget,
	type CheckTest,
	type TestResult,
} from "../../../src/shared/check";
import { parseResult, testProgram } from "../../../src/shared/check-program";
import { request } from "../api/client";
import { tk } from "../i18n/check";
import { icon } from "../ui/icons";
import { compile, lacking, runCode } from "./run";

export interface CheckOptions {
	root: HTMLElement;
	answer: string;
	model: string | null;
	/** The conversation up to the reply, oldest first. */
	turns: readonly { role: string; content: string }[];
	conversationId?: string | null;
	messageId?: string;
	signal: AbortSignal;
	/** Show the correction in the draft's place, and remember it. False when the reply is no longer there. */
	replace(revision: string): boolean;
}

/** The request, with what led to it: "now add a delete button" says little alone. */
export function requestText(turns: CheckOptions["turns"]): string {
	const last = turns.map((turn) => turn.role).lastIndexOf("user");
	if (last < 0) return "";
	const latest = turns[last]!.content.slice(0, MAX_REQUEST_CHARS - 100);
	const room = MAX_REQUEST_CHARS - 100 - latest.length;
	const earlier = turns
		.slice(Math.max(0, last - 4), last)
		.map((turn) => `${turn.role === "user" ? "User" : "Assistant"}: ${turn.content}`)
		.join("\n\n");
	return earlier && room > 200 ? `Earlier in the conversation:\n${earlier.slice(-room)}\n\nThe request to answer:\n${latest}` : latest;
}

/** Run the tests beside the code. Null when the sandbox lacks what the code needs. */
export async function runTests(target: CheckTarget, tests: readonly CheckTest[], signal: AbortSignal): Promise<TestResult[] | null> {
	if (!target.extension || !tests.length) return null;
	const all = (error: string): TestResult[] => tests.map(() => ({ ok: false, error }));
	try {
		compile(target.source, target.extension);
	} catch (error) {
		return all(`the code does not compile: ${error instanceof Error ? error.message.replace(/^Error transforming [^:]*: /, "") : "syntax error"}`);
	}
	const marker = `r${crypto.randomUUID().replace(/-/g, "")}:`;
	const results: (TestResult | undefined)[] = tests.map(() => undefined);
	let program: string;
	try {
		program = compile(testProgram(target.source, tests, marker), target.extension);
	} catch {
		return null;
	}
	const run = await runCode(
		program,
		(log) => {
			const parsed = parseResult(log.text, marker);
			if (parsed && parsed.index in results) results[parsed.index] = parsed.result;
		},
		signal,
	);
	if (results.every((result) => result === undefined)) {
		if (run.status === "stopped" || run.status === "unavailable" || lacking(run)) return null;
		return all(run.status === "failed" ? `the code failed before the test: ${run.name}: ${run.message}` : "the code did not finish");
	}
	return results.map((result) => result ?? { ok: false, error: "did not finish" });
}

/** Tests that parse: one that does not would take the others down with it. */
export function usableTests(tests: readonly CheckTest[]): CheckTest[] {
	return tests.filter((test) => {
		try {
			compile(`async () => {\n${test.code}\n};`, "ts");
			return true;
		} catch {
			return false;
		}
	});
}

function text<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, content: string): HTMLElementTagNameMap[K] {
	const node = document.createElement(tag);
	node.className = className;
	node.textContent = content;
	return node;
}

function createPanel(root: HTMLElement, onSkip: () => void) {
	const panel = document.createElement("div");
	panel.className = "code-check";
	// The interface's direction, not the reply's: an Arabic page can hold an English reply.
	panel.dir = document.documentElement.dir || "ltr";
	const status = document.createElement("p");
	status.className = "code-check-status";
	status.setAttribute("role", "status");
	const skip = text("button", "code-check-skip", tk("skip"));
	skip.type = "button";
	skip.addEventListener("click", onSkip);
	panel.append(status, skip);
	const place = () => {
		const actions = root.querySelector(".message-body > .message-actions");
		if (actions) actions.before(panel);
		else root.querySelector(".message-body")?.append(panel);
	};
	const say = (state: string, glyph: Parameters<typeof icon>[0], words: string) => {
		panel.dataset.state = state;
		status.replaceChildren(icon(glyph), text("span", "", words));
	};
	place();
	return {
		place,
		remove: () => panel.remove(),
		step: (words: string) => say("running", "circle-notch", words),
		end(state: "ok" | "warn" | "none", words: string, more: readonly (HTMLElement | null)[] = []) {
			skip.remove();
			say(state, state === "ok" ? "check-circle" : "warning-circle", words);
			panel.append(...more.filter((node) => node !== null));
		},
	};
}

function fold(label: string, body: HTMLElement): HTMLElement {
	const details = document.createElement("details");
	details.className = "code-check-more";
	details.append(text("summary", "", label), body);
	return details;
}

function issueList(issues: readonly CheckIssue[]): HTMLElement | null {
	if (!issues.length) return null;
	const list = document.createElement("ul");
	list.className = "code-check-issues";
	list.dir = "auto";
	for (const issue of issues) list.append(text("li", `is-${issue.severity}`, issue.text));
	return list;
}

function testList(tests: readonly CheckTest[], results: readonly TestResult[] | null, setAside: readonly number[]): HTMLElement | null {
	const counted = tests.map((test, i) => ({ test, result: results?.[i] })).filter((_, i) => !setAside.includes(i));
	if (!results || !counted.length) return null;
	const list = document.createElement("ul");
	list.className = "code-check-tests";
	for (const { test, result } of counted) {
		const row = document.createElement("li");
		row.dataset.ok = String(result?.ok === true);
		const name = text("span", "", test.name);
		name.dir = "auto";
		row.append(icon(result?.ok ? "check" : "x"), text("span", "sr-only", tk(result?.ok ? "passed" : "failed")), name);
		list.append(row);
	}
	return fold(tk("tests"), list);
}

const ok = (results: readonly TestResult[] | null, setAside: readonly number[]) => {
	const counted = results?.filter((_, i) => !setAside.includes(i)) ?? [];
	return { total: counted.length, passed: counted.filter((result) => result.ok).length };
};

export async function checkReply(options: CheckOptions): Promise<void> {
	const { answer, root, model } = options;
	const target = checkTarget(answer);
	const asked = requestText(options.turns);
	if (!target || !asked) return;
	const firstDraft = text("div", "code-check-draft", answer);
	firstDraft.dir = "auto";

	const control = new AbortController();
	const stop = () => control.abort();
	options.signal.addEventListener("abort", stop);
	const signal = control.signal;
	const panel = createPanel(root, stop);
	const post = async <T>(path: string, body: object): Promise<T> => {
		const response = await request(`/api/v1/code/checks${path}`, { method: "POST", auth: true, signal, timeoutMs: 75_000, body: { request: asked, answer, ...body } });
		return (await response.json()) as T;
	};

	try {
		panel.step(tk(target.extension ? "writing" : "reviewing"));
		const start = await post<CheckStart>("", { model, conversationId: options.conversationId ?? undefined, messageId: options.messageId });
		const tests = usableTests(start.tests);
		if (tests.length) panel.step(tk("testing", { count: tests.length }));
		const results = await runTests(target, tests, signal);
		signal.throwIfAborted();

		panel.step(tk("reviewing"));
		const review = await post<CheckReview>(`/${start.id}/review`, { tests, results });
		if (!review.judged) return panel.end("none", tk("unchecked"));
		const first = ok(results, review.setAside);
		if (!review.fix) {
			return panel.end("ok", first.total ? tk("tested", { ...first }) : tk("reviewed"), [issueList(review.issues), testList(tests, results, review.setAside)]);
		}

		const found = () =>
			panel.end("warn", first.total && first.passed < first.total ? tk("problemsTests", { ...first }) : tk("problems"), [issueList(review.issues), testList(tests, results, review.setAside)]);
		panel.step(tk("fixing"));
		try {
			const { revision } = await post<CheckFix>(`/${start.id}/fix`, { tests, results, issues: review.issues });
			const next = checkTarget(revision);
			if (tests.length && results) panel.step(tk("testing", { count: tests.length }));
			const after = next ? await runTests(next, tests, signal) : null;
			signal.throwIfAborted();
			panel.step(tk("reviewing"));
			const finish = await post<CheckFinish>(`/${start.id}/finish`, { tests, results: after, revision });
			if (!finish.replaced || !options.replace(revision)) return found();
			panel.place();
			const now = ok(after, review.setAside);
			panel.end("ok", now.total ? tk("corrected", { ...now }) : tk("correctedReview"), [
				issueList(finish.issues),
				testList(tests, after, review.setAside),
				review.issues.length ? fold(tk("found"), issueList(review.issues)!) : null,
				fold(tk("draft"), firstDraft),
			]);
		} catch (error) {
			if (signal.aborted) throw error;
			found();
		}
	} catch {
		// Skipped, or overtaken by the next message: nothing to say. Otherwise say that it was not checked.
		if (signal.aborted) panel.remove();
		else panel.end("none", tk("unchecked"));
	} finally {
		options.signal.removeEventListener("abort", stop);
	}
}
