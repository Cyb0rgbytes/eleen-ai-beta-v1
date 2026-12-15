/**
 * Micro-interactions (styles/effects.css): small helpers that answer a
 * user's action or mark a real change of state. Every one of them is an
 * instant state change under prefers-reduced-motion, and none of them is
 * needed for the page to work: the final text, icon or value is always set.
 *
 * Only transform, opacity and filter move, on the house curve (motion.ts).
 */
import { animate } from "motion/mini";
import { setIcon, type IconName } from "./icons";
import { DURATION, EASE, prefersReducedMotion } from "./motion";

/** Reduced motion, or a host with no Web Animations (tests, old engines). */
function still(el: Element): boolean {
	return prefersReducedMotion() || typeof (el as HTMLElement).animate !== "function";
}

/** animate(), but a host that cannot run it ends at once instead of throwing. */
function play(el: Element, keyframes: Parameters<typeof animate>[1], options: Parameters<typeof animate>[2]): Promise<unknown> {
	try {
		return Promise.resolve(animate(el, keyframes, options));
	} catch {
		return Promise.resolve();
	}
}

const generation = new WeakMap<Element, number>();

/** A newer call on the same element wins over one still running. */
function nextGeneration(el: Element): () => boolean {
	const mine = (generation.get(el) ?? 0) + 1;
	generation.set(el, mine);
	return () => generation.get(el) === mine;
}

/** Roll a label out upward and the new one in from below. */
export function swapText(el: HTMLElement, text: string): void {
	if (el.textContent === text) return;
	const current = nextGeneration(el);
	if (still(el) || !el.isConnected) {
		el.textContent = text;
		return;
	}
	el.classList.add("swap-text");
	const out = play(
		el,
		{ opacity: [1, 0], transform: ["translateY(0)", "translateY(-45%)"], filter: ["blur(0px)", "blur(3px)"] },
		{ duration: 0.12, ease: EASE },
	);
	void out.then(() => {
		if (!current()) return;
		el.textContent = text;
		void play(
			el,
			{ opacity: [0, 1], transform: ["translateY(45%)", "translateY(0)"], filter: ["blur(3px)", "blur(0px)"] },
			{ duration: DURATION.reveal, ease: EASE },
		);
	});
}

/** Swap a control's icon with a blur-and-scale crossfade (effects.css). */
export function swapIcon(host: Element, name: IconName): void {
	const old = host.querySelector<SVGElement>(":scope > svg.icon");
	if (old?.dataset.icon === name) return;
	setIcon(host, name);
	if (prefersReducedMotion()) return;
	host.querySelector(":scope > svg.icon")?.classList.add("swap-in");
}

/** A short horizontal shake, for an action that did not go through. */
export function shake(el: HTMLElement): void {
	if (still(el)) return;
	void play(
		el,
		{ transform: ["translateX(0)", "translateX(-6px)", "translateX(6px)", "translateX(-4px)", "translateX(3px)", "translateX(0)"] },
		{ duration: 0.4, ease: "easeOut" },
	);
}

/** Count a number up (or down) to its new value, with a small pop. */
export function popNumber(el: HTMLElement, to: number, render?: (value: number) => string): void {
	const format = new Intl.NumberFormat(document.documentElement.lang || undefined);
	const show = render ?? ((n: number) => format.format(n));
	const from = Number(el.dataset.value ?? Number.NaN);
	el.dataset.value = String(to);
	const current = nextGeneration(el);
	if (prefersReducedMotion() || !Number.isFinite(from) || from === to || typeof requestAnimationFrame !== "function") {
		el.textContent = show(to);
		if (!prefersReducedMotion() && !Number.isFinite(from)) pop(el);
		return;
	}
	const start = performance.now();
	const duration = 520;
	const step = (now: number) => {
		if (!current()) return;
		const p = Math.min(1, (now - start) / duration);
		const eased = 1 - (1 - p) ** 3;
		el.textContent = show(Math.round(from + (to - from) * eased));
		if (p < 1) requestAnimationFrame(step);
	};
	requestAnimationFrame(step);
	pop(el);
}

function pop(el: HTMLElement): void {
	if (still(el)) return;
	el.classList.add("swap-text");
	void play(
		el,
		{ opacity: [0, 1], transform: ["translateY(35%) scale(0.85)", "translateY(0) scale(1)"], filter: ["blur(4px)", "blur(0px)"] },
		{ duration: DURATION.panel, ease: EASE },
	);
}

/**
 * Text that leaves a field (a sent message, a cleared search) dissolves:
 * its words blur and rise away over where the field was. Call it before
 * clearing the field; the overlay removes itself.
 */
export function dissolveText(field: HTMLElement, text: string): void {
	if (prefersReducedMotion() || !text.trim() || !field.isConnected) return;
	const rect = field.getBoundingClientRect();
	if (rect.width === 0) return;
	const style = getComputedStyle(field);
	const ghost = document.createElement("div");
	ghost.className = "dissolve-ghost";
	ghost.setAttribute("aria-hidden", "true");
	ghost.dir = "auto";
	Object.assign(ghost.style, {
		insetBlockStart: `${rect.top}px`,
		left: `${rect.left}px`,
		inlineSize: `${rect.width}px`,
		blockSize: `${rect.height}px`,
		font: style.font,
		lineHeight: style.lineHeight,
		letterSpacing: style.letterSpacing,
		padding: style.padding,
		color: style.color,
		textAlign: style.textAlign,
	});
	const words = text.split(/(\s+)/).slice(0, 120);
	let index = 0;
	for (const word of words) {
		if (/^\s+$/.test(word)) {
			ghost.append(word);
			continue;
		}
		const span = document.createElement("span");
		span.textContent = word;
		span.style.setProperty("--i", String(index++));
		ghost.append(span);
	}
	document.body.append(ghost);
	// The placeholder waits until the words have gone.
	field.classList.add("is-dissolving");
	setTimeout(() => {
		ghost.remove();
		field.classList.remove("is-dissolving");
	}, 600 + Math.min(index, 30) * 18);
}

