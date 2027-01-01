/**
 * The camera controls the public demo and the studio share: the six moves to
 * pick from, and a player that says where the camera is. Nothing here draws
 * the picture or makes a clip.
 */
import { ts } from "../../i18n/studio";
import { icon } from "../../ui/icons";
import { CAMERA_MOVES } from "../catalog";
import { MOVES, smooth, type Pose } from "./moves";

/** Seconds one pass of a move takes. FPV is the fast one. */
const SECONDS: Record<string, number> = { fpv: 3.6 };
const DEFAULT_SECONDS = 5;

const thumbs = import.meta.glob<string>("./assets/thumbs/*.webp", { eager: true, query: "?url", import: "default" });
export const thumbOf = (id: string): string => thumbs[`./assets/thumbs/${id}.webp`] ?? "";

const SVG = "http://www.w3.org/2000/svg";
type Shape = [tag: "path" | "rect" | "ellipse" | "circle", attributes: Record<string, string>];
const dotOn = (path: string): Shape => ["circle", { class: "glyph-dot is-riding", r: "3", style: `offset-path:path("${path}")` }];
const frame = (motion: string): Shape => ["rect", { class: motion, x: "17", y: "11", width: "26", height: "18", rx: "2" }];
const CRANE = "M18 32C18 18 28 10 44 9";
const FPV = "M10 30C24 34 20 12 32 16S42 26 52 8";
/** A small drawing of what each move does, which moves when its button is pointed at. */
const GLYPHS: Record<string, Shape[]> = {
	static: [["path", { d: "M14 14v-4h5M46 14v-4h-5M14 26v4h5M46 26v4h-5" }]],
	dolly: [frame("is-pushing")],
	orbit: [["ellipse", { class: "glyph-path", cx: "30", cy: "21", rx: "17", ry: "7" }], dotOn("M13 21a17 7 0 0 0 34 0a17 7 0 0 0 -34 0")],
	crane: [["path", { class: "glyph-path", d: CRANE }], dotOn(CRANE)],
	handheld: [frame("is-shaking")],
	fpv: [["path", { class: "glyph-path", d: FPV }], dotOn(FPV)],
};

function glyph(id: string): SVGSVGElement {
	const svg = document.createElementNS(SVG, "svg");
	svg.setAttribute("viewBox", "0 0 60 40");
	svg.setAttribute("aria-hidden", "true");
	for (const [tag, attributes] of GLYPHS[id] ?? []) {
		const node = document.createElementNS(SVG, tag);
		for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
		svg.append(node);
	}
	return svg;
}

/** Whether this browser should be asked to draw the scene at all. */
export function canFilm(): boolean {
	const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
	return !connection?.saveData && "WebGL2RenderingContext" in window;
}

export interface Pace {
	/** How sharp to draw: 1, or less where frames are slow. */
	scale(): number;
	/** Tell it how long the last frame took, in milliseconds. */
	frame(gap: number): void;
}

/** Lowers the sharpness when frames are slow, and gives up if that isn't enough. */
export function createPace(resize: () => void, giveUp: () => void): Pace {
	let scale = 1;
	let slow = 0;
	return {
		scale: () => scale,
		frame(gap) {
			if (gap < 28 || gap > 250) {
				slow = Math.max(0, slow - 1);
				return;
			}
			if (++slow < 70) return;
			if (scale > 0.45) {
				scale -= 0.2;
				slow = 0;
				resize();
			} else if (gap > 50) giveUp();
		},
	};
}

export interface Picker {
	element: HTMLFieldSetElement;
	/** The words the chosen move adds to the prompt. */
	added: HTMLElement;
	value(): string;
	/** Choose a move for the person, without telling `onChange`. */
	choose(id: string): void;
	onChange(heard: (id: string) => void): void;
}

