/**
 * Turns the public page's list of camera moves into the scroll film.
 *
 * Scrolling is the browser's own. The picture stays put while the page moves,
 * and how far it has moved says where the camera is. One canvas serves the
 * film and the demo under it, and moves from one to the other.
 *
 * Whatever goes wrong (no WebGL, a lost graphics context, a device too slow
 * for it) the page goes back to the readable list it was in the HTML.
 */
import { ts } from "../../i18n/studio";
import { icon } from "../../ui/icons";
import { CAMERA_MOVES } from "../catalog";
import { createDemo, thumbOf } from "./demo";
import { clamp, FILM_LENGTH, filmAt, lerp, SEGMENTS, segmentStart, smooth } from "./moves";
import type { Scene } from "./scene";

const PHONE = "(max-width: 860px)";
const REDUCED = "(prefers-reduced-motion: reduce)";
const LAST = SEGMENTS.length - 1;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
	const node = document.createElement(tag);
	node.className = className;
	if (text !== undefined) node.textContent = text;
	return node;
}

function button(className: string, text: string, press: () => void): HTMLButtonElement {
	const node = el("button", className, text);
	node.type = "button";
	node.addEventListener("click", press);
	return node;
}

/** Whether this browser should be asked to draw the film at all. */
function canFilm(): boolean {
	const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
	return !connection?.saveData && "WebGL2RenderingContext" in window;
}

