import { describe, expect, it } from "vitest";
import { swAllowed } from "./register";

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
