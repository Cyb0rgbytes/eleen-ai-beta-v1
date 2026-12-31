/**
 * The public page of a shared chat, https://eleenai.xyz/s/:token. No sign-in,
 * no storage of its own: prefs.js has already set the theme and language.
 */
import { SHARE_TOKEN, type SharedChat } from "../../../src/shared/share";
import { ApiError, request } from "../api/client";
import { currentLang } from "../i18n";
import { ts, type ShareKey } from "../i18n/share";
import { startWhenIdle } from "../observe/idle";
import { drawChat, drawProblem } from "./page";

const main = document.getElementById("shared-chat")!;
const token = /^\/s\/([^/]+)\/?$/.exec(location.pathname)?.[1] ?? "";

for (const node of document.querySelectorAll<HTMLElement>("[data-share-i18n]")) {
	node.textContent = ts(node.dataset.shareI18n as ShareKey);
}
// prefs.js reads ?lang= before first paint, so the toggle is only a link.
const lang = document.getElementById("share-lang") as HTMLAnchorElement;
if (currentLang() === "ar") {
	lang.textContent = "English";
	lang.lang = lang.hreflang = "en";
	lang.href = "?lang=en";
}
const report = document.getElementById("share-report") as HTMLAnchorElement;
report.href += `?subject=${encodeURIComponent("Shared chat report")}&body=${encodeURIComponent(location.origin + location.pathname)}`;

const reported = document.getElementById("share-reported")!;
report.addEventListener("click", (event) => {
	if (!SHARE_TOKEN.test(token)) return; // Nothing to name: the mail link still works.
	event.preventDefault();
	if (reported.textContent) return;
	reported.textContent = ts("reporting");
	request(`/api/v1/shared/${token}/report`, { method: "POST" }).then(
		() => {
			reported.textContent = ts("reported");
			reported.tabIndex = -1;
			reported.focus();
			report.hidden = true;
		},
		() => {
			// Email is off, or down: the reader's own mail app instead.
			reported.textContent = "";
			location.href = report.href;
		},
	);
});

async function load(): Promise<void> {
	main.setAttribute("aria-busy", "true");
	if (!SHARE_TOKEN.test(token)) return drawProblem(main, "missingTitle", "missing");
	try {
		const response = await request(`/api/v1/shared/${token}`);
		drawChat(main, (await response.json()) as SharedChat);
	} catch (error) {
		if (error instanceof ApiError && error.status === 404) return drawProblem(main, "missingTitle", "missing");
		return drawProblem(main, "errorTitle", error instanceof ApiError && error.kind === "rate-limited" ? "limited" : "error", () => void load());
	}
	// Colours come with their own grammars, only for a chat that has code.
	const blocks = main.querySelectorAll<HTMLElement>("pre code[data-lang]");
	if (blocks.length) {
		void import("../chat/highlight").then(
			({ highlight }) => blocks.forEach((code) => highlight(code)),
			() => {}, // Plain code is still readable.
		);
	}
}

void load();
startWhenIdle();
