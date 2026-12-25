/**
 * The live activity list at the top of a reply (DESIGN.md section 7): what
 * was understood, the tasks, and each step the server took, as it happens.
 * Loaded on first use by ./activity-host.
 *
 *   details.activity[open]
 *     summary.activity-head      what is happening now, or "Done, 4 steps in 12s"
 *     .activity-body
 *       p.activity-goal          the request as it was understood
 *       ol.activity-tasks > li[data-state]
 *       ul.activity-steps > li[data-state]
 *   .sr-only[role=status]        the current step, once per change
 *
 * Everything is set as textContent. Rows are patched in place, so a spinner
 * is not restarted by news about another row.
 */
import { MAX_PLAN_TASKS, readActivity, type ActivityPayload, type StoredActivity } from "../../../src/shared/activity";
import { ta, type ActivityKey } from "../i18n/activity";
import { icon, setIcon, type IconName } from "../ui/icons";
import type { TurnOutcome } from "./activity-host";

type RowState = "running" | "done" | "failed" | "waiting" | "plain";

const ROW_ICON: Record<RowState, IconName | null> = { running: "circle-notch", done: "check", failed: "x", waiting: null, plain: null };
const ROW_LABEL: Record<RowState, ActivityKey | null> = {
	running: "stateRunning",
	done: "stateDone",
	failed: "stateFailed",
	waiting: "stateWaiting",
	plain: null,
};

interface Panel {
	details: HTMLDetailsElement;
	label: HTMLElement;
	goal: HTMLElement;
	tasks: HTMLElement;
	steps: HTMLElement;
	status: HTMLElement;
	touched: boolean;
	ended: boolean;
}

const panels = new WeakMap<HTMLElement, Panel>();

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string): HTMLElementTagNameMap[K] {
	const node = document.createElement(tag);
	node.className = className;
	return node;
}

/** Set only what changed: a repeated write would be announced again. */
function setText(node: Element, text: string): void {
	if (node.textContent !== text) node.textContent = text;
}

function createPanel(host: HTMLElement): Panel {
	const details = el("details", "activity");
	details.open = true;
	const head = el("summary", "activity-head");
	const label = el("span", "activity-label");
	label.dir = "auto";
	head.append(icon("caret-down"), label);
	const body = el("div", "activity-body");
	const goal = el("p", "activity-goal");
	goal.dir = "auto";
	const tasks = el("ol", "activity-tasks");
	tasks.setAttribute("aria-label", ta("tasks"));
	const steps = el("ul", "activity-steps");
	steps.setAttribute("aria-label", ta("steps"));
	body.append(goal, tasks, steps);
	details.append(head, body);
	const status = el("span", "sr-only");
	status.setAttribute("role", "status");
	// The conversation is a live region; the list speaks through `status` alone.
	host.setAttribute("aria-live", "off");
	host.replaceChildren(details, status);

	const panel: Panel = { details, label, goal, tasks, steps, status, touched: false, ended: false };
	head.addEventListener("click", () => {
		panel.touched = true;
	});
	panels.set(host, panel);
	return panel;
}

interface Row {
	key: string;
	state: RowState;
	text: string;
	detail?: string;
	ms?: number;
}

function patchRows(list: HTMLElement, rows: readonly Row[]): void {
	list.hidden = rows.length === 0;
	const existing = new Map([...list.children].map((node) => [(node as HTMLElement).dataset.key, node as HTMLElement]));
	rows.forEach((row, index) => {
		let node = existing.get(row.key);
		if (!node) {
			node = el("li", "activity-row");
			node.dataset.key = row.key;
			const mark = el("span", "activity-mark");
			const text = el("span", "activity-text");
			text.dir = "auto";
			const detail = el("span", "activity-detail");
			detail.dir = "auto";
			node.append(mark, text, detail, el("span", "activity-time"), el("span", "sr-only"));
		}
		existing.delete(row.key);
		const [mark, text, detail, time, sr] = [...node.children] as [HTMLElement, HTMLElement, HTMLElement, HTMLElement, HTMLElement];
		if (node.dataset.state !== row.state) {
			node.dataset.state = row.state;
			const glyph = ROW_ICON[row.state];
			if (glyph) setIcon(mark, glyph);
			else mark.replaceChildren();
			const label = ROW_LABEL[row.state];
			setText(sr, label ? ta(label) : "");
		}
		setText(text, row.text);
		setText(detail, row.detail ?? "");
		setText(time, row.ms !== undefined && row.ms >= 1000 ? ta("seconds", { seconds: Math.round(row.ms / 1000) }) : "");
		if (list.children[index] !== node) list.insertBefore(node, list.children[index] ?? null);
	});
	existing.forEach((node) => node.remove());
}

