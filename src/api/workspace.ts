/**
 * Workspace routes (2026-12): projects, the images library and scheduled
 * tasks. The contract is src/shared/workspace.ts.
 *
 * All signed-in only; the router has authenticated the caller and charged a
 * bucket. Every handler acts on the caller's rows alone, and an id that is
 * not theirs is a 404 whether or not it exists.
 */
import { assessInjection } from "../ai/guard";
import { resolveModel } from "../ai/registry";
import { claimAndRun } from "../chat/scheduled";
import { createConversation, listConversations } from "../db/conversations";
import { deleteImage, listMedia } from "../db/media-items";
import { listArtifacts } from "../db/artifacts";
import {
	addProjectFile,
	countProjects,
	createProject,
	deleteProject,
	getProject,
	listProjectFiles,
	listProjects,
	removeProjectFile,
	updateProject,
} from "../db/projects";
import { countTasks, createTask, deleteTask, getTask, listTasks, makeDue, markRead, toTask, updateTask } from "../db/scheduled";
import { getFileMeta, toRef } from "../files/store";
import { ValidationError, type ValidationFailure, isUuid } from "../lib/validate";
import {
	MAX_PROJECTS,
	MAX_PROJECT_DESCRIPTION_CHARS,
	MAX_PROJECT_FILES,
	MAX_PROJECT_INSTRUCTIONS_CHARS,
	MAX_PROJECT_NAME_CHARS,
	MAX_SCHEDULED_TASKS,
	MAX_TASK_PROMPT_CHARS,
	MAX_TASK_TITLE_CHARS,
	SCHEDULE_CADENCES,
	type ScheduleCadence,
	type ScheduledTaskInput,
} from "../shared/workspace";
import { historyRoute, noContent, notFound, readBody, reply, text } from "./history";

/** Multi-line text (instructions, a prompt): trimmed, line breaks kept. */
export function longText(value: unknown, field: string, max: number, failures: ValidationFailure[], min = 0): string | undefined {
	if (typeof value !== "string") {
		failures.push({ field, message: "must be a string" });
		return undefined;
	}
	const trimmed = value.replace(/\r\n?/g, "\n").trim();
	if (trimmed.length < min) {
		failures.push({ field, message: "must not be empty" });
		return undefined;
	}
	if (trimmed.length > max) {
		failures.push({ field, message: `must be at most ${max} characters` });
		return undefined;
	}
	return trimmed;
}

function id(raw: string | undefined): string | null {
	return raw && isUuid(raw) ? raw.toLowerCase() : null;
}

// ─── Projects ────────────────────────────────────────────────────────────────

function projectFields(body: Record<string, unknown>, partial: boolean) {
	const failures: ValidationFailure[] = [];
	const out: { name?: string; description?: string; instructions?: string } = {};
	if (body.name !== undefined || !partial) out.name = text(body.name, "name", { min: 1, max: MAX_PROJECT_NAME_CHARS }, failures);
	if (body.description !== undefined) out.description = longText(body.description, "description", MAX_PROJECT_DESCRIPTION_CHARS, failures);
	if (body.instructions !== undefined) out.instructions = longText(body.instructions, "instructions", MAX_PROJECT_INSTRUCTIONS_CHARS, failures);
	if (failures.length) throw new ValidationError(failures);
	return out;
}

export const handleProjects = historyRoute(async (request, env, _ctx, userId) => {
	if (request.method === "GET") return reply(200, { projects: await listProjects(env.DB, userId) });

	const fields = projectFields(await readBody(request), false);
	if ((await countProjects(env.DB, userId)) >= MAX_PROJECTS) {
		throw new ValidationError([{ field: "name", message: `a user may have at most ${MAX_PROJECTS} projects` }]);
	}
	const project = await createProject(env.DB, userId, {
		name: fields.name as string,
		description: fields.description ?? "",
		instructions: fields.instructions ?? "",
	});
	return reply(201, { project });
});

export const handleProject = historyRoute(async (request, env, _ctx, userId, [rawId]) => {
	const projectId = id(rawId);
	if (!projectId) return notFound();

	if (request.method === "GET") {
		const project = await getProject(env.DB, userId, projectId);
		if (!project) return notFound();
		const [files, chats] = await Promise.all([
			listProjectFiles(env.DB, userId, projectId),
			listConversations(env.DB, userId, { project: projectId, limit: 100 }),
		]);
		return reply(200, { project: { ...project, files, chats: chats.conversations } });
	}

	if (request.method === "DELETE") {
		return (await deleteProject(env.DB, userId, projectId)) ? noContent() : notFound();
	}

	const project = await updateProject(env.DB, userId, projectId, projectFields(await readBody(request), true));
	return project ? reply(200, { project }) : notFound();
});

export const handleProjectFiles = historyRoute(async (request, env, _ctx, userId, [rawId]) => {
	const projectId = id(rawId);
	if (!projectId || !(await getProject(env.DB, userId, projectId))) return notFound();

	const body = await readBody(request);
	const fileId = typeof body.fileId === "string" ? id(body.fileId) : null;
	if (!fileId) throw new ValidationError([{ field: "fileId", message: "must be an uploaded file's id" }]);
	const meta = await getFileMeta(env, userId, fileId);
	if (!meta) return notFound();

	const files = await listProjectFiles(env.DB, userId, projectId);
	if (!files.some((f) => f.id === fileId) && files.length >= MAX_PROJECT_FILES) {
		throw new ValidationError([{ field: "fileId", message: `a project may have at most ${MAX_PROJECT_FILES} files` }]);
	}
	const file = toRef(meta);
	await addProjectFile(env.DB, userId, projectId, file);
	return reply(201, { file });
});

