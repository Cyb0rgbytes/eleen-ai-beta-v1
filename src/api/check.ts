/**
 * The code checker's routes (contract in src/shared/check.ts). Signed-in
 * only; the router has authenticated the caller and charged a bucket.
 *
 * The page runs the tests and reports the results, so a caller could lie
 * about them. All that wins is a worse check of their own reply: the only
 * text a saved reply can be replaced with is what the fixer wrote here
 * (code_checks.revision_hash).
 */
import { inspectOutput, newCanary, newNonce } from "../ai/guard";
import { closeCheck, createCheck, hashText, replaceReply, saveRevision, saveStanding, takeStep, type CheckRow, type CheckStep } from "../db/code-checks";
import { getMessageRef } from "../db/messages";
import { isBetter, needsFix, standing, type Standing } from "../harness/decide";
import { fix } from "../harness/fixer";
import { judge, type Verdict } from "../harness/judge";
import { checkingOn, paidAsk } from "../harness/model";
import { writeTests } from "../harness/tester";
import { isUuid, ValidationError, type ValidationFailure } from "../lib/validate";
import {
	checkTarget,
	MAX_ANSWER_CHARS,
	MAX_REQUEST_CHARS,
	MAX_TESTS,
	type CheckFinish,
	type CheckFix,
	type CheckIssue,
	type CheckReview,
	type CheckStart,
	type CheckTarget,
	type CheckTest,
	type TestResult,
} from "../shared/check";
import type { Env } from "../types";
import { historyRoute, notFound, readBody, reply } from "./history";

const gone = () => reply(409, { error: "This check is over or was about another reply." });
const failed = () => reply(502, { error: "The check could not be finished." });

function string(body: Record<string, unknown>, field: string, max: number, failures: ValidationFailure[]): string {
	const value = body[field];
	if (typeof value === "string" && value.trim() && value.length <= max) return value;
	failures.push({ field, message: `must be a string of 1 to ${max} characters` });
	return "";
}

interface Input {
	request: string;
	answer: string;
	target: CheckTarget;
	tests: CheckTest[];
	results: TestResult[] | null;
}

function read(body: Record<string, unknown>): Input {
	const failures: ValidationFailure[] = [];
	const request = string(body, "request", MAX_REQUEST_CHARS, failures);
	const answer = string(body, "answer", MAX_ANSWER_CHARS, failures);
	const target = checkTarget(answer);
	if (answer && !target) failures.push({ field: "answer", message: "has no code worth checking" });

	const tests: CheckTest[] = [];
	const list = Array.isArray(body.tests) ? body.tests.slice(0, MAX_TESTS) : [];
	for (const test of list as Record<string, unknown>[]) {
		if (typeof test?.name !== "string" || typeof test.code !== "string" || test.code.length > 3_000) failures.push({ field: "tests", message: "must be the tests this check returned" });
		else tests.push({ name: test.name.slice(0, 120), code: test.code });
	}
	let results: TestResult[] | null = null;
	if (Array.isArray(body.results) && tests.length) {
		const given = body.results as Record<string, unknown>[];
		results = tests.map((_, i) => ({ ok: given[i]?.ok === true, ...(typeof given[i]?.error === "string" ? { error: given[i].error.slice(0, 300) } : {}) }));
	}
	if (failures.length) throw new ValidationError(failures);
	return { request, answer, target: target!, tests, results };
}

/** What the page shows of a verdict is screened as a reply is. */
function shown(verdict: Verdict): CheckIssue[] {
	return verdict.issues.filter((issue) => !inspectOutput(issue.text, newCanary()).blocked);
}

async function take(env: Env, userId: string, id: string | undefined, from: CheckStep, to: CheckStep, input: Input): Promise<CheckRow | null> {
	if (!id || !isUuid(id)) return null;
	const check = await takeStep(env.DB, userId, id, from, to, await hashText(input.answer));
	return check && input.tests.length <= check.tests ? check : null;
}

