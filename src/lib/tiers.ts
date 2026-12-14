/**
 * Subscription tiers (2026-12): what each plan includes, and which plan a
 * user is on. The one place these rules live; the browser gets them through
 * src/shared/tiers.ts.
 *
 * A user with no active subscription is on Free. A paid subscription counts
 * while the provider says it is active, trialing or past due (the provider
 * retries the card), and only until its period ends.
 */
import { TIERS, type Tier } from "../shared/tiers";
import { ensureAllowance } from "./credits";

export { TIERS, TIER_NAMES, tierRank, type Tier, type TierInfo } from "../shared/tiers";

const LIVE_STATUSES = new Set(["active", "trialing", "past_due"]);

export interface Subscription {
	tier: Tier;
	status: string;
	periodStart: number;
	periodEnd: number;
	cancelAt: number | null;
}

/** The user's subscription row, live or not; null when there has never been one. */
export async function subscriptionOf(db: D1Database, userId: string): Promise<Subscription | null> {
	const row = await db
		.prepare("SELECT tier, status, period_start, period_end, cancel_at FROM subscriptions WHERE user_id = ?1")
		.bind(userId)
		.first<{ tier: Tier; status: string; period_start: number; period_end: number; cancel_at: number | null }>();
	if (!row) return null;
	return { tier: row.tier, status: row.status, periodStart: row.period_start, periodEnd: row.period_end, cancelAt: row.cancel_at };
}

/** Whether a subscription gives its tier right now. */
export function isLive(sub: Subscription | null, now = Date.now()): sub is Subscription {
	return !!sub && sub.tier !== "free" && LIVE_STATUSES.has(sub.status) && sub.periodEnd > now;
}

/** Start of the UTC calendar month holding `now`: Free's allowance period. */
export function monthStart(now = Date.now()): number {
	const d = new Date(now);
	return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
}

export interface Plan {
	tier: Tier;
	/** When this allowance period started, unix ms. */
	periodStart: number;
	/** When the allowance next renews (or a paid plan ends), unix ms. */
	periodEnd: number;
}

/** The plan a user is on now, with its allowance period. Guests are Free. */
export async function planOf(db: D1Database, userId: string, now = Date.now()): Promise<Plan> {
	const sub = userId === "guest" ? null : await subscriptionOf(db, userId);
	if (isLive(sub, now)) return { tier: sub.tier, periodStart: sub.periodStart, periodEnd: sub.periodEnd };
	const start = monthStart(now);
	const d = new Date(start);
	return { tier: "free", periodStart: start, periodEnd: Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) };
}

/**
 * The user's plan, with its allowance granted for the current period. Called
 * before metered work: Free's allowance renews on the first request of a
 * month, and a paid one is granted here too if its renewal webhook is late.
 * Idempotent: one ledger row per period at most.
 */
export async function refreshAllowance(db: D1Database, userId: string, now = Date.now()): Promise<Plan> {
	const plan = await planOf(db, userId, now);
	if (userId !== "guest") await ensureAllowance(db, userId, TIERS[plan.tier].monthlyCredits, plan.periodStart, now);
	return plan;
}
