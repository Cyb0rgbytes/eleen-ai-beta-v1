-- Workspace (2026-12): projects, a library of generated images, and
-- scheduled tasks. Every table names its user, and every statement in
-- src/db/ filters on it, so an id from the client is only ever looked up
-- among the caller's own rows.

-- A project groups chats under shared instructions and files, which every
-- chat in it gets in its system prompt (src/chat/project.ts).
CREATE TABLE projects (
	id           TEXT    PRIMARY KEY, -- random UUID
	user_id      TEXT    NOT NULL REFERENCES users (user_id) ON DELETE CASCADE,
	name         TEXT    NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
	description  TEXT    NOT NULL DEFAULT '' CHECK (length(description) <= 500),
	instructions TEXT    NOT NULL DEFAULT '' CHECK (length(instructions) <= 8000),
	created_at   INTEGER NOT NULL,
	updated_at   INTEGER NOT NULL
);

CREATE INDEX projects_user ON projects (user_id, updated_at DESC);

-- Uploaded files (M5.2, R2 under u/{user_id}/) attached to a project. The
-- FileRef JSON is kept so the project page lists them without an R2 read.
CREATE TABLE project_files (
	project_id TEXT    NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
	user_id    TEXT    NOT NULL REFERENCES users (user_id) ON DELETE CASCADE,
	file_id    TEXT    NOT NULL,
	ref        TEXT    NOT NULL, -- FileRef JSON
	created_at INTEGER NOT NULL,
	PRIMARY KEY (project_id, file_id)
);

-- Deleting a project keeps its chats; they just leave the project.
ALTER TABLE conversations ADD COLUMN project_id TEXT REFERENCES projects (id) ON DELETE SET NULL;
CREATE INDEX conversations_project ON conversations (user_id, project_id, deleted_at, updated_at DESC);

-- Images a signed-in user generated in chat, stored in the MEDIA bucket
-- under i/{user_id}/{id}. Studio's videos stay in media_jobs; the Images
-- page lists both.
CREATE TABLE media_items (
	id              TEXT    PRIMARY KEY, -- random UUID
	user_id         TEXT    NOT NULL REFERENCES users (user_id) ON DELETE CASCADE,
	kind            TEXT    NOT NULL CHECK (kind IN ('image')),
	prompt          TEXT    NOT NULL CHECK (length(prompt) <= 4000),
	model           TEXT    NOT NULL,
	r2_key          TEXT    NOT NULL,
	content_type    TEXT    NOT NULL,
	created_at      INTEGER NOT NULL
);

CREATE INDEX media_items_user ON media_items (user_id, created_at DESC);

-- A prompt that runs on a schedule (src/chat/scheduled.ts, on the 5-minute
-- cron) and saves each answer into its own conversation. Times are kept in
-- the user's local wall clock (hour, minute, weekday) plus their UTC offset
-- in minutes when they saved it, and next_run_at is the UTC millisecond the
-- cron compares against.
CREATE TABLE scheduled_tasks (
	id              TEXT    PRIMARY KEY, -- random UUID
	user_id         TEXT    NOT NULL REFERENCES users (user_id) ON DELETE CASCADE,
	title           TEXT    NOT NULL CHECK (length(title) BETWEEN 1 AND 80),
	prompt          TEXT    NOT NULL CHECK (length(prompt) BETWEEN 1 AND 4000),
	model           TEXT    NOT NULL,
	cadence         TEXT    NOT NULL CHECK (cadence IN ('hourly', 'daily', 'weekly')),
	minute          INTEGER NOT NULL CHECK (minute BETWEEN 0 AND 59),
	hour            INTEGER NOT NULL DEFAULT 0 CHECK (hour BETWEEN 0 AND 23),
	weekday         INTEGER NOT NULL DEFAULT 0 CHECK (weekday BETWEEN 0 AND 6),
	tz_offset       INTEGER NOT NULL DEFAULT 0 CHECK (tz_offset BETWEEN -840 AND 840),
	enabled         INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
	next_run_at     INTEGER NOT NULL,
	conversation_id TEXT    REFERENCES conversations (id) ON DELETE SET NULL,
	last_run_at     INTEGER,
	last_status     TEXT    CHECK (last_status IN ('ok', 'error')),
	unread          INTEGER NOT NULL DEFAULT 0 CHECK (unread IN (0, 1)),
	created_at      INTEGER NOT NULL,
	updated_at      INTEGER NOT NULL
);

CREATE INDEX scheduled_tasks_user ON scheduled_tasks (user_id, created_at);
-- The cron's query: what is due, oldest first.
CREATE INDEX scheduled_tasks_due ON scheduled_tasks (enabled, next_run_at);