/** POST /api/v1/code/checks */
export const handleCheckStart = historyRoute(async (request, env, _ctx, userId) => {
	if (!checkingOn(env)) return notFound();
	const body = await readBody(request);
	const input = read(body);
	const author = typeof body.model === "string" ? body.model.slice(0, 100) : "";
	let saved: { conversationId: string; messageId: string } | null = null;
	if (isUuid(body.conversationId) && isUuid(body.messageId)) {
		const message = await getMessageRef(env.DB, userId, body.conversationId, body.messageId);
		if (message?.role === "assistant") saved = { conversationId: body.conversationId, messageId: body.messageId };
	}
	const tests =
		input.target.extension && !input.target.cut
			? await writeTests(paidAsk(env, userId, "code-tests"), author, input.request, input.target.source, newNonce())
			: [];
	const id = crypto.randomUUID();
	await createCheck(env.DB, userId, { id, author, draftHash: await hashText(input.answer), tests: tests.length, conversationId: saved?.conversationId ?? null, messageId: saved?.messageId ?? null });
	return reply(200, { id, tests } satisfies CheckStart);
});

/** POST /api/v1/code/checks/:id/review */
export const handleCheckReview = historyRoute(async (request, env, _ctx, userId, params) => {
	const input = read(await readBody(request));
	const check = await take(env, userId, params[0], "tests", "reviewed", input);
	if (!check) return gone();
	const verdict = await judge(paidAsk(env, userId, "code-judge"), check.author, { ...input, cut: input.target.cut }, newNonce());
	if (!verdict) {
		await closeCheck(env.DB, check.id);
		return reply(200, { judged: false, issues: [], setAside: [], fix: false } satisfies CheckReview);
	}
	const before = standing(verdict, input.results, verdict.setAside);
	const wanted = needsFix(before, verdict.correctness, input.target.cut);
	if (wanted) await saveStanding(env.DB, check.id, before);
	else await closeCheck(env.DB, check.id);
	return reply(200, { judged: true, issues: shown(verdict), setAside: verdict.setAside, fix: wanted } satisfies CheckReview);
});

/** POST /api/v1/code/checks/:id/fix */
export const handleCheckFix = historyRoute(async (request, env, _ctx, userId, params) => {
	const body = await readBody(request);
	const input = read(body);
	const check = await take(env, userId, params[0], "reviewed", "fixed", input);
	if (!check?.before) return gone();
	const issues = (Array.isArray(body.issues) ? (body.issues as Record<string, unknown>[]) : [])
		.slice(0, 6)
		.map((issue): CheckIssue => ({ severity: issue?.severity === "serious" ? "serious" : "minor", text: String(issue?.text ?? "").slice(0, 300) }));
	const { setAside } = JSON.parse(check.before) as Standing;
	const revision = await fix(paidAsk(env, userId, "code-fix"), { ...input, setAside, issues }, newNonce());
	if (!revision) {
		await closeCheck(env.DB, check.id);
		return failed();
	}
	await saveRevision(env.DB, check.id, await hashText(revision));
	return reply(200, { revision } satisfies CheckFix);
});

/** POST /api/v1/code/checks/:id/finish: `results` are the correction's. */
export const handleCheckFinish = historyRoute(async (request, env, _ctx, userId, params) => {
	const body = await readBody(request);
	const input = read(body);
	const failures: ValidationFailure[] = [];
	const revision = string(body, "revision", MAX_ANSWER_CHARS, failures);
	if (failures.length) throw new ValidationError(failures);
	const check = await take(env, userId, params[0], "fixed", "closed", input);
	if (!check?.before || check.revision_hash !== (await hashText(revision))) return gone();
	const before = JSON.parse(check.before) as Standing;
	const verdict = await judge(paidAsk(env, userId, "code-judge"), check.author, { ...input, answer: revision, cut: false }, newNonce());
	if (!verdict) return failed();
	// The same tests count as before, or the two could not be compared.
	const replaced = isBetter(before, standing(verdict, input.results, before.setAside));
	if (replaced) await replaceReply(env.DB, userId, check, input.answer, revision);
	return reply(200, { replaced, issues: replaced ? shown(verdict) : [] } satisfies CheckFinish);
});
