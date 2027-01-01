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
 *
 * It also recovers a page from a build that has since been replaced (an old
 * tab, an old service worker): if a script or stylesheet under /assets/
 * fails to load, or the app never says it started (main.ts sets
 * data-booted), it reloads once, past the caches. The same guard as
 * web/src/pwa/register.ts reloadFresh: once a minute per tab at most.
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
	/* A page with one look (Studio is dark only) keeps it, whatever is saved. */
	root.setAttribute("data-theme", root.getAttribute("data-theme-lock") || theme);
	if (lang === "ar" || lang === "en") {
		root.lang = lang;
		root.dir = lang === "ar" ? "rtl" : "ltr";
	}
})();

(function () {
	var KEY = "eleen.reloaded";
	var done = false;
	function reloadFresh() {
		if (done) return;
		done = true;
		var now = Date.now();
		try {
			var last = Number(window.sessionStorage.getItem(KEY));
			if (last && now - last < 60000) return;
			window.sessionStorage.setItem(KEY, String(now));
		} catch (e) {
			return; /* No guard, no reload: never risk a loop. */
		}
		var go = function () {
			window.location.replace(window.location.pathname + "?fresh=" + now + window.location.hash);
		};
		try {
			navigator.serviceWorker
				.getRegistration()
				.then(function (r) {
					return r && r.update();
				})
				.then(go, go);
		} catch (e) {
			go();
		}
	}
	window.addEventListener(
		"error",
		function (event) {
			var el = event.target;
			if (!el || (el.tagName !== "SCRIPT" && el.tagName !== "LINK")) return;
			var url = el.src || el.href || "";
			if (url.indexOf("/assets/") !== -1) reloadFresh();
		},
		true,
	);
	/* Only the chat app has a boot to watch. */
	window.addEventListener("load", function () {
		if (!document.getElementById("chat-messages")) return;
		setTimeout(function () {
			if (!document.documentElement.hasAttribute("data-booted")) reloadFresh();
		}, 6000);
	});
})();

/* Studio: a browser that has made something there belongs to an invited
   account, so it waits for the studio instead of flashing the public page.
   A display hint only: the server still decides (web/src/studio/main.ts). */
(function () {
	if (!document.documentElement.hasAttribute("data-theme-lock")) return;
	try {
		if ((window.localStorage.getItem("eleenai.studio.history") || "").length > 2) {
			document.documentElement.setAttribute("data-view", "studio");
		}
	} catch (e) {
		/* Storage unavailable: start on the public page. */
	}
})();

/* Errors thrown before web/src/observe has loaded wait here for it. */
window.earlyErrors = [];
["error", "unhandledrejection"].forEach(function (type) {
	window.addEventListener(type, function (event) {
		window.earlyErrors.push(event);
	});
});
