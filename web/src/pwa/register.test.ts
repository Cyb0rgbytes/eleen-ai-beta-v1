import { describe, expect, it, vi } from "vitest";
import { reloadFresh, swAllowed } from "./register";

const store = (value: string | null) => ({ getItem: () => value });

describe("swAllowed", () => {
	it("registers on production-like HTTPS origins only", () => {
		expect(swAllowed({ protocol: "https:", hostname: "eleenai.xyz" }, store(null))).toBe(true);
		expect(swAllowed({ protocol: "http:", hostname: "eleenai.xyz" }, store(null))).toBe(false);
		expect(swAllowed({ protocol: "https:", hostname: "localhost" }, store(null))).toBe(false);
		expect(swAllowed({ protocol: "http:", hostname: "127.0.0.1" }, store(null))).toBe(false);
	});

	it("can be switched on locally for tests, and survives blocked storage", () => {
		expect(swAllowed({ protocol: "http:", hostname: "127.0.0.1" }, store("1"))).toBe(true);
		const blocked = {
			getItem: () => {
				throw new Error("blocked");
			},
		};
		expect(swAllowed({ protocol: "https:", hostname: "eleenai.xyz" }, blocked)).toBe(true);
		expect(swAllowed({ protocol: "http:", hostname: "127.0.0.1" }, null)).toBe(false);
	});
});

describe("reloadFresh (a page from a replaced build)", () => {
	function fakeWindow(stored: string | null = null) {
		const store = new Map<string, string>();
		if (stored !== null) store.set("eleen.reloaded", stored);
		const replace = vi.fn();
		const update = vi.fn(async () => undefined);
		const win = {
			location: { pathname: "/", hash: "#x", replace },
			sessionStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) },
			navigator: { serviceWorker: { getRegistration: async () => ({ update }) } },
		};
		return { win: win as unknown as Window, replace, update, store };
	}

	it("updates the worker, then reloads once with ?fresh=", async () => {
		const { win, replace, update } = fakeWindow();
		expect(reloadFresh(win, 1000)).toBe(true);
		await vi.waitFor(() => expect(replace).toHaveBeenCalledWith("/?fresh=1000#x"));
		expect(update).toHaveBeenCalledTimes(1);
	});

	it("does not reload again within a minute, so it cannot loop", async () => {
		const { win, replace } = fakeWindow("1000");
		expect(reloadFresh(win, 30_000)).toBe(false);
		await new Promise((r) => setTimeout(r, 5));
		expect(replace).not.toHaveBeenCalled();
		expect(reloadFresh(win, 70_000)).toBe(true);
	});

	it("does nothing without session storage", () => {
		const { win, replace } = fakeWindow();
		Object.defineProperty(win, "sessionStorage", {
			get() {
				throw new Error("blocked");
			},
		});
		expect(reloadFresh(win, 1)).toBe(false);
		expect(replace).not.toHaveBeenCalled();
	});
});
