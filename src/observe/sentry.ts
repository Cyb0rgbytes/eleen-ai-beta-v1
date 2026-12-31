/**
 * Error tracking for the Worker (docs/INTEGRATIONS.md). Off without SENTRY_DSN:
 * the plain handler runs and the SDK never starts.
 *
 * Reported: uncaught errors, and what the code logs with console.error, which
 * is how handled failures are recorded here. Never sent: chat content, bodies,
 * headers, cookies, addresses or user ids (scrub.ts, and every dataCollection
 * category off).
 */
import * as Sentry from "@sentry/cloudflare";
import { isLocal, type RelayEnv } from "./relay";
import { scrubEvent } from "./scrub";

export function sentryOptions(env: RelayEnv): Sentry.CloudflareOptions {
	return {
		dsn: env.SENTRY_DSN,
		environment: env.SENTRY_ENVIRONMENT || "production",
		release: env.BUILD_SHA,
		// Errors only: request timing is in Workers observability already.
		tracesSampleRate: undefined,
		// No trace headers on our requests to other services.
		tracePropagationTargets: [],
		maxBreadcrumbs: 0,
		dataCollection: {
			userInfo: false,
			cookies: false,
			httpHeaders: false,
			httpBodies: [],
			urlQueryParams: false,
			genAI: { inputs: false, outputs: false },
			mcp: { inputs: false, outputs: false },
			databaseQueryData: false,
			queues: false,
			stackFrameVariables: false,
		},
		integrations: [Sentry.captureConsoleIntegration({ levels: ["error"] })],
		beforeSend: (event) => scrubEvent(event),
	};
}

type Fetch<E> = (request: Request, env: E, ctx: ExecutionContext) => Response | Promise<Response>;
type Scheduled<E> = (controller: ScheduledController, env: E, ctx: ExecutionContext) => void | Promise<void>;

/** `handler`, reporting to Sentry whenever the environment has a DSN. */
export function withErrorReports<E extends RelayEnv>(handler: { fetch: Fetch<E>; scheduled?: Scheduled<E> }) {
	const { fetch, scheduled } = handler;
	const reported = Sentry.withSentry(sentryOptions as (env: E) => Sentry.CloudflareOptions, {
		fetch: (request, env, ctx) => fetch(request as Request, env, ctx),
		scheduled: (controller, env, ctx) => scheduled?.(controller, env, ctx),
	} as ExportedHandler<E>) as unknown as { fetch: Fetch<E>; scheduled: Scheduled<E> };
	return {
		fetch: (request: Request, env: E, ctx: ExecutionContext) => (env.SENTRY_DSN && !isLocal(request.url) ? reported : handler).fetch(request, env, ctx),
		scheduled: (controller: ScheduledController, env: E, ctx: ExecutionContext) =>
			env.SENTRY_DSN ? reported.scheduled(controller, env, ctx) : scheduled?.(controller, env, ctx),
	};
}
