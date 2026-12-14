/**
 * The chat model catalog (2026-12): every model EleenAI can run, what it
 * costs the owner, and who may use it. All of it runs through AI Gateway and
 * is paid from one Cloudflare credit balance (Unified Billing).
 *
 * Prices are USD per million tokens, copied from each model's catalog page
 * (developers.cloudflare.com/ai/models/<id>, checked 2026-12-14), stored as
 * micros (millionths of a dollar). They are the owner's cost and never leave
 * the Worker. Workers AI ids are also checked at deploy time against
 * `wrangler ai models list` (scripts/check-models.mjs).
 *
 * Credits per message follow src/ai/meter.ts: cost × MARGIN, in cents, but
 * never under `minCredits`. Economy models are `free`: no credits, only the
 * hourly limits every caller has.
 *
 * Adding a model is one entry here.
 */
import type { ModelTier, Provider, ReasoningFormat } from "../shared/models";
import type { Tier } from "../shared/tiers";

/** The wire format the provider streams, which picks the request body and parser. */
export type WireFormat = "openai" | "anthropic" | "google";

export interface ModelSpec {
	/** Public identifier. Clients send this as `model`. Also what the gateway runs. */
	id: string;
	label: string;
	provider: Provider;
	/** The picker tier it answers for, when it is that tier's default (`defaultFor`), and its row group. */
	tier: ModelTier;
	/** This model is what the tier name resolves to. One per tier. */
	defaultFor?: ModelTier;
	wire: WireFormat;
	/** The lowest plan that may use it. */
	minTier: Tier;
	/** Signed-out visitors may use it (Free-tier models only). */
	guest: boolean;
	/** No credits: covered by the hourly limits alone. */
	free: boolean;
	/** Accepts image parts in a user turn. */
	vision: boolean;
	reasoning: ReasoningFormat;
	/** Thinks unless told not to: sent `enable_thinking: false` (Workers AI chat templates). */
	thinkingOff?: boolean;
	/** Output caps. The guest cap is the published 512. */
	maxTokens: { guest: number; user: number };
	contextWindow: number;
	/** Owner's cost, micros per million tokens. */
	priceIn: number;
	priceOut: number;
	/** The least a message costs, in credits (ignored when `free`). */
	minCredits: number;
}

const $ = (dollarsPerM: number) => Math.round(dollarsPerM * 1_000_000);

