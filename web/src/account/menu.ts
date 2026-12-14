/**
 * The account button at the foot of the sidebar, and its menu (2026-12),
 * after Claude's: the person's name and plan, and
 *
 *   Settings            Ctrl+Shift+,   the privacy and data panel
 *   Usage               12%            this hour's quotas (GET /api/v1/usage)
 *   Language ›                         English, العربية
 *   Help ›                             API docs, privacy policy
 *   View all plans                     Free and Studio credits
 *   Get the app                        the install prompt, or how to install
 *   API keys                           the provider keys dialog
 *   Log out
 *
 * It lives in the sidebar's chunk, so a guest never downloads it. While it
 * is on screen the page sets data-account-menu on <html>, and the corner's
 * name and Logout hide (styles/account.css): one place for the account.
 */
import { usagePercent, type Usage } from "../../../src/shared/account";
import { authState, signOut } from "../auth/clerk";
import type { Tier } from "../../../src/shared/tiers";
import { currentLang, t, type MessageKey } from "../i18n";
import { toggleMenu, type MenuItem } from "../sidebar/menu";
import { icon } from "../ui/icons";
import { getUsage } from "./api";
import { openAppsDialog, openPlansDialog, openUsageDialog } from "./dialogs";

export interface AccountOptions {
	/** The privacy and data panel. */
	openSettings(): void;
	/** The provider keys dialog. */
	openKeys(): void;
}

export interface AccountFooter {
	readonly element: HTMLElement;
	/** Show or hide it with the sidebar. */
	setVisible(visible: boolean): void;
	destroy(): void;
}

/** Up to two initials from a display name, for a person with no picture. */
export function initials(name: string): string {
	const parts = name.trim().split(/\s+/).filter(Boolean);
	const letters = parts.length > 1 ? [parts[0]!, parts[parts.length - 1]!] : parts.slice(0, 1);
	return letters.map((part) => [...part][0]!.toLocaleUpperCase()).join("") || "?";
}

/** Ctrl+Shift+, (Cmd+Shift+, on a Mac) opens Settings. */
export function isSettingsShortcut(event: Pick<KeyboardEvent, "ctrlKey" | "metaKey" | "shiftKey" | "altKey" | "key" | "code">): boolean {
	return (event.ctrlKey || event.metaKey) && event.shiftKey && !event.altKey && (event.code === "Comma" || event.key === "," || event.key === "<");
}

const PLAN_LABEL: Record<Tier, MessageKey> = { free: "planFree", pro: "planPro", max: "planMax" };

const isMac = () => /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

export function createAccountFooter(options: AccountOptions): AccountFooter {
	const root = document.createElement("div");
	root.className = "account";

	const trigger = document.createElement("button");
	trigger.type = "button";
	trigger.id = "account-button";
	trigger.className = "account-button";
	trigger.setAttribute("aria-haspopup", "menu");
	trigger.setAttribute("aria-expanded", "false");

	const avatar = document.createElement("span");
	avatar.className = "account-avatar";
	avatar.setAttribute("aria-hidden", "true");
	const text = document.createElement("span");
	text.className = "account-text";
	const name = document.createElement("span");
	name.className = "account-name";
	const plan = document.createElement("span");
	plan.className = "account-plan";
	text.append(name, plan);
	trigger.append(avatar, text, icon("caret-down"));
	root.append(trigger);

	let usage: Usage | null = null;
	let loading: Promise<Usage> | null = null;
	let destroyed = false;
	let visible = false;

	function drawIdentity() {
		const state = authState();
		const display = state.status === "signed-in" ? state.name : "";
		name.textContent = display;
		plan.textContent = t(PLAN_LABEL[usage?.plan ?? "free"]);
		trigger.setAttribute("aria-label", t("accountMenuLabel", { name: display }));
		if (state.status === "signed-in" && state.imageUrl) {
			const img = document.createElement("img");
			img.src = state.imageUrl;
			img.alt = "";
			img.referrerPolicy = "no-referrer";
			avatar.replaceChildren(img);
		} else {
			avatar.replaceChildren(initials(display));
		}
	}

	function loadUsage(): Promise<Usage> {
		loading ??= getUsage()
			.then((value) => {
				usage = value;
				if (!destroyed) drawIdentity();
				return value;
			})
			.finally(() => {
				loading = null;
			});
		return loading;
	}

	const settingsHint = isMac() ? "⇧⌘," : "Ctrl+Shift+,";

	const items = (): MenuItem[] => [
		{ label: t("accountSettings"), icon: "gear", hint: settingsHint, onSelect: options.openSettings },
		{
			label: t("accountUsage"),
			icon: "gauge",
			hint: usage ? `${usagePercent(usage)}%` : undefined,
			onSelect: () => openUsageDialog(loadUsage),
		},
		{
			label: t("accountLanguage"),
			icon: "globe",
			submenu: () => [
				{ label: "English", lang: "en", checked: currentLang() === "en", onSelect: () => switchLanguage("en") },
				{ label: "العربية", lang: "ar", checked: currentLang() === "ar", onSelect: () => switchLanguage("ar") },
			],
		},
		{
			label: t("accountHelp"),
			icon: "question",
			submenu: () => [
				{ label: t("accountHelpDocs"), href: "/docs" },
				{ label: t("accountHelpPrivacy"), href: "/privacy" },
			],
		},
		{ label: t("accountPlans"), icon: "sparkle", onSelect: () => openPlansDialog(usage) },
		{ label: t("accountApps"), icon: "download-simple", onSelect: openAppsDialog },
		{ label: t("accountKeys"), icon: "key", onSelect: options.openKeys },
		{ label: t("logout"), icon: "sign-out", onSelect: () => void signOut() },
	];

	trigger.addEventListener("click", () => {
		// Fresh numbers each time; the menu shows the last ones meanwhile.
		void loadUsage().catch(() => {});
		toggleMenu(trigger, trigger, items);
	});

	const onKey = (event: KeyboardEvent) => {
		if (visible && isSettingsShortcut(event)) {
			event.preventDefault();
			options.openSettings();
		}
	};
	document.addEventListener("keydown", onKey);

	drawIdentity();
	void loadUsage().catch(() => {
		// The plan reads Free until the next try; the menu still works.
	});

	return {
		element: root,
		setVisible(show) {
			visible = show;
			root.hidden = !visible;
			if (visible) document.documentElement.dataset.accountMenu = "";
			else delete document.documentElement.dataset.accountMenu;
			if (visible) drawIdentity();
		},
		destroy() {
			destroyed = true;
			document.removeEventListener("keydown", onKey);
			delete document.documentElement.dataset.accountMenu;
			root.remove();
		},
	};
}

/** The corner's language toggle already asks before a reload drops a chat. */
function switchLanguage(lang: "en" | "ar"): void {
	if (lang === currentLang()) return;
	document.getElementById("lang-toggle")?.click();
}
