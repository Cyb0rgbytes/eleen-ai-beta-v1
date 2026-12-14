-- Artifacts (2026-12): documents, decks, sheets, dashboards, designs, sites
-- and apps the model writes as one HTML file inside <artifact> in a reply
-- (src/shared/artifacts.ts). The HTML stays in the message it came in; this
-- is only the index the Library's Artifacts tab lists. A conversation's
-- purge takes its artifacts with it.
CREATE TABLE artifacts (
	id              TEXT    PRIMARY KEY, -- random UUID
	user_id         TEXT    NOT NULL REFERENCES users (user_id) ON DELETE CASCADE,
	conversation_id TEXT    NOT NULL REFERENCES conversations (id) ON DELETE CASCADE,
	message_id      TEXT    NOT NULL,
	position        INTEGER NOT NULL CHECK (position >= 0), -- its order within the reply
	kind            TEXT    NOT NULL CHECK (kind IN ('doc', 'slides', 'sheet', 'data', 'design', 'website', 'app', 'whiteboard')),
	title           TEXT    NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
	created_at      INTEGER NOT NULL,
	UNIQUE (message_id, position)
);

CREATE INDEX artifacts_user ON artifacts (user_id, created_at DESC);
