-- Billing v2 (2026-12): paid tiers, a monthly credit allowance, and a log of
-- what every inference cost. See src/lib/credits.ts and src/lib/tiers.ts.
--
-- Two pools per user, both on credit_balance:
--   balance    purchased credits (top-up packs, grants): last 12 months
--   allowance  the tier's monthly credits: the unused part lapses when the
--              next period starts
-- A hold draws on the allowance first. Every change is still one ledger row,
-- and the trigger applies both of its deltas, so no pool moves on its own.

ALTER TABLE credit_balance ADD COLUMN allowance INTEGER NOT NULL DEFAULT 0 CHECK (allowance >= 0);
-- Start of the period the allowance was granted for, unix ms. NULL: never granted.
ALTER TABLE credit_balance ADD COLUMN allowance_period_start INTEGER;

-- credit_ledger gets the allowance side, and two kinds: 'allowance' (the
-- monthly grant) and 'lapse' (what was left of it). SQLite can't change a
-- CHECK in place, so the table is rebuilt; every row keeps its seq. DROP
-- TABLE takes the old triggers with it; it doesn't fire the delete trigger.
CREATE TABLE credit_ledger_v2 (
	seq             INTEGER PRIMARY KEY AUTOINCREMENT,
	user_id         TEXT    NOT NULL,
	kind            TEXT    NOT NULL CHECK (kind IN ('purchase', 'grant', 'hold', 'charge', 'release', 'refund', 'chargeback', 'expire', 'allowance', 'lapse')),
	delta           INTEGER NOT NULL,           -- change to the purchased pool
	balance_after   INTEGER NOT NULL,
	allowance_delta INTEGER NOT NULL DEFAULT 0, -- change to the allowance
	allowance_after INTEGER,                    -- NULL on rows from before 0010
	reference       TEXT    NOT NULL,
	expires_at      INTEGER,
	shortfall       INTEGER NOT NULL DEFAULT 0,
	created_at      INTEGER NOT NULL,
	UNIQUE (reference, kind)
);

INSERT INTO credit_ledger_v2 (seq, user_id, kind, delta, balance_after, reference, expires_at, shortfall, created_at)
SELECT seq, user_id, kind, delta, balance_after, reference, expires_at, shortfall, created_at FROM credit_ledger;

DROP TABLE credit_ledger;
ALTER TABLE credit_ledger_v2 RENAME TO credit_ledger;

CREATE UNIQUE INDEX credit_ledger_terminal ON credit_ledger (reference) WHERE kind IN ('charge', 'release');
CREATE INDEX credit_ledger_user ON credit_ledger (user_id, seq);

CREATE TRIGGER credit_ledger_apply AFTER INSERT ON credit_ledger BEGIN
	UPDATE credit_balance
	SET balance = balance + NEW.delta,
		allowance = allowance + NEW.allowance_delta,
		expires_at = CASE
			WHEN NEW.expires_at IS NULL THEN expires_at
			ELSE MAX(COALESCE(expires_at, 0), NEW.expires_at)
		END,
		shortfall = shortfall + NEW.shortfall,
		updated_at = NEW.created_at
	WHERE user_id = NEW.user_id;
END;

CREATE TRIGGER credit_ledger_no_update BEFORE UPDATE ON credit_ledger BEGIN
	SELECT RAISE(ABORT, 'credit_ledger is append-only');
END;

CREATE TRIGGER credit_ledger_no_delete BEFORE DELETE ON credit_ledger BEGIN
	SELECT RAISE(ABORT, 'credit_ledger is append-only');
END;

-- One subscription per user, mirrored from the payment provider's webhooks.
-- No foreign key to users: billing evidence outlives the account (0005).
CREATE TABLE subscriptions (
	user_id         TEXT    PRIMARY KEY,
	provider        TEXT    NOT NULL,
	provider_sub_id TEXT    NOT NULL UNIQUE,
	tier            TEXT    NOT NULL CHECK (tier IN ('free', 'pro', 'max')),
	status          TEXT    NOT NULL CHECK (status IN ('active', 'trialing', 'past_due', 'paused', 'canceled')),
	period_start    INTEGER NOT NULL, -- unix ms
	period_end      INTEGER NOT NULL,
	cancel_at       INTEGER,          -- set when it ends at period_end
	updated_at      INTEGER NOT NULL
);

-- What each inference cost, at our price table, and what it was charged.
-- Read by the admin view; never shown to other users.
CREATE TABLE usage_logs (
	id             TEXT    PRIMARY KEY, -- the hold's reference when there is one
	user_id        TEXT    NOT NULL,    -- 'guest' for signed-out use
	kind           TEXT    NOT NULL CHECK (kind IN ('chat', 'image', 'audio', 'video', 'utility')),
	model          TEXT    NOT NULL,
	input_tokens   INTEGER NOT NULL DEFAULT 0,
	output_tokens  INTEGER NOT NULL DEFAULT 0,
	units          REAL    NOT NULL DEFAULT 0, -- images, seconds or minutes, by kind
	cost_micros    INTEGER NOT NULL CHECK (cost_micros >= 0),
	credits        INTEGER NOT NULL CHECK (credits >= 0),
	gateway_log_id TEXT,
	created_at     INTEGER NOT NULL
);

CREATE INDEX usage_logs_user ON usage_logs (user_id, created_at);
CREATE INDEX usage_logs_model ON usage_logs (model, created_at);
