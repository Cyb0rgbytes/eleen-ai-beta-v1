/**
 * The landing page's motion (web/landing.html). The page is complete without
 * this file; it adds:
 *   - the orb leans toward the cursor (--mx / --my on :root),
 *   - the demo conversation types itself and cycles through four examples,
 *   - the "What it does" rows reveal as they scroll in.
 *   - the English / Arabic toggle (words in ./landing-i18n.ts),
 *   - the cookie notice (./privacy/cookie-notice.ts),
 *   - WebMCP tools for an agent driving the browser (./landing-webmcp.ts).
 * Under prefers-reduced-motion only the tabs work, and text appears at once.
 */

import { AR, AR_ATTRS, COOKIES, DEMO_EXTRAS, EXAMPLES, HEADLINE, TOGGLE, type Example, type LandingLang } from "./landing-i18n";
import { initCookieNotice, prefsAllowed } from "./privacy/cookie-notice";
import { startWhenIdle } from "./observe/idle";
import { registerLandingWebMcp } from "./landing-webmcp";

const LANG_KEY = "eleen.lang";
const root = document.documentElement;
let lang: LandingLang = root.lang === "ar" ? "ar" : "en";
/** Called after a language switch; the demo sets it to restart in the new language. */
let onLangChange: () => void = () => {};

const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
document.documentElement.classList.add("js");
// The landing is dark only; prefs.js may have set the app's light theme.
root.dataset.theme = "dark";

// ── The orb follows the cursor ─────────────────────────────────────────

function tiltOrb(): void {
	const stage = document.querySelector<HTMLElement>(".orb-stage");
	if (!stage || reduced || !matchMedia("(pointer: fine)").matches) return;
	const root = document.documentElement.style;
	let frame = 0;
	let x = 0;
	let y = 0;
	addEventListener(
		"pointermove",
		(event) => {
			x = event.clientX;
			y = event.clientY;
			if (frame) return;
			frame = requestAnimationFrame(() => {
				frame = 0;
				const box = stage.getBoundingClientRect();
				const cx = box.left + box.width / 2;
				const cy = box.top + box.height / 2;
				const clamp = (n: number) => Math.max(-1, Math.min(1, n));
				root.setProperty("--mx", clamp((x - cx) / (innerWidth / 2)).toFixed(3));
				root.setProperty("--my", clamp((y - cy) / (innerHeight / 2)).toFixed(3));
			});
		},
		{ passive: true },
	);
}

// ── The demo conversation ──────────────────────────────────────────────

function demo(): void {
	const chat = document.querySelector<HTMLElement>(".chat");
	const question = chat?.querySelector<HTMLElement>("[data-q]");
	const answer = chat?.querySelector<HTMLElement>("[data-a]");
	const tabs = [...document.querySelectorAll<HTMLButtonElement>(".demo-tab")];
	if (!chat || !question || !answer || tabs.length === 0) return;

	let current = 0;
	let run = 0; // bumps on every switch, so a stale typing loop stops itself
	let auto = !reduced; // cycles until someone picks a tab
	let started = false;
	let timer = 0;

	const wait = (ms: number) => new Promise<void>((done) => (timer = window.setTimeout(done, ms)));

	function select(index: number): void {
		for (const [i, tab] of tabs.entries()) {
			tab.setAttribute("aria-selected", String(i === index));
			tab.tabIndex = i === index ? 0 : -1;
		}
	}

	function extras(example: Example): void {
		if (example.sources) {
			const list = document.createElement("ul");
			list.className = "src";
			list.setAttribute("aria-label", DEMO_EXTRAS[lang].sources);
			for (const source of example.sources) {
				const item = document.createElement("li");
				item.textContent = source;
				list.append(item);
			}
			answer!.append(list);
		}
		if (example.drawn) {
			const image = document.createElement("span");
			image.className = "drawn";
			image.setAttribute("role", "img");
			image.setAttribute("aria-label", DEMO_EXTRAS[lang].drawn);
			answer!.append(image);
		}
	}

	async function play(index: number): Promise<void> {
		const mine = ++run;
		window.clearTimeout(timer);
		current = index;
		select(index);
		const example = EXAMPLES[lang][index]!;
		const said = example.lang ?? lang;
		for (const bubble of [question!, answer!]) {
			bubble.lang = said;
			bubble.dir = said === "ar" ? "rtl" : "ltr";
		}
		question!.textContent = example.q;
		const paragraph = document.createElement("p");
		answer!.replaceChildren(paragraph);

		if (reduced) {
			paragraph.textContent = example.a;
			extras(example);
			return;
		}

		chat!.setAttribute("aria-busy", "true");
		paragraph.classList.add("typing");
		await wait(650);
		// Type by words, a little unevenly, the way a reply streams in.
		const words = example.a.split(" ");
		for (let i = 0; i < words.length; i++) {
			if (mine !== run) return;
			paragraph.textContent = words.slice(0, i + 1).join(" ");
			await wait(38 + Math.random() * 60);
		}
		if (mine !== run) return;
		paragraph.classList.remove("typing");
		extras(example);
		chat!.removeAttribute("aria-busy");

		if (auto) {
			await wait(example.drawn ? 4200 : 3400);
			if (mine === run && auto) void play((current + 1) % EXAMPLES[lang].length);
		}
	}

	for (const [i, tab] of tabs.entries()) {
		tab.addEventListener("click", () => {
			auto = false;
			void play(i);
		});
		tab.addEventListener("keydown", (event) => {
			const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
			if (!step) return;
			event.preventDefault();
			const rtl = getComputedStyle(tab).direction === "rtl";
			const next = (i + (rtl ? -step : step) + tabs.length) % tabs.length;
			tabs[next]!.focus();
			auto = false;
			void play(next);
		});
	}
	select(0);
	onLangChange = () => {
		if (started || reduced) void play(current);
	};
	// Without motion the first exchange is set at once, in the page's language.
	if (reduced) void play(0);

	// Start typing the first time the conversation scrolls into view.
	new IntersectionObserver(
		(entries, observer) => {
			if (started || !entries.some((entry) => entry.isIntersecting)) return;
			started = true;
			observer.disconnect();
			if (!reduced) void play(0);
		},
		{ threshold: 0.4 },
	).observe(chat);
}

