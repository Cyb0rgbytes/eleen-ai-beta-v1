/**
 * The subscription tiers (2026-12), shared by the Worker and the browser.
 * Prices are what the plans page shows; the provider's catalog charges them
 * (src/billing/catalog.ts). Credits: 1 credit is worth about $0.01.
 */

export const TIER_NAMES = ["free", "pro", "max"] as const;
export type Tier = (typeof TIER_NAMES)[number];

export interface TierInfo {
	/** Monthly price in US cents. */
	priceCents: number;
	/** Credits granted each period; the unused part lapses. */
	monthlyCredits: number;
	/** Most conversation sent to a model, in estimated tokens. */
	maxContextTokens: number;
	/** Video generation (Studio). */
	video: boolean;
}

export const TIERS: Record<Tier, TierInfo> = {
	free: { priceCents: 0, monthlyCredits: 100, maxContextTokens: 8_000, video: false },
	pro: { priceCents: 2000, monthlyCredits: 2000, maxContextTokens: 32_000, video: false },
	max: { priceCents: 5000, monthlyCredits: 6000, maxContextTokens: 128_000, video: true },
};

/** Order, for "at least this tier" checks. */
export function tierRank(tier: Tier): number {
	return TIER_NAMES.indexOf(tier);
}

export function isTierName(value: unknown): value is Tier {
	return typeof value === "string" && (TIER_NAMES as readonly string[]).includes(value);
}
