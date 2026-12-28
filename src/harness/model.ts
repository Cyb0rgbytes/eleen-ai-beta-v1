/**
 * One paid model call of the code checker: held against the day's ceiling
 * before it runs, settled at what it used, and logged. The owner pays; the
 * reader is never charged (src/ai/meter.ts is not involved).
 */
import { gatewayOptions } from "../ai/gateway";
import { costMicros, estimateTokens } from "../ai/meter";
import { replyText } from "../ai/output";
import { MODELS, resolveModel, type ModelSpec } from "../ai/registry";
import { logUsage } from "../db/usage-logs";
import { parseCeiling, releaseSpend, reserveSpend, spendDay } from "../lib/spend";
import type { Env } from "../types";

const TIMEOUT_MS = 60_000;

function catalog(id: string): ModelSpec {
	const spec = MODELS.find((model) => model.id === id);
	if (!spec) throw new Error(`Not in the catalog: ${id}`);
	return spec;
}

const JUDGE = catalog("@cf/openai/gpt-oss-120b");
const OTHER_JUDGE = catalog("@cf/qwen/qwen3.8-27b");
export const FIXER = catalog("@cf/deepseek-ai/deepseek-v4.1-flash-1017");

/** Who writes the tests and judges: never the model that wrote the answer. */
export function judgeFor(author: string): ModelSpec {
	return resolveModel(author)?.id === JUDGE.id ? OTHER_JUDGE : JUDGE;
}

/** Off unless a daily ceiling is set. */
export function checkingOn(env: Pick<Env, "CODE_DAILY_SPEND_MICROS">): boolean {
	return parseCeiling(env.CODE_DAILY_SPEND_MICROS) !== null;
}

/** The answer, or null: over the ceiling, failed, timed out or cut off. Never throws. */
export type Ask = (spec: ModelSpec, prompt: string, maxTokens: number) => Promise<string | null>;

interface Usage {
	prompt_tokens?: number;
	completion_tokens?: number;
}

export function paidAsk(env: Env, userId: string, route: string): Ask {
	return async (spec, prompt, maxTokens) => {
		const day = spendDay();
		// A token is seldom under two characters, code included: the hold must not fall short.
		const held = costMicros(spec, Math.ceil(prompt.length / 2), maxTokens);
		if (!(await reserveSpend(env.DB, parseCeiling(env.CODE_DAILY_SPEND_MICROS), held, day, "code_spend"))) return null;
		let response: unknown = null;
		let timer: ReturnType<typeof setTimeout> | undefined;
		try {
			response = await Promise.race([
				env.AI.run(
					spec.id as "@cf/openai/gpt-oss-120b",
					{ messages: [{ role: "user", content: prompt }], max_tokens: maxTokens } as never,
					gatewayOptions(env, { route, model: spec.id, userId }),
				),
				new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), TIMEOUT_MS))),
			]);
		} catch (error) {
			console.error("Code check call failed:", route, error instanceof Error ? error.message : "unknown");
		}
		clearTimeout(timer);
		// Failed or timed out: it may still have been billed, so the hold stands.
		if (!response) return null;

		const text = replyText(response);
		const usage = (response as { usage?: Usage }).usage;
		const input = usage?.prompt_tokens ?? estimateTokens(prompt);
		// Without a count, thinking may have used it all.
		const output = usage?.completion_tokens ?? maxTokens;
		const cost = costMicros(spec, input, output);
		try {
			if (cost < held) await releaseSpend(env.DB, held - cost, day, "code_spend");
			await logUsage(env.DB, { id: crypto.randomUUID(), userId, kind: "utility", model: spec.id, inputTokens: input, outputTokens: output, costMicros: cost, credits: 0 });
		} catch (error) {
			console.error("Code check accounting failed:", error instanceof Error ? error.message : "unknown");
		}
		const reason = (response as { choices?: { finish_reason?: unknown }[] }).choices?.[0]?.finish_reason;
		return reason === "length" || !text.trim() ? null : text;
	};
}

/** The outermost JSON object in a model's answer. */
export function jsonIn(text: string): Record<string, unknown> | null {
	const start = text.indexOf("{");
	const end = text.lastIndexOf("}");
	if (start < 0 || end <= start) return null;
	try {
		const value: unknown = JSON.parse(text.slice(start, end + 1));
		return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
	} catch {
		return null;
	}
}

export const oneLine = (text: string, max: number) => text.replace(/\s+/g, " ").trim().slice(0, max);
