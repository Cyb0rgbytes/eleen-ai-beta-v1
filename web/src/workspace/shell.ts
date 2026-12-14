/**
 * The workspace shell (2026-12): shows the view the router names. The chat
 * stays in the page the whole time, only hidden, so leaving for the Library
 * and coming back finds the conversation as it was, mid-stream included.
 *
 * Each view is its own module, fetched the first time it is opened, and
 * mounts into one region. Opening another view unmounts the last.
 */
import type { ChatApi } from "../chat/controller";
import { t, type MessageKey } from "../i18n";
import { currentView, navigate, onViewChange } from "../nav/router";
import type { View, ViewName } from "../nav/routes";
import { showToast } from "../ui/toast";
import { el } from "./ui";

export interface WorkspaceContext {
	signedIn(): boolean;
	openSignIn(): void;
	navigate(view: View): void;
	/** Show a saved chat, leaving the workspace for it. */
	openChat(conversationId: string): Promise<void>;
	/** A fresh chat, its composer holding `prompt` if given. */
	newChat(prompt?: string): void;
	/** Fired when something the sidebar shows changed (a project, a task's unread). */
	changed(what: "projects" | "scheduled"): void;
	/** Aborted when the view is left. */
	readonly signal: AbortSignal;
}

/** A view module: draws into `root` and returns its cleanup. */
export type MountView = (root: HTMLElement, view: View, context: WorkspaceContext) => void | (() => void);

const LOADERS: Record<Exclude<ViewName, "chat">, () => Promise<{ mount: MountView }>> = {
	library: () => import("./library"),
	images: () => import("./images"),
	scheduled: () => import("./scheduled"),
	projects: () => import("./projects"),
	project: () => import("./projects"),
};

const TITLES: Record<ViewName, MessageKey | null> = {
	chat: null,
	library: "navLibrary",
	images: "navImages",
	scheduled: "navScheduled",
	projects: "navProjects",
	project: "navProjects",
};

/** Fired on window when a view changed something the sidebar shows. */
export const WORKSPACE_CHANGED_EVENT = "eleen:workspace-changed";

export interface WorkspaceShell {
	/** Redraw the open view, for a change of sign-in. */
	refresh(): void;
}

export interface WorkspaceOptions {
	chat: ChatApi;
	isSignedIn(): boolean;
	openSignIn(): void;
}

export function initWorkspace(options: WorkspaceOptions): WorkspaceShell {
	const gateway = document.querySelector<HTMLElement>(".gateway-container");
	const region = document.getElementById("workspace") ?? el("main", "workspace");
	region.id = "workspace";
	if (!region.isConnected) gateway?.after(region);
	const baseTitle = document.title;

	let cleanup: (() => void) | null = null;
	let controller: AbortController | null = null;
	let generation = 0;

	const context = (signal: AbortSignal): WorkspaceContext => ({
		signal,
		signedIn: options.isSignedIn,
		openSignIn: options.openSignIn,
		navigate: (view) => navigate(view),
		openChat: async (conversationId) => {
			navigate({ name: "chat" });
			try {
				await options.chat.openConversation(conversationId);
			} catch {
				showToast(t("workspaceLoadFailed"), "error");
			}
		},
		newChat: (prompt) => {
			navigate({ name: "chat" });
			options.chat.newChat();
			if (prompt) {
				const composer = document.getElementById("user-input") as HTMLTextAreaElement | null;
				if (composer) {
					composer.value = prompt;
					composer.dispatchEvent(new Event("input", { bubbles: true }));
					composer.focus();
				}
			}
		},
		changed: (what) => window.dispatchEvent(new CustomEvent(WORKSPACE_CHANGED_EVENT, { detail: { what } })),
	});

	function show(view: View): void {
		const gen = ++generation;
		cleanup?.();
		cleanup = null;
		controller?.abort();
		controller = null;

		const titleKey = TITLES[view.name];
		document.documentElement.dataset.view = view.name;
		document.title = titleKey ? `${t(titleKey)} · EleenAI` : baseTitle;

		if (view.name === "chat") {
			region.hidden = true;
			region.replaceChildren();
			if (gateway) gateway.hidden = false;
			return;
		}

		if (gateway) gateway.hidden = true;
		region.hidden = false;
		const inner = el("div", "ws-page");
		region.replaceChildren(inner);
		const abort = new AbortController();
		controller = abort;

		void LOADERS[view.name]()
			.then(({ mount }) => {
				if (gen !== generation) return;
				const done = mount(inner, view, context(abort.signal));
				cleanup = typeof done === "function" ? done : null;
				inner.querySelector<HTMLElement>(".ws-title")?.focus({ preventScroll: true });
			})
			.catch((error: unknown) => {
				console.error("Workspace view failed to load:", error);
				if (gen === generation) showToast(t("workspaceLoadFailed"), "error");
			});
	}

	onViewChange((view) => show(view));
	show(currentView());

	return { refresh: () => show(currentView()) };
}
