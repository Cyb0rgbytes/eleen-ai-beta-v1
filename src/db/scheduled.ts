/**
 * Scheduled tasks (workspace, 2026-12). Every statement names the user,
 * except the cron's own: dueTasks and claimTask, which act for every user.
 */
import { nextRunAt, type ScheduleCadence, type ScheduledTask, type ScheduledTaskInput } from "../shared/workspace";

export interface TaskRow {
	id: string;
	user_id: string;
	title: string;
	prompt: string;
	model: string;
	cadence: ScheduleCadence;
	minute: number;
	hour: number;
	weekday: number;
	tz_offset: number;
	enabled: number;
	next_run_at: number;
	conversation_id: string | null;
	last_run_at: number | null;
	last_status: "ok" | "error" | null;
	unread: number;
	created_at: number;
}

const COLUMNS =
	"id, user_id, title, prompt, model, cadence, minute, hour, weekday, tz_offset, enabled, next_run_at, conversation_id, last_run_at, last_status, unread, created_at";

export function toTask(row: TaskRow): ScheduledTask {
	return {
		id: row.id,
		title: row.title,
		prompt: row.prompt,
		model: row.model,
		cadence: row.cadence,
		minute: row.minute,
		hour: row.hour,
		weekday: row.weekday,
		tzOffset: row.tz_offset,
		enabled: row.enabled === 1,
		nextRunAt: row.next_run_at,
		conversationId: row.conversation_id,
		lastRunAt: row.last_run_at,
		lastStatus: row.last_status,
		unread: row.unread === 1,
		createdAt: row.created_at,
	};
}

export async function listTasks(db: D1Database, userId: string): Promise<ScheduledTask[]> {
	const { results } = await db.prepare(`SELECT ${COLUMNS} FROM scheduled_tasks WHERE user_id = ? ORDER BY created_at`).bind(userId).all<TaskRow>();
	return results.map(toTask);
}

export async function countTasks(db: D1Database, userId: string): Promise<number> {
	const row = await db.prepare("SELECT COUNT(*) AS n FROM scheduled_tasks WHERE user_id = ?").bind(userId).first<{ n: number }>();
	return row?.n ?? 0;
}

export async function getTask(db: D1Database, userId: string, id: string): Promise<TaskRow | null> {
	return db.prepare(`SELECT ${COLUMNS} FROM scheduled_tasks WHERE id = ? AND user_id = ?`).bind(id, userId).first<TaskRow>();
}

export async function createTask(
	db: D1Database,
	userId: string,
	input: Required<ScheduledTaskInput>,
	now = Date.now(),
): Promise<ScheduledTask> {
	const row = await db
		.prepare(
			`INSERT INTO scheduled_tasks (id, user_id, title, prompt, model, cadence, minute, hour, weekday, tz_offset, enabled, next_run_at, created_at, updated_at)
			VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 1, ?11, ?12, ?12)
			RETURNING ${COLUMNS}`,
		)
		.bind(
			crypto.randomUUID(),
			userId,
			input.title,
			input.prompt,
			input.model,
			input.cadence,
			input.minute,
			input.hour,
			input.weekday,
			input.tzOffset,
			nextRunAt(input, now),
			now,
		)
		.first<TaskRow>();
	if (!row) throw new Error("Task insert returned no row");
	return toTask(row);
}

/** Write a task's editable fields back, rescheduling from now. Null when not the caller's. */
export async function updateTask(
	db: D1Database,
	userId: string,
	id: string,
	next: Required<ScheduledTaskInput> & { enabled: boolean },
	now = Date.now(),
): Promise<ScheduledTask | null> {
	const row = await db
		.prepare(
			`UPDATE scheduled_tasks SET title = ?3, prompt = ?4, model = ?5, cadence = ?6, minute = ?7, hour = ?8, weekday = ?9,
				tz_offset = ?10, enabled = ?11, next_run_at = ?12, updated_at = ?13
			WHERE id = ?1 AND user_id = ?2
			RETURNING ${COLUMNS}`,
		)
		.bind(
			id,
			userId,
			next.title,
			next.prompt,
			next.model,
			next.cadence,
			next.minute,
			next.hour,
			next.weekday,
			next.tzOffset,
			next.enabled ? 1 : 0,
			nextRunAt(next, now),
			now,
		)
		.first<TaskRow>();
	return row ? toTask(row) : null;
}

export async function deleteTask(db: D1Database, userId: string, id: string): Promise<boolean> {
	const result = await db.prepare("DELETE FROM scheduled_tasks WHERE id = ? AND user_id = ?").bind(id, userId).run();
	return result.meta.changes > 0;
}

export async function markRead(db: D1Database, userId: string, id: string): Promise<ScheduledTask | null> {
	const row = await db
		.prepare(`UPDATE scheduled_tasks SET unread = 0 WHERE id = ? AND user_id = ? RETURNING ${COLUMNS}`)
		.bind(id, userId)
		.first<TaskRow>();
	return row ? toTask(row) : null;
}

/** For the cron: enabled tasks that are due, oldest first. */
export async function dueTasks(db: D1Database, now: number, limit: number): Promise<TaskRow[]> {
	const { results } = await db
		.prepare(`SELECT ${COLUMNS} FROM scheduled_tasks WHERE enabled = 1 AND next_run_at <= ? ORDER BY next_run_at LIMIT ?`)
		.bind(now, limit)
		.all<TaskRow>();
	return results;
}

/**
 * Take a due run: move next_run_at on, only if nobody else has. Two cron
 * invocations, or the cron and "Run now", can't both run the same slot.
 */
export async function claimTask(db: D1Database, row: TaskRow, next: number, now = Date.now()): Promise<boolean> {
	const result = await db
		.prepare("UPDATE scheduled_tasks SET next_run_at = ?3, updated_at = ?4 WHERE id = ?1 AND next_run_at = ?2 AND enabled = 1")
		.bind(row.id, row.next_run_at, next, now)
		.run();
	return result.meta.changes > 0;
}

/** Record how a run went. */
export async function recordRun(
	db: D1Database,
	row: TaskRow,
	outcome: { status: "ok" | "error"; conversationId: string | null },
	now = Date.now(),
): Promise<void> {
	await db
		.prepare(
			`UPDATE scheduled_tasks SET last_run_at = ?3, last_status = ?4, conversation_id = COALESCE(?5, conversation_id),
				unread = CASE WHEN ?4 = 'ok' THEN 1 ELSE unread END, updated_at = ?3
			WHERE id = ?1 AND user_id = ?2`,
		)
		.bind(row.id, row.user_id, now, outcome.status, outcome.conversationId)
		.run();
}

/** "Run now": due at once, for the next run or cron tick to pick up. */
export async function makeDue(db: D1Database, userId: string, id: string, now = Date.now()): Promise<TaskRow | null> {
	return db
		.prepare(`UPDATE scheduled_tasks SET next_run_at = ?3, updated_at = ?3 WHERE id = ?1 AND user_id = ?2 AND enabled = 1 RETURNING ${COLUMNS}`)
		.bind(id, userId, now)
		.first<TaskRow>();
}
