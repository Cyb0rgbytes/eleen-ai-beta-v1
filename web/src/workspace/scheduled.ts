/**
 * The Scheduled view: prompts that run on their own (src/chat/scheduled.ts)
 * and save each answer to the task's chat. A list of tasks with Run now,
 * Pause or Resume, Edit, Delete and Open chat; a form for a new one.
 *
 * Times are entered in the viewer's own clock and saved with their UTC
 * offset, so "every day at 08:00" means 08:00 where they are.
 */
import {
	MAX_SCHEDULED_TASKS,
	MAX_TASK_PROMPT_CHARS,
	MAX_TASK_TITLE_CHARS,
	type ScheduleCadence,
	type ScheduledTask,
	type ScheduledTaskInput,
} from "../../../src/shared/workspace";
import { ApiError } from "../api/client";
import { currentLang, t } from "../i18n";
import { shake, swapText } from "../ui/effects";
import { showToast } from "../ui/toast";
import { createTask, deleteTask, listTasks, markTaskRead, patchTask, runTaskNow } from "./api";
import type { MountView, WorkspaceContext } from "./shell";
import { button, el, emptyState, errorState, field, input, loadingState, pageHead, relativeTime, select, signInState, textarea } from "./ui";

function pad(n: number): string {
	return String(n).padStart(2, "0");
}

function weekdayNames(): string[] {
	const format = new Intl.DateTimeFormat(currentLang(), { weekday: "long", timeZone: "UTC" });
	// 2023-01-01 was a Sunday.
	return Array.from({ length: 7 }, (_, day) => format.format(Date.UTC(2023, 0, 1 + day)));
}

function cadenceLabel(cadence: ScheduleCadence): string {
	return t(cadence === "hourly" ? "cadenceHourly" : cadence === "daily" ? "cadenceDaily" : "cadenceWeekly");
}

/** "Every day · 08:30", in the viewer's clock. */
export function scheduleLabel(task: Pick<ScheduledTask, "cadence" | "minute" | "hour" | "weekday">): string {
	if (task.cadence === "hourly") return `${cadenceLabel("hourly")} · :${pad(task.minute)}`;
	const time = `${pad(task.hour)}:${pad(task.minute)}`;
	if (task.cadence === "daily") return `${cadenceLabel("daily")} · ${time}`;
	return `${weekdayNames()[task.weekday] ?? ""} · ${time}`;
}

function errorMessage(error: unknown): string {
	return error instanceof ApiError && error.kind === "validation" && error.message ? error.message : t("workspaceSaveFailed");
}

let openDialog: HTMLDialogElement | null = null;

/** Close the task form if one is open (it then resolves with null). */
export function closeTaskForm(): void {
	openDialog?.close();
}

/**
 * The create and edit form, in a modal dialog. Resolves with the saved task,
 * or null when cancelled. Also opened from the Library's New menu.
 */