// ── Language ───────────────────────────────────────────────────────────

/** Each [data-i18n] element's English, read from the markup once. */
const english = new Map<Element, string>();
const englishLabels = new Map<Element, string>();

function headline(): void {
	const h1 = document.querySelector<HTMLElement>(".headline");
	if (!h1) return;
	h1.setAttribute("aria-label", HEADLINE[lang]);
	// New spans, so the word-by-word rise plays again in the new language.
	const words = HEADLINE[lang].split(" ").map((word, i) => {
		const span = document.createElement("span");
		span.className = "w";
		span.style.setProperty("--i", String(i));
		span.setAttribute("aria-hidden", "true");
		span.textContent = word;
		return span;
	});
	h1.replaceChildren(...words.flatMap((w, i) => (i ? [document.createTextNode(" "), w] : [w])));
}

function translate(): void {
	for (const el of document.querySelectorAll("[data-i18n]")) {
		if (!english.has(el)) english.set(el, el.textContent ?? "");
		const key = (el as HTMLElement).dataset.i18n ?? "";
		el.textContent = lang === "ar" ? (AR[key] ?? english.get(el)!) : english.get(el)!;
	}
	for (const el of document.querySelectorAll<HTMLElement>("[data-i18n-label]")) {
		if (!englishLabels.has(el)) englishLabels.set(el, el.getAttribute("aria-label") ?? "");
		const key = el.dataset.i18nLabel ?? "";
		el.setAttribute("aria-label", lang === "ar" ? (AR_ATTRS[key] ?? englishLabels.get(el)!) : englishLabels.get(el)!);
	}
	root.lang = lang;
	root.dir = lang === "ar" ? "rtl" : "ltr";
	// The app is another origin with its own storage: tell it in the link.
	for (const link of document.querySelectorAll<HTMLAnchorElement>('a[href^="https://app.eleenai.xyz"]')) {
		const url = new URL(link.href);
		url.searchParams.set("lang", lang);
		link.href = url.toString();
	}
	const toggle = document.querySelector<HTMLButtonElement>(".lang-toggle");
	if (toggle) {
		toggle.textContent = TOGGLE[lang].text;
		toggle.lang = lang === "ar" ? "en" : "ar";
		toggle.setAttribute("aria-label", TOGGLE[lang].label);
	}
	root.classList.add("i18n-ready");
}

function languageToggle(): void {
	if (lang === "ar") headline();
	translate();
	document.querySelector(".lang-toggle")?.addEventListener("click", () => {
		lang = lang === "ar" ? "en" : "ar";
		try {
			if (prefsAllowed()) localStorage.setItem(LANG_KEY, lang);
		} catch {
			// Not kept; this page still switches.
		}
		headline();
		translate();
		onLangChange();
		cookies.refresh();
	});
}

// ── Scroll reveal ──────────────────────────────────────────────────────

function reveal(): void {
	const rows = document.querySelectorAll<HTMLElement>("[data-reveal]");
	const observer = new IntersectionObserver(
		(entries) => {
			for (const entry of entries) {
				if (!entry.isIntersecting) continue;
				entry.target.classList.add("is-in");
				observer.unobserve(entry.target);
			}
		},
		// The huge top margin counts rows already scrolled past as seen, so a
		// jump to the end (End key, an anchor) never leaves them hidden.
		{ rootMargin: "100000px 0px -10% 0px" },
	);
	rows.forEach((row, i) => {
		row.style.transitionDelay = `${(i % 5) * 60}ms`;
		observer.observe(row);
	});
}

// WebMCP first: it does not depend on the motion code below, and an agent
// should find the tools even if something after it throws.
try {
	registerLandingWebMcp();
} catch (error) {
	console.warn("WebMCP:", error);
}
const cookies = initCookieNotice(() => COOKIES[lang]);
tiltOrb();
demo();
languageToggle();
reveal();
startWhenIdle();
