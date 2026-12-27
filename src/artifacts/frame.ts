/**
 * GET /artifact-frame (2026-12): the empty document an artifact preview
 * runs in. The chat page frames it with sandbox="allow-scripts", waits for
 * its "ready" message, then posts the artifact's HTML, which it writes over
 * itself (web/src/artifacts/preview.ts).
 *
 * The artifact is model output, so it is treated as hostile:
 *
 *  - Opaque origin. Both the iframe attribute and this policy's `sandbox`
 *    leave out allow-same-origin, so nothing in it can read the app's
 *    cookies, storage or session, or script the page around it.
 *  - Nowhere to send anything. connect-src 'none', images and fonts from
 *    data: and blob: only, no forms, no popups, no top-level navigation:
 *    an artifact steered by injected text cannot carry the conversation
 *    off-site.
 *  - Inline script and style are allowed (an artifact is one HTML file),
 *    plus one pinned charting build for dashboards.
 *  - Framed by this origin only; opened on its own it is a blank page that
 *    waits for a message only its parent can send.
 */

/** The one script an artifact may load from elsewhere: Chart.js, pinned. */
export const CHART_BUILD = "https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/";

export const FRAME_CSP = [
	"default-src 'none'",
	`script-src 'unsafe-inline' ${CHART_BUILD}`,
	"style-src 'unsafe-inline'",
	"img-src data: blob:",
	"font-src data:",
	"media-src data: blob:",
	"connect-src 'none'",
	"form-action 'none'",
	"base-uri 'none'",
	"frame-ancestors 'self'",
	"sandbox allow-scripts allow-modals",
].join("; ");

/**
 * Writes the first artifact its parent posts, once. document.open() also
 * drops this listener, so nothing can be written a second time. The error
 * listeners go on after it: they tell the panel why a preview is broken
 * (without a line number, which a written document gets wrong).
 */
const FRAME_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Preview</title>
<style>html,body{margin:0;height:100%;background:#fff}</style>
</head>
<body>
<script>
(function () {
	var written = false, told = 0;
	function tell(message) {
		if (told++ < 3) parent.postMessage({ type: "eleen:artifact-error", message: String(message).slice(0, 300) }, "*");
	}
	addEventListener("message", function (event) {
		if (written || event.source !== parent) return;
		var data = event.data;
		if (!data || data.type !== "eleen:artifact" || typeof data.html !== "string") return;
		written = true;
		document.open();
		addEventListener("error", function (event) {
			if (event.message) tell(event.message);
			else if (event.target && event.target.tagName === "SCRIPT") tell("Script not loaded: " + event.target.src);
		}, true);
		addEventListener("unhandledrejection", function (event) {
			tell(event.reason && event.reason.message || event.reason);
		});
		document.write(data.html);
		document.close();
	});
	parent.postMessage({ type: "eleen:frame-ready" }, "*");
})();
</script>
</body>
</html>
`;

export function artifactFrameResponse(method: string): Response {
	return new Response(method === "HEAD" ? null : FRAME_HTML, {
		headers: {
			"Content-Type": "text/html; charset=utf-8",
			"Content-Security-Policy": FRAME_CSP,
			"X-Frame-Options": "SAMEORIGIN",
			"Referrer-Policy": "no-referrer",
			"Cache-Control": "public, max-age=3600",
			"X-Robots-Tag": "noindex",
		},
	});
}
