import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COOKIE_KEY, initCookieNotice, prefsAllowed, readCookieChoice, type CookieStrings } from "./cookie-notice";
import { LANG_KEY, writeLangPref } from "../prefs/lang";
import { THEME_KEY, writeThemePref } from "../prefs/theme";

const STRINGS: CookieStrings = {
	notice: "We use essential cookies.",
	accept: "Accept",
	settings: "Cookie settings",
	policy: "Cookie policy",
	policyHref: "/cookies",
	dialogTitle: "Cookie settings",
	dialogIntro: "Choose.",
	essential: "Essential",
	essentialHint: "Always on.",
	prefs: "Remember my theme and language",
	prefsHint: "This browser only.",
	save: "Save choices",
	close: "Close",
};

beforeEach(() => {
	localStorage.clear();
	document.body.replaceChildren();
	// happy-dom's <dialog> has no top layer; showModal only needs to open it.
	HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
		this.open = true;
	};
});

afterEach(() => {
	vi.restoreAllMocks();
});

describe("cookie notice", () => {
	it("shows on a first visit, with the policy link", () => {
		initCookieNotice(() => STRINGS);
		const banner = document.querySelector(".cookie-notice");
		expect(banner?.textContent).toContain("We use essential cookies.");
		expect(banner?.querySelector("a")?.getAttribute("href")).toBe("/cookies");
	});

	it("Accept keeps preferences on, stores the choice and goes away", () => {
		const onSaved = vi.fn();
		initCookieNotice(() => STRINGS, { onSaved });
		[...document.querySelectorAll<HTMLButtonElement>(".cookie-notice button")].find((b) => b.textContent === "Accept")!.click();
		expect(readCookieChoice()).toEqual({ v: 1, prefs: true });
		expect(document.querySelector(".cookie-notice")).toBeNull();
		expect(onSaved).toHaveBeenCalledWith({ v: 1, prefs: true });
	});

	it("does not show again once chosen", () => {
		localStorage.setItem(COOKIE_KEY, JSON.stringify({ v: 1, prefs: true }));
		initCookieNotice(() => STRINGS);
		expect(document.querySelector(".cookie-notice")).toBeNull();
	});

	it("turning preferences off clears the stored theme and language, and blocks new writes", () => {
		localStorage.setItem(THEME_KEY, "light");
		localStorage.setItem(LANG_KEY, "ar");
		const notice = initCookieNotice(() => STRINGS);
		notice.openSettings();
		const toggle = document.querySelector<HTMLInputElement>("#cookie-prefs")!;
		expect(toggle.checked).toBe(true);
		expect(document.querySelector<HTMLInputElement>("#cookie-essential")?.disabled).toBe(true);
		toggle.checked = false;
		[...document.querySelectorAll<HTMLButtonElement>(".cookie-dialog button")].find((b) => b.textContent === "Save choices")!.click();

		expect(prefsAllowed()).toBe(false);
		expect(localStorage.getItem(THEME_KEY)).toBeNull();
		expect(localStorage.getItem(LANG_KEY)).toBeNull();
		writeThemePref("dark");
		writeLangPref("ar");
		expect(localStorage.getItem(THEME_KEY)).toBeNull();
		expect(localStorage.getItem(LANG_KEY)).toBeNull();
	});

	it("reopens from any [data-cookie-settings] control", () => {
		localStorage.setItem(COOKIE_KEY, JSON.stringify({ v: 1, prefs: false }));
		const link = document.createElement("button");
		link.dataset.cookieSettings = "";
		document.body.append(link);
		initCookieNotice(() => STRINGS);
		link.click();
		const dialog = document.querySelector<HTMLDialogElement>(".cookie-dialog");
		expect(dialog?.open).toBe(true);
		expect(document.querySelector<HTMLInputElement>("#cookie-prefs")?.checked).toBe(false);
	});

	it("rebuilds the banner in a new language", () => {
		let notice = "English notice";
		const api = initCookieNotice(() => ({ ...STRINGS, notice }));
		notice = "إشعار";
		api.refresh();
		expect(document.querySelectorAll(".cookie-notice")).toHaveLength(1);
		expect(document.querySelector(".cookie-notice")?.textContent).toContain("إشعار");
	});

	it("reads a malformed choice as not yet made", () => {
		localStorage.setItem(COOKIE_KEY, "{oops");
		expect(readCookieChoice()).toBeNull();
		expect(prefsAllowed()).toBe(true);
	});
});
