/**
 * The page's router (workspace, 2026-12): history.pushState between the
 * chat and the workspace views, with Back and Forward working as usual.
 *
 * It owns no DOM. The workspace shell (web/src/workspace/shell.ts) listens
 * and shows the view; the sidebar links call navigate().
 */
import { parseView, sameView, viewPath, type View } from "./routes";

type Listener = (view: View, previous: View) => void;

const listeners = new Set<Listener>();
let current: View = parseView(window.location.pathname);

function emit(next: View): void {
	const previous = current;
	current = next;
	for (const listener of listeners) listener(next, previous);
}

window.addEventListener("popstate", () => emit(parseView(window.location.pathname)));

export function currentView(): View {
	return current;
}

/** Go to a view. A view that is already showing is not pushed twice. */
export function navigate(view: View, options: { replace?: boolean } = {}): void {
	if (sameView(view, current)) return;
	const path = viewPath(view);
	if (options.replace) history.replaceState(null, "", path);
	else history.pushState(null, "", path);
	emit(view);
}

/** Called with every change of view. Returns the unsubscribe. */
export function onViewChange(listener: Listener): () => void {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

/** For tests: re-read the location without an event. */
export function resetRouter(): void {
	current = parseView(window.location.pathname);
	listeners.clear();
}