export function openTaskForm(context: Pick<WorkspaceContext, "changed">, existing?: ScheduledTask): Promise<ScheduledTask | null> {
	closeTaskForm();
	return new Promise((resolve) => {
		const d = el("dialog", "ws-dialog");
		let result: ScheduledTask | null = null;
		const form = el("form", "ws-form");
		const heading = el("h2", "ws-dialog-title", existing ? existing.title : t("scheduledNew"));
		const title = input("title", existing?.title ?? "", MAX_TASK_TITLE_CHARS);
		title.required = true;
		const prompt = textarea("prompt", existing?.prompt ?? "", MAX_TASK_PROMPT_CHARS, 5);
		prompt.required = true;
		prompt.placeholder = t("taskPromptPlaceholder");
		const cadence = select(
			"cadence",
			(["hourly", "daily", "weekly"] as const).map((value) => ({ value, label: cadenceLabel(value) })),
			existing?.cadence ?? "daily",
		);
		const time = input("time", `${pad(existing?.hour ?? 8)}:${pad(existing?.minute ?? 0)}`);
		time.type = "time";
		const minute = input("minute", String(existing?.minute ?? 0));
		minute.type = "number";
		minute.min = "0";
		minute.max = "59";
		const weekday = select(
			"weekday",
			weekdayNames().map((label, value) => ({ value: String(value), label })),
			String(existing?.weekday ?? 1),
		);

		const timeField = field(t("taskTimeLabel"), time);
		const minuteField = field(t("taskMinuteLabel"), minute);
		const weekdayField = field(t("taskWeekdayLabel"), weekday);
		const sync = () => {
			const c = cadence.value as ScheduleCadence;
			timeField.hidden = c === "hourly";
			minuteField.hidden = c !== "hourly";
			weekdayField.hidden = c !== "weekly";
		};
		cadence.addEventListener("change", sync);
		sync();

		const status = el("p", "ws-form-error");
		status.setAttribute("role", "alert");
		const cancel = button("ws-button", t("workspaceCancel"));
		cancel.addEventListener("click", () => d.close());
		const save = el("button", "ws-button primary", t("workspaceSave"));
		save.type = "submit";
		const actions = el("div", "ws-form-actions");
		actions.append(cancel, save);

		form.append(
			heading,
			field(t("taskTitleLabel"), title),
			field(t("taskPromptLabel"), prompt),
			field(t("taskCadenceLabel"), cadence),
			timeField,
			minuteField,
			weekdayField,
			status,
			actions,
		);

		form.addEventListener("submit", async (event) => {
			event.preventDefault();
			const c = cadence.value as ScheduleCadence;
			const [h, m] = time.value.split(":").map(Number);
			const input: ScheduledTaskInput = {
				title: title.value,
				prompt: prompt.value,
				cadence: c,
				minute: c === "hourly" ? Math.min(59, Math.max(0, Number(minute.value) || 0)) : (m ?? 0),
				hour: c === "hourly" ? 0 : (h ?? 0),
				weekday: Number(weekday.value),
				tzOffset: -new Date().getTimezoneOffset(),
			};
			save.disabled = true;
			status.textContent = "";
			const idle = save.textContent ?? "";
			const label = el("span", "swap-text", idle);
			save.replaceChildren(label);
			swapText(label, t("consentSaving"));
			try {
				result = existing ? await patchTask(existing.id, input) : await createTask(input);
				d.close();
				showToast(t(existing ? "taskSaved" : "taskCreated"), "success");
				context.changed("scheduled");
			} catch (error) {
				save.disabled = false;
				swapText(label, idle);
				status.textContent = errorMessage(error);
				shake(status);
			}
		});

		d.setAttribute("aria-labelledby", "ws-task-heading");
		heading.id = "ws-task-heading";
		d.append(form);
		d.addEventListener("close", () => {
			d.remove();
			if (openDialog === d) openDialog = null;
			resolve(result);
		});
		document.body.append(d);
		openDialog = d;
		d.showModal();
		title.focus();
	});
}

/** "Scheduled task" in the Create menu: the view opens its form once it has drawn. */
const NEW_TASK_EVENT = "eleen:new-task";
let newTaskWanted = false;

export function requestNewTask(): void {
	newTaskWanted = true;
	window.dispatchEvent(new Event(NEW_TASK_EVENT));
}

