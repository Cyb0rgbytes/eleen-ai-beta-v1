/** Code scanning findings, kept fixed. */
import { describe, expect, it } from "vitest";
import { clerkIssuer } from "../src/agent/config";
import { cleanTitle } from "../src/chat/saved";
import type { Env } from "../src/types";

describe("cleanTitle", () => {
	it("leaves no bracket a broken or nested tag could survive in", () => {
		for (const raw of ["<scr<script>ipt>alert(1)", "Plans <script src=x", "<<b>script>x", "a > b < c"]) {
			expect(cleanTitle(raw)).not.toMatch(/[<>]/);
		}
	});
	it("keeps ordinary titles", () => {
		expect(cleanTitle('Title: "Trip to <b>Oman</b>."')).toBe("Trip to Oman");
		expect(cleanTitle("خطة السفر")).toBe("خطة السفر");
	});
});

describe("clerkIssuer", () => {
	const issuer = (host: string) => clerkIssuer({ CLERK_PUBLISHABLE_KEY: `pk_live_${btoa(host)}` } as Env);
	it("reads the host from the key", () => {
		expect(issuer("clerk.example.com$")).toBe("https://clerk.example.com");
		expect(issuer("clerk.example.com")).toBe("https://clerk.example.com");
	});
	it("falls back on a bad key, at once", () => {
		const started = performance.now();
		expect(issuer(`${"$".repeat(200_000)}x`)).toBe("https://clerk.eleenai.xyz");
		expect(performance.now() - started).toBeLessThan(500);
		expect(clerkIssuer({ CLERK_PUBLISHABLE_KEY: "pk_live_%%%" } as Env)).toBe("https://clerk.eleenai.xyz");
	});
});
