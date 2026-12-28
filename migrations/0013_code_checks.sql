-- The code checker (2026-12, src/harness, src/api/check.ts). Additive only.
--
-- One row per check, so its steps run once each and in order. It holds no
-- text: the draft and the correction are kept as SHA-256, which is enough to
-- refuse a step about anything else. Rows older than a day are pruned.
CREATE TABLE code_checks (
	id              TEXT    PRIMARY KEY,
	user_id         TEXT    NOT NULL,
	step            TEXT    NOT NULL CHECK (step IN ('tests', 'reviewed', 'fixed', 'closed')),
	author          TEXT    NOT NULL,           -- the model that wrote the draft
	draft_hash      TEXT    NOT NULL,
	revision_hash   TEXT,
	conversation_id TEXT,                       -- set when the reply is saved
	message_id      TEXT,
	tests           INTEGER NOT NULL DEFAULT 0, -- how many were written
	before          TEXT,                       -- numbers only: scores, tests passed, tests set aside
	created_at      INTEGER NOT NULL
);
CREATE INDEX code_checks_created ON code_checks (created_at);

-- What checking has committed to spend on one UTC day, in millionths of a
-- dollar. Apart from studio_spend, so neither can use up the other's ceiling.
CREATE TABLE code_spend (
	day    TEXT    PRIMARY KEY, -- YYYY-MM-DD
	micros INTEGER NOT NULL CHECK (micros >= 0)
);
