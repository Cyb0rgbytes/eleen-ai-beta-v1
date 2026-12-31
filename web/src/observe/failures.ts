/** Sentry's browser SDK, cut to one job: send an error. Downloaded on the first error only. */
import { BrowserClient, dedupeIntegration, defaultStackParser, linkedErrorsIntegration, makeFetchTransport, Scope } from "@sentry/browser";
import { scrubEvent } from "../../../src/observe/scrub";

let scope: Scope | undefined;

export function send(config: { dsn: string; environment: string; release?: string }, error: unknown): void {
	if (!scope) {
		const client = new BrowserClient({
			dsn: config.dsn,
			environment: config.environment,
			release: config.release,
			tunnel: "/relay/s",
			transport: makeFetchTransport,
			stackParser: defaultStackParser,
			integrations: [dedupeIntegration(), linkedErrorsIntegration()],
			sendClientReports: false,
			dataCollection: { userInfo: false, cookies: false, httpHeaders: false, httpBodies: [], urlQueryParams: false },
			beforeSend: (event) => scrubEvent(event),
		});
		scope = new Scope();
		scope.setClient(client);
		client.init();
	}
	scope.setTag("side", "browser");
	scope.captureException(error);
}
