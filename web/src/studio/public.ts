/**
 * The page for everyone who isn't invited: web/studio.html as written, in the
 * reader's language, with the scroll film on top where the browser can draw
 * it. It shows what Studio does and sells nothing.
 */
import { STUDIO_STRINGS, ts, type StudioKey } from "../i18n/studio";
import { startFilm } from "./film/film";

/** The page as it came in the HTML, kept so signing out can bring it back. */
let original: HTMLElement | null = null;

/** Puts the public page in `root`. Returns what stops it. */
export function openPublic(root: HTMLElement): () => void {
	original ??= root.querySelector<HTMLElement>(".public");
	if (!original) return () => {};
	const page = original;
	if (page.parentElement !== root) root.replaceChildren(page);
	for (const node of page.querySelectorAll<HTMLElement>("[data-ts]")) {
		const key = node.dataset.ts!;
		if (key in STUDIO_STRINGS.en) node.textContent = ts(key as StudioKey);
	}
	page.classList.add("is-translated");
	return startFilm(page);
}
