/**
 * Scheduled tasks run here (workspace, 2026-12): on the 5-minute cron, and at
 * once on "Run now". Each run is one saved-chat turn in the task's own
 * conversation: the prompt as the user message, the model's answer after it.
 *
 * The answer is made without streaming, then checked the way a streamed reply
 * is (canary and infrastructure leaks, src/ai/guard.ts inspectOutput). Only
 * owner-billed Workers AI models run here, the free ones a chat can use, and
 * only for a user whose history consent is on, since the answer is saved.
 */
import { gatewayOptions } from "../ai/gateway";
import {
	assessInjection,
	buildSystemPrompt,
	inspectOutput,
	newCanary,
	newNonce,
	refusalResponse,
	wrapUntrusted,
} from "../ai/guard";
import { replyText } from "../ai/output";
import { outputCap, resolveModel, thinkingOffInput, type ModelSpec } from "../ai/registry";
import { getConsent } from "../db/consent";
import { createConversation, getConversation } from "../db/conversations";
import { finishReply } from "../db/messages";
import { claimTask, dueTasks, recordRun, type TaskRow } from "../db/scheduled";
import { nextRunAt } from "../shared/workspace";
import { Env } from "../types";
import { commitSavedTurn, planSavedTurn } from "./saved";

/** Runs per cron tick. Each is one model call, made one after another. */
export const RUNS_PER_TICK = 20;

const SCHEDULED_PREFIX =
	"This message is a scheduled task the user set up to run on its own. They are not here to answer " +
	"questions, so give a complete answer without asking follow-ups, and skip any [SUGGEST] chips.\n\n";

/** The model a task may run on: a free Workers AI model, else the Fast one. */
export function taskModel(requested: string): ModelSpec {
	const spec = resolveModel(requested);
	if (spec && spec.free && spec.provider === "workers-ai") return spec;
	return resolveModel("fast") as ModelSpec;
}

/** One run of one task, after it has been claimed. Records the outcome; never throws. */
export async function runTask(env: Env, row: TaskRow, systemPrompt: string, now = Date.now()): Promise<"ok" | "error"> {
	const userId = row.user_id;
	let conversationId: string | null = null;
	try {
		const consent = await getConsent(env.DB, userId);
		if (!consent?.history) throw new Error("history consent is off");

		// Its own conversation, made on the first run (or again if deleted).
		const existing = row.conversation_id ? await getConversation(env.DB, userId, row.conversation_id) : null;
		conversationId = existing?.id ?? (await createConversation(env.DB, userId, row.title, now)).id;

		const assessment = assessInjection(row.prompt);
		if (assessment.refuse) throw new Error("prompt refused by the injection guard");

		const plan = await planSavedTurn(env.DB, userId, {
			conversationId,
			messages: [{ role: "user", content: row.prompt }],
		});
		const spec = taskModel(row.model);
		const nonce = newNonce();
		const canary = newCanary();
		const messages = plan.context.map((m) => (m.role === "user" ? { ...m, content: wrapUntrusted(m.content, nonce) } : m));
		messages.unshift({
			role: "system",
			content: buildSystemPrompt({ basePrompt: systemPrompt, modePrefix: SCHEDULED_PREFIX, canary, nonce, harden: assessment.harden }),
		});

		const result = await env.AI.run(
			spec.id as "@cf/zai-org/glm-4.7-flash",
			{ messages, max_tokens: outputCap(spec, userId), ...thinkingOffInput(spec) },
			gatewayOptions(env, { route: "scheduled", model: spec.id, userId }),
		);
		let content = replyText(result)
			.replace(/\[SUGGEST\][\s\S]*?\[\/SUGGEST\]/g, "")
			.trim();
		if (!content) throw new Error("empty reply");
		const verdict = inspectOutput(content, canary);
		if (verdict.blocked) {
			console.error("Blocked scheduled output", { reason: verdict.reason });
			content = refusalResponse();
		}

		const ids = await commitSavedTurn(env.DB, userId, plan, spec.id);
		await finishReply(env.DB, userId, conversationId, ids.assistantMessageId, {
			content,
			reasoning: "",
			status: "complete",
			completionTokens: null,
		});
		await recordRun(env.DB, row, { status: "ok", conversationId });
		return "ok";
	} catch (error) {
		console.error("Scheduled task failed:", error instanceof Error ? error.message : "unknown");
		await recordRun(env.DB, row, { status: "error", conversationId }).catch(() => {});
		return "error";
	}
}

/** Claim a task's due slot and run it. False when another run had it already. */
export async function claimAndRun(env: Env, row: TaskRow, systemPrompt: string, now = Date.now()): Promise<boolean> {
	const next = nextRunAt(
		{ cadence: row.cadence, minute: row.minute, hour: row.hour, weekday: row.weekday, tzOffset: row.tz_offset },
		now,
	);
	if (!(await claimTask(env.DB, row, next, now))) return false;
	await runTask(env, row, systemPrompt, now);
	return true;
}

/** The cron's entry: run what is due, up to RUNS_PER_TICK. Returns how many ran. */
export async function runDueTasks(env: Env, systemPrompt: string, now = Date.now()): Promise<number> {
	const due = await dueTasks(env.DB, now, RUNS_PER_TICK);
	let ran = 0;
	for (const row of due) {
		if (await claimAndRun(env, row, systemPrompt, now)) ran++;
	}
	return ran;
}
