/** The only part of web/src/observe in a page's first load. */

declare global {
	interface Window {
		/** Errors from before web/src/observe loaded (web/public/prefs.js); afterwards, its inbox. */
		earlyErrors?: { push(event: ErrorEvent | PromiseRejectionEvent): unknown };
	}
}

/** Starts page counts and error reports once the page has nothing better to do. */
export function startWhenIdle(): void {
	const go = () => void import(".").then(({ start }) => start()).catch(() => {});
	if ("requestIdleCallback" in window) requestIdleCallback(go, { timeout: 5000 });
	else setTimeout(go, 3000);
}

/** Count an event by name. */
export function count(event: string): void {
	void import(".").then(({ track }) => track(event)).catch(() => {});
}
