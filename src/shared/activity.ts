/**
 * Live activity (2026-12): what the server is doing for a turn, as it does
 * it. A client asks for it with `activity: true` (protocol 2); without that
 * no stream carries these events.
 *
 *   event: plan      { summary, tasks: string[] }        at most once
 *   event: activity  { id, kind, state, detail?, ms? }   a step, by id
 *
 * Only real work is reported: a step's event is sent when that step starts
 * and again when it ends, and a task is reported when the model says it has
 * reached it. A saved reply keeps the finished list (messages.activity).
 */

export const ACTIVITY_KINDS = [
	"plan", // working out what was asked
	"search", // a web search; detail: the query
	"read", // web pages the message links to; detail: how many
	"files", // attached files; detail: how many
	"write", // the model is answering
	"task", // the model reached task `id` "task-n" of the plan
] as const;
export type ActivityKind = (typeof ACTIVITY_KINDS)[number];

export const ACTIVITY_STATES = ["running", "done", "failed", "skipped"] as const;
export type ActivityState = (typeof ACTIVITY_STATES)[number];

export interface ActivityPayload {
	/** Stable within the turn: a later event with the same id updates the step. */
	id: string;
	kind: ActivityKind;
	state: ActivityState;
	/** Plain text: a search query, or a count. Never markup. */
	detail?: string;
	/** How long the step took, once it has ended. */
	ms?: number;
}

export interface PlanPayload {
	/** One line: what the assistant understood it was asked for. */
	summary: string;
	tasks: string[];
}

/** What a saved reply keeps. */
export interface StoredActivity {
	plan?: PlanPayload;
	steps: ActivityPayload[];
}

export const MAX_PLAN_TASKS = 5;
export const MAX_PLAN_CHARS = 140;
export const MAX_DETAIL_CHARS = 200;
/** A turn has a handful of steps; more than this is not one of ours. */
export const MAX_STEPS = 40;

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** One line of plain text, or "" when nothing usable is left. */
export function plainLine(value: unknown, max: number): string {
	if (typeof value !== "string") return "";
	const line = value.replace(/[\u0000-\u001f\u007f\s]+/g, " ").trim();
	return Array.from(line).slice(0, max).join("");
}

export function readPlan(value: unknown): PlanPayload | null {
	if (!isRecord(value) || !Array.isArray(value.tasks)) return null;
	const summary = plainLine(value.summary, MAX_PLAN_CHARS);
	const tasks = value.tasks.map((task) => plainLine(task, MAX_PLAN_CHARS)).filter(Boolean).slice(0, MAX_PLAN_TASKS);
	return summary && tasks.length >= 2 ? { summary, tasks } : null;
}

export function readStep(value: unknown): ActivityPayload | null {
	if (!isRecord(value)) return null;
	const { id, kind, state, ms } = value;
	if (typeof id !== "string" || !/^[a-z]+(?:-\d{1,3})?$/.test(id)) return null;
	if (!(ACTIVITY_KINDS as readonly unknown[]).includes(kind) || !(ACTIVITY_STATES as readonly unknown[]).includes(state)) return null;
	const detail = plainLine(value.detail, MAX_DETAIL_CHARS);
	return {
		id,
		kind: kind as ActivityKind,
		state: state as ActivityState,
		...(detail ? { detail } : {}),
		...(typeof ms === "number" && Number.isFinite(ms) && ms >= 0 ? { ms } : {}),
	};
}

/** A stored activity list read back, or null when it is absent or unusable. */
export function readActivity(value: unknown): StoredActivity | null {
	if (!isRecord(value) || !Array.isArray(value.steps)) return null;
	const steps = value.steps.slice(0, MAX_STEPS).map(readStep).filter((s): s is ActivityPayload => s !== null);
	const plan = readPlan(value.plan);
	return steps.length || plan ? { ...(plan ? { plan } : {}), steps } : null;
}
