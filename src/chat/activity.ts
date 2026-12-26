/**
 * Live activity for one chat turn (src/shared/activity.ts).
 *
 * A turn with a search or files used to be silent until the model started.
 * With activity on, the stream opens at once: the slow part of the turn runs
 * inside it, each step reported as it starts and ends, and the reply's own
 * stream is then forwarded unchanged. A refusal found after the stream has
 * opened can no longer be an HTTP status, so it goes out as an `error` event
 * carrying the same status and fields the JSON body would have had.
 */
import type { ActivityKind, ActivityPayload, ActivityState, PlanPayload, StoredActivity } from "../shared/activity";
import { MAX_DETAIL_CHARS, MAX_STEPS, plainLine } from "../shared/activity";
import type { ErrorPayload } from "../shared/stream";
import { SSE_HEADERS, type SseEncoder } from "../ai/sse";

export interface ActivityStep {
	end(state?: Exclude<ActivityState, "running">, detail?: string): void;
}

export interface ActivityReporter {
	readonly enabled: boolean;
	start(kind: ActivityKind, detail?: string): ActivityStep;
	plan(plan: PlanPayload): void;
	/** The model reached task `n` (from 1); the one before it is done. */
	task(n: number): void;
	/** What a saved reply keeps, any step still running closed as `state`. */
	snapshot(state?: "done" | "failed" | "skipped"): StoredActivity | null;
}

/** For a turn nobody asked to watch: reports nothing, keeps nothing. */
export const SILENT: ActivityReporter = {
	enabled: false,
	start: () => ({ end: () => {} }),
	plan: () => {},
	task: () => {},
	snapshot: () => null,
};

/** Reports through `send`, which gets one encoded SSE frame at a time. */
export function createReporter(encoder: SseEncoder, send: (frame: string) => void, now = () => Date.now()): ActivityReporter {
	const steps = new Map<string, ActivityPayload>();
	const began = new Map<string, number>();
	let plan: PlanPayload | undefined;
	let count = 0;
	let current = 0;

	function put(step: ActivityPayload) {
		if (!steps.has(step.id) && steps.size >= MAX_STEPS) return;
		steps.set(step.id, step);
		send(encoder.activity(step));
	}
	function begin(id: string, kind: ActivityKind, detail?: string) {
		began.set(id, now());
		const text = plainLine(detail, MAX_DETAIL_CHARS);
		put({ id, kind, state: "running", ...(text ? { detail: text } : {}) });
	}
	function closed(step: ActivityPayload, state: ActivityState, detail?: string): ActivityPayload {
		const text = plainLine(detail, MAX_DETAIL_CHARS) || step.detail;
		return { id: step.id, kind: step.kind, state, ...(text ? { detail: text } : {}), ms: Math.max(0, now() - (began.get(step.id) ?? now())) };
	}
	function finish(id: string, state: ActivityState, detail?: string) {
		const step = steps.get(id);
		if (step?.state === "running") put(closed(step, state, detail));
	}

	return {
		enabled: true,
		start(kind, detail) {
			const id = `${kind}-${++count}`;
			begin(id, kind, detail);
			return { end: (state = "done", text) => finish(id, state, text) };
		},
		plan(value) {
			plan = value;
			send(encoder.plan(value));
		},
		task(n) {
			// Only forward, and only to a task the plan has.
			if (!plan || n <= current || n > plan.tasks.length) return;
			if (current) finish(`task-${current}`, "done");
			current = n;
			begin(`task-${n}`, "task");
		},
		snapshot(state = "done") {
			const kept = [...steps.values()].map((step) => (step.state === "running" ? closed(step, state) : step));
			// Writing the answer is what every turn does: alone it is not worth a list.
			return plan || kept.some((step) => step.kind !== "write") ? { ...(plan ? { plan } : {}), steps: kept } : null;
		},
	};
}

/** Thrown between steps once the client has gone, before anything is held or saved. */
export class TurnStopped extends Error {
	constructor() {
		super("The client stopped the turn");
		this.name = "TurnStopped";
	}
}

/** The `error` event for a refusal that would have been this JSON response. */
export async function errorEvent(response: Response): Promise<{ message: string; fields: Omit<ErrorPayload, "message" | "lane"> }> {
	let body: Record<string, unknown> = {};
	try {
		const parsed: unknown = await response.json();
		if (typeof parsed === "object" && parsed !== null) body = parsed as Record<string, unknown>;
	} catch {
		// Not JSON: the status says enough.
	}
	const retryAfter = Number(response.headers.get("retry-after"));
	return {
		message: typeof body.error === "string" ? body.error : "Failed to process request",
		fields: {
			status: response.status,
			...(typeof body.reason === "string" ? { reason: body.reason } : {}),
			...(typeof body.needed === "number" ? { needed: body.needed } : {}),
			...(typeof body.balance === "number" ? { balance: body.balance } : {}),
			...(retryAfter > 0 ? { retryAfter } : {}),
		},
	};
}

/**
 * Open the stream now and run the turn inside it. `run` never rejects: it
 * answers with the reply's stream or with a refusal, as it would have
 * without activity.
 */
export function activityResponse(
	encoder: SseEncoder,
	ctx: ExecutionContext,
	run: (report: ActivityReporter, signal: AbortSignal) => Promise<Response>,
): Response {
	const bytes = new TextEncoder();
	const stop = new AbortController();
	let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;

	const body = new ReadableStream<Uint8Array>({
		start(controller) {
			const send = (frame: string) => {
				if (frame && !stop.signal.aborted) controller.enqueue(bytes.encode(frame));
			};
			const work = async () => {
				const response = await run(createReporter(encoder, send), stop.signal);
				if (stop.signal.aborted) {
					// Cancelling the reply is what records it as stopped and ends its meter.
					await response.body?.cancel().catch(() => {});
					return;
				}
				if (!response.ok || !response.body) {
					const { message, fields } = await errorEvent(response);
					send(encoder.error(message, fields) + encoder.done());
					controller.close();
					return;
				}
				reader = response.body.getReader();
				for (;;) {
					const { done, value } = await reader.read();
					if (stop.signal.aborted) return;
					if (done) break;
					controller.enqueue(value);
				}
				controller.close();
			};
			ctx.waitUntil(
				work().catch((error: unknown) => {
					if (stop.signal.aborted) return;
					console.error("Chat stream failed:", error instanceof Error ? error.message : "unknown");
					controller.error(error);
				}),
			);
		},
		async cancel(reason) {
			stop.abort();
			await reader?.cancel(reason).catch(() => {});
		},
	});
	return new Response(body, { headers: SSE_HEADERS });
}

/**
 * Takes the [STEP:n] markers out of a reply as it streams and calls `onStep`
 * for each. A marker can be split across chunks, so an ending that may still
 * become one is held until the next chunk settles it.
 */
export function createStepReader(onStep: (n: number) => void) {
	const MARKER = /\[STEP:(\d)\][ \t]*\n?/g;
	const PARTIAL = /\[(?:S(?:T(?:E(?:P(?::(?:\d(?:\][ \t]*)?)?)?)?)?)?)?$/;
	let held = "";
	return {
		push(chunk: string): string {
			let text = held + chunk;
			held = "";
			const tail = PARTIAL.exec(text);
			if (tail) {
				held = tail[0];
				text = text.slice(0, tail.index);
			}
			return text.replace(MARKER, (_match, n: string) => {
				onStep(Number(n));
				return "";
			});
		},
		flush(): string {
			const rest = held;
			held = "";
			return rest.replace(MARKER, (_match, n: string) => {
				onStep(Number(n));
				return "";
			});
		},
	};
}
