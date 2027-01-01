/**
 * The Studio page's entry. Everyone gets the public page until the server
 * says otherwise, so a failure of Clerk or the network leaves that, not a
 * broken page. A browser that has used the studio before waits for the answer
 * on a plain dark page instead (web/public/prefs.js), so the film doesn't
 * flash past an invited person.
 */
import { startWhenIdle } from "../observe/idle";
import "../styles/studio.css";
import "../styles/film.css";
import { initAuth, type AuthState } from "../auth/clerk";
import { ts } from "../i18n/studio";
import { icon } from "../ui/icons";
import { loadStudio } from "./access";
import { openPublic } from "./public";

const html = document.documentElement;
const root = document.getElementById("studio-root");
let stop: (() => void) | null = null;

const back = document.querySelector(".studio-back-link");
if (back) back.replaceChildren(icon("caret-left"), ts("studioBack"));

/** Who the page is drawn for, so a repeat of the same auth state draws nothing. */
let shownFor: string | null = null;
let isPublic = false;

function showPublic(target: HTMLElement): void {
	shownFor = null;
	if (isPublic) return;
	isPublic = true;
	stop?.();
	delete html.dataset.view;
	stop = openPublic(target);
}

async function show(state: AuthState): Promise<void> {
	if (!root) return;
	if (state.status !== "signed-in") return showPublic(root);
	const who = state.name;
	if (shownFor === who) return;
	shownFor = who;
	try {
		const studio = await loadStudio();
		if (shownFor !== who) return;
		if (!studio) return showPublic(root);
		const { renderStudio } = await import("./view");
		if (shownFor !== who) return;
		stop?.();
		isPublic = false;
		html.dataset.view = "studio";
		window.scrollTo(0, 0);
		stop = renderStudio(root, studio);
	} catch {
		showPublic(root);
	}
}

if (root) {
	if (html.dataset.view !== "studio") showPublic(root);
	void initAuth((state) => void show(state)).then(show);
}
startWhenIdle();
