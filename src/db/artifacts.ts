/**
 * The artifacts index (migrations/0009_artifacts.sql): one row per complete
 * artifact in a saved reply, for the Library. The HTML itself stays in the
 * message. Every statement filters on the caller.
 */
import { splitArtifacts, type ArtifactKind, type ArtifactSummary } from "../shared/artifacts";

/** The Library lists this many; older ones stay in their chats. */
export const ARTIFACT_PAGE = 200;

interface ArtifactRow {
	id: string;
	kind: ArtifactKind;
	title: string;
	conversation_id: string;
	message_id: string;
	position: number;
	created_at: number;
}

/**
 * Index the complete artifacts in a finished reply. A reply is finished
 * once, and (message_id, position) is unique, so a retry adds nothing.
 * Returns how many were indexed.
 */
export async function indexArtifacts(
	db: D1Database,
	userId: string,
	conversationId: string,
	messageId: string,
	content: string,
	now = Date.now(),
): Promise<number> {
	if (!/<artifact\b/i.test(content)) return 0;
	const complete = splitArtifacts(content).artifacts.filter((a) => a.complete && a.html.trim());
	if (!complete.length) return 0;
	await db.batch(
		complete.map((artifact, position) =>
			db
				.prepare(
					`INSERT INTO artifacts (id, user_id, conversation_id, message_id, position, kind, title, created_at)
					 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
					 ON CONFLICT (message_id, position) DO NOTHING`,
				)
				.bind(crypto.randomUUID(), userId, conversationId, messageId, position, artifact.kind, artifact.title, now),
		),
	);
	return complete.length;
}

/** The caller's artifacts, newest first, leaving out chats in the bin. */
export async function listArtifacts(db: D1Database, userId: string): Promise<ArtifactSummary[]> {
	const { results } = await db
		.prepare(
			`SELECT a.id, a.kind, a.title, a.conversation_id, a.message_id, a.position, a.created_at
			 FROM artifacts a
			 JOIN conversations c ON c.id = a.conversation_id AND c.user_id = a.user_id
			 WHERE a.user_id = ?1 AND c.deleted_at IS NULL
			 ORDER BY a.created_at DESC
			 LIMIT ${ARTIFACT_PAGE}`,
		)
		.bind(userId)
		.all<ArtifactRow>();
	return results.map((row) => ({
		id: row.id,
		kind: row.kind,
		title: row.title,
		conversationId: row.conversation_id,
		messageId: row.message_id,
		position: row.position,
		createdAt: row.created_at,
	}));
}
