/**
 * The page's side of live activity: it keeps what the server reported for a
 * turn and hands it to the list (./activity), which loads on first use so
 * the first page load does not carry it.
 *
 * The events are passed on as they came; ./activity checks their shape
 * before showing anything.
 */
import type { ActivityPayload, ActivityState, StoredActivity } from "../../../src/shared/activity";
import type { StreamEvent } from "../../../src/shared/stream";

let ui: Promise<typeof import("./activity") | null> | undefined;

/** Fetch the list's code. A failure is not fatal: the reply shows without it. */
export function loadActivity() {
	return (ui ??= import("./activity").catch(() => {
		ui = undefined;
		return null;
	}));
}

export type TurnOutcome = "complete" | "stopped" | "error";
export type ActivityEvent = Extract<StreamEvent, { type: "plan" | "activity" }>;

export interface ActivityHost {
	readonly root: HTMLElement;
	/** Resolves true once there is something on screen. */
	push(event: ActivityEvent): Promise<boolean>;
	/** The turn is over: close what was still running and fold the list. */
	end(outcome: TurnOutcome): void;
	/** What a saved reply keeps, or undefined when nothing was worth showing. */
	stored(): StoredActivity | undefined;
}

const CLOSED: Record<TurnOutcome, ActivityState> = { complete: "done", stopped: "skipped", error: "failed" };

export function createActivityHost(saved?: StoredActivity, savedOutcome: TurnOutcome = "complete"): ActivityHost {
	const root = document.createElement("div");
	root.className = "activity-host";
	const began = new Map<string, number>();
	let data: StoredActivity = saved ?? { steps: [] };
	let outcome: TurnOutcome | null = saved ? savedOutcome : null;

	// Only writing an answer is what every turn does: not worth a list.
	const worth = () => !!data.plan || data.steps.some((step) => step.kind !== "write");
	async function show(): Promise<boolean> {
		if (!worth()) return false;
		const module = await loadActivity();
		module?.renderActivity(root, data, outcome);
		return module !== null;
	}
	if (saved) void show();

	return {
		root,
		push(event) {
			if (event.type === "plan") data = { ...data, plan: event.data };
			else {
				const step: ActivityPayload = event.data;
				if (step.state === "running") began.set(step.id, performance.now());
				const steps = data.steps.filter((s) => s.id !== step.id);
				const at = data.steps.findIndex((s) => s.id === step.id);
				steps.splice(at < 0 ? steps.length : at, 0, step);
				data = { ...data, steps };
			}
			return show();
		},
		end(value) {
			if (outcome) return;
			outcome = value;
			data = {
				...data,
				steps: data.steps.map((step) =>
					step.state === "running"
						? { ...step, state: CLOSED[value], ms: Math.round(performance.now() - (began.get(step.id) ?? performance.now())) }
						: step,
				),
			};
			void show();
		},
		stored: () => (worth() ? data : undefined),
	};
}
