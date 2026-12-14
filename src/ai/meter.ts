/**
 * Metering for every chat call (2026-12): the plan check, the context cap,
 * the credit hold before the provider runs, and the charge when it ends.
 *
 *   1. accessFor (src/ai/registry.ts): the caller's plan allows the model.
 *   2. trimContext: the oldest turns are dropped until the conversation fits
 *      the plan's cap (and the model's window), so a long chat can't run up
 *      an unbounded input bill. The system prompt and newest turn stay.
 *   3. startMeter: hold the worst case (every input token, the full output
 *      cap) in credits. A failed hold is a 402 and nothing is called.
 *   4. meter.end: charge what the provider says was used (usage tokens), or
 *      an estimate from the text when it says nothing, give the rest back,
 *      and log the cost to usage_logs. A call that produced nothing is free.
 *
 * Credits: 1 credit is $0.01. A message costs its provider cost × MARGIN,
 * rounded up to whole credits, and never less than the model's minCredits.
 * Economy models (`free`) cost nothing; their cost is still logged.
 */
import { logUsage, type UsageKind } from "../db/usage-logs";
import { balance, hold, release, settle } from "../lib/credits";
import { TIERS, type Tier } from "../lib/tiers";
import type { ChatMessage, Env } from "../types";
import type { ModelSpec } from "./registry";
import type { StreamObserver } from "./stream";

/** Our price over the provider's: covers the 5% Unified Billing fee, payment fees and margin. */
export const MARGIN = 2.5;
/** Micros of retail value per credit: $0.01. */
export const MICROS_PER_CREDIT = 10_000;
/** Tokens the system prompt, wrappers and per-message overhead are allowed for. */
const OVERHEAD_TOKENS = 1_500;

/** A rough token count: four characters a token, which over-counts most text a little. */
export function estimateTokens(text: string): number {
	return Math.ceil(text.length / 4);
}

export function messagesTokens(messages: readonly ChatMessage[]): number {
	return messages.reduce((sum, m) => sum + estimateTokens(m.content) + 4, 0);
}

/** The owner's cost of a call, in micros. */
export function costMicros(spec: ModelSpec, inputTokens: number, outputTokens: number): number {
	return Math.ceil((inputTokens * spec.priceIn + outputTokens * spec.priceOut) / 1_000_000);
}

/** What a call costs the caller, in credits. */
export function creditsFor(spec: ModelSpec, inputTokens: number, outputTokens: number): number {
	if (spec.free) return 0;
	const retail = Math.ceil((costMicros(spec, inputTokens, outputTokens) * MARGIN) / MICROS_PER_CREDIT);
	return Math.max(spec.minCredits, retail);
}

/** A typical message (2,000 tokens in, 800 out), for the picker's "~N credits". */
export function typicalCredits(spec: ModelSpec): number {
	return creditsFor(spec, 2_000, 800);
}

/** The most conversation a caller on `tier` may send this model, in tokens. */
export function contextBudget(spec: ModelSpec, tier: Tier, maxOutput: number): number {
	return Math.max(1_000, Math.min(TIERS[tier].maxContextTokens, spec.contextWindow - maxOutput) - OVERHEAD_TOKENS);
}

/**
 * Drop the oldest turns until the conversation fits `budget` tokens. System
 * messages and the newest turn are always kept, so the reply still answers
 * what was asked. Returns the kept messages and how many were dropped.
 */
export function trimContext<T extends ChatMessage>(messages: readonly T[], budget: number): { messages: T[]; dropped: number } {
	const system = messages.filter((m) => m.role === "system");
	const turns = messages.filter((m) => m.role !== "system");
	let total = messagesTokens(system) + messagesTokens(turns);
	let start = 0;
	// Never drop the last turn; drop a leading assistant turn too, so the
	// conversation still starts with the user.
	while (total > budget && start < turns.length - 1) {
		total -= messagesTokens([turns[start]!]);
		start++;
	}
	while (start < turns.length - 1 && turns[start]!.role === "assistant") {
		total -= messagesTokens([turns[start]!]);
		start++;
	}
	const kept = turns.slice(start);
	// Keep the original order: system messages stay where they were relative to kept turns.
	const keep = new Set<T>([...system, ...kept]);
	return { messages: messages.filter((m) => keep.has(m)), dropped: start };
}

export interface MeterOutcome {
	promptTokens?: number | null;
	completionTokens?: number | null;
	/** What was streamed, for an estimate when the provider reports no usage. */
	text: string;
	status: "complete" | "stopped" | "error";
}

export interface Meter {
	readonly reference: string;
	/** Credits set aside. 0 for free models and guests. */
	readonly held: number;
	/**
	 * Charge what was used and log it. Safe to call more than once: only the
	 * first call charges; later ones return the first one's result.
	 * `balance` is what is left afterwards, or null when nothing was held.
	 */
	end(outcome: MeterOutcome): Promise<{ credits: number; balance: number | null }>;
}

export class InsufficientCredits extends Error {
	constructor(
		public readonly needed: number,
		public readonly balance: number,
	) {
		super(`This message needs up to ${needed} credits; ${balance} left.`);
		this.name = "InsufficientCredits";
	}
}

