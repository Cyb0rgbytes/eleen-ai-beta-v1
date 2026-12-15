import { describe, expect, it, vi } from "vitest";
import { whenIdle } from "./spline";

describe("whenIdle (the Spline viewer's deferral)", () => {
	function fakeWindow(readyState: string, idle: boolean) {
		const listeners = new Map<string, () => void>();
		const idleCalls: { timeout: number }[] = [];
		const win = {
			document: { readyState },
			addEventListener: (type: string, fn: () => void) => listeners.set(type, fn),
			requestAnimationFrame: (fn: () => void) => {
				fn();
				return 0;
			},
			setTimeout: (fn: () => void) => {
				fn();
				return 0;
			},
			requestIdleCallback: idle
				? (fn: () => void, options: { timeout: number }) => {
						idleCalls.push(options);
						fn();
						return 0;
					}
				: undefined,
		};
		return { win: win as unknown as Window, listeners, idleCalls };
	}

	it("waits for the load event, then asks for idle time with a timeout", () => {
		const task = vi.fn();
		const { win, listeners, idleCalls } = fakeWindow("loading", true);
		whenIdle(task, win);
		expect(task).not.toHaveBeenCalled();
		listeners.get("load")?.();
		expect(task).toHaveBeenCalledTimes(1);
		expect(idleCalls[0]?.timeout).toBeGreaterThan(0);
	});

	it("falls back to a timer where requestIdleCallback is missing", () => {
		const task = vi.fn();
		const { win } = fakeWindow("complete", false);
		whenIdle(task, win);
		expect(task).toHaveBeenCalledTimes(1);
	});
});
