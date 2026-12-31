/**
 * The Studio page's entry. Everyone gets the teaser until the server says
 * otherwise, so a failure of Clerk or the network leaves "Coming soon", not a
 * broken page.
 */
import { startWhenIdle } from "../observe/idle";
import "../styles/studio.css";
import { initAuth, type AuthState } from "../auth/clerk";
import { ts } from "../i18n/studio";
import { icon } from "../ui/icons";
import { loadStudio, renderStudio, renderTeaser } from "./view";

const root = document.getElementById("studio-root");
let stop: (() => void) | null = null;

const back = document.querySelector(".studio-back-link");
if (back) back.replaceChildren(icon("caret-left"), ts("studioBack"));

/** Who the page is drawn for, so a repeat of the same auth state draws nothing. */
let shownFor: string | null = null;

function teaser(target: HTMLElement): void {
	stop?.();
	stop = null;
	shownFor = null;
	renderTeaser(target);
}

async function show(state: AuthState): Promise<void> {
	if (!root) return;
	if (state.status !== "signed-in") return teaser(root);
	const who = state.name;
	if (shownFor === who) return;
	shownFor = who;
	try {
		const studio = await loadStudio();
		if (shownFor !== who) return;
		if (studio) {
			stop?.();
			stop = renderStudio(root, studio);
		} else teaser(root);
	} catch {
		teaser(root);
	}
}

if (root) {
	renderTeaser(root);
	void initAuth((state) => void show(state)).then(show);
}
startWhenIdle();
