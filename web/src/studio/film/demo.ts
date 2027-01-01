/**
 * The public page's camera demo: a stage, the six moves to choose from, and
 * play and position controls. It says what the camera is doing; film.ts
 * draws it.
 *
 * Nothing here makes a clip. The same diver is filmed every time.
 */
import { ts } from "../../i18n/studio";
import { CAMERA_MOVES } from "../catalog";
import { createPicker, createPlayer, type Player } from "./camera";

export interface Demo extends Pick<Player, "step" | "playing" | "setStill"> {
	/** The box the picture goes in. */
	stage: HTMLElement;
	remove(): void;
}

/** Adds the demo's controls to `section`. */
export function createDemo(section: HTMLElement): Demo {
	const picker = createPicker("demo-camera", "orbit");
	picker.element.querySelector("legend")!.className = "sr-only";
	const player = createPlayer(picker.value());

	const body = document.createElement("div");
	body.className = "demo-body";
	const stage = document.createElement("div");
	stage.className = "demo-stage";
	stage.setAttribute("role", "img");
	const label = document.createElement("span");
	label.className = "stage-label";
	label.textContent = ts("demoLabel");
	stage.append(label);
	const describe = (id: string) => stage.setAttribute("aria-label", ts("demoStage", { move: ts(CAMERA_MOVES.find((m) => m.id === id)!.label) }));
	describe(picker.value());
	picker.onChange((id) => {
		player.setMove(id);
		describe(id);
	});

	const view = document.createElement("div");
	view.className = "demo-view";
	view.append(stage, player.controls);
	const side = document.createElement("div");
	side.className = "demo-side";
	side.append(picker.element, picker.added);
	body.append(view, side);
	section.append(body);

	return { stage, step: player.step, playing: player.playing, setStill: player.setStill, remove: () => body.remove() };
}
