/**
 * The landing page's motion (web/landing.html). The page is complete without
 * this file; it adds three things:
 *   - the orb leans toward the cursor (--mx / --my on :root),
 *   - the demo conversation types itself and cycles through four examples,
 *   - the "What it does" rows reveal as they scroll in.
 * Under prefers-reduced-motion only the tabs work, and text appears at once.
 */

interface Example {
	q: string;
	a: string;
	lang?: "ar";
	sources?: string[];
	drawn?: boolean;
}

const EXAMPLES: Example[] = [
	{
		q: "Why does bread go stale faster in the fridge?",
		a: "Because staling is mostly starch crystallising, not drying out, and it happens fastest just above freezing. A fridge sits right in that range. Keep bread at room temperature for a day or two, or freeze it.",
	},
	{
		q: "When is the next total solar eclipse in Europe?",
		a: "On 2 August 2027. The path of totality crosses the far south of Spain, then North Africa and Egypt, where Luxor gets more than six minutes of darkness.",
		sources: ["nasa.gov", "timeanddate.com"],
	},
	{
		q: "ما أفضل وقت لزيارة البتراء؟",
		a: "الربيع من مارس إلى مايو، والخريف من سبتمبر إلى نوفمبر، حين يكون الجو معتدلاً. ابدأ مبكراً في الصباح لتتجنب الحر والزحام.",
		lang: "ar",
	},
	{
		q: "Draw a quiet harbour at dusk",
		a: "Here is a quiet harbour at dusk.",
		drawn: true,
	},
];

const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
document.documentElement.classList.add("js");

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
			list.setAttribute("aria-label", "Sources");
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
			image.setAttribute("aria-label", "A painted harbour at dusk");
			answer!.append(image);
		}
	}

	async function play(index: number): Promise<void> {
		const mine = ++run;
		window.clearTimeout(timer);
		current = index;
		select(index);
		const example = EXAMPLES[index]!;
		const dir = example.lang === "ar" ? "rtl" : "ltr";
		for (const bubble of [question!, answer!]) {
			if (example.lang) bubble.lang = example.lang;
			else bubble.removeAttribute("lang");
			bubble.dir = dir;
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
			if (mine === run && auto) void play((current + 1) % EXAMPLES.length);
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

tiltOrb();
demo();
reveal();
