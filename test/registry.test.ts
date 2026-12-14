import { describe, expect, it } from "vitest";
import {
	DEFAULT_MODEL,
	MODELS,
	UTILITY_MODEL,
	accessFor,
	defaultForTier,
	isAvailable,
	modelIdentifiers,
	outputCap,
	resolveModel,
} from "../src/ai/registry";

describe("registry", () => {
	it("pins the Fast default to Gemma 4 26B, with the published guest cap", () => {
		expect(DEFAULT_MODEL.id).toBe("@cf/google/gemma-4-26b-a4b-it");
		expect(DEFAULT_MODEL.maxTokens.guest).toBe(512);
		expect(DEFAULT_MODEL.maxTokens.user).toBe(1024);
	});

	it("has one Workers AI default per tier, on the Free plan", () => {
		for (const tier of ["fast", "smart", "reasoning"] as const) {
			const spec = defaultForTier(tier);
			expect(spec.tier).toBe(tier);
			expect(spec.provider).toBe("workers-ai");
			expect(spec.minTier).toBe("free");
			expect(MODELS.filter((m) => m.defaultFor === tier)).toHaveLength(1);
		}
	});

	it("runs utility calls on a free model with thinking off", () => {
		expect(UTILITY_MODEL.free).toBe(true);
		expect(UTILITY_MODEL.thinkingOff).toBe(true);
	});

	it("keeps the catalog consistent", () => {
		for (const m of MODELS) {
			// Guests only on free models, and a free model costs no credits.
			if (m.guest) expect(m.free, m.id).toBe(true);
			if (m.guest) expect(m.maxTokens.guest, m.id).toBe(512);
			if (!m.guest) expect(m.maxTokens.guest, m.id).toBe(0);
			if (m.free) expect(m.minCredits, m.id).toBe(0);
			else expect(m.minCredits, m.id).toBeGreaterThan(0);
			expect(m.priceIn, m.id).toBeGreaterThan(0);
			expect(m.priceOut, m.id).toBeGreaterThan(0);
			// Third parties stream their own wire format; Workers AI the OpenAI one.
			if (m.provider === "workers-ai") expect(m.wire, m.id).toBe("openai");
			if (m.provider === "anthropic") expect(m.wire, m.id).toBe("anthropic");
			if (m.provider === "google") expect(m.wire, m.id).toBe("google");
		}
		expect(MODELS.some((m) => m.id.includes("llama"))).toBe(false);
	});

	it("has unique ids", () => {
		const ids = MODELS.map((m) => m.id);
		expect(new Set(ids).size).toBe(ids.length);
	});

	describe("resolveModel", () => {
		it("defaults when nothing is sent", () => {
			expect(resolveModel(undefined)).toBe(DEFAULT_MODEL);
			expect(resolveModel(null)).toBe(DEFAULT_MODEL);
			expect(resolveModel("")).toBe(DEFAULT_MODEL);
		});

		it("accepts a tier name", () => {
			expect(resolveModel("smart")?.tier).toBe("smart");
			expect(resolveModel("reasoning")?.reasoning).toBe("field");
		});

		it("accepts a full id", () => {
			expect(resolveModel("@cf/openai/gpt-oss-120b")?.label).toBe("gpt-oss 120B");
		});

		it("rejects anything the registry does not know", () => {
			expect(resolveModel("@cf/meta/llama-9000")).toBeNull();
			expect(resolveModel("../../etc/passwd")).toBeNull();
			expect(resolveModel(42)).toBeNull();
			expect(resolveModel({ id: "fast" })).toBeNull();
		});
	});

	describe("accessFor", () => {
		const on = { UNIFIED_BILLING: "on" };
		const off = {};
		const byId = (id: string) => MODELS.find((m) => m.id === id)!;

		it("lets guests run the guest models only", () => {
			expect(accessFor(defaultForTier("fast"), "guest", "free", on)).toBeNull();
			expect(accessFor(defaultForTier("smart"), "guest", "free", on)).toBe("sign-in");
			expect(accessFor(defaultForTier("reasoning"), "guest", "free", on)).toBe("sign-in");
		});

		it("lets a Free user run every Free-plan model", () => {
			for (const m of MODELS.filter((m) => m.minTier === "free")) expect(accessFor(m, "user_1", "free", on), m.id).toBeNull();
		});

		it("asks a Free user to upgrade for a Pro model, and lets Pro and Max in", () => {
			const sonnet = byId("anthropic/claude-sonnet-5.5");
			expect(accessFor(sonnet, "user_1", "free", on)).toBe("upgrade");
			expect(accessFor(sonnet, "user_1", "pro", on)).toBeNull();
			expect(accessFor(sonnet, "user_1", "max", on)).toBeNull();
		});

		it("refuses third-party models until Unified Billing is on, whatever the plan", () => {
			const haiku = byId("anthropic/claude-haiku-5.5");
			expect(isAvailable(haiku, off)).toBe(false);
			expect(accessFor(haiku, "user_1", "max", off)).toBe("unavailable");
			expect(accessFor(haiku, "guest", "free", off)).toBe("unavailable");
			expect(isAvailable(defaultForTier("fast"), off)).toBe(true);
		});
	});

	describe("outputCap", () => {
		it("is the model's own cap for the caller's tier", () => {
			expect(outputCap(DEFAULT_MODEL, "guest")).toBe(512);
			expect(outputCap(DEFAULT_MODEL, "user_1")).toBe(1024);
			expect(outputCap(defaultForTier("reasoning"), "user_1")).toBe(4096);
		});

		it("lets a ceiling lower it but never raise it", () => {
			expect(outputCap(DEFAULT_MODEL, "user_1", 300)).toBe(300);
			expect(outputCap(DEFAULT_MODEL, "user_1", 9000)).toBe(1024);
		});
	});

	it("exposes every id lowercased for the guard", () => {
		const ids = modelIdentifiers();
		expect(ids).toContain("@cf/google/gemma-4-26b-a4b-it");
		expect(ids.every((id) => id === id.toLowerCase())).toBe(true);
	});
});