export const MODELS: readonly ModelSpec[] = [
	// ── Economy: free on every plan, guests included ────────────────────────
	{
		id: "@cf/google/gemma-4-26b-a4b-it",
		label: "Gemma 4 26B",
		provider: "workers-ai",
		tier: "fast",
		defaultFor: "fast",
		wire: "openai",
		minTier: "free",
		guest: true,
		free: true,
		vision: true,
		reasoning: "none",
		thinkingOff: true,
		maxTokens: { guest: 512, user: 1024 },
		contextWindow: 256_000,
		priceIn: $(0.1),
		priceOut: $(0.3),
		minCredits: 0,
	},
	{
		id: "@cf/zai-org/glm-4.7-flash",
		label: "GLM 4.7 Flash",
		provider: "workers-ai",
		tier: "fast",
		wire: "openai",
		minTier: "free",
		guest: true,
		free: true,
		vision: false,
		reasoning: "none",
		thinkingOff: true,
		maxTokens: { guest: 512, user: 1024 },
		contextWindow: 131_072,
		priceIn: $(0.0605),
		priceOut: $(0.4),
		minCredits: 0,
	},
	{
		id: "@cf/openai/gpt-oss-120b",
		label: "gpt-oss 120B",
		provider: "workers-ai",
		tier: "smart",
		defaultFor: "smart",
		wire: "openai",
		minTier: "free",
		guest: false,
		free: true,
		vision: false,
		reasoning: "field",
		maxTokens: { guest: 0, user: 2048 },
		contextWindow: 128_000,
		priceIn: $(0.35),
		priceOut: $(0.75),
		minCredits: 0,
	},
	{
		id: "@cf/qwen/qwen2.5-coder-32b-instruct",
		label: "Qwen 2.5 Coder 32B",
		provider: "workers-ai",
		tier: "smart",
		wire: "openai",
		minTier: "free",
		guest: false,
		free: true,
		vision: false,
		reasoning: "none",
		maxTokens: { guest: 0, user: 4096 },
		contextWindow: 32_768,
		priceIn: $(0.66),
		priceOut: $(1),
		minCredits: 0,
	},
	// ── Standard: a few credits a message, on every plan ────────────────────
	{
		id: "@cf/deepseek-ai/deepseek-v4.1-flash-1017",
		label: "DeepSeek V4.1 Flash",
		provider: "workers-ai",
		tier: "reasoning",
		defaultFor: "reasoning",
		wire: "openai",
		minTier: "free",
		guest: false,
		free: false,
		vision: false,
		// Streams its thinking as delta.reasoning (checked 2026-12-14).
		reasoning: "field",
		maxTokens: { guest: 0, user: 4096 },
		contextWindow: 1_048_576,
		priceIn: $(0.3),
		priceOut: $(1.2),
		minCredits: 1,
	},
	{
		id: "@cf/qwen/qwen3.8-27b",
		label: "Qwen 3.8 27B",
		provider: "workers-ai",
		tier: "reasoning",
		wire: "openai",
		minTier: "free",
		guest: false,
		free: false,
		vision: true,
		reasoning: "field",
		maxTokens: { guest: 0, user: 4096 },
		contextWindow: 262_144,
		priceIn: $(0.45),
		priceOut: $(3.2),
		minCredits: 2,
	},
	{
		id: "anthropic/claude-haiku-5.5",
		label: "Claude Haiku 5.5",
		provider: "anthropic",
		tier: "smart",
		wire: "anthropic",
		minTier: "free",
		guest: false,
		free: false,
		vision: true,
		reasoning: "none",
		maxTokens: { guest: 0, user: 4096 },
		contextWindow: 1_000_000,
		priceIn: $(0.1),
		priceOut: $(0.5),
		minCredits: 2,
	},
	{
		id: "openai/gpt-5.4-nano",
		label: "GPT-5.4 nano",
		provider: "openai",
		tier: "smart",
		wire: "openai",
		minTier: "free",
		guest: false,
		free: false,
		vision: true,
		reasoning: "none",
		maxTokens: { guest: 0, user: 4096 },
		contextWindow: 128_000,
		priceIn: $(0.2),
		priceOut: $(1.25),
		minCredits: 2,
	},
	{
		id: "google/gemini-3.8-flash",
		label: "Gemini 3.8 Flash",
		provider: "google",
		tier: "smart",
		wire: "google",
		minTier: "free",
		guest: false,
		free: false,
		vision: true,
		reasoning: "none",
		maxTokens: { guest: 0, user: 4096 },
		contextWindow: 1_048_576,
		priceIn: $(0.75),
		priceOut: $(3.75),
		minCredits: 3,
	},
	// ── Frontier: Pro and Max ───────────────────────────────────────────────
	{
		id: "anthropic/claude-sonnet-5.5",
		label: "Claude Sonnet 5.5",
		provider: "anthropic",
		tier: "reasoning",
		wire: "anthropic",
		minTier: "pro",
		guest: false,
		free: false,
		vision: true,
		reasoning: "none",
		maxTokens: { guest: 0, user: 8192 },
		contextWindow: 1_000_000,
		priceIn: $(2),
		priceOut: $(10),
		minCredits: 10,
	},
	{
		id: "anthropic/claude-opus-5.5",
		label: "Claude Opus 5.5",
		provider: "anthropic",
		tier: "reasoning",
		wire: "anthropic",
		minTier: "pro",
		guest: false,
		free: false,
		vision: true,
		reasoning: "none",
		maxTokens: { guest: 0, user: 8192 },
		contextWindow: 1_000_000,
		priceIn: $(4),
		priceOut: $(20),
		minCredits: 15,
	},
	{
		id: "openai/gpt-5.5",
		label: "GPT-5.5",
		provider: "openai",
		tier: "reasoning",
		wire: "openai",
		minTier: "pro",
		guest: false,
		free: false,
		vision: true,
		reasoning: "none",
		maxTokens: { guest: 0, user: 8192 },
		contextWindow: 1_000_000,
		priceIn: $(5),
		priceOut: $(30),
		minCredits: 20,
	},
	{
		id: "google/gemini-4-carbon",
		label: "Gemini 4 Carbon",
		provider: "google",
		tier: "reasoning",
		wire: "google",
		minTier: "pro",
		guest: false,
		free: false,
		vision: true,
		reasoning: "none",
		maxTokens: { guest: 0, user: 8192 },
		contextWindow: 1_048_576,
		priceIn: $(4),
		priceOut: $(20),
		minCredits: 15,
	},
];

/**
 * The model for internal utility calls (prompt enhancement, titles, memory
 * summaries): the cheapest one, thinking off. Never what a user picked.
 */
export const UTILITY_MODEL_ID = "@cf/zai-org/glm-4.7-flash";

/** The model Code mode (Stage 6b) starts on. */
export const CODE_MODEL_ID = "@cf/qwen/qwen2.5-coder-32b-instruct";
