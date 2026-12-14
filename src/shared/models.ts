/**
 * Model listing types shared by the Worker and the browser.
 *
 * src/ai/models.config.ts holds the models themselves; /api/v1/models
 * serves a ModelsDocument built from it, and the picker reads that document.
 * Prices never leave the Worker: the listing says what a message costs in
 * credits, not what the owner pays.
 */
import type { Tier } from "./tiers";

/** Who runs the model. Everything is billed to the owner through AI Gateway (Unified Billing). */
export type Provider = "workers-ai" | "openai" | "anthropic" | "google";

/** Speed/quality tiers shown in the picker as the three defaults. */
export type ModelTier = "fast" | "smart" | "reasoning";

/**
 * How a model surfaces its chain of thought, if at all.
 *   - `none`       Plain text only.
 *   - `think-tags` Reasoning arrives inline as `<think>…</think>` and must be
 *                  split out of the text.
 *   - `field`      Reasoning arrives in a separate delta field.
 */
export type ReasoningFormat = "none" | "think-tags" | "field";

/**
 * What a caller needs before a model will answer:
 *   guest        anyone, signed in or not
 *   sign-in      any account
 *   upgrade      a paid plan (`minTier`)
 *   unavailable  not offered right now (provider billing not switched on)
 */
export type ModelAccess = "guest" | "sign-in" | "upgrade" | "unavailable";

export interface PublicModel {
	id: string;
	label: string;
	provider: Provider;
	tier: ModelTier;
	/** The lowest plan that may use it. */
	minTier: Tier;
	/** Set on the model a tier name resolves to. */
	defaultFor?: ModelTier;
	vision: boolean;
	/** True when the model emits a chain of thought the v2 stream can carry. */
	reasoning: boolean;
	maxTokens: { guest: number; user: number };
	contextWindow: number;
	/** Credits a typical message costs: 0 for the free economy models. */
	credits: number;
	access: ModelAccess;
}

export interface ModelsDocument {
	default: string;
	tiers: readonly ModelTier[];
	models: PublicModel[];
}
