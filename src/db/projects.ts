/**
 * Projects (workspace, 2026-12). Every statement names the user, so an id
 * from the client is only ever looked up among the caller's own rows.
 */
import type { FileRef } from "../shared/files";
import type { Project } from "../shared/workspace";

interface ProjectRow {
	id: string;
	name: string;
	description: string;
	instructions: string;
	created_at: number;
	updated_at: number;
	chat_count: number;
}

const SELECT = `SELECT p.id, p.name, p.description, p.instructions, p.created_at, p.updated_at,
	(SELECT COUNT(*) FROM conversations c WHERE c.project_id = p.id AND c.user_id = p.user_id AND c.deleted_at IS NULL) AS chat_count
	FROM projects p`;

function toProject(row: ProjectRow): Project {
	return {
		id: row.id,
		name: row.name,
		description: row.description,
		instructions: row.instructions,
		createdAt: row.created_at,
		updatedAt: row.updated_at,
		chatCount: row.chat_count,
	};
}

export async function listProjects(db: D1Database, userId: string): Promise<Project[]> {
	const { results } = await db.prepare(`${SELECT} WHERE p.user_id = ? ORDER BY p.updated_at DESC`).bind(userId).all<ProjectRow>();
	return results.map(toProject);
}

export async function countProjects(db: D1Database, userId: string): Promise<number> {
	const row = await db.prepare("SELECT COUNT(*) AS n FROM projects WHERE user_id = ?").bind(userId).first<{ n: number }>();
	return row?.n ?? 0;
}

export async function getProject(db: D1Database, userId: string, id: string): Promise<Project | null> {
	const row = await db.prepare(`${SELECT} WHERE p.id = ? AND p.user_id = ?`).bind(id, userId).first<ProjectRow>();
	return row ? toProject(row) : null;
}

export async function createProject(
	db: D1Database,
	userId: string,
	fields: { name: string; description: string; instructions: string },
	now = Date.now(),
): Promise<Project> {
	const id = crypto.randomUUID();
	await db
		.prepare(
			`INSERT INTO projects (id, user_id, name, description, instructions, created_at, updated_at)
			VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)`,
		)
		.bind(id, userId, fields.name, fields.description, fields.instructions, now)
		.run();
	return { id, ...fields, createdAt: now, updatedAt: now, chatCount: 0 };
}

/** Null when the project is not the caller's. */
export async function updateProject(
	db: D1Database,
	userId: string,
	id: string,
	patch: { name?: string; description?: string; instructions?: string },
	now = Date.now(),
): Promise<Project | null> {
	const changed = await db
		.prepare(
			`UPDATE projects SET
				name = COALESCE(?3, name),
				description = COALESCE(?4, description),
				instructions = COALESCE(?5, instructions),
				updated_at = ?6
			WHERE id = ?1 AND user_id = ?2`,
		)
		.bind(id, userId, patch.name ?? null, patch.description ?? null, patch.instructions ?? null, now)
		.run();
	if (!changed.meta.changes) return null;
	return getProject(db, userId, id);
}

/** Its chats stay, outside any project (ON DELETE SET NULL). */
export async function deleteProject(db: D1Database, userId: string, id: string): Promise<boolean> {
	// D1 enforces foreign keys, but set the chats free explicitly so the
	// result does not depend on that pragma.
	const [, deleted] = await db.batch([
		db.prepare("UPDATE conversations SET project_id = NULL WHERE project_id = ?1 AND user_id = ?2").bind(id, userId),
		db.prepare("DELETE FROM projects WHERE id = ?1 AND user_id = ?2").bind(id, userId),
	]);
	return (deleted?.meta.changes ?? 0) > 0;
}

/** Touch the project so it sorts first: a chat in it just moved. */
export async function touchProject(db: D1Database, userId: string, id: string, now = Date.now()): Promise<void> {
	await db.prepare("UPDATE projects SET updated_at = ?3 WHERE id = ?1 AND user_id = ?2").bind(id, userId, now).run();
}

export async function listProjectFiles(db: D1Database, userId: string, projectId: string): Promise<FileRef[]> {
	const { results } = await db
		.prepare("SELECT ref FROM project_files WHERE project_id = ? AND user_id = ? ORDER BY created_at")
		.bind(projectId, userId)
		.all<{ ref: string }>();
	const files: FileRef[] = [];
	for (const row of results) {
		try {
			files.push(JSON.parse(row.ref) as FileRef);
		} catch {
			// A row that does not parse is skipped, never fatal.
		}
	}
	return files;
}

export async function addProjectFile(db: D1Database, userId: string, projectId: string, file: FileRef, now = Date.now()): Promise<void> {
	await db
		.prepare(
			`INSERT INTO project_files (project_id, user_id, file_id, ref, created_at) VALUES (?1, ?2, ?3, ?4, ?5)
			ON CONFLICT (project_id, file_id) DO NOTHING`,
		)
		.bind(projectId, userId, file.id, JSON.stringify(file), now)
		.run();
}

export async function removeProjectFile(db: D1Database, userId: string, projectId: string, fileId: string): Promise<boolean> {
	const result = await db
		.prepare("DELETE FROM project_files WHERE project_id = ? AND user_id = ? AND file_id = ?")
		.bind(projectId, userId, fileId)
		.run();
	return result.meta.changes > 0;
}

/** What a chat in the project is given: its instructions and files. */
export async function projectContext(
	db: D1Database,
	userId: string,
	projectId: string,
): Promise<{ name: string; instructions: string; files: FileRef[] } | null> {
	const project = await db
		.prepare("SELECT name, instructions FROM projects WHERE id = ? AND user_id = ?")
		.bind(projectId, userId)
		.first<{ name: string; instructions: string }>();
	if (!project) return null;
	return { ...project, files: await listProjectFiles(db, userId, projectId) };
}
