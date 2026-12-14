/**
 * The workspace contract (2026-12), shared by the Worker and the page:
 * projects, the images library and scheduled tasks. All signed-in only.
 *
 *   GET    /api/v1/projects                 -> { projects: Project[] }
 *   POST   /api/v1/projects                 { name, description?, instructions? } -> 201 { project }
 *   GET    /api/v1/projects/:id             -> { project: ProjectDetail }
 *   PATCH  /api/v1/projects/:id             { name?, description?, instructions? } -> { project }
 *   DELETE /api/v1/projects/:id             -> 204 (its chats stay, outside the project)
 *   POST   /api/v1/projects/:id/files       { fileId } -> 201 { file: FileRef }
 *   DELETE /api/v1/projects/:id/files/:fid  -> 204
 *   POST   /api/v1/projects/:id/chats       -> 201 { conversation } (an empty chat in the project)
 *
 *   GET    /api/v1/media                    -> { items: MediaItem[] } (images and Studio videos)
 *   DELETE /api/v1/media/:id                -> 204 (an image; videos are Studio's)
 *
 *   GET    /api/v1/scheduled                -> { tasks: ScheduledTask[] }
 *   POST   /api/v1/scheduled                ScheduledTaskInput -> 201 { task }
 *   PATCH  /api/v1/scheduled/:id            Partial<ScheduledTaskInput> & { enabled? } -> { task }
 *   DELETE /api/v1/scheduled/:id            -> 204
 *   POST   /api/v1/scheduled/:id/run        -> 202 { task } (runs at the next cron tick)
 *   POST   /api/v1/scheduled/:id/read       -> { task } (clears unread)
 */
import type { ConversationSummary } from "./history";
import type { FileRef } from "./files";

export const MAX_PROJECT_NAME_CHARS = 80;
export const MAX_PROJECT_DESCRIPTION_CHARS = 500;
export const MAX_PROJECT_INSTRUCTIONS_CHARS = 8000;
/** A chat sends at most six files to the model (src/files/chat.ts MAX_CONTEXT_FILES). */
export const MAX_PROJECT_FILES = 6;
export const MAX_PROJECTS = 100;

export interface Project {
	id: string;
	name: string;
	description: string;
	instructions: string;
	createdAt: number;
	updatedAt: number;
	/** Live chats in the project. */
	chatCount: number;
}

export interface ProjectDetail extends Project {
	files: FileRef[];
	/** Newest first. */
	chats: ConversationSummary[];
}

export type MediaKind = "image" | "video";

export interface MediaItem {
	id: string;
	kind: MediaKind;
	prompt: string;
	model: string;
	/** A short-lived signed URL for <img> or <video>. */
	url: string;
	createdAt: number;
}

export const SCHEDULE_CADENCES = ["hourly", "daily", "weekly"] as const;
export type ScheduleCadence = (typeof SCHEDULE_CADENCES)[number];

export const MAX_SCHEDULED_TASKS = 10;
export const MAX_TASK_TITLE_CHARS = 80;
export const MAX_TASK_PROMPT_CHARS = 4000;

export interface ScheduledTaskInput {
	title: string;
	prompt: string;
	cadence: ScheduleCadence;
	/** 0-59. */
	minute: number;
	/** 0-23, local; ignored for hourly. */
	hour: number;
	/** 0 (Sunday) to 6, local; used for weekly only. */
	weekday: number;
	/** Minutes east of UTC, as -Date#getTimezoneOffset() gives it. */
	tzOffset: number;
	/** A model tier or id; owner-billed models only. Defaults to "fast". */
	model?: string;
}

export interface ScheduledTask extends Required<ScheduledTaskInput> {
	id: string;
	enabled: boolean;
	nextRunAt: number;
	conversationId: string | null;
	lastRunAt: number | null;
	lastStatus: "ok" | "error" | null;
	unread: boolean;
	createdAt: number;
}

/**
 * The next time a schedule fires strictly after `after` (UTC ms). Times are
 * the user's wall clock at their saved offset, so the maths is done in a
 * shifted UTC and shifted back.
 */
export function nextRunAt(
	schedule: Pick<ScheduledTaskInput, "cadence" | "minute" | "hour" | "weekday" | "tzOffset">,
	after: number,
): number {
	const shift = schedule.tzOffset * 60_000;
	const local = new Date(after + shift);
	const candidate = new Date(local.getTime());
	candidate.setUTCSeconds(0, 0);
	candidate.setUTCMinutes(schedule.minute);

	if (schedule.cadence === "hourly") {
		if (candidate.getTime() <= local.getTime()) candidate.setUTCHours(candidate.getUTCHours() + 1);
		return candidate.getTime() - shift;
	}

	candidate.setUTCHours(schedule.hour);
	if (schedule.cadence === "daily") {
		if (candidate.getTime() <= local.getTime()) candidate.setUTCDate(candidate.getUTCDate() + 1);
		return candidate.getTime() - shift;
	}

	// Weekly: move forward to the weekday, then a week on if that is not later.
	const ahead = (schedule.weekday - candidate.getUTCDay() + 7) % 7;
	candidate.setUTCDate(candidate.getUTCDate() + ahead);
	if (candidate.getTime() <= local.getTime()) candidate.setUTCDate(candidate.getUTCDate() + 7);
	return candidate.getTime() - shift;
}