export interface MeterStart {
	env: Pick<Env, "DB" | "AI">;
	userId: string;
	spec: ModelSpec;
	kind?: UsageKind;
	/** The messages as they will be sent, for the input estimate. */
	messages: readonly ChatMessage[];
	maxOutput: number;
	/** A unique id for this call. */
	reference?: string;
}

/**
 * Hold credits for one call. Throws InsufficientCredits when the caller
 * can't cover the worst case. Guests and free models hold nothing.
 */
export async function startMeter(start: MeterStart): Promise<Meter> {
	const { env, userId, spec } = start;
	const reference = start.reference ?? `chat:${crypto.randomUUID()}`;
	const inputEstimate = messagesTokens(start.messages);
	const worst = creditsFor(spec, inputEstimate, start.maxOutput);

	let held = 0;
	if (userId !== "guest" && worst > 0) {
		const result = await hold(env.DB, userId, worst, reference);
		if (!result.ok) {
			throw new InsufficientCredits(worst, await balance(env.DB, userId));
		}
		held = worst;
	}

	let result: Promise<{ credits: number; balance: number | null }> | null = null;
	return {
		reference,
		held,
		end(outcome) {
			result ??= charge(outcome);
			return result;
		},
	};

	async function charge(outcome: MeterOutcome): Promise<{ credits: number; balance: number | null }> {
		const input = outcome.promptTokens ?? inputEstimate;
		const output = outcome.completionTokens ?? estimateTokens(outcome.text);
		const producedNothing = !outcome.text && !outcome.completionTokens;
		const credits = producedNothing ? 0 : Math.min(held, creditsFor(spec, input, output));
		if (held > 0) {
			if (producedNothing) await release(env.DB, reference);
			else await settle(env.DB, reference, Date.now(), credits);
		}
		await logUsage(env.DB, {
			id: reference,
			userId,
			kind: start.kind ?? "chat",
			model: spec.id,
			inputTokens: producedNothing ? 0 : input,
			outputTokens: output,
			costMicros: producedNothing ? 0 : costMicros(spec, input, output),
			credits,
			gatewayLogId: env.AI?.aiGatewayLogId ?? null,
		}).catch((error: unknown) => console.warn("Usage log failed:", error instanceof Error ? error.message : "unknown"));
		return { credits, balance: held > 0 ? await balance(env.DB, userId) : null };
	}
}

/**
 * Ties a meter to a reply stream, so the call is charged however the stream
 * ends:
 *   - `finish` is the clean end (filterModelStream calls it before `done`),
 *     and its result goes to the client as the `credits` event;
 *   - `watch` wraps the outgoing stream and ends the meter when the client
 *     stops it, when it fails, or when the filter cut it. Its waitUntil is
 *     registered now, while the request is live (as recordReply does).
 * The meter charges once, whichever comes first.
 */
export function trackMeter(meter: Meter, ctx: ExecutionContext) {
	const seen = { text: "", promptTokens: null as number | null, completionTokens: null as number | null, blocked: false };
	const observer: StreamObserver = {
		text: (safe) => {
			seen.text += safe;
		},
		reasoning: (safe) => {
			// Thinking is output the provider bills for.
			seen.text += safe;
		},
		usage: (fields) => {
			seen.promptTokens = fields.promptTokens ?? seen.promptTokens;
			seen.completionTokens = fields.completionTokens ?? seen.completionTokens;
		},
		blocked: () => {
			seen.blocked = true;
		},
	};
	const end = (status: MeterOutcome["status"]) =>
		meter.end({ text: seen.text, promptTokens: seen.promptTokens, completionTokens: seen.completionTokens, status: seen.blocked ? "error" : status });

	let stopped!: (status: MeterOutcome["status"]) => void;
	const over = new Promise<MeterOutcome["status"]>((resolve) => {
		stopped = resolve;
	});
	ctx.waitUntil(
		over
			.then((status) => end(status))
			.catch((error: unknown) => console.error("Charging the reply failed:", error instanceof Error ? error.message : "unknown")),
	);

	return {
		observer,
		async finish(): Promise<{ charged: number; balance: number } | null> {
			const { credits, balance: left } = await end("complete");
			return left === null ? null : { charged: credits, balance: left };
		},
		watch(source: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> {
			const reader = source.getReader();
			return new ReadableStream<Uint8Array>({
				async pull(controller) {
					try {
						const { done, value } = await reader.read();
						if (done) {
							controller.close();
							stopped("complete");
							return;
						}
						controller.enqueue(value);
					} catch (error) {
						stopped("error");
						controller.error(error);
					}
				},
				async cancel(reason) {
					stopped("stopped");
					await reader.cancel(reason).catch(() => {});
				},
			});
		},
	};
}

export type MeterTracker = ReturnType<typeof trackMeter>;

/** The 402 body for a hold that couldn't be covered. */
export function insufficientCreditsResponse(error: InsufficientCredits, model: string): Response {
	return new Response(
		JSON.stringify({ error: error.message, model, reason: "insufficient-credits", needed: error.needed, balance: error.balance }),
		{ status: 402, headers: { "content-type": "application/json" } },
	);
}
