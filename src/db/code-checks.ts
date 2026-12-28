/** The steps of a code check (migrations/0013): each runs once, in order, for its owner. */
import type { Standing } from "../harness/decide";
import { normalizeForSearch } from "./search";

export type CheckStep = "tests" | "reviewed" | "fixed" | "closed";

export interface CheckRow {
	id: string;
	author: string;
	draft_hash: string;
	revision_hash: string | null;
	conversation_id: string | null;
	message_id: string | null;
	tests: number;
	before: string | null;
}

const DAY_MS = 86_400_000;
/** A check left alone this long is over. */
const STEP_MS = 15 * 60_000;

export async function hashText(text: string): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text.trim()));
	return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function createCheck(
	db: D1Database,
	userId: string,
	check: { id: string; author: string; draftHash: string; tests: number; conversationId: string | null; messageId: string | null },
	now = Date.now(),
): Promise<void> {
	await db.batch([
		db.prepare("DELETE FROM code_checks WHERE created_at < ?1").bind(now - DAY_MS),
		db
			.prepare("INSERT INTO code_checks (id, user_id, step, author, draft_hash, conversation_id, message_id, tests, created_at) VALUES (?1, ?2, 'tests', ?3, ?4, ?5, ?6, ?7, ?8)")
			.bind(check.id, userId, check.author, check.draftHash, check.conversationId, check.messageId, check.tests, now),
	]);
}

/** Move a check on from `from`, or null: not theirs, not there yet, done already, too old, or about another draft. */
export async function takeStep(db: D1Database, userId: string, id: string, from: CheckStep, to: CheckStep, draftHash: string, now = Date.now()): Promise<CheckRow | null> {
	return db
		.prepare(
			`UPDATE code_checks SET step = ?4 WHERE id = ?1 AND user_id = ?2 AND step = ?3 AND draft_hash = ?5 AND created_at > ?6
			RETURNING id, author, draft_hash, revision_hash, conversation_id, message_id, tests, before`,
		)
		.bind(id, userId, from, to, draftHash, now - STEP_MS)
		.first<CheckRow>();
}

export async function closeCheck(db: D1Database, id: string): Promise<void> {
	await db.prepare("UPDATE code_checks SET step = 'closed' WHERE id = ?1").bind(id).run();
}

export async function saveStanding(db: D1Database, id: string, before: Standing): Promise<void> {
	await db.prepare("UPDATE code_checks SET before = ?2 WHERE id = ?1").bind(id, JSON.stringify(before)).run();
}

export async function saveRevision(db: D1Database, id: string, hash: string): Promise<void> {
	await db.prepare("UPDATE code_checks SET revision_hash = ?2 WHERE id = ?1").bind(id, hash).run();
}

/** Put the correction in the saved reply, if it still says what was checked. */
export async function replaceReply(db: D1Database, userId: string, check: CheckRow, draft: string, revision: string): Promise<void> {
	if (!check.conversation_id || !check.message_id) return;
	await db
		.prepare(
			`UPDATE messages SET content = ?4, search_text = ?5
			WHERE id = ?1 AND conversation_id = ?2 AND user_id = ?3 AND role = 'assistant' AND status = 'complete' AND TRIM(content, char(9, 10, 13, 32)) = ?6`,
		)
		.bind(check.message_id, check.conversation_id, userId, revision, normalizeForSearch(revision), draft.trim())
		.run();
}