/** Starts the film in `page` (`.public`). Returns what stops it. */
export function startFilm(page: HTMLElement): () => void {
	const film = page.querySelector<HTMLElement>(".film");
	const pin = page.querySelector<HTMLElement>(".film-pin");
	const demoSection = page.querySelector<HTMLElement>(".demo");
	if (!film || !pin || !demoSection || !canFilm()) return () => {};

	const phone = window.matchMedia(PHONE);
	const reduced = window.matchMedia(REDUCED);
	const side = document.documentElement.dir === "rtl" ? -1 : 1;
	const captions = [...pin.querySelectorAll<HTMLElement>(".film-text")];

	// ── What the film adds to the page ──────────────────────────────────
	const canvas = el("canvas", "film-canvas");
	canvas.setAttribute("aria-hidden", "true");
	pin.querySelector(".film-poster")!.after(canvas);
	const light = el("div", "film-light");

	const demo = createDemo(demoSection);
	const goTo = (top: number) => window.scrollTo({ top, behavior: reduced.matches ? "auto" : "smooth" });

	const bar = el("div", "film-bar");
	const line = el("p", "film-prompt");
	line.setAttribute("aria-hidden", "true");
	const typed = el("span", "film-typed");
	const words = el("bdi", "film-direction");
	words.dir = "ltr";
	line.append(typed, " ", words, el("i", "film-caret"));
	const tryIt = button("studio-primary", ts("filmTry"), () => {
		goTo(demoSection.getBoundingClientRect().top + window.scrollY);
		demoSection.querySelector<HTMLElement>("#demo-title")?.focus({ preventScroll: true });
	});
	bar.append(line, tryIt);

	const stops = el("nav", "film-stops");
	stops.setAttribute("aria-label", ts("studioCamera"));
	const stopButtons = CAMERA_MOVES.map((move, i) => {
		const stop = button("film-stop", "", () => {
			const segment = SEGMENTS[i + 1]!;
			goTo(film.offsetTop + (segmentStart(i + 1) + segment.length * 0.55) * pin.clientHeight);
		});
		const image = el("img", "");
		image.src = thumbOf(move.id);
		image.alt = "";
		stop.append(image, el("span", "", ts(move.label)));
		return stop;
	});
	stops.append(...stopButtons);

	let paused = false;
	const pause = button("film-pause", "", () => {
		paused = !paused;
		showPause();
	});
	const showPause = () => pause.replaceChildren(icon(paused ? "play" : "pause"), el("span", "sr-only", ts(paused ? "filmPlay" : "filmPause")));
	showPause();
	pin.append(bar, stops, pause, light);

	page.classList.add("is-live");
	film.style.blockSize = `calc(${FILM_LENGTH + 1} * 100svh)`;
	demoSection.hidden = false;

	// ── The loop ────────────────────────────────────────────────────────
	let scene: Scene | null = null;
	let stopped = false;
	let request = 0;
	let last = 0;
	/** Seconds of motion so far. Pausing stops it, so everything rests. */
	let time = 2;
	/** Where the film is, easing towards where the page has been scrolled. */
	let place: number | null = null;
	let index = -1;
	let docked = false;
	let scale = 1;
	let slow = 0;
	let promptShown = 0;
	let wordsShown = 0;
	let drawn = "";

	const setStill = () => {
		demo.setStill(reduced.matches);
		pause.hidden = reduced.matches;
		drawn = "";
	};
	setStill();
	reduced.addEventListener("change", setStill);

	const resized = () => {
		scene?.resize(scale);
		drawn = "";
	};
	const sizes = new ResizeObserver(resized);
	sizes.observe(canvas);

	const style = (node: HTMLElement, name: string, value: string) => {
		if (node.style.getPropertyValue(name) !== value) node.style.setProperty(name, value);
	};

	function draw(key: string, go: () => void) {
		if (key === drawn) return;
		drawn = key;
		go();
	}

	/** Lower the sharpness when frames are slow, and give up if that isn't enough. */
	function keepUp(gap: number) {
		if (gap < 28 || gap > 250) {
			slow = Math.max(0, slow - 1);
			return;
		}
		if (++slow < 70) return;
		if (scale > 0.45) {
			scale -= 0.2;
			slow = 0;
			scene?.resize(scale);
		} else if (gap > 50) fallBack();
	}

	function showPart(next: number) {
		index = next;
		wordsShown = 0;
		stops.classList.toggle("is-on", next > 0);
		captions.forEach((caption, i) => caption.classList.toggle("is-current", i === next));
		stopButtons.forEach((stop, i) => {
			if (i === next - 1) stop.setAttribute("aria-current", "true");
			else stop.removeAttribute("aria-current");
		});
		const current = stopButtons[next - 1];
		if (current && phone.matches) {
			const by = current.getBoundingClientRect().left + current.offsetWidth / 2 - window.innerWidth / 2;
			stops.scrollBy({ left: by, behavior: reduced.matches ? "auto" : "smooth" });
		}
	}

	function showFilm(seconds: number) {
		const still = reduced.matches;
		const target = clamp((window.scrollY - film!.offsetTop) / pin!.clientHeight, 0, FILM_LENGTH);
		place = place === null || still ? target : place + (target - place) * (1 - Math.exp(-seconds * 7));
		if (Math.abs(place - target) < 0.0004) place = target;
		const at = filmAt(place, time, still);
		const q = still ? 0 : at.q;
		if (at.index !== index) showPart(at.index);

		captions.forEach((caption, i) => {
			let shown = i === at.index ? 1 : 0;
			let rise = 0;
			if (shown && !still) {
				const enter = i === 0 ? 1 : smooth(0.05, 0.22, at.q);
				const leave = i === 0 ? smooth(0.35, 0.95, at.q) : i === LAST ? smooth(0.5, 0.72, at.q) : smooth(0.8, 0.97, at.q);
				shown = enter * (1 - leave);
				rise = (1 - enter) * 70 - leave * 70;
			}
			style(caption, "opacity", shown.toFixed(2));
			style(caption, "transform", `translate3d(0, ${rise.toFixed(1)}px, 0)`);
		});

		// The sentence is typed once, then each move types its own words after it.
		const sentence = ts("filmPrompt");
		const direction = CAMERA_MOVES[at.index - 1]?.direction ?? "";
		if (still) {
			promptShown = sentence.length;
			wordsShown = direction.length;
		} else if (promptShown < sentence.length) promptShown += seconds * 32;
		else wordsShown = Math.min(direction.length, wordsShown + seconds * 42);
		const now = sentence.slice(0, promptShown);
		if (typed.textContent !== now) typed.textContent = now;
		const then = direction.slice(0, wordsShown);
		if (words.textContent !== then) words.textContent = then;

		// FPV ends inside the light, which closes to the dark of the next section.
		const end = at.index === LAST ? q : 0;
		const grow = smooth(0.62, 0.84, end);
		const close = smooth(0.86, 1, end);
		style(light, "opacity", grow > 0 ? "1" : "0");
		const centre = phone.matches ? 50 : lerp(50 + 12 * side, 50, grow);
		const from = `circle at ${centre.toFixed(0)}% 22%`;
		style(
			light,
			"background",
			close
				? `radial-gradient(${from}, var(--film-light) ${lerp(110, -40, close).toFixed(0)}%, var(--film-bloom) ${lerp(150, -8, close).toFixed(0)}%, var(--bg) ${lerp(210, 3, close).toFixed(0)}%)`
				: `radial-gradient(${from}, var(--film-light) ${lerp(-20, 110, grow).toFixed(0)}%, transparent ${lerp(12, 220, grow).toFixed(0)}%)`,
		);
		const controls = (1 - smooth(0.55, 0.75, end)).toFixed(2);
		for (const node of [bar, stops, pause]) {
			style(node, "--shown", controls);
			node.inert = controls === "0.00" || (node === stops && at.index === 0);
		}

		const shift = phone.matches ? 0 : 0.24 * side * (1 - smooth(0.3, 0.75, end));
		draw(`${JSON.stringify(at.pose)} ${time} ${shift}`, () => scene?.draw(at.pose, time, shift));
	}

	function frame(now: number) {
		request = requestAnimationFrame(frame);
		const gap = last ? now - last : 16;
		last = now;
		const seconds = Math.min(0.05, gap / 1000);
		const demoBox = demoSection!.getBoundingClientRect();
		const below = demoBox.top < window.innerHeight * (reduced.matches ? 0.5 : 1);
		if (below !== docked) {
			docked = below;
			if (docked) demo.stage.prepend(canvas);
			else pin!.querySelector(".film-poster")!.after(canvas);
			page.classList.toggle("is-docked", docked);
			resized();
		}
		const resting = reduced.matches || (docked ? !demo.playing() : paused);
		if (!resting) time += seconds;
		if (docked) {
			const box = demo.stage.getBoundingClientRect();
			if (box.bottom < 0 || box.top > window.innerHeight) return;
			const { pose, fade } = demo.step(seconds, time);
			draw(`demo ${JSON.stringify(pose)} ${time} ${fade}`, () => scene?.draw(pose, time, 0, fade));
		} else showFilm(seconds);
		if (scene && !resting) keepUp(gap);
	}

	function stop() {
		if (stopped) return;
		stopped = true;
		cancelAnimationFrame(request);
		reduced.removeEventListener("change", setStill);
		sizes.disconnect();
		scene?.dispose();
		demo.remove();
		for (const node of [canvas, bar, stops, pause, light]) node.remove();
		for (const caption of captions) caption.removeAttribute("style");
		film!.removeAttribute("style");
		demoSection!.hidden = true;
		page.classList.remove("is-live", "is-ready", "is-docked");
	}

	/** Back to the readable list, with the same part of it on screen. */
	function fallBack() {
		if (stopped) return;
		const reading = docked ? page.querySelector<HTMLElement>(".film-end") : index > 0 ? captions[index] : null;
		stop();
		reading?.scrollIntoView({ block: "center" });
	}

	canvas.addEventListener("webglcontextlost", (event) => {
		event.preventDefault();
		fallBack();
	});
	request = requestAnimationFrame(frame);
	import("./scene")
		.then(({ createScene }) => createScene(canvas, phone.matches))
		.then((made) => {
			if (stopped) return made.dispose();
			scene = made;
			resized();
			page.classList.add("is-ready");
		})
		.catch(fallBack);
	return stop;
}
