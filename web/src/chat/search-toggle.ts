/**
 * The Search toggle in the composer's controls row (2026-12). Pressed, the
 * next message searches the web (src/chat/web.ts); the controller clears it
 * once that message is sent. Without it the server still searches when a
 * message needs current facts.
 */
import { t } from "../i18n";
import { setIcon } from "../ui/icons";
import { SEARCH_EVENT, type ChatApi } from "./controller";

export function initSearchToggle(button: HTMLButtonElement, chat: Pick<ChatApi, "setSearch" | "searchArmed">): void {
	const label = document.createElement("span");
	label.className = "search-btn-label";
	button.replaceChildren(label);
	setIcon(button, "globe");

	function render() {
		const on = chat.searchArmed();
		label.textContent = t("search");
		button.setAttribute("aria-pressed", String(on));
		button.title = t(on ? "searchButtonOnLabel" : "searchButtonLabel");
		button.setAttribute("aria-label", button.title);
	}

	button.addEventListener("click", () => {
		chat.setSearch(!chat.searchArmed());
	});
	document.addEventListener(SEARCH_EVENT, render);
	render();
}
