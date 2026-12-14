/**
 * The browser's side of the workspace routes (src/shared/workspace.ts):
 * projects, the images library and scheduled tasks.
 *
 * As in history/api.ts, everything read from the wire is checked field by
 * field before the UI sees it: names, prompts and instructions are user
 * text and reach the page only as strings set with textContent.
 */
import { isArtifactKind, type ArtifactSummary } from "../../../src/shared/artifacts";
import type { ConversationSummary } from "../../../src/shared/history";
import type { FileRef } from "../../../src/shared/files";
import type {
	MediaItem,
	Project,
	ProjectDetail,
	ScheduleCadence,
	ScheduledTask,
	ScheduledTaskInput,
} from "../../../src/shared/workspace";
import { ApiError, request } from "../api/client";
import { parseFileRef, parseSummary } from "../history/api";

const TIMEOUT_MS = 10_000;

type Json = Record<string, unknown>;

const record = (value: unknown): Json | null =>
	typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : null;
const str = (value: unknown, fallback = ""): string => (typeof value === "string" ? value : fallback);
const num = (value: unknown, fallback = 0): number => (typeof value === "number" && Number.isFinite(value) ? value : fallback);
const numOrNull = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);
const strOrNull = (value: unknown): string | null => (typeof value === "string" && value ? value : null);

function list<T>(value: unknown, parse: (item: unknown) => T | null): T[] {
	return Array.isArray(value) ? value.map(parse).filter((item): item is T => item !== null) : [];
}

async function json(path: string, init: Parameters<typeof request>[1] = {}): Promise<Json> {
	const response = await request(path, { auth: true, timeoutMs: TIMEOUT_MS, ...init });
	if (response.status === 204) return {};
	return record(await response.json()) ?? {};
}

const enc = encodeURIComponent;

// ─── Projects ────────────────────────────────────────────────────────────────

export function parseProject(value: unknown): Project | null {
	const p = record(value);
	if (!p || typeof p.id !== "string" || !p.id) return null;
	return {
		id: p.id,
		name: str(p.name),
		description: str(p.description),
		instructions: str(p.instructions),
		createdAt: num(p.createdAt),
		updatedAt: num(p.updatedAt),
		chatCount: num(p.chatCount),
	};
}

function projectOf(body: Json): Project {
	const project = parseProject(body.project);
	if (!project) throw new ApiError("server", "The server sent no project.");
	return project;
}

export async function listProjects(signal?: AbortSignal): Promise<Project[]> {
	return list((await json("/api/v1/projects", { signal })).projects, parseProject);
}

export async function getProject(projectId: string, signal?: AbortSignal): Promise<ProjectDetail> {
	const body = await json(`/api/v1/projects/${enc(projectId)}`, { signal });
	const raw = record(body.project) ?? {};
	return {
		...projectOf(body),
		files: list(raw.files, parseFileRef),
		chats: list(raw.chats, parseSummary),
	};
}

export async function createProject(fields: { name: string; description?: string; instructions?: string }): Promise<Project> {
	return projectOf(await json("/api/v1/projects", { method: "POST", body: fields }));
}

export async function patchProject(
	projectId: string,
	fields: { name?: string; description?: string; instructions?: string },
): Promise<Project> {
	return projectOf(await json(`/api/v1/projects/${enc(projectId)}`, { method: "PATCH", body: fields }));
}

export async function deleteProject(projectId: string): Promise<void> {
	await json(`/api/v1/projects/${enc(projectId)}`, { method: "DELETE" });
}

export async function addProjectFile(projectId: string, fileId: string): Promise<FileRef> {
	const file = parseFileRef((await json(`/api/v1/projects/${enc(projectId)}/files`, { method: "POST", body: { fileId } })).file);
	if (!file) throw new ApiError("server", "The server sent no file.");
	return file;
}

export async function removeProjectFile(projectId: string, fileId: string): Promise<void> {
	await json(`/api/v1/projects/${enc(projectId)}/files/${enc(fileId)}`, { method: "DELETE" });
}

export async function createProjectChat(projectId: string): Promise<ConversationSummary> {
	const conversation = parseSummary((await json(`/api/v1/projects/${enc(projectId)}/chats`, { method: "POST" })).conversation);
	if (!conversation) throw new ApiError("server", "The server sent no conversation.");
	return conversation;
}

