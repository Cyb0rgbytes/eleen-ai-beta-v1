/**
 * Credits (migrations/0005_credits.sql, 0010_billing.sql).
 *
 * Two pools per user: the tier's monthly `allowance`, which lapses when the
 * next period starts, and purchased credits (`balance`), which last 12
 * months. Spending draws on the allowance first.
 *
 * Paid work holds credits, then either settles (they are spent, or only part
 * of them: a chat holds its worst case and settles what it used) or releases
 * (they come back). Every change is one ledger INSERT guarded in its own
 * SELECT, and a trigger applies both of its deltas to the balance, so the
 * check and the write cannot be separated, the same reasoning as CONSUME_SQL
 * in ratelimit.ts.
 *
 * Unique indexes make each step idempotent. No row back means the step did
 * not happen now, so the caller reads the ledger to learn why: that is what
 * lets a webhook be delivered twice, and a retry after an error charge once.
 *
 * Nothing here catches a database error. Credits fail closed: if D1 is down
 * the error reaches the caller and no paid work starts.
 */

export type HoldResult =
	| { ok: true; balance: number; replayed: boolean }
	| { ok: false; reason: "insufficient" | "conflict" };

/** How a hold ended, as far as the ledger knows. */
export type HoldState = "open" | "charged" | "released" | "missing";

/** Purchased credits still usable at ?4: none once they have expired. */
const USABLE_PURCHASED = "CASE WHEN b.expires_at IS NULL OR b.expires_at > ?4 THEN b.balance ELSE 0 END";
/** The part of ?2 the allowance covers. */
const FROM_ALLOWANCE = "MIN(b.allowance, ?2)";

const HOLD_SQL = `
INSERT INTO credit_ledger (user_id, kind, delta, balance_after, allowance_delta, allowance_after, reference, created_at)
SELECT ?1, 'hold',
	-(?2 - ${FROM_ALLOWANCE}), b.balance - (?2 - ${FROM_ALLOWANCE}),
	-${FROM_ALLOWANCE}, b.allowance - ${FROM_ALLOWANCE},
	?3, ?4
FROM credit_balance b
WHERE b.user_id = ?1
	AND b.shortfall = 0
	AND b.allowance + ${USABLE_PURCHASED} >= ?2
ON CONFLICT DO NOTHING
RETURNING seq`;

const HELD_SQL = "SELECT user_id, delta + allowance_delta AS total FROM credit_ledger WHERE reference = ?1 AND kind = 'hold'";

/** The credits a hold set aside, as a positive SQL expression over hold row h. */
const HELD = "(-(h.delta + h.allowance_delta))";
/** What a settle gives back: the hold less what was used (?3, NULL for all of it). */
const REFUND = `MAX(0, ${HELD} - COALESCE(?3, ${HELD}))`;

/**
 * A terminal entry for an existing hold. `purchased` and `allowance` are SQL
 * expressions over hold row h for what goes back to each pool.
 */
function closeSql(kind: "charge" | "release", purchased: string, allowance: string): string {
	return `
INSERT INTO credit_ledger (user_id, kind, delta, balance_after, allowance_delta, allowance_after, reference, created_at)
SELECT h.user_id, '${kind}', ${purchased}, b.balance + ${purchased}, ${allowance}, b.allowance + ${allowance}, h.reference, ?2
FROM credit_ledger h
JOIN credit_balance b ON b.user_id = h.user_id
WHERE h.reference = ?1 AND h.kind = 'hold'
ON CONFLICT DO NOTHING
RETURNING balance_after`;
}

/**
 * Spent. Anything held beyond what was used goes back, to the purchased pool
 * first (it lasts longer), then to the allowance.
 */
const SETTLE_SQL = closeSql("charge", `MIN(-h.delta, ${REFUND})`, `${REFUND} - MIN(-h.delta, ${REFUND})`);
/** All of it comes back, each pool what it gave. */
const RELEASE_SQL = closeSql("release", "-h.delta", "-h.allowance_delta");

