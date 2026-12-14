/**
 * The public model listing served at /api/v1/models.
 *
 * Built from the registry so the picker, agents and the chat validator can
 * never disagree about which ids exist. Costs no inference, so it sits beside
 * /api/v1/health above the auth gate.
 *
 * The listing is the same for every caller (it is cached publicly): `access`
 * says what any caller needs, and `minTier` lets a signed-in client compare
 * against its own plan (`plan` in /api/v1/usage).
 */
import { typicalCredits } from "../ai/meter";
import { DEFAULT_MODEL, MODELS, ModelSpec, TIERS, isAvailable, isTier } from "../ai/registry";
import type { ModelAccess, ModelsDocument } from "../shared/models";
import type { Env } from "../types";

export type { ModelAccess, ModelsDocument, PublicModel } from "../shared/models";

function accessOf(spec: ModelSpec, env: Pick<Env, "UNIFIED_BILLING">): ModelAccess {
	if (!isAvailable(spec, env)) return "unavailable";
	if (spec.minTier !== "free") return "upgrade";
	return spec.guest && spec.maxTokens.guest > 0 ? "guest" : "sign-in";
}

export function buildModelsDocument(env: Pick<Env, "UNIFIED_BILLING">, tier?: unknown): ModelsDocument {
	const filter = isTier(tier) ? tier : null;
	return {
		default: DEFAULT_MODEL.id,
		tiers: TIERS,
		models: MODELS.filter((m) => !filter || m.tier === filter).map((m) => ({
			id: m.id,
			label: m.label,
			provider: m.provider,
			tier: m.tier,
			...(m.defaultFor ? { defaultFor: m.defaultFor } : {}),
			minTier: m.minTier,
			vision: m.vision,
			reasoning: m.reasoning !== "none",
			maxTokens: m.maxTokens,
			contextWindow: m.contextWindow,
			credits: typicalCredits(m),
			access: accessOf(m, env),
		})),
	};
}