// ─── Images library ──────────────────────────────────────────────────────────

export function parseMediaItem(value: unknown): MediaItem | null {
	const m = record(value);
	if (!m || typeof m.id !== "string" || typeof m.url !== "string") return null;
	// Only our own signed file route: a URL from anywhere else is not shown.
	if (!m.url.startsWith("/api/media/file/")) return null;
	if (m.kind !== "image" && m.kind !== "video") return null;
	return { id: m.id, kind: m.kind, prompt: str(m.prompt), model: str(m.model), url: m.url, createdAt: num(m.createdAt) };
}

export async function listMedia(signal?: AbortSignal): Promise<MediaItem[]> {
	return list((await json("/api/v1/media", { signal })).items, parseMediaItem);
}

export async function deleteMedia(itemId: string): Promise<void> {
	await json(`/api/v1/media/${enc(itemId)}`, { method: "DELETE" });
}

// ─── Artifacts (2026-12) ─────────────────────────────────────────────────────

export function parseArtifact(value: unknown): ArtifactSummary | null {
	const a = record(value);
	if (!a || typeof a.id !== "string" || typeof a.conversationId !== "string" || !isArtifactKind(a.kind)) return null;
	return {
		id: a.id,
		kind: a.kind,
		title: str(a.title),
		conversationId: a.conversationId,
		messageId: str(a.messageId),
		position: num(a.position),
		createdAt: num(a.createdAt),
	};
}

export async function listArtifacts(signal?: AbortSignal): Promise<ArtifactSummary[]> {
	return list((await json("/api/v1/artifacts", { signal })).artifacts, parseArtifact);
}

// ─── Scheduled tasks ─────────────────────────────────────────────────────────

const CADENCES: readonly ScheduleCadence[] = ["hourly", "daily", "weekly"];

export function parseTask(value: unknown): ScheduledTask | null {
	const t = record(value);
	if (!t || typeof t.id !== "string" || !t.id) return null;
	const cadence = CADENCES.includes(t.cadence as ScheduleCadence) ? (t.cadence as ScheduleCadence) : "daily";
	return {
		id: t.id,
		title: str(t.title),
		prompt: str(t.prompt),
		model: str(t.model, "fast"),
		cadence,
		minute: num(t.minute),
		hour: num(t.hour),
		weekday: num(t.weekday),
		tzOffset: num(t.tzOffset),
		enabled: t.enabled === true,
		nextRunAt: num(t.nextRunAt),
		conversationId: strOrNull(t.conversationId),
		lastRunAt: numOrNull(t.lastRunAt),
		lastStatus: t.lastStatus === "ok" || t.lastStatus === "error" ? t.lastStatus : null,
		unread: t.unread === true,
		createdAt: num(t.createdAt),
	};
}

function taskOf(body: Json): ScheduledTask {
	const task = parseTask(body.task);
	if (!task) throw new ApiError("server", "The server sent no task.");
	return task;
}

export async function listTasks(signal?: AbortSignal): Promise<ScheduledTask[]> {
	return list((await json("/api/v1/scheduled", { signal })).tasks, parseTask);
}

export async function createTask(input: ScheduledTaskInput): Promise<ScheduledTask> {
	return taskOf(await json("/api/v1/scheduled", { method: "POST", body: input }));
}

export async function patchTask(taskId: string, update: Partial<ScheduledTaskInput> & { enabled?: boolean }): Promise<ScheduledTask> {
	return taskOf(await json(`/api/v1/scheduled/${enc(taskId)}`, { method: "PATCH", body: update }));
}

export async function deleteTask(taskId: string): Promise<void> {
	await json(`/api/v1/scheduled/${enc(taskId)}`, { method: "DELETE" });
}

export async function runTaskNow(taskId: string): Promise<ScheduledTask> {
	return taskOf(await json(`/api/v1/scheduled/${enc(taskId)}/run`, { method: "POST" }));
}

export async function markTaskRead(taskId: string): Promise<ScheduledTask> {
	return taskOf(await json(`/api/v1/scheduled/${enc(taskId)}/read`, { method: "POST" }));
}
