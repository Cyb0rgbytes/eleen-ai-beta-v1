/**
 * Host split (docs/DOMAINS.md). One Worker serves both production hosts:
 *
 *   eleenai.xyz       the landing page, the policies (privacy, terms, cookies)
 *                     and shared chats (/s/:token)
 *   app.eleenai.xyz   the chat and Studio
 *
 * The API, MCP, the agent documents and every /.well-known/ file are served
 * on BOTH hosts and never redirected. Most HTTP clients (curl, fetch, Python
 * requests, MCP SDKs) drop the Authorization header when a redirect changes
 * host, so a 308 would silently sign every API caller out. The canonical API
 * and MCP origin stays eleenai.xyz, which existing clients already use.
 *
 * Switched by the Worker var HOST_SPLIT ("on"). Keep it off until
 * app.eleenai.xyz is attached to the Worker as a custom domain. Any other host
 * (localhost, the test origin) is left alone.
 */

export const APEX_HOST = "eleenai.xyz";
export const APP_HOST = "app.eleenai.xyz";
export const ASSETS_HOST = "assets.eleenai.xyz";
export const APEX_ORIGIN = `https://${APEX_HOST}`;
export const APP_ORIGIN = `https://${APP_HOST}`;

/** Deployed, as opposed to local dev or a test. */
export function isProductionHost(url: URL): boolean {
	return url.hostname === APEX_HOST || url.hostname.endsWith(`.${APEX_HOST}`);
}

/**
 * The public origin to name in documents built for this request: the app host
 * when the request came in there, the main domain otherwise. An MCP client
 * checks that the protected-resource document names the server it connected
 * to, so the document has to follow the host.
 */
export function publicOrigin(url: URL): string {
	return url.hostname === APP_HOST ? APP_ORIGIN : APEX_ORIGIN;
}

/** The internal path the main domain renders for "/". */
export const LANDING_PATH = "/landing";

/** Served on both hosts: API, MCP, agent documents, discovery files. */
const BOTH = [
	/^\/api(\/|$)/,
	/^\/mcp$/,
	/^\/\.well-known\//,
	/^\/docs\/?$/,
	/^\/[\w.-]+\.md$/,
	/^\/sitemap\.xml$/,
	/^\/(favicon\.ico|robots\.txt)$/,
];

/** The main domain's own pages, besides "/". */
const APEX_PAGES = [
	/^\/(privacy|terms|cookies)(\.html)?$/,
	/^\/landing(\.html)?$/,
	// Shared chats: apart from the app's origin, which holds the reader's own session.
	/^\/s\/[^/]+$/,
];

/** The app's PWA files: on the main domain too, so an old install can update itself. */
const PWA = [/^\/(sw\.js|manifest\.webmanifest|offline(\.html)?)$/];

export type HostRoute = { redirect: string } | { rewrite: string } | null;

/**
 * What to do with a request before routing it: redirect it to the other host,
 * render a different path, or nothing (null).
 */
export function hostRoute(url: URL, method: string, enabled: boolean): HostRoute {
	if (!enabled) return null;
	const host = url.hostname;
	const path = url.pathname;
	const rest = `${path}${url.search}`;

	if (host === `www.${APEX_HOST}`) return { redirect: `${APEX_ORIGIN}${rest}` };

	if (BOTH.some((re) => re.test(path))) return null;

	if (host === APEX_HOST) {
		// "/" is the landing page for browsers. Anything else asking for "/"
		// (a POST, say) falls through and is answered as before.
		if (path === "/") return method === "GET" || method === "HEAD" ? { rewrite: LANDING_PATH } : null;
		if (APEX_PAGES.some((re) => re.test(path)) || PWA.some((re) => re.test(path))) return null;
		return { redirect: `${APP_ORIGIN}${rest}` };
	}

	if (host === APP_HOST) {
		// The landing page and the policies belong to the main domain.
		if (APEX_PAGES.some((re) => re.test(path))) return { redirect: `${APEX_ORIGIN}${path.startsWith("/landing") ? "/" : path.replace(/\.html$/, "")}${url.search}` };
		return null;
	}

	return null;
}
