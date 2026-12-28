/**
 * `npm run eval:code`: does checking make code answers better? Run by hand,
 * never in CI: it calls the real models and costs real money (it stops at
 * EVAL_MAX_USD, 0.60 unless set). It uses the Cloudflare login wrangler has.
 *
 * For each task a model writes a draft as the chat would, the checker's own
 * modules (src/harness) check it as the page and src/api/check.ts do, and
 * hidden tests that no model saw score both. The bar for switching checking
 * on: more tasks pass, and no passing draft is replaced by a failing one.
 */
import { execSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { chromium, type Page } from "@playwright/test";
import { transform } from "sucrase";
import { replyText } from "../../src/ai/output";
import { costMicros } from "../../src/ai/meter";
import { resolveModel, thinkingOffInput, type ModelSpec } from "../../src/ai/registry";
import { isBetter, needsFix, standing } from "../../src/harness/decide";
import { fix } from "../../src/harness/fixer";
import { judge } from "../../src/harness/judge";
import type { Ask } from "../../src/harness/model";
import { writeTests } from "../../src/harness/tester";
import { codeFrameResponse } from "../../src/sandbox/frame";
import { checkTarget, type CheckTest, type TestResult } from "../../src/shared/check";
import { parseResult, testProgram } from "../../src/shared/check-program";
import { JUDGE_CASES, TASKS, type Task } from "./tasks";

const LIMIT = Number(process.env.EVAL_MAX_USD ?? 0.6) * 1_000_000;
const AUTHOR = resolveModel(process.env.EVAL_MODEL ?? "fast")!;
const ONLY = process.env.EVAL_ONLY?.split(",");
const NONCE = "evalnonce0000000";

const whoami = execSync("npx wrangler whoami --json", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
const account = (JSON.parse(whoami.slice(whoami.indexOf("{"))) as { accounts: { id: string }[] }).accounts[0]!.id;
// Kept in memory and sent to Cloudflare's API alone.
const token = execSync("npx wrangler auth token", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim().split("\n").pop()!.trim();

let spent = 0;
const byStep: Record<string, { calls: number; micros: number; ms: number; failed: number }> = {};

async function call(step: string, spec: ModelSpec, messages: object[], maxTokens: number): Promise<string | null> {
	if (spent >= LIMIT) throw new Error("Spending limit of this run reached");
	const started = Date.now();
	const tally = (byStep[step] ??= { calls: 0, micros: 0, ms: 0, failed: 0 });
	tally.calls++;
	try {
		const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/ai/run/${spec.id}`, {
			method: "POST",
			headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
			body: JSON.stringify({ messages, max_tokens: maxTokens, ...thinkingOffInput(spec) }),
			signal: AbortSignal.timeout(step === "draft" ? 120_000 : 60_000),
		});
		if (!response.ok) throw new Error(`HTTP ${response.status} ${(await response.text()).slice(0, 200)}`);
		const { result } = (await response.json()) as { result: { usage?: { prompt_tokens: number; completion_tokens: number }; choices?: { finish_reason?: string }[] } };
		const cost = costMicros(spec, result.usage?.prompt_tokens ?? 0, result.usage?.completion_tokens ?? 0);
		spent += cost;
		tally.micros += cost;
		const text = replyText(result);
		if (step !== "draft" && (result.choices?.[0]?.finish_reason === "length" || !text.trim())) {
			tally.failed++;
			return null;
		}
		return text;
	} catch (error) {
		tally.failed++;
		console.error(`  ${step}: ${error instanceof Error ? error.message : error}`);
		return null;
	} finally {
		tally.ms += Date.now() - started;
	}
}
const asker = (step: string): Ask => (spec, prompt, maxTokens) => call(step, spec, [{ role: "user", content: prompt }], maxTokens);

const frame = codeFrameResponse("GET");
const frameHtml = await frame.text();
const browser = await chromium.launch();
async function openPage(): Promise<Page> {
	const page = await browser.newPage();
	await page.route("http://eval.test/**", (route) =>
		route.request().url().endsWith("/code-frame")
			? route.fulfill({ body: frameHtml, headers: Object.fromEntries(frame.headers) })
			: route.fulfill({ body: "<!doctype html><title>eval</title>", contentType: "text/html" }),
	);
	await page.goto("http://eval.test/");
	return page;
}

const compile = (source: string, extension: string) =>
	transform(source, { transforms: ["imports", ...(extension.startsWith("ts") ? (["typescript"] as const) : []), ...(extension.endsWith("x") ? (["jsx"] as const) : [])], production: true }).code;

async function runTests(page: Page, answer: string, tests: readonly CheckTest[]): Promise<TestResult[] | null> {
	const target = checkTarget(answer);
	if (!target?.extension || !tests.length) return null;
	const marker = `r${crypto.randomUUID().replace(/-/g, "")}:`;
	let program: string;
	try {
		program = compile(testProgram(target.source, tests, marker), target.extension);
	} catch (error) {
		return tests.map(() => ({ ok: false, error: `the code does not compile: ${(error as Error).message}` }));
	}
	const { logs, end } = await page.evaluate(
		(code) =>
			new Promise<{ logs: string[]; end: Record<string, unknown> }>((resolve) => {
				const logs: string[] = [];
				const node = document.createElement("iframe");
				node.setAttribute("sandbox", "allow-scripts");
				const receive = (event: MessageEvent) => {
					if (event.source !== node.contentWindow) return;
					if (event.data.type === "eleen:code-ready") node.contentWindow!.postMessage({ type: "eleen:run", code }, "*");
					if (event.data.type === "eleen:run-log") logs.push(event.data.text);
					if (event.data.type === "eleen:run-end") {
						removeEventListener("message", receive);
						node.remove();
						resolve({ logs, end: event.data });
					}
				};
				addEventListener("message", receive);
				node.src = "/code-frame";
				document.body.append(node);
			}),
		program,
	);
	const results: (TestResult | undefined)[] = tests.map(() => undefined);
	for (const line of logs) {
		const parsed = parseResult(line, marker);
		if (parsed) results[parsed.index] = parsed.result;
	}
	if (end.missing) return null;
	return results.map((result) => result ?? { ok: false, error: String(end.message ?? "did not finish") });
}

const usable = (tests: CheckTest[]) =>
	tests.filter((test) => {
		try {
			compile(`async () => {\n${test.code}\n};`, "ts");
			return true;
		} catch {
			return false;
		}
	});

const system = /const SYSTEM_PROMPT = `([\s\S]*?)`;\n/.exec(readFileSync("src/index.ts", "utf8"))![1]!;

interface Outcome {
	id: string;
	draftOk: boolean;
	finalOk: boolean;
	outcome: string;
	hidden: string;
	ms: number;
	tests: string;
	issues: string[];
	draft: string;
	final: string;
}

async function check(page: Page, task: Task): Promise<Outcome | null> {
	const draft = await call("draft", AUTHOR, [{ role: "system", content: system }, { role: "user", content: task.request }], 4_096);
	const target = draft ? checkTarget(draft) : null;
	if (!draft || !target) {
		console.log(`${task.id}: no draft to check`);
		return null;
	}
	const hidden = task.hidden.map((code, i) => ({ name: `hidden ${i + 1}`, code }));
	const score = async (answer: string) => (await runTests(page, answer, hidden))?.filter((r) => r.ok).length ?? 0;
	const draftScore = await score(draft);
	const started = Date.now();

	let final = draft;
	let outcome: string;
	let issues: string[] = [];
	const tests = target.extension && !target.cut ? usable(await writeTests(asker("tests"), AUTHOR.id, task.request, target.source, NONCE)) : [];
	const results = await runTests(page, draft, tests);
	const verdict = await judge(asker("judge"), AUTHOR.id, { request: task.request, answer: draft, cut: target.cut, tests, results }, NONCE);
	let shown = "";
	if (!verdict) outcome = "unchecked";
	else {
		const before = standing(verdict, results, verdict.setAside);
		issues = verdict.issues.map((issue) => `${issue.severity}: ${issue.text}`);
		shown = `${before.passed ?? "-"}/${before.counted}${verdict.setAside.length ? ` (${verdict.setAside.length} set aside)` : ""}`;
		if (!needsFix(before, verdict.correctness, target.cut)) outcome = "approved";
		else {
			const revision = await fix(asker("fix"), { request: task.request, answer: draft, tests, results, setAside: verdict.setAside, issues: verdict.issues }, NONCE);
			if (!revision) outcome = "no-fix";
			else {
				const after = await runTests(page, revision, tests);
				const second = await judge(asker("judge 2"), AUTHOR.id, { request: task.request, answer: revision, cut: false, tests, results: after }, NONCE);
				const now = second && standing(second, after, before.setAside);
				if (now) shown += ` -> ${now.passed ?? "-"}/${now.counted}`;
				if (now && isBetter(before, now)) {
					final = revision;
					outcome = "replaced";
				} else outcome = now ? "kept" : "no-second-verdict";
			}
		}
	}
	const ms = Date.now() - started;
	const finalScore = final === draft ? draftScore : await score(final);
	const all = task.hidden.length;
	console.log(`${task.id.padEnd(10)} hidden ${draftScore}/${all} -> ${finalScore}/${all}  ${outcome.padEnd(10)} own tests ${shown}  ${(ms / 1000).toFixed(0)}s`);
	return { id: task.id, draftOk: draftScore === all, finalOk: finalScore === all, outcome, hidden: `${draftScore}->${finalScore}/${all}`, ms, tests: shown, issues, draft, final };
}

/**
 * EVAL_REVIEW=1: only the tests and the first verdict, twice each, on the
 * drafts of the last full run. About a minute, and it keeps every test, so a
 * draft doubted for no reason can be traced to the test or the judge.
 */
if (process.env.EVAL_REVIEW) {
	const file = `evals/code/results/${AUTHOR.id.split("/").pop()}.json`;
	const saved = (JSON.parse(readFileSync(file, "utf8")) as { outcomes: Outcome[] }).outcomes.filter((o) => !ONLY || ONLY.includes(o.id));
	const pages = await Promise.all(Array.from({ length: 6 }, openPage));
	const waiting: ((page: Page) => void)[] = [];
	// One program at a time on a page, so none slows another past its time limit.
	const withPage = async <T>(use: (page: Page) => Promise<T>): Promise<T> => {
		const page = pages.pop() ?? (await new Promise<Page>((resolve) => waiting.push(resolve)));
		try {
			return await use(page);
		} finally {
			const next = waiting.shift();
			if (next) next(page);
			else pages.push(page);
		}
	};
	const reviews = await Promise.all(
		[...saved, ...saved].map(async (o) => {
			const request = TASKS.find((task) => task.id === o.id)!.request;
			const target = checkTarget(o.draft)!;
			const tests = usable(await writeTests(asker("tests"), AUTHOR.id, request, target.source, NONCE));
			const results = await withPage((page) => runTests(page, o.draft, tests));
			const verdict = await judge(asker("judge"), AUTHOR.id, { request, answer: o.draft, cut: target.cut, tests, results }, NONCE);
			const now = verdict && standing(verdict, results, verdict.setAside);
			return { id: o.id, draftOk: o.draftOk, doubted: now ? needsFix(now, verdict.correctness, target.cut) : null, standing: now, verdict, tests: tests.map((test, i) => ({ ...test, ...results?.[i] })) };
		}),
	);
	await browser.close();
	writeFileSync(file.replace(".json", ".review.json"), JSON.stringify(reviews, null, 2));
	const rate = (ok: boolean) => `${reviews.filter((r) => r.draftOk === ok && r.doubted).length} of ${reviews.filter((r) => r.draftOk === ok).length}`;
	console.log(`right drafts doubted: ${rate(true)}; wrong drafts doubted: ${rate(false)}; ${(spent / 1e6).toFixed(3)}`);
	process.exit(0);
}

const tasks = TASKS.filter((task) => !ONLY || ONLY.includes(task.id));
const outcomes: Outcome[] = [];
const queue = [...tasks];
await Promise.all(
	Array.from({ length: Math.min(24, tasks.length) }, async () => {
		const page = await openPage();
		for (let task = queue.shift(); task; task = queue.shift()) {
			try {
				const outcome = await check(page, task);
				if (outcome) outcomes.push(outcome);
			} catch (error) {
				console.error(`${task.id}: ${error instanceof Error ? error.message : error}`);
			}
		}
	}),
);

let judged = 0;
const wrong: string[] = [];
if (!ONLY) {
	await Promise.all(
		JUDGE_CASES.flatMap(({ id, request, good, bad }) =>
			([["good", good], ["bad", bad]] as const).map(async ([kind, code]) => {
				const lang = /def |import sqlite/.test(code) ? "python" : "js";
				const verdict = await judge(asker("judge case"), AUTHOR.id, { request, answer: `\`\`\`${lang}\n${code}\n\`\`\``, cut: false, tests: [], results: null }, NONCE).catch(() => null);
				if (!verdict) return void wrong.push(`${id}/${kind}: no verdict`);
				judged++;
				const flagged = needsFix(standing(verdict, null, []), verdict.correctness, false);
				if (flagged !== (kind === "bad")) wrong.push(`${id}/${kind}: ${flagged ? `flagged: ${verdict.issues[0]?.text}` : "passed"}`);
			}),
		),
	);
}
await browser.close();