/** Set aside `amount` credits against `reference`. Holding the same reference again is a no-op. */
export async function hold(
	db: D1Database,
	userId: string,
	amount: number,
	reference: string,
	now = Date.now(),
): Promise<HoldResult> {
	if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error("A hold must be a positive whole number of credits");

	const row = await db.prepare(HOLD_SQL).bind(userId, amount, reference, now).first<{ seq: number }>();
	if (row) return { ok: true, balance: await balance(db, userId, now), replayed: false };

	const held = await db.prepare(HELD_SQL).bind(reference).first<{ user_id: string; total: number }>();
	if (!held) return { ok: false, reason: "insufficient" };
	// The same reference for another user or price is a bug, never a replay.
	if (held.user_id !== userId || held.total !== -amount) return { ok: false, reason: "conflict" };
	return { ok: true, balance: await balance(db, userId, now), replayed: true };
}

/** What became of a hold. */
export async function holdState(db: D1Database, reference: string): Promise<HoldState> {
	const { results } = await db
		.prepare("SELECT kind FROM credit_ledger WHERE reference = ?1 AND kind IN ('hold', 'charge', 'release')")
		.bind(reference)
		.all<{ kind: string }>();
	const kinds = results.map((row) => row.kind);
	if (kinds.includes("charge")) return "charged";
	if (kinds.includes("release")) return "released";
	return kinds.includes("hold") ? "open" : "missing";
}

/**
 * Spend a hold: all of it, or `used` credits of it, the rest coming back.
 * Returns what the hold ended as: "charged" when it is spent, and "released"
 * when a refund got there first. A success that arrives after a refund must
 * not debit: the caller delivers it free and raises an alert.
 */
export async function settle(db: D1Database, reference: string, now = Date.now(), used?: number): Promise<HoldState> {
	if (used !== undefined && (!Number.isSafeInteger(used) || used < 0)) throw new Error("Credits used must be a whole number");
	await db
		.prepare(SETTLE_SQL)
		.bind(reference, now, used ?? null)
		.run();
	return holdState(db, reference);
}

/** Give a hold back. Returns "charged" when it was already spent, in which case nothing moved. */
export async function release(db: D1Database, reference: string, now = Date.now()): Promise<HoldState> {
	await db.prepare(RELEASE_SQL).bind(reference, now).run();
	return holdState(db, reference);
}

const ENSURE_ROW_SQL = "INSERT INTO credit_balance (user_id, balance, updated_at) VALUES (?1, 0, ?2) ON CONFLICT DO NOTHING";

/**
 * Add credits, once per reference: an owner grant or a paid order. `expiresAt`
 * can only push the balance's expiry later. Returns false for a replay.
 */
export async function addCredits(
	db: D1Database,
	userId: string,
	kind: "grant" | "purchase",
	amount: number,
	reference: string,
	expiresAt: number | null,
	now = Date.now(),
): Promise<boolean> {
	if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error("Credits must be a positive whole number");

	const [, inserted] = await db.batch<{ balance_after: number }>([
		db.prepare(ENSURE_ROW_SQL).bind(userId, now),
		db
			.prepare(
				`INSERT INTO credit_ledger (user_id, kind, delta, balance_after, allowance_after, reference, expires_at, created_at)
				SELECT ?1, ?2, ?3, b.balance + ?3, b.allowance, ?4, ?5, ?6
				FROM credit_balance b
				WHERE b.user_id = ?1
				ON CONFLICT DO NOTHING
				RETURNING balance_after`,
			)
			.bind(userId, kind, amount, reference, expiresAt, now),
	]);
	return inserted.results.length > 0;
}

/**
 * Start a new allowance period: what is left of the last one lapses, and
 * `credits` are granted for the period starting at `periodStart` (unix ms).
 * Idempotent and monotonic: a period that is not newer than the current one
 * changes nothing, so a repeated or late webhook can't grant twice or roll
 * the allowance back. Returns true when this call granted it.
 */