function stepText(step: ActivityPayload): string {
	const kind = step.kind as Exclude<ActivityPayload["kind"], "task">;
	if (step.state === "failed" && kind !== "plan") return ta(`${kind}Failed`);
	return ta(step.state === "done" ? `${kind}Done` : `${kind}Running`);
}

/** Planning, searching and reading overlap; the files and the answer do not. */
function totalMs(steps: readonly ActivityPayload[]): number {
	const longest = (kinds: string[]) => Math.max(0, ...steps.filter((s) => kinds.includes(s.kind)).map((s) => s.ms ?? 0));
	return longest(["files"]) + longest(["plan", "search", "read"]) + longest(["write"]);
}

/** Show `value`, as the server or the saved reply gave it, in `host`. */
export function renderActivity(host: HTMLElement, value: StoredActivity, outcome: TurnOutcome | null): void {
	const activity = readActivity(value);
	if (!activity) return;
	const panel = panels.get(host) ?? createPanel(host);
	const { plan } = activity;

	const reached = new Map(activity.steps.filter((s) => s.kind === "task").map((s) => [s.id, s]));
	const tasks: Row[] = (plan?.tasks ?? []).slice(0, MAX_PLAN_TASKS).map((text, index) => {
		const id = `task-${index + 1}`;
		const step = reached.get(id);
		let state: RowState = "waiting";
		if (step) state = step.state === "skipped" ? "waiting" : step.state;
		// A finished reply that never marked its tasks: list them, claim nothing.
		else if (outcome === "complete" && !reached.size) state = "plain";
		return { key: id, state, text, ...(step?.ms !== undefined ? { ms: step.ms } : {}) };
	});
	// A plan that was not needed is not a step the reader cares about.
	const steps = activity.steps.filter((s) => s.kind !== "task" && !(s.kind === "plan" && s.state !== "running" && s.state !== "done"));
	const rows: Row[] = steps.map((step) => ({
		key: step.id,
		state: step.state === "skipped" ? "waiting" : step.state,
		text: stepText(step),
		// A count of one adds nothing to "Read your files".
		...(step.detail && (step.kind === "search" || Number(step.detail) > 1) ? { detail: step.detail } : {}),
		...(step.ms !== undefined ? { ms: step.ms } : {}),
	}));

	setText(panel.goal, plan?.summary ?? "");
	panel.goal.hidden = !plan;
	patchRows(panel.tasks, tasks);
	patchRows(panel.steps, rows);

	let label: string;
	if (outcome) {
		const seconds = Math.max(1, Math.round(totalMs(activity.steps) / 1000));
		const count = [...tasks, ...rows].filter((row) => row.state === "done").length;
		if (outcome === "error") label = ta("failed");
		else if (outcome === "stopped") label = ta("stopped", { seconds });
		else label = ta(count === 1 ? "doneOne" : "done", { count, seconds });
	} else {
		const task = tasks.findIndex((row) => row.state === "running");
		const step = steps.filter((s) => s.state === "running").at(-1);
		if (task >= 0) label = ta("task", { n: task + 1, total: tasks.length, task: tasks[task]!.text });
		else label = step ? stepText(step) : ta("working");
	}
	setText(panel.label, label);
	panel.label.classList.toggle("shimmer-text", !outcome);
	// A saved reply arrives finished: nothing to announce.
	if (!outcome || (panel.status.textContent && !panel.ended)) setText(panel.status, label);
	if (outcome && !panel.ended) {
		panel.ended = true;
		panel.details.classList.add("is-done");
		if (!panel.touched) panel.details.open = false;
	}
}
