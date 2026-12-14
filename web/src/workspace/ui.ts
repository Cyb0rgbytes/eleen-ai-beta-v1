/**
 * Small DOM helpers shared by the workspace views. Every piece of user or
 * model text goes in through textContent; nothing here parses HTML.
 */
import { currentLang, t, type MessageKey } from "../i18n";
import { icon } from "../ui/icons";
import type { IconName } from "../ui/icons.data";

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
	const node = document.createElement(tag);
	if (className) node.className = className;
	if (text !== undefined) node.textContent = text;
	return node;
}

export function button(className: string, label?: string, glyph?: IconName): HTMLButtonElement {
	const b = el("button", className);
	b.type = "button";
	if (glyph) b.append(icon(glyph));
	if (label !== undefined) b.append(el("span", undefined, label));
	return b;
}

/** An icon-only button: the label is for screen readers and the tooltip. */
export function iconButton(className: string, label: string, glyph: IconName): HTMLButtonElement {
	const b = el("button", `${className} ws-icon-button`);
	b.type = "button";
	b.title = label;
	b.setAttribute("aria-label", label);
	b.append(icon(glyph));
	return b;
}

/** The page heading row: a title, an optional intro and actions on the end. */
export function pageHead(title: string, intro?: string, ...actions: HTMLElement[]): HTMLElement {
	const head = el("header", "ws-head");
	const titles = el("div", "ws-titles");
	const h1 = el("h1", "ws-title", title);
	h1.tabIndex = -1;
	titles.append(h1);
	if (intro) titles.append(el("p", "ws-intro", intro));
	const tools = el("div", "ws-actions");
	tools.append(...actions);
	head.append(titles, tools);
	return head;
}

/** A labelled field. */
export function field(label: string, control: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, hint?: string): HTMLElement {
	const wrap = el("label", "ws-field");
	wrap.append(el("span", "ws-label", label), control);
	if (hint) wrap.append(el("span", "ws-hint", hint));
	return wrap;
}

export function input(name: string, value = "", maxLength?: number): HTMLInputElement {
	const node = el("input", "ws-input");
	node.name = name;
	node.value = value;
	node.autocomplete = "off";
	if (maxLength) node.maxLength = maxLength;
	return node;
}

export function textarea(name: string, value = "", maxLength?: number, rows = 4): HTMLTextAreaElement {
	const node = el("textarea", "ws-input ws-textarea");
	node.name = name;
	node.value = value;
	node.rows = rows;
	if (maxLength) node.maxLength = maxLength;
	return node;
}

export function select(name: string, options: readonly { value: string; label: string }[], value: string): HTMLSelectElement {
	const node = el("select", "ws-input ws-select");
	node.name = name;
	for (const option of options) {
		const o = el("option", undefined, option.label);
		o.value = option.value;
		node.append(o);
	}
	node.value = value;
	return node;
}

/** Loading, empty and failure states, in the view's own region. */
export function loadingState(): HTMLElement {
	const wrap = el("div", "ws-state ws-loading");
	wrap.setAttribute("aria-busy", "true");
	for (let i = 0; i < 3; i++) wrap.append(el("div", "ws-skeleton"));
	return wrap;
}

export function emptyState(text: string, action?: HTMLElement): HTMLElement {
	const wrap = el("div", "ws-state ws-empty");
	wrap.append(el("p", undefined, text));
	if (action) wrap.append(action);
	return wrap;
}

export function errorState(retry: () => void): HTMLElement {
	const wrap = el("div", "ws-state ws-error");
	wrap.setAttribute("role", "alert");
	wrap.append(icon("warning-circle"), el("p", undefined, t("workspaceLoadFailed")));
	const again = button("ws-button", t("workspaceRetry"), "arrow-clockwise");
	again.addEventListener("click", retry);
	wrap.append(again);
	return wrap;
}

export function signInState(feature: MessageKey, signIn: () => void): HTMLElement {
	const wrap = el("div", "ws-state ws-signin");
	wrap.append(el("p", undefined, t("workspaceSignIn", { feature: t(feature) })));
	const b = button("ws-button primary", t("signIn"), "sign-in");
	b.addEventListener("click", signIn);
	wrap.append(b);
	return wrap;
}

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
	["year", 365 * 24 * 3600_000],
	["month", 30 * 24 * 3600_000],
	["week", 7 * 24 * 3600_000],
	["day", 24 * 3600_000],
	["hour", 3600_000],
	["minute", 60_000],
];

/** "in 5 minutes", "2 days ago", in the page's language. */
export function relativeTime(at: number, now = Date.now()): string {
	const format = new Intl.RelativeTimeFormat(currentLang(), { numeric: "auto" });
	const delta = at - now;
	for (const [unit, ms] of UNITS) {
		if (Math.abs(delta) >= ms) return format.format(Math.round(delta / ms), unit);
	}
	return format.format(0, "minute");
}

/** "Mon 14 Dec, 09:30", in the page's language and the viewer's zone. */
export function dateTime(at: number): string {
	return new Intl.DateTimeFormat(currentLang(), { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(at);
}
