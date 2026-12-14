/**
 * The model registry: lookups over the catalog (src/ai/models.config.ts).
 *
 * Every public surface that names a model — /api/v1/models, the chat body's
 * `model` field, the MCP chat tool's `tier` argument, the guard's
 * infrastructure terms — reads from here, so adding a model is one entry in
 * the catalog.
 *
 * Billing (2026-12): every model is paid from the owner's Cloudflare credit
 * balance through AI Gateway's Unified Billing, and the caller pays in
 * EleenAI credits (src/ai/meter.ts). Third-party providers only run once
 * Unified Billing is switched on for the gateway (`UNIFIED_BILLING`).
 */
import type { ModelAccess, ModelTier } from "../shared/models";
import { tierRank, type Tier } from "../shared/tiers";
import type { Env } from "../types";
import { MODELS, UTILITY_MODEL_ID, CODE_MODEL_ID, type ModelSpec } from "./models.config";

// Defined in src/shared/ so the browser can use them; re-exported so Worker
// code keeps importing from the registry.
export type { ModelTier, Provider, ReasoningFormat } from "../shared/models";
export { MODELS, type ModelSpec, type WireFormat } from "./models.config";

const BY_ID: ReadonlyMap<string, ModelSpec> = new Map(MODELS.map((m) => [m.id, m]));

function byId(id: string): ModelSpec {
	const spec = BY_ID.get(id);
	if (!spec) throw new Error(`Model not in the catalog: ${id}`);
	return spec;
}

/** The model a tier name resolves to. */
export function defaultForTier(tier: ModelTier): ModelSpec {
	const spec = MODELS.find((m) => m.defaultFor === tier);
	if (!spec) throw new Error(`No default model for tier ${tier}`);
	return spec;
}

/** The model used when a request names none: the Fast default. */
export const DEFAULT_MODEL: ModelSpec = defaultForTier("fast");

/** Internal utility calls (titles, memory, prompt enhancement): cheap, thinking off. */
export const UTILITY_MODEL: ModelSpec = byId(UTILITY_MODEL_ID);

/**
 * Extra input fields that switch off a model's thinking, for Workers AI
 * models that think unless told not to (`thinkingOff`). Spread into any
 * `env.AI.run` input for that model; empty for every other model.
 */
export function thinkingOffInput(spec: ModelSpec): { chat_template_kwargs?: { enable_thinking: false } } {
	return spec.thinkingOff ? { chat_template_kwargs: { enable_thinking: false } } : {};
}

/** What Code mode starts on. */
export const CODE_MODEL: ModelSpec = byId(CODE_MODEL_ID);

export const TIERS: readonly ModelTier[] = ["fast", "smart", "reasoning"];

export function isTier(value: unknown): value is ModelTier {
	return typeof value === "string" && (TIERS as readonly string[]).includes(value);
}

/**
 * Resolve what a client sent as `model`: a full model id, a tier name, or
 * nothing. Returns null for an id the registry does not know, so the caller
 * can answer 422 rather than forwarding an arbitrary string to a provider.
 */
export function resolveModel(requested: unknown): ModelSpec | null {
	if (requested === undefined || requested === null || requested === "") return DEFAULT_MODEL;
	if (isTier(requested)) return defaultForTier(requested);
	if (typeof requested !== "string") return null;
	return BY_ID.get(requested) ?? null;
}

/** Whether the gateway can run this model now: third parties need Unified Billing on. */
export function isAvailable(spec: ModelSpec, env: Pick<Env, "UNIFIED_BILLING">): boolean {
	return spec.provider === "workers-ai" || env.UNIFIED_BILLING === "on";
}

/**
 * What stands between this caller and the model, or null when nothing does.
 * `tier` is the caller's plan; guests are on Free and limited to guest models.
 */
export function accessFor(
	spec: ModelSpec,
	userId: string,
	tier: Tier,
	env: Pick<Env, "UNIFIED_BILLING">,
): Exclude<ModelAccess, "guest"> | null {
	if (!isAvailable(spec, env)) return "unavailable";
	if (userId === "guest") return spec.guest ? null : "sign-in";
	if (tierRank(tier) < tierRank(spec.minTier)) return "upgrade";
	return null;
}

/**
 * Output cap for a caller on a model. An optional ceiling lets a caller such
 * as the MCP tool lower it further; it can never raise it.
 */
export function outputCap(spec: ModelSpec, userId: string, ceiling?: number): number {
	const own = userId === "guest" ? spec.maxTokens.guest : spec.maxTokens.user;
	return ceiling === undefined ? own : Math.min(own, ceiling);
}

/**
 * Model identifiers that must never appear in a reply. Derived here so the
 * guard cannot drift from the registry when a model is added.
 */
export function modelIdentifiers(): string[] {
	return MODELS.map((m) => m.id.toLowerCase());
}
