/**
 * usage_logs (migrations/0010_billing.sql): what each inference cost at our
 * price table and what it was charged, for the admin view and for support.
 * One row per id, so a retried write records nothing twice.
 */

export type UsageKind = "chat" | "image" | "audio" | "video" | "utility";

export interface UsageEntry {
	id: string;
	userId: string;
	kind: UsageKind;
	model: string;
	inputTokens?: number;
	outputTokens?: number;
	/** Images, seconds or minutes, by kind. */
	units?: number;
	costMicros: number;
	credits: number;
	gatewayLogId?: string | null;
	createdAt?: number;
}

export async function logUsage(db: D1Database, entry: UsageEntry): Promise<void> {
	await db
		.prepare(
			`INSERT INTO usage_logs (id, user_id, kind, model, input_tokens, output_tokens, units, cost_micros, credits, gateway_log_id, created_at)
			VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
			ON CONFLICT (id) DO NOTHING`,
		)
		.bind(
			entry.id,
			entry.userId,
			entry.kind,
			entry.model,
			Math.max(0, Math.round(entry.inputTokens ?? 0)),
			Math.max(0, Math.round(entry.outputTokens ?? 0)),
			entry.units ?? 0,
			Math.max(0, Math.round(entry.costMicros)),
			Math.max(0, Math.round(entry.credits)),
			entry.gatewayLogId ?? null,
			entry.createdAt ?? Date.now(),
		)
		.run();
}

export interface UsageTotal {
	key: string;
	requests: number;
	costMicros: number;
	credits: number;
}

/** Totals since `since`, grouped by model or by user, biggest cost first. */
export async function usageTotals(db: D1Database, by: "model" | "user_id", since: number, limit = 50): Promise<UsageTotal[]> {
	const { results } = await db
		.prepare(
			`SELECT ${by} AS key, COUNT(*) AS requests, SUM(cost_micros) AS cost, SUM(credits) AS credits
			FROM usage_logs WHERE created_at >= ?1 GROUP BY ${by} ORDER BY cost DESC LIMIT ?2`,
		)
		.bind(since, limit)
		.all<{ key: string; requests: number; cost: number; credits: number }>();
	return results.map((r) => ({ key: r.key, requests: r.requests, costMicros: r.cost ?? 0, credits: r.credits ?? 0 }));
}
