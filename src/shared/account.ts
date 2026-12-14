/**
 * The account menu's contract (2026-12): GET /api/v1/usage.
 *
 *   200 { usage: Usage }   signed in only; 401 otherwise.
 *
 * Usage is this hour's count in each quota a person meets in the chat
 * (src/lib/ratelimit.ts RULES, the signed-in tier), and the Studio credit
 * balance (src/lib/credits.ts). Every quota is hourly, so one reset time
 * covers them all.
 */

/** The quotas the Usage dialog shows, in its order. */
export const USAGE_BUCKETS = ["chat", "image", "search", "voice", "upload", "compare"] as const;
export type UsageBucket = (typeof USAGE_BUCKETS)[number];

export interface UsageQuota {
	bucket: UsageBucket;
	used: number;
	limit: number;
}

export interface Usage {
	quotas: UsageQuota[];
	/** Seconds until every quota resets. */
	resetSeconds: number;
	/** Studio credits left. */
	credits: number;
	/** "studio" when the account holds Studio credits, otherwise "free". */
	plan: "free" | "studio";
}

/** The fullest quota, as a whole percentage, for the menu's "Usage 12%". */
export function usagePercent(usage: Pick<Usage, "quotas">): number {
	let most = 0;
	for (const quota of usage.quotas) {
		if (quota.limit > 0) most = Math.max(most, quota.used / quota.limit);
	}
	return Math.min(100, Math.round(most * 100));
}
