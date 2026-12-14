import { describe, expect, it } from "vitest";
import { parseUsage } from "./api";
import { initials, isSettingsShortcut } from "./menu";

describe("initials", () => {
	it("takes the first and last name's first letters, upper-cased", () => {
		expect(initials("omar khaled")).toBe("OK");
		expect(initials("Ada Byron Lovelace")).toBe("AL");
		expect(initials("  Cher ")).toBe("C");
		expect(initials("عمر خالد")).toBe("عخ");
		expect(initials("")).toBe("?");
	});
});

describe("isSettingsShortcut", () => {
	const key = (over: Partial<KeyboardEvent>) =>
		({ ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, key: "", code: "", ...over }) as KeyboardEvent;

	it("is Ctrl+Shift+, or Cmd+Shift+, by key or by physical key", () => {
		expect(isSettingsShortcut(key({ ctrlKey: true, shiftKey: true, key: "<", code: "Comma" }))).toBe(true);
		expect(isSettingsShortcut(key({ metaKey: true, shiftKey: true, key: ",", code: "" }))).toBe(true);
	});

	it("is not Ctrl+, or Ctrl+Alt+Shift+,", () => {
		expect(isSettingsShortcut(key({ ctrlKey: true, key: ",", code: "Comma" }))).toBe(false);
		expect(isSettingsShortcut(key({ ctrlKey: true, shiftKey: true, altKey: true, code: "Comma" }))).toBe(false);
	});
});

describe("parseUsage", () => {
	it("keeps known quotas and drops the rest", () => {
		const usage = parseUsage({
			quotas: [
				{ bucket: "chat", used: 3, limit: 200 },
				{ bucket: "history", used: 9, limit: 600 },
				{ bucket: "image", used: -1, limit: "50" },
			],
			resetSeconds: 120,
			credits: 40,
			allowance: 30,
			allowanceTotal: 2000,
			purchased: 10,
			renewsAt: 1_800_000_000_000,
			plan: "pro",
		});
		expect(usage).toEqual({
			quotas: [
				{ bucket: "chat", used: 3, limit: 200 },
				{ bucket: "image", used: 0, limit: 0 },
			],
			resetSeconds: 120,
			credits: 40,
			allowance: 30,
			allowanceTotal: 2000,
			purchased: 10,
			renewsAt: 1_800_000_000_000,
			plan: "pro",
		});
	});

	it("is null for something that isn't usage, and Free for an unknown plan", () => {
		expect(parseUsage(null)).toBeNull();
		expect(parseUsage({ quotas: "no" })).toBeNull();
		expect(parseUsage({ quotas: [], plan: "enterprise" })?.plan).toBe("free");
	});
});
