/**
 * The camera demo: a stage, the six moves to choose from, and play and
 * position controls. It says what the camera is doing; film.ts draws it.
 *
 * Nothing here makes a clip. The same diver is filmed every time.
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

export interface Demo {
	/** The box the picture goes in. */
	stage: HTMLElement;
	/** Move on by `seconds` and say where the camera is. */
	step(seconds: number, t: number): { pose: Pose; fade: number };
	/** False when paused, so the picture can rest. */
	playing(): boolean;
	/** Reduced motion: show one pose for each move and don't start by itself. */
	setStill(still: boolean): void;
	remove(): void;
}

/** Adds the demo's controls to `section`. */
export function createDemo(section: HTMLElement): Demo {
	let move = "orbit";
	let position = 0;
	let playing = true;

	const body = document.createElement("div");
	body.className = "demo-body";
	const stage = document.createElement("div");
	stage.className = "demo-stage";
	const label = document.createElement("span");
	label.className = "demo-label";
	label.textContent = ts("demoLabel");
	stage.append(label);

	const added = document.createElement("p");
	added.className = "demo-added";
	added.setAttribute("aria-live", "polite");

	const picker = document.createElement("fieldset");
	picker.className = "camera-picker";
	const legend = document.createElement("legend");
	legend.className = "sr-only";
	legend.textContent = ts("studioCamera");
	picker.append(legend);
	for (const { id, label: name } of CAMERA_MOVES) {
		const option = document.createElement("label");
		option.className = "camera-option";
		const input = document.createElement("input");
		input.type = "radio";
		input.name = "demo-camera";
		input.value = id;
		input.checked = id === move;
		const image = document.createElement("img");
		image.src = thumbOf(id);
		image.alt = "";
		image.loading = "lazy";
		const text = document.createElement("span");
		text.textContent = ts(name);
		option.append(input, image, glyph(id), text);
		picker.append(option);
	}
	picker.addEventListener("change", (event) => {
		move = (event.target as HTMLInputElement).value;
		position = still ? MOVES[move]!.still : 0;
		describe();
	});

	const controls = document.createElement("div");
	controls.className = "demo-controls";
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

	function describe() {
		const chosen = CAMERA_MOVES.find((m) => m.id === move)!;
		stage.setAttribute("aria-label", ts("demoStage", { move: ts(chosen.label) }));
		if (!chosen.direction) {
			added.textContent = ts("filmAddsNothing");
			return;
		}
		const words = document.createElement("bdi");
		words.lang = "en";
		words.dir = "ltr";
		words.textContent = chosen.direction;
		added.replaceChildren(ts("filmAdds"), " ", words);
	}

	let still = false;
	stage.setAttribute("role", "img");
	const view = document.createElement("div");
	view.className = "demo-view";
	view.append(stage, controls);
	const side = document.createElement("div");
	side.className = "demo-side";
	side.append(picker, added);
	body.append(view, side);
	section.append(body);
	setPlaying(true);
	describe();

	return {
		stage,
		playing: () => playing,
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
		remove: () => body.remove(),
	};
}
