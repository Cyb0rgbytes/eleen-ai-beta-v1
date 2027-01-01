/**
 * The studio's camera sample: the diver, filmed with the chosen move. It is
 * always the same shot, never the person's own.
 *
 * Without WebGL, with data saver on, or on a device too slow for the scene,
 * it is a still of the move instead.
 */
import { ts } from "../../i18n/studio";
import { CAMERA_MOVES } from "../catalog";
import { canFilm, createPace, createPlayer, thumbOf } from "./camera";
import type { Scene } from "./scene";

export interface Sample {
	element: HTMLElement;
	/** Play, pause and position. Hidden while there is only a still. */
	controls: HTMLElement;
	setMove(id: string): void;
	/** Draw, or rest while something else has the stage. */
	setOn(on: boolean): void;
	dispose(): void;
}

export function createSample(): Sample {
	const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
	const element = document.createElement("div");
	element.className = "stage-sample";
	element.setAttribute("role", "img");
	const still = document.createElement("img");
	still.alt = "";
	element.append(still);
	const player = createPlayer(CAMERA_MOVES[0]!.id);
	player.controls.hidden = true;

	let canvas: HTMLCanvasElement | null = null;
	let scene: Scene | null = null;
	let on = false;
	/** Set once the scene can't be used, or the studio has closed. */
	let over = !canFilm();
	let request = 0;
	let last = 0;
	let time = 2;
	let drawn = "";

	const resized = () => {
		scene?.resize(pace.scale());
		drawn = "";
	};
	const pace = createPace(resized, () => giveUp());
	const sizes = over ? null : new ResizeObserver(resized);

	const setStill = () => {
		player.setStill(reduced.matches);
		drawn = "";
	};
	setStill();
	reduced.addEventListener("change", setStill);

	function giveUp() {
		over = true;
		cancelAnimationFrame(request);
		sizes?.disconnect();
		scene?.dispose();
		scene = null;
		canvas?.remove();
		player.controls.hidden = true;
		element.classList.remove("is-ready");
	}

	function frame(now: number) {
		request = requestAnimationFrame(frame);
		const gap = last ? now - last : 16;
		last = now;
		const box = element.getBoundingClientRect();
		if (!scene || box.bottom < 0 || box.top > window.innerHeight) return;
		const seconds = Math.min(0.05, gap / 1000);
		if (player.playing()) time += seconds;
		const { pose, fade } = player.step(seconds, time);
		const key = `${JSON.stringify(pose)} ${time} ${fade}`;
		if (key !== drawn) {
			drawn = key;
			scene.draw(pose, time, 0, fade);
		}
		if (player.playing()) pace.frame(gap);
	}

	function load() {
		canvas = document.createElement("canvas");
		canvas.setAttribute("aria-hidden", "true");
		canvas.addEventListener("webglcontextlost", (event) => {
			event.preventDefault();
			if (!over) giveUp();
		});
		element.append(canvas);
		sizes?.observe(canvas);
		const target = canvas;
		import("./scene")
			.then(({ createScene }) => createScene(target, window.matchMedia("(max-width: 860px)").matches))
			.then((made) => {
				if (over) return made.dispose();
				scene = made;
				resized();
				player.controls.hidden = false;
				element.classList.add("is-ready");
			})
			.catch(() => {
				if (!over) giveUp();
			});
	}

	return {
		element,
		controls: player.controls,
		setMove(id) {
			const move = CAMERA_MOVES.find((m) => m.id === id) ?? CAMERA_MOVES[0]!;
			still.src = thumbOf(move.id);
			element.setAttribute("aria-label", ts("demoStage", { move: ts(move.label) }));
			player.setMove(move.id);
			drawn = "";
		},
		setOn(next) {
			if (next === on) return;
			on = next;
			cancelAnimationFrame(request);
			if (!on || over) return;
			if (!canvas) load();
			last = 0;
			drawn = "";
			request = requestAnimationFrame(frame);
		},
		dispose() {
			reduced.removeEventListener("change", setStill);
			if (!over) giveUp();
		},
	};
}
