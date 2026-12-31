/**
 * Public links to saved chats (migrations/0015_shares.sql).
 *
 * The owner's statements filter by user_id like the rest of src/db. The two
 * public ones take only the link's token, and are the only queries in the app
 * that read a conversation without knowing whose it is: they select exactly
 * the columns a stranger may see.
 */
import type { SharedChat } from "../shared/share";
import { parseFiles } from "./messages";

export interface ShareRow {
	id: string;
	leaf_id: string;
	title: string;
	created_at: number;
	updated_at: number;
}

const COLUMNS = "id, leaf_id, title, created_at, updated_at";

function newToken(): string {
	const bytes = crypto.getRandomValues(new Uint8Array(16));
	return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function getShare(db: D1Database, userId: string, conversationId: string): Promise<ShareRow | null> {
	return db
		.prepare(`SELECT ${COLUMNS} FROM shares WHERE conversation_id = ? AND user_id = ?`)
		.bind(conversationId, userId)
		.first<ShareRow>();
}

/**
 * Share a conversation up to `leafId`, keeping the link it already has. One
 * statement checks that the live conversation and the message are the
 * caller's; null when they are not.
 */
export async function putShare(
	db: D1Database,
	userId: string,
	conversationId: string,
	leafId: string,
	now = Date.now(),
): Promise<ShareRow | null> {
	return db
		.prepare(
			`INSERT INTO shares (id, user_id, conversation_id, leaf_id, title, created_at, updated_at)
			SELECT ?1, c.user_id, c.id, m.id, c.title, ?5, ?5
			FROM conversations c JOIN messages m ON m.conversation_id = c.id AND m.user_id = c.user_id
			WHERE c.id = ?2 AND c.user_id = ?3 AND c.deleted_at IS NULL AND m.id = ?4
			ON CONFLICT (conversation_id) DO UPDATE
				SET leaf_id = excluded.leaf_id, title = excluded.title, updated_at = excluded.updated_at
			RETURNING ${COLUMNS}`,
		)
		.bind(newToken(), conversationId, userId, leafId, now)
		.first<ShareRow>();
}

export async function deleteShare(db: D1Database, userId: string, conversationId: string): Promise<boolean> {
	const result = await db.prepare("DELETE FROM shares WHERE conversation_id = ? AND user_id = ?").bind(conversationId, userId).run();
	return result.meta.changes > 0;
}

/** A working link's title, or null when there is no such link. Public. */
export async function sharedTitle(db: D1Database, token: string): Promise<string | null> {
	const row = await db
		.prepare(
			`SELECT s.title FROM shares s JOIN conversations c ON c.id = s.conversation_id
			WHERE s.id = ? AND c.deleted_at IS NULL`,
		)
		.bind(token)
		.first<{ title: string }>();
	return row ? row.title : null;
}

/** The chat behind a link: the shared message and what led to it, oldest first. Public. */
export async function readShared(db: D1Database, token: string): Promise<SharedChat | null> {
	const { results } = await db
		.prepare(
			`WITH RECURSIVE thread (conversation_id, parent_id, role, content, files, seq, title, shared_at) AS (
				SELECT m.conversation_id, m.parent_id, m.role, m.content, m.files, m.seq, s.title, s.updated_at
				FROM shares s
				JOIN conversations c ON c.id = s.conversation_id AND c.deleted_at IS NULL
				JOIN messages m ON m.id = s.leaf_id AND m.conversation_id = s.conversation_id
				WHERE s.id = ?1
				UNION ALL
				SELECT m.conversation_id, m.parent_id, m.role, m.content, m.files, m.seq, t.title, t.shared_at
				FROM thread t JOIN messages m ON m.id = t.parent_id AND m.conversation_id = t.conversation_id AND m.seq < t.seq
			)
			SELECT role, content, files, title, shared_at FROM thread ORDER BY seq`,
		)
		.bind(token)
		.all<{ role: "user" | "assistant"; content: string; files: string | null; title: string; shared_at: number }>();
	const first = results[0];
	if (!first) return null;
	return {
		title: first.title,
		sharedAt: first.shared_at,
		messages: results.map((row) => {
			const attachments = parseFiles(row.files).length;
			return { role: row.role, content: row.content, ...(attachments ? { attachments } : {}) };
		}),
	};
}
