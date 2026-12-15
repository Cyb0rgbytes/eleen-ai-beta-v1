import { describe, expect, it } from "vitest";
import { planRose } from "./plan-change";

function memory(): Pick<Storage, "getItem" | "setItem"> {
	const map = new Map<string, string>();
	return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) };
}

describe("planRose", () => {
	it("celebrates free to pro once", () => {
		const store = memory();
		expect(planRose("free", store)).toBe(false);
		expect(planRose("pro", store)).toBe(true);
		// A reload sees the same plan.
		expect(planRose("pro", store)).toBe(false);
	});

	it("has nothing to compare with in a new tab", () => {
		expect(planRose("max", memory())).toBe(false);
	});

	it("never celebrates a downgrade", () => {
		const store = memory();
		planRose("max", store);
		expect(planRose("pro", store)).toBe(false);
		expect(planRose("free", store)).toBe(false);
	});

	it("survives a storage that throws", () => {
		const broken = { getItem: () => { throw new Error("denied"); }, setItem: () => undefined };
		expect(planRose("pro", broken)).toBe(false);
		expect(planRose("pro", null)).toBe(false);
	});
});
