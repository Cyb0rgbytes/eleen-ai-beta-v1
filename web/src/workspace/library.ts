/**
 * The Library: everything the user has made, in one place. Stage 3 ships
 * recent chats and the way into each collection; the full page (tabs,
 * search, grid and list) follows in its own change.
 */
import { listConversations } from "../history/api";
import { t } from "../i18n";
import { icon } from "../ui/icons";
import type { IconName } from "../ui/icons.data";
import type { View } from "../nav/routes";
import type { MountView } from "./shell";
import { button, el, emptyState, errorState, loadingState, pageHead, relativeTime, signInState } from "./ui";

export const mount: MountView = (root, _view, context) => {
	const body = el("div", "ws-body");
	root.append(pageHead(t("navLibrary")), body);
	if (!context.signedIn()) {
		body.append(signInState("navLibrary", context.openSignIn));
		return;
	}

	const shortcuts = el("ul", "ws-card-grid is-compact");
	const links: [View, IconName, "navProjects" | "navImages" | "navScheduled"][] = [
		[{ name: "projects" }, "archive", "navProjects"],
		[{ name: "images" }, "images", "navImages"],
		[{ name: "scheduled" }, "clock", "navScheduled"],
	];
	for (const [view, glyph, label] of links) {
		const item = el("li");
		const card = button("ws-card is-link");
		const mark = el("span", "ws-card-icon");
		mark.append(icon(glyph));
		card.append(mark, el("span", "ws-card-title", t(label)));
		card.addEventListener("click", () => context.navigate(view));
		item.append(card);
		shortcuts.append(item);
	}

	const recents = el("section", "ws-section");
	async function load() {
		recents.replaceChildren(loadingState());
		try {
			const { conversations } = await listConversations({ signal: context.signal });
			if (context.signal.aborted) return;
			recents.replaceChildren(el("h2", "ws-section-title", t("sectionRecent")));
			if (!conversations.length) {
				recents.append(emptyState(t("projectNoChats")));
				return;
			}
			const list = el("ul", "ws-chat-list");
			for (const chat of conversations.slice(0, 20)) {
				const item = el("li");
				const open = button("ws-chat-row");
				open.append(
					el("span", "ws-chat-title", chat.title.trim() || t("untitledChat")),
					el("span", "ws-meta", relativeTime(chat.updatedAt)),
				);
				open.addEventListener("click", () => void context.openChat(chat.id));
				item.append(open);
				list.append(item);
			}
			recents.append(list);
		} catch (error) {
			if (context.signal.aborted) return;
			console.error("Library failed to load:", error);
			recents.replaceChildren(errorState(() => void load()));
		}
	}
	body.append(shortcuts, recents);
	void load();
};
