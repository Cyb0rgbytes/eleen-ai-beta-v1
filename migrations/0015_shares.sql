-- Public links to saved chats.
--
-- A row makes one conversation readable by anyone who has its link, up to one
-- message: leaf_id. Reading walks parent_id up from there, so what is written
-- later, and every other branch, stays private until the owner updates the
-- link. No message is copied, so deleting the chat ends the link.
--
-- id is the secret in the URL: 128 random bits. Never a conversation id, which
-- the owner's own requests carry. Deleting the row is how a link is revoked;
-- sharing again makes a new id, so an old link never comes back.
CREATE TABLE shares (
	id              TEXT    PRIMARY KEY, -- 22 characters of base64url
	user_id         TEXT    NOT NULL REFERENCES users (user_id) ON DELETE CASCADE,
	conversation_id TEXT    NOT NULL UNIQUE REFERENCES conversations (id) ON DELETE CASCADE,
	leaf_id         TEXT    NOT NULL REFERENCES messages (id) ON DELETE CASCADE,
	title           TEXT    NOT NULL DEFAULT '' CHECK (length(title) <= 200), -- as it was when shared
	created_at      INTEGER NOT NULL,
	updated_at      INTEGER NOT NULL
);

-- For the cascades: SQLite looks these up on every delete of a parent row.
CREATE INDEX shares_user ON shares (user_id);
CREATE INDEX shares_leaf ON shares (leaf_id);