/** The six moves as picture buttons. `name` is the radio group's. */
export function createPicker(name: string, chosen: string): Picker {
	let move = chosen;
	const added = document.createElement("p");
	added.className = "camera-added";
	added.setAttribute("aria-live", "polite");

	const element = document.createElement("fieldset");
	element.className = "camera-picker";
	const legend = document.createElement("legend");
	legend.className = "studio-label";
	legend.textContent = ts("studioCamera");
	element.append(legend);
	for (const { id, label } of CAMERA_MOVES) {
		const option = document.createElement("label");
		option.className = "camera-option";
		const input = document.createElement("input");
		input.type = "radio";
		input.name = name;
		input.value = id;
		input.checked = id === move;
		const image = document.createElement("img");
		image.src = thumbOf(id);
		image.alt = "";
		image.loading = "lazy";
		const text = document.createElement("span");
		text.textContent = ts(label);
		option.append(input, image, glyph(id), text);
		element.append(option);
	}

	function describe() {
		const direction = CAMERA_MOVES.find((m) => m.id === move)?.direction;
		if (!direction) {
			added.textContent = ts("filmAddsNothing");
			return;
		}
		const words = document.createElement("bdi");
		words.lang = "en";
		words.dir = "ltr";
		words.textContent = direction;
		added.replaceChildren(ts("filmAdds"), " ", words);
	}
	describe();

	return {
		element,
		added,
		value: () => move,
		choose(id) {
			const input = element.querySelector<HTMLInputElement>(`input[value="${CSS.escape(id)}"]`);
			if (!input) return;
			input.checked = true;
			move = id;
			describe();
		},
		onChange(heard) {
			element.addEventListener("change", (event) => {
				move = (event.target as HTMLInputElement).value;
				describe();
				heard(move);
			});
		},
	};
}

export interface Player {
	/** Play or pause, and a slider for the position in the move. */
	controls: HTMLElement;
	setMove(id: string): void;
	/** Move on by `seconds` and say where the camera is. */
	step(seconds: number, t: number): { pose: Pose; fade: number };
	/** False when paused, so the picture can rest. */
	playing(): boolean;
	/** Reduced motion: show one pose for each move and don't start by itself. */
	setStill(still: boolean): void;
}

export function createPlayer(chosen: string): Player {
	let move = chosen;
	let position = 0;
	let playing = true;
	let still = false;

	const controls = document.createElement("div");
	controls.className = "camera-controls";
	const toggle = document.createElement("button");
	toggle.type = "button";
	toggle.className = "studio-icon-button";
	const slider = document.createElement("input");
	slider.type = "range";
	slider.min = "0";
	slider.max = "1000";
	slider.dir = "ltr";
	slider.setAttribute("aria-label", ts("demoPosition"));
	controls.append(toggle, slider);
	const setPlaying = (next: boolean) => {
		playing = next;
		const name = document.createElement("span");
		name.className = "sr-only";
		name.textContent = ts(next ? "filmPause" : "filmPlay");
		toggle.replaceChildren(icon(next ? "pause" : "play"), name);
	};
	toggle.addEventListener("click", () => setPlaying(!playing));
	slider.addEventListener("input", () => {
		setPlaying(false);
		position = Number(slider.value) / 1000;
	});
	setPlaying(true);

	return {
		controls,
		playing: () => playing,
		setMove(id) {
			move = id;
			position = still ? MOVES[move]!.still : 0;
		},
		step(seconds, t) {
			if (playing) {
				position += seconds / (SECONDS[move] ?? DEFAULT_SECONDS);
				if (position > 1) position = 0;
			}
			const value = String(Math.round(position * 1000));
			if (slider.value !== value) slider.value = value;
			slider.style.setProperty("--done", `${position * 100}%`);
			// A dip to black hides the cut from the end of a move to its start.
			const fade = playing ? Math.min(smooth(0, 0.05, position), 1 - smooth(0.95, 1, position)) : 1;
			return { pose: MOVES[move]!.pose(position, t), fade };
		},
		setStill(next) {
			still = next;
			if (next) position = MOVES[move]!.still;
			setPlaying(!next);
		},
	};
}
