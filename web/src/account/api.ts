/**
 * The browser's side of GET /api/v1/usage (src/shared/account.ts), checked
 * field by field like the other API clients.
 */
import { USAGE_BUCKETS, type Usage, type UsageBucket, type UsageQuota } from "../../../src/shared/account";
import { isTierName } from "../../../src/shared/tiers";
import { request } from "../api/client";

type Json = Record<string, unknown>;

const record = (value: unknown): Json | null =>
	typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : null;
const count = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0);

export function parseUsage(value: unknown): Usage | null {
	const u = record(value);
	if (!u || !Array.isArray(u.quotas)) return null;
	const quotas: UsageQuota[] = [];
	for (const raw of u.quotas) {
		const q = record(raw);
		if (!q || !(USAGE_BUCKETS as readonly unknown[]).includes(q.bucket)) continue;
		quotas.push({ bucket: q.bucket as UsageBucket, used: count(q.used), limit: count(q.limit) });
	}
	return {
		quotas,
		resetSeconds: count(u.resetSeconds),
		credits: count(u.credits),
		allowance: count(u.allowance),
		allowanceTotal: count(u.allowanceTotal),
		purchased: count(u.purchased),
		renewsAt: count(u.renewsAt),
		plan: isTierName(u.plan) ? u.plan : "free",
	};
}

export async function getUsage(signal?: AbortSignal): Promise<Usage> {
	const response = await request("/api/v1/usage", { auth: true, timeoutMs: 10_000, signal });
	const usage = parseUsage(record(await response.json())?.usage);
	if (!usage) throw new Error("Malformed usage response");
	return usage;
}
