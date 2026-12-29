import type { Page } from "@playwright/test";

/**
 * The scripts on a page that we put there, for pages that should have none.
 *
 * On production the zone adds its own to every page: JavaScript Detections
 * (an inline script and its loader, whose address may be relative or full,
 * with or without a nonce) and the Web Analytics beacon. They are told apart
 * by what they are, not by the nonce, which a script of ours would carry too.
 */
export function ourScripts(page: Page): Promise<string[]> {
	return page.locator("script").evaluateAll((scripts) =>
		(scripts as HTMLScriptElement[])
			.filter((script) => {
				if (!script.src) return !script.text.includes("__CF$cv$params");
				const { origin, pathname } = new URL(script.src);
				if (origin === "https://static.cloudflareinsights.com") return !pathname.startsWith("/beacon.min.js");
				return !(origin === location.origin && pathname.startsWith("/cdn-cgi/challenge-platform/"));
			})
			.map((script) => script.src || script.text.slice(0, 80)),
	);
}
