/**
 * The cookie notice, on both hosts (the app and the landing page).
 *
 * EleenAI sets only essential cookies (Clerk's sign-in session) and keeps a
 * few preferences in localStorage (web/cookies.html lists them). So this is
 * a notice with one real choice, not a consent wall:
 *
 * - First visit: a small card at the bottom inline-start corner says what is
 *   stored, with Accept, Cookie settings, and a link to the policy.
 * - Cookie settings: a native <dialog> with "Essential" (always on, shown
 *   disabled) and "Remember my theme and language" (on by default).
 * - The choice is kept as eleen.cookies = {"v":1,"prefs":true|false}. With
 *   prefs off, the stored theme and language are removed, writeLangPref /
 *   writeThemePref stop saving (prefsAllowed), and web/public/prefs.js
 *   ignores anything left over.
 * - Any [data-cookie-settings] control on the page reopens the dialog.
 *
 * Strings come in from the caller: the app passes its i18n, the landing page
 * its own small dictionary, so the landing never loads the app's.
 * Without JavaScript nothing shows; the policy page explains it all.
 */

export const COOKIE_KEY = "eleen.cookies";
/** The preference keys the switch governs. Mirrors prefs/lang.ts and prefs/theme.ts. */
const PREF_KEYS = ["eleen.theme", "eleen.lang"];

export interface CookieChoice {
	v: 1;
	prefs: boolean;
}

export interface CookieStrings {
	notice: string;
	accept: string;
	settings: string;
	policy: string;
	/** Where the policy lives: "/cookies" on the main domain, absolute on the app. */
	policyHref: string;
	dialogTitle: string;
	dialogIntro: string;
	essential: string;
	essentialHint: string;
	prefs: string;
	prefsHint: string;
	save: string;
	close: string;
}

export interface CookieNoticeOptions {
	/** After a choice is stored, from either the banner or the dialog. */
	onSaved?(choice: CookieChoice): void;
	storage?: Storage | null;
}

function store(): Storage | null {
	try {
		return window.localStorage;
	} catch {
		return null;
	}
}

export function readCookieChoice(storage: Storage | null = store()): CookieChoice | null {
	try {
		const raw = JSON.parse(storage?.getItem(COOKIE_KEY) ?? "null") as Partial<CookieChoice> | null;
		if (raw && raw.v === 1 && typeof raw.prefs === "boolean") return { v: 1, prefs: raw.prefs };
	} catch {
		// Unreadable: treat as not yet chosen.
	}
	return null;
}

/** May preferences be saved on this device? Yes until someone says no. */
export function prefsAllowed(storage: Storage | null = store()): boolean {
	return readCookieChoice(storage)?.prefs !== false;
}

export function saveCookieChoice(prefs: boolean, storage: Storage | null = store()): CookieChoice {
	const choice: CookieChoice = { v: 1, prefs };
	try {
		storage?.setItem(COOKIE_KEY, JSON.stringify(choice));
		if (!prefs) for (const key of PREF_KEYS) storage?.removeItem(key);
	} catch {
		// Storage blocked: nothing was kept anyway.
	}
	return choice;
}

function node<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
	const el = document.createElement(tag);
	if (className) el.className = className;
	if (text) el.textContent = text;
	return el;
}

function button(className: string, text: string): HTMLButtonElement {
	const el = node("button", className, text);
	el.type = "button";
	return el;
}

/** A switch row: a checkbox with role="switch", its label and a hint. */
function switchRow(id: string, label: string, hint: string, checked: boolean, disabled: boolean): [HTMLElement, HTMLInputElement] {
	const row = node("div", "cookie-row");
	const text = node("div", "cookie-row-text");
	const name = node("label", "cookie-row-label", label);
	name.htmlFor = id;
	const help = node("p", "cookie-row-hint", hint);
	help.id = `${id}-hint`;
	text.append(name, help);
	const input = node("input", "cookie-switch");
	input.type = "checkbox";
	input.id = id;
	input.setAttribute("role", "switch");
	input.setAttribute("aria-describedby", help.id);
	input.checked = checked;
	input.disabled = disabled;
	row.append(text, input);
	return [row, input];
}

export interface CookieNotice {
	openSettings(): void;
	/** Rebuild in the current language, after the page switches. */
	refresh(): void;
}

/** `text` is read again on every build, so refresh() picks up a new language. */
export function initCookieNotice(text: () => CookieStrings, options: CookieNoticeOptions = {}): CookieNotice {
	const storage = options.storage === undefined ? store() : options.storage;
	let strings = text();
	let banner: HTMLElement | null = null;
	let dialog: HTMLDialogElement | null = null;
	let prefsInput: HTMLInputElement | null = null;

	const done = (prefs: boolean) => {
		const choice = saveCookieChoice(prefs, storage);
		banner?.remove();
		banner = null;
		options.onSaved?.(choice);
	};

	function buildDialog(): HTMLDialogElement {
		const d = node("dialog", "cookie-dialog");
		d.setAttribute("aria-labelledby", "cookie-dialog-title");
		const title = node("h2", "cookie-dialog-title", strings.dialogTitle);
		title.id = "cookie-dialog-title";
		const close = button("cookie-close", "×");
		close.setAttribute("aria-label", strings.close);
		close.addEventListener("click", () => d.close());
		const head = node("div", "cookie-dialog-head");
		head.append(title, close);
		const intro = node("p", "cookie-dialog-intro", strings.dialogIntro);
		const [essential] = switchRow("cookie-essential", strings.essential, strings.essentialHint, true, true);
		const [prefsRow, input] = switchRow("cookie-prefs", strings.prefs, strings.prefsHint, true, false);
		prefsInput = input;
		const actions = node("div", "cookie-actions");
		const policy = node("a", "cookie-link", strings.policy);
		policy.href = strings.policyHref;
		const save = button("cookie-button primary", strings.save);
		save.addEventListener("click", () => {
			done(input.checked);
			d.close();
		});
		actions.append(policy, save);
		d.append(head, intro, essential, prefsRow, actions);
		document.body.append(d);
		return d;
	}

	function openSettings(): void {
		dialog ??= buildDialog();
		if (prefsInput) prefsInput.checked = prefsAllowed(storage);
		if (!dialog.open) dialog.showModal();
	}

	function buildBanner(): HTMLElement {
		const banner = node("section", "cookie-notice");
		banner.setAttribute("aria-label", strings.settings);
		const message = node("p", "cookie-notice-text", strings.notice);
		const policy = node("a", "cookie-link", strings.policy);
		policy.href = strings.policyHref;
		const accept = button("cookie-button primary", strings.accept);
		accept.addEventListener("click", () => done(true));
		const settings = button("cookie-button", strings.settings);
		settings.addEventListener("click", openSettings);
		const actions = node("div", "cookie-actions");
		actions.append(policy, settings, accept);
		banner.append(message, actions);
		document.body.append(banner);
		return banner;
	}

	if (!readCookieChoice(storage)) banner = buildBanner();

	for (const control of document.querySelectorAll<HTMLElement>("[data-cookie-settings]")) {
		control.addEventListener("click", openSettings);
	}

	function refresh(): void {
		strings = text();
		dialog?.remove();
		dialog = null;
		if (banner) {
			banner.remove();
			banner = buildBanner();
		}
	}

	return { openSettings, refresh };
}