const count = (test: (o: Outcome) => boolean) => outcomes.filter(test).length;
const times = outcomes.map((o) => o.ms).sort((a, b) => a - b);
const summary = {
	author: AUTHOR.id,
	tasks: outcomes.length,
	draftPassed: count((o) => o.draftOk),
	checkedPassed: count((o) => o.finalOk),
	brokenByChecking: outcomes.filter((o) => o.draftOk && !o.finalOk).map((o) => o.id),
	fixedByChecking: outcomes.filter((o) => !o.draftOk && o.finalOk).map((o) => o.id),
	wronglyApproved: outcomes.filter((o) => !o.draftOk && o.outcome === "approved").map((o) => o.id),
	goodDraftsDoubted: outcomes.filter((o) => o.draftOk && !["approved", "unchecked"].includes(o.outcome)).map((o) => `${o.id} (${o.outcome})`),
	outcomes: Object.fromEntries([...new Set(outcomes.map((o) => o.outcome))].map((name) => [name, count((o) => o.outcome === name)])),
	judgeCases: `${judged - wrong.filter((w) => !w.endsWith("no verdict")).length}/8 right`,
	judgeWrong: wrong,
	seconds: { median: Math.round((times[Math.floor(times.length / 2)] ?? 0) / 1000), slowest: Math.round((times.at(-1) ?? 0) / 1000) },
	usd: { total: +(spent / 1e6).toFixed(4), perCheck: +((spent - (byStep.draft?.micros ?? 0) - (byStep["judge case"]?.micros ?? 0)) / 1e6 / Math.max(1, outcomes.length)).toFixed(4) },
	steps: Object.fromEntries(Object.entries(byStep).map(([name, s]) => [name, `${s.calls} calls, ${s.failed} failed, $${(s.micros / 1e6).toFixed(4)}, ${(s.ms / s.calls / 1000).toFixed(1)}s each`])),
};
console.log(JSON.stringify(summary, null, 2));
mkdirSync("evals/code/results", { recursive: true });
writeFileSync(`evals/code/results/${AUTHOR.id.split("/").pop()}.json`, JSON.stringify({ summary, outcomes }, null, 2));
process.exit(0);