/** A ring of particles bursting from an element (the Like button). */
export function burst(el: HTMLElement): void {
	if (prefersReducedMotion()) return;
	el.querySelector(":scope > .burst")?.remove();
	const ring = document.createElement("span");
	ring.className = "burst";
	ring.setAttribute("aria-hidden", "true");
	for (let i = 0; i < 8; i++) {
		const dot = document.createElement("i");
		dot.style.setProperty("--a", `${i * 45}deg`);
		ring.append(dot);
	}
	el.append(ring);
	setTimeout(() => ring.remove(), 650);
}

/**
 * A card leans toward the pointer (fine pointers only), with a glare that
 * follows it. CSS (effects.css) composes the rotation from --rx and --ry.
 */
export function tilt(el: HTMLElement, maxDeg = 6): void {
	if (prefersReducedMotion() || !window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;
	let frame = 0;
	el.classList.add("tilt");
	el.addEventListener("pointermove", (event) => {
		cancelAnimationFrame(frame);
		frame = requestAnimationFrame(() => {
			const r = el.getBoundingClientRect();
			const x = (event.clientX - r.left) / r.width;
			const y = (event.clientY - r.top) / r.height;
			el.style.setProperty("--rx", `${((0.5 - y) * maxDeg * 2).toFixed(2)}deg`);
			el.style.setProperty("--ry", `${((x - 0.5) * maxDeg * 2).toFixed(2)}deg`);
			el.style.setProperty("--gx", `${(x * 100).toFixed(1)}%`);
			el.style.setProperty("--gy", `${(y * 100).toFixed(1)}%`);
			el.classList.add("is-tilting");
		});
	});
	el.addEventListener("pointerleave", () => {
		cancelAnimationFrame(frame);
		el.classList.remove("is-tilting");
		el.style.removeProperty("--rx");
		el.style.removeProperty("--ry");
	});
}

/** Set text that rises in word by word (effects.css .reveal-words). */
export function revealWords(el: HTMLElement, text: string, delayMs = 0): void {
	if (prefersReducedMotion()) {
		el.textContent = text;
		return;
	}
	el.replaceChildren();
	el.classList.add("reveal-words");
	let index = 0;
	for (const part of text.split(/(\s+)/)) {
		if (!part) continue;
		if (/^\s+$/.test(part)) {
			el.append(part);
			continue;
		}
		const word = document.createElement("span");
		word.className = "word";
		word.textContent = part;
		word.style.setProperty("--i", String(index++));
		word.style.setProperty("--d", `${delayMs}ms`);
		el.append(word);
	}
	sliceGradient(el);
}

/**
 * Gradient text (background-clip: text) does not paint through words that
 * animate on their own layers, so each word carries its slice of the
 * heading's gradient instead, measured once the heading is in the page.
 */
function sliceGradient(el: HTMLElement, tries = 3): void {
	if (typeof requestAnimationFrame !== "function") return;
	requestAnimationFrame(() => {
		if (!el.isConnected) {
			if (tries > 0) sliceGradient(el, tries - 1);
			return;
		}
		const style = getComputedStyle(el);
		const clip = style.backgroundClip || style.getPropertyValue("-webkit-background-clip");
		if (clip !== "text") return;
		const box = el.getBoundingClientRect();
		el.classList.add("clip-words");
		for (const word of el.querySelectorAll<HTMLElement>(".word")) {
			const r = word.getBoundingClientRect();
			word.style.setProperty("--clip-w", `${box.width}px`);
			word.style.setProperty("--clip-x", `${box.left - r.left}px`);
		}
	});
}

/** Confetti, for a real milestone only. Loaded on demand. */
export function celebrate(): void {
	if (prefersReducedMotion()) return;
	void import("./confetti").then((m) => m.confetti()).catch(() => undefined);
}

/**
 * Close a menu the way it opened, in reverse (effects.css menu-morph). Call
 * it just before the menu is removed or hidden: an inert copy takes its
 * place and shrinks away, so the real menu leaves the page (and the
 * accessibility tree) at once and nothing waits on the animation.
 */
export function exitMorph(el: HTMLElement, upward = false): void {
	if (still(el) || !el.isConnected || el.hidden) return;
	const ghost = el.cloneNode(true) as HTMLElement;
	// No ids or roles: it is a picture of the menu, not a second menu.
	for (const node of [ghost, ...ghost.querySelectorAll("[id], [role]")]) {
		node.removeAttribute("id");
		node.removeAttribute("role");
	}
	ghost.setAttribute("aria-hidden", "true");
	ghost.inert = true;
	ghost.classList.add("is-exiting");
	el.after(ghost);
	const edge = upward ? "inset(calc(100% - 8px) 0 0 0 round 12px)" : "inset(0 0 calc(100% - 8px) 0 round 12px)";
	const remove = () => ghost.remove();
	void play(
		ghost,
		{ opacity: [1, 0], transform: ["scale(1)", "scale(0.94)"], clipPath: ["inset(0 0 0 0 round 12px)", edge] },
		{ duration: 0.18, ease: EASE },
	).then(remove, remove);
	setTimeout(remove, 400);
}