export async function ensureAllowance(
	db: D1Database,
	userId: string,
	credits: number,
	periodStart: number,
	now = Date.now(),
): Promise<boolean> {
	if (!Number.isSafeInteger(credits) || credits < 0) throw new Error("An allowance must be a whole number of credits");
	if (!Number.isSafeInteger(periodStart)) throw new Error("A period starts at a whole unix ms");

	const reference = `period:${userId}:${periodStart}`;
	const newer = "(b.allowance_period_start IS NULL OR b.allowance_period_start < ?3)";
	const results = await db.batch<{ seq: number }>([
		db.prepare(ENSURE_ROW_SQL).bind(userId, now),
		db
			.prepare(
				`INSERT INTO credit_ledger (user_id, kind, delta, balance_after, allowance_delta, allowance_after, reference, created_at)
				SELECT ?1, 'lapse', 0, b.balance, -b.allowance, 0, ?2, ?4
				FROM credit_balance b
				WHERE b.user_id = ?1 AND b.allowance > 0 AND ${newer}
				ON CONFLICT DO NOTHING
				RETURNING seq`,
			)
			.bind(userId, reference, periodStart, now),
		db
			.prepare(
				`INSERT INTO credit_ledger (user_id, kind, delta, balance_after, allowance_delta, allowance_after, reference, created_at)
				SELECT ?1, 'allowance', 0, b.balance, ?5, b.allowance + ?5, ?2, ?4
				FROM credit_balance b
				WHERE b.user_id = ?1 AND ${newer}
				ON CONFLICT DO NOTHING
				RETURNING seq`,
			)
			.bind(userId, reference, periodStart, now, credits),
		db
			.prepare(`UPDATE credit_balance AS b SET allowance_period_start = ?2 WHERE b.user_id = ?1 AND ${newer.replaceAll("?3", "?2")}`)
			.bind(userId, periodStart),
	]);
	return (results[2]?.results.length ?? 0) > 0;
}

/**
 * Take back the credits of a refunded or charged-back order, once per
 * reference. Some may be spent already, and the balance can't go below zero,
 * so what can't be taken is recorded as a shortfall, which blocks new holds
 * until the owner resolves it. Both land in one statement. The allowance is
 * not purchased and is never taken.
 */
export async function reverseCredits(
	db: D1Database,
	userId: string,
	kind: "refund" | "chargeback",
	amount: number,
	reference: string,
	now = Date.now(),
): Promise<void> {
	await db
		.prepare(
			`INSERT INTO credit_ledger (user_id, kind, delta, balance_after, allowance_after, reference, shortfall, created_at)
			SELECT ?1, ?2, -MIN(b.balance, ?3), b.balance - MIN(b.balance, ?3), b.allowance, ?4, ?3 - MIN(b.balance, ?3), ?5
			FROM credit_balance b
			WHERE b.user_id = ?1
			ON CONFLICT DO NOTHING`,
		)
		.bind(userId, kind, amount, reference, now)
		.run();
}

export interface Balances {
	/** Left of this period's allowance. */
	allowance: number;
	/** Purchased credits still usable (zero once expired). */
	purchased: number;
	/** Start of the allowance period, unix ms, or null before the first. */
	periodStart: number | null;
}

/** Both pools. */
export async function balances(db: D1Database, userId: string, now = Date.now()): Promise<Balances> {
	const row = await db
		.prepare("SELECT balance, expires_at, allowance, allowance_period_start FROM credit_balance WHERE user_id = ?1")
		.bind(userId)
		.first<{ balance: number; expires_at: number | null; allowance: number; allowance_period_start: number | null }>();
	if (!row) return { allowance: 0, purchased: 0, periodStart: null };
	return {
		allowance: row.allowance,
		purchased: row.expires_at !== null && row.expires_at <= now ? 0 : row.balance,
		periodStart: row.allowance_period_start,
	};
}

/** The caller's spendable credits: the allowance plus unexpired purchases. */
export async function balance(db: D1Database, userId: string, now = Date.now()): Promise<number> {
	const { allowance, purchased } = await balances(db, userId, now);
	return allowance + purchased;
}
