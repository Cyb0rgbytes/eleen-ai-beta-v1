/**
 * The web app's own page routes (workspace, 2026-12). Each is the chat page,
 * index.html; the page's router (web/src/nav/router.ts) shows the view the
 * path names. Anything else that is not an asset stays a 404.
 *
 * Keep in step with web/src/nav/routes.ts.
 */
const APP_PATH = /^\/(?:library|images|scheduled|projects(?:\/[0-9a-f-]{36})?)\/?$/i;

export function isAppPath(pathname: string): boolean {
	return APP_PATH.test(pathname);
}
