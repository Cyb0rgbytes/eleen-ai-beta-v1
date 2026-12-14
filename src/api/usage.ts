/**
 * GET /api/v1/usage (2026-12): this hour's quotas, the plan and its credits,
 * for the account menu. Renews Free's monthly allowance if due. Reads only: the counters are the ones checkRateLimit
 * writes (src/lib/ratelimit.ts), keyed `${bucket}:u:${userId}` per window.
 */
import { balances } from "../lib/credits";
import { refreshAllowance, TIERS } from "../lib/tiers";
import { RULES } from "../lib/ratelimit";
import { USAGE_BUCKETS, type Usage } from "../shared/account";
import { Env } from "../types";
import { historyRoute, reply } from "./history";

const HOUR = 3600;

export async function readUsage(env: Env, userId: string, nowMs = Date.now()): Promise<Usage> {
	const now = Math.floor(nowMs / 1000);
	const start = Math.floor(now / HOUR) * HOUR;
	const keys = USAGE_BUCKETS.map((bucket) => `${bucket}:u:${userId}`);
	const placeholders = keys.map((_, i) => `?${i + 2}`).join(", ");
	const plan = await refreshAllowance(env.DB, userId, nowMs);
	const [{ results }, pools] = await Promise.all([
		env.DB.prepare(`SELECT key, units FROM usage_counters WHERE window_start = ?1 AND key IN (${placeholders})`)
			.bind(start, ...keys)
			.all<{ key: string; units: number }>(),
		balances(env.DB, userId, nowMs),
	]);
	const used = new Map(results.map((row) => [row.key, row.units]));
	return {
		quotas: USAGE_BUCKETS.map((bucket) => ({
			bucket,
			used: used.get(`${bucket}:u:${userId}`) ?? 0,
			limit: RULES[bucket].user.limit,
		})),
		resetSeconds: start + HOUR - now,
		credits: pools.allowance + pools.purchased,
		allowance: pools.allowance,
		allowanceTotal: TIERS[plan.tier].monthlyCredits,
		purchased: pools.purchased,
		renewsAt: plan.periodEnd,
		plan: plan.tier,
	};
}

export const handleUsage = historyRoute(async (_request, env, _ctx, userId) => {
	return reply(200, { usage: await readUsage(env, userId) });
});