export const mount: MountView = (root, _view, context) => {
	const newButton = button("ws-button primary", t("scheduledNew"), "plus");
	const body = el("div", "ws-body");
	root.append(pageHead(t("navScheduled"), t("scheduledIntro"), newButton), body);

	if (!context.signedIn()) {
		newButton.hidden = true;
		body.append(signInState("navScheduled", context.openSignIn));
		return;
	}

	let tasks: ScheduledTask[] = [];

	function openForm(existing?: ScheduledTask) {
		void openTaskForm(context, existing).then((task) => {
			if (!task || context.signal.aborted) return;
			tasks = existing ? tasks.map((x) => (x.id === task.id ? task : x)) : [...tasks, task];
			draw();
		});
	}

	function row(task: ScheduledTask): HTMLElement {
		const item = el("li", "ws-task");
		if (!task.enabled) item.classList.add("is-paused");

		const main = el("div", "ws-task-main");
		const name = el("h2", "ws-task-title", task.title);
		if (task.unread) name.append(el("span", "ws-badge is-new", t("taskNewAnswer")));
		const meta = el("p", "ws-meta");
		const parts = [scheduleLabel(task)];
		parts.push(task.enabled ? t("taskNextRun", { when: relativeTime(task.nextRunAt) }) : t("taskPaused"));
		if (task.lastRunAt) {
			parts.push(t(task.lastStatus === "error" ? "taskLastError" : "taskLastOk", { when: relativeTime(task.lastRunAt) }));
		}
		meta.textContent = parts.join(" · ");
		const prompt = el("p", "ws-task-prompt", task.prompt);
		main.append(name, meta, prompt);

		const actions = el("div", "ws-task-actions");
		if (task.conversationId) {
			const open = button("ws-button", t("taskOpenChat"), "chat-circle");
			open.addEventListener("click", async () => {
				if (task.unread) {
					void markTaskRead(task.id)
						.then(() => context.changed("scheduled"))
						.catch(() => {});
				}
				await context.openChat(task.conversationId as string);
			});
			actions.append(open);
		}
		const run = button("ws-button", t("taskRunNow"), "play");
		run.disabled = !task.enabled;
		run.addEventListener("click", async () => {
			run.disabled = true;
			try {
				await runTaskNow(task.id);
				showToast(t("taskRunStarted"), "success");
				// The run takes a few seconds; show where its answer went.
				setTimeout(() => {
					if (!context.signal.aborted) void load(false);
				}, 8000);
			} catch (error) {
				showToast(errorMessage(error), "error");
			} finally {
				run.disabled = !task.enabled;
			}
		});
		const toggle = button("ws-button", t(task.enabled ? "taskPause" : "taskResume"), task.enabled ? "pause" : "play");
		toggle.addEventListener("click", async () => {
			toggle.disabled = true;
			try {
				const next = await patchTask(task.id, { enabled: !task.enabled, tzOffset: -new Date().getTimezoneOffset() });
				tasks = tasks.map((x) => (x.id === next.id ? next : x));
				draw();
			} catch (error) {
				toggle.disabled = false;
				showToast(errorMessage(error), "error");
			}
		});
		const edit = button("ws-button", t("workspaceEdit"), "pencil-simple");
		edit.addEventListener("click", () => openForm(task));
		const remove = button("ws-button danger", t("workspaceDelete"), "trash");
		remove.addEventListener("click", async () => {
			if (!window.confirm(t("taskDeleteConfirm", { name: task.title }))) return;
			remove.disabled = true;
			try {
				await deleteTask(task.id);
				tasks = tasks.filter((x) => x.id !== task.id);
				draw();
				showToast(t("taskDeleted"), "success");
				context.changed("scheduled");
			} catch (error) {
				remove.disabled = false;
				showToast(errorMessage(error), "error");
			}
		});
		actions.append(run, toggle, edit, remove);
		item.append(main, actions);
		return item;
	}

	function draw() {
		newButton.disabled = tasks.length >= MAX_SCHEDULED_TASKS;
		newButton.title = newButton.disabled ? t("taskLimit", { count: MAX_SCHEDULED_TASKS }) : "";
		if (!tasks.length) {
			body.replaceChildren(emptyState(t("scheduledEmpty")));
			return;
		}
		const list = el("ul", "ws-task-list");
		list.append(...tasks.map(row));
		body.replaceChildren(list);
	}

	async function load(showLoading = true) {
		if (showLoading) body.replaceChildren(loadingState());
		try {
			tasks = await listTasks(context.signal);
			draw();
		} catch (error) {
			if (context.signal.aborted) return;
			console.error("Scheduled tasks failed to load:", error);
			body.replaceChildren(errorState(() => void load()));
		}
	}

	newButton.addEventListener("click", () => openForm());
	let loaded = false;
	const takeNewTask = () => {
		if (!newTaskWanted || !loaded || context.signal.aborted) return;
		newTaskWanted = false;
		if (tasks.length < MAX_SCHEDULED_TASKS) openForm();
		else showToast(t("taskLimit", { count: MAX_SCHEDULED_TASKS }), "error");
	};
	window.addEventListener(NEW_TASK_EVENT, takeNewTask, { signal: context.signal });
	void load().then(() => {
		loaded = true;
		takeNewTask();
	});
	return closeTaskForm;
};
