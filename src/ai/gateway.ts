/**
 * AI Gateway routing for every model call.
 *
 * Every `env.AI.run` goes through the gateway named in `AI_GATEWAY_ID`, so
 * its logs, spend policies and Unified Billing cover all inference. The AI
 * binding authenticates to the gateway itself; the Worker holds no gateway
 * token and no provider keys: third-party providers are paid from the
 * owner's Cloudflare credits (Unified Billing).
 *
 * Every call carries metadata for the gateway's log and its spend policies:
 * the route, the model, and for a signed-in call the user id and plan
 * (`userId` is the opaque Clerk id, never a name or email).
 *
 * Chat skips the cache: it is per-user and streamed, so a hit would only ever
 * replay someone else's answer.
 *
 * Workers AI models (`@cf/...`) skip the gateway (2026-12-15). Once Unified
 * Billing is switched on for the gateway, it bills every call through it,
 * Cloudflare's own models included, to the Unified Billing balance; with no
 * credits, chat, voice, speech and images all failed with error 2021. Called
 * on the binding directly they run on the account's Workers AI allowance.
 * Third-party models still need the gateway, and its credits.
 */
import { Env } from "../types";

export interface GatewayMeta {
	route: string;
	model: string;
	userId?: string;
	plan?: string;
}

/** Cloudflare's own models: run on the binding, not billed through the gateway. */
export function isWorkersAiModel(model: string): boolean {
	return model.startsWith("@cf/");
}

export function gatewayOptions(env: Env, meta?: GatewayMeta): AiOptions {
	if (!env.AI_GATEWAY_ID) return {};
	if (meta && isWorkersAiModel(meta.model)) return {};
	const metadata: Record<string, string> | undefined = meta
		? {
				route: meta.route,
				model: meta.model,
				...(meta.userId ? { userId: meta.userId } : {}),
				...(meta.plan ? { plan: meta.plan } : {}),
			}
		: undefined;
	return {
		gateway: {
			id: env.AI_GATEWAY_ID,
			skipCache: true,
			...(metadata ? { metadata } : {}),
		},
	};
}