export const handleProjectFile = historyRoute(async (_request, env, _ctx, userId, [rawId, rawFile]) => {
	const projectId = id(rawId);
	const fileId = id(rawFile);
	if (!projectId || !fileId) return notFound();
	return (await removeProjectFile(env.DB, userId, projectId, fileId)) ? noContent() : notFound();
});

/** An empty chat in the project; the page then sends turns with its id. */
export const handleProjectChats = historyRoute(async (_request, env, _ctx, userId, [rawId]) => {
	const projectId = id(rawId);
	if (!projectId || !(await getProject(env.DB, userId, projectId))) return notFound();
	const conversation = await createConversation(env.DB, userId, "", Date.now(), crypto.randomUUID(), projectId);
	return reply(201, { conversation });
});

// ─── Images library ──────────────────────────────────────────────────────────

export const handleArtifacts = historyRoute(async (_request, env, _ctx, userId) => {
	return reply(200, { artifacts: await listArtifacts(env.DB, userId) });
});

export const handleMediaLibrary = historyRoute(async (_request, env, _ctx, userId) => {
	return reply(200, { items: await listMedia(env, userId) });
});

export const handleMediaItem = historyRoute(async (_request, env, _ctx, userId, [rawId]) => {
	const itemId = id(rawId);
	if (!itemId) return notFound();
	return (await deleteImage(env, userId, itemId)) ? noContent() : notFound();
});

// ─── Scheduled tasks ─────────────────────────────────────────────────────────

function int(value: unknown, field: string, min: number, max: number, failures: ValidationFailure[]): number | undefined {
	if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
		failures.push({ field, message: `must be a whole number from ${min} to ${max}` });
		return undefined;
	}
	return value;
}

/** A complete, checked task. `base` fills in what a PATCH left out. */
export function taskInput(body: Record<string, unknown>, base?: Required<ScheduledTaskInput>): Required<ScheduledTaskInput> {
	const failures: ValidationFailure[] = [];
	const pick = <K extends keyof ScheduledTaskInput>(key: K): unknown => (body[key] !== undefined ? body[key] : base?.[key]);

	const title = text(pick("title"), "title", { min: 1, max: MAX_TASK_TITLE_CHARS }, failures);
	const prompt = longText(pick("prompt"), "prompt", MAX_TASK_PROMPT_CHARS, failures, 1);
	const cadence = pick("cadence");
	if (!SCHEDULE_CADENCES.includes(cadence as ScheduleCadence)) {
		failures.push({ field: "cadence", message: `must be one of ${SCHEDULE_CADENCES.join(", ")}` });
	}
	const minute = int(pick("minute"), "minute", 0, 59, failures);
	const hour = int(pick("hour") ?? 0, "hour", 0, 23, failures);
	const weekday = int(pick("weekday") ?? 0, "weekday", 0, 6, failures);
	const tzOffset = int(pick("tzOffset") ?? 0, "tzOffset", -840, 840, failures);

	const requested = pick("model") ?? "fast";
	const spec = resolveModel(requested);
	if (!spec || spec.billing !== "owner" || spec.provider !== "workers-ai") {
		failures.push({ field: "model", message: "must be one of the free EleenAI models" });
	}
	if (prompt && assessInjection(prompt).refuse) {
		failures.push({ field: "prompt", message: "reads like an attempt to override EleenAI's rules" });
	}
	if (failures.length) throw new ValidationError(failures);

	return {
		title: title as string,
		prompt: prompt as string,
		cadence: cadence as ScheduleCadence,
		minute: minute as number,
		hour: hour as number,
		weekday: weekday as number,
		tzOffset: tzOffset as number,
		model: typeof requested === "string" ? requested : "fast",
	};
}

export const handleScheduledTasks = historyRoute(async (request, env, _ctx, userId) => {
	if (request.method === "GET") return reply(200, { tasks: await listTasks(env.DB, userId) });

	const input = taskInput(await readBody(request));
	if ((await countTasks(env.DB, userId)) >= MAX_SCHEDULED_TASKS) {
		throw new ValidationError([{ field: "title", message: `a user may have at most ${MAX_SCHEDULED_TASKS} scheduled tasks` }]);
	}
	return reply(201, { task: await createTask(env.DB, userId, input) });
});

export const handleScheduledTask = historyRoute(async (request, env, _ctx, userId, [rawId]) => {
	const taskId = id(rawId);
	if (!taskId) return notFound();

	if (request.method === "DELETE") return (await deleteTask(env.DB, userId, taskId)) ? noContent() : notFound();

	const row = await getTask(env.DB, userId, taskId);
	if (!row) return notFound();
	const current = toTask(row);
	const body = await readBody(request);
	const input = taskInput(body, current);
	if (body.enabled !== undefined && typeof body.enabled !== "boolean") {
		throw new ValidationError([{ field: "enabled", message: "must be a boolean" }]);
	}
	const enabled = typeof body.enabled === "boolean" ? body.enabled : current.enabled;
	const task = await updateTask(env.DB, userId, taskId, { ...input, enabled });
	return task ? reply(200, { task }) : notFound();
});

export const handleScheduledRead = historyRoute(async (_request, env, _ctx, userId, [rawId]) => {
	const taskId = id(rawId);
	const task = taskId ? await markRead(env.DB, userId, taskId) : null;
	return task ? reply(200, { task }) : notFound();
});

/** "Run now": answers at once, and the run finishes in the background. */
export function scheduledRunHandler(systemPrompt: string) {
	return historyRoute(async (_request, env, ctx, userId, [rawId]) => {
		const taskId = id(rawId);
		const row = taskId ? await makeDue(env.DB, userId, taskId) : null;
		if (!row) return notFound();
		ctx.waitUntil(claimAndRun(env, row, systemPrompt));
		return reply(202, { task: toTask(row) });
	});
}
