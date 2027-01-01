import { afterEach, describe, expect, it } from "vitest";
import { CAMERA_MOVES } from "../catalog";
import { createPicker, createPlayer, thumbOf } from "./camera";
import { MOVES } from "./moves";
import { createSample } from "./sample";

const choose = (picker: ReturnType<typeof createPicker>, id: string) => {
	const input = picker.element.querySelector<HTMLInputElement>(`input[value="${id}"]`)!;
	input.checked = true;
	input.dispatchEvent(new Event("change", { bubbles: true }));
};

describe("the camera picker", () => {
	it("offers the six moves as one named radio group", () => {
		const picker = createPicker("camera", "orbit");
		const inputs = [...picker.element.querySelectorAll<HTMLInputElement>('input[type="radio"][name="camera"]')];
		expect(inputs.map((i) => i.value)).toEqual(CAMERA_MOVES.map((m) => m.id));
		expect(picker.value()).toBe("orbit");
	});

	it("shows the exact English words a move adds, and says when it adds none", () => {
		const picker = createPicker("camera", "static");
		expect(picker.added.querySelector("bdi")).toBeNull();
		expect(picker.added.textContent).toContain("Adds nothing");
		const heard: string[] = [];
		picker.onChange((id) => heard.push(id));
		choose(picker, "crane");
		const words = picker.added.querySelector("bdi")!;
		expect(words.textContent).toBe("Camera: crane shot rising upward.");
		expect([words.lang, words.dir]).toEqual(["en", "ltr"]);
		expect(heard).toEqual(["crane"]);
		expect(picker.value()).toBe("crane");
	});
});

describe("the camera player", () => {
	it("rests on the move's own still when motion is reduced", () => {
		const player = createPlayer("orbit");
		player.setStill(true);
		expect(player.playing()).toBe(false);
		player.setMove("fpv");
		expect(player.step(1, 0).pose).toEqual(MOVES.fpv!.pose(MOVES.fpv!.still, 0));
	});
});

describe("the camera sample without WebGL", () => {
	afterEach(() => document.body.replaceChildren());

	it("shows a still of the chosen move, and no play controls", () => {
		const sample = createSample();
		document.body.append(sample.element, sample.controls);
		sample.setMove("dolly");
		sample.setOn(true);
		const still = sample.element.querySelector("img")!;
		expect(still.getAttribute("src")).toBe(thumbOf("dolly"));
		sample.setMove("fpv");
		expect(still.getAttribute("src")).toBe(thumbOf("fpv"));
		expect(sample.controls.hidden).toBe(true);
		expect(sample.element.getAttribute("aria-label")).toContain("FPV");
		sample.dispose();
	});
});
