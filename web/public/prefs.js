/*
 * Theme and language, applied before first paint.
 *
 * A classic, render-blocking script on purpose. The app bundle is a module,
 * and module scripts are deferred: the browser may paint the dark default
 * before main.ts runs, so a light-theme or Arabic reader would see a flash
 * of the wrong page. The CSP forbids inline scripts, so this lives here as
 * a same-origin file, the one file in web/ that Vite does not bundle.
 *
 * It must stay tiny and must never throw: storage can be blocked (private
 * windows, disabled cookies), and the page has to render without it. The
 * keys and values mirror web/src/prefs/theme.ts and lang.ts, which own the
 * toggles once the app has loaded.
 */
(function () {
	var root = document.documentElement;
	var theme = null;
	var lang = null;
	var cookies = "";
	try {
		/* Preferences switched off in Cookie settings (privacy/cookie-notice.ts):
		   ignore anything left over. */
		cookies = window.localStorage.getItem("eleen.cookies") || "";
		if (cookies.indexOf('"prefs":false') === -1) {
			theme = window.localStorage.getItem("eleen.theme");
			lang = window.localStorage.getItem("eleen.lang");
		}
	} catch (e) {
		/* Storage unavailable: follow the system, keep the HTML's language. */
	}
	/* A language carried over from the main domain's toggle (?lang=ar), which
	   cannot share this origin's storage. main.ts removes it from the URL. */
	var param = /[?&]lang=(ar|en)(?:&|$)/.exec(window.location.search);
	if (param) {
		lang = param[1];
		try {
			if (cookies.indexOf('"prefs":false') === -1) window.localStorage.setItem("eleen.lang", lang);
		} catch (e) {
			/* Not kept; this page still opens in it. */
		}
	}
	if (theme !== "light" && theme !== "dark") {
		var light = false;
		try {
			light = window.matchMedia("(prefers-color-scheme: light)").matches;
		} catch (e) {
			/* No matchMedia: dark, the default. */
		}
		theme = light ? "light" : "dark";
	}
	root.setAttribute("data-theme", theme);
	if (lang === "ar" || lang === "en") {
		root.lang = lang;
		root.dir = lang === "ar" ? "rtl" : "ltr";
	}
})();
