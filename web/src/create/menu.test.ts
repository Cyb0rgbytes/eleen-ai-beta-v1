import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ArtifactKind } from "../../../src/shared/artifacts";
import { ARTIFACT_KIND_EVENT } from "../chat/controller";
import { createCreateButton, mockup } from "./menu";

function setup() {
	const newChat = vi.fn();
	const kinds: (ArtifactKind | null)[] = [];
	const setArtifactKind = vi.fn((kind: ArtifactKind | null) => {
		kinds.push(kind);
		document.dispatchEvent(new CustomEvent(ARTIFACT_KIND_EVENT, { detail: { kind } }));
	});
	const afterChoose = vi.fn();
	const root = createCreateButton({ chat: { newChat, setArtifactKind }, afterChoose });
	document.body.append(root);
	const trigger = root.querySelector<HTMLButtonElement>("#create-button") as HTMLButtonElement;
	const items = () => [...root.querySelectorAll<HTMLButtonElement>("[role='menuitem']")];
	const key = (name: string) =>
		(document.activeElement as HTMLElement).dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true }));
	return { root, trigger, items, key, newChat, setArtifactKind, kinds, afterChoose };
}

beforeEach(() => {
	document.body.innerHTML = `
		<div class="input-actions"><button id="compare-btn"></button></div>
		<textarea id="user-input" placeholder="Message EleenAI"></textarea>`;
});

afterEach(() => {
	document.body.replaceChildren();
});

describe("the Create menu", () => {
	it("opens on click with the first item focused, and lists every kind plus More", () => {
		const { trigger, items } = setup();
		expect(trigger.getAttribute("aria-expanded")).toBe("false");
		trigger.click();
		expect(trigger.getAttribute("aria-expanded")).toBe("true");
		const names = items().map((b) => b.querySelector(".create-item-name")?.textContent);
		expect(names).toEqual(["Doc", "Slides", "Sheet", "Data", "Design", "Website", "App", "Project", "Scheduled task", "More"]);
		expect(document.activeElement).toBe(items()[0]);
	});

	it("moves with the arrows, wrapping, and Home and End", () => {
		const { trigger, items, key } = setup();
		trigger.click();
		key("ArrowUp");
		expect(document.activeElement).toBe(items().at(-1));
		key("ArrowDown");
		expect(document.activeElement).toBe(items()[0]);
		key("End");
		expect(document.activeElement).toBe(items().at(-1));
		key("Home");
		key("ArrowDown");
		expect(document.activeElement).toBe(items()[1]);
	});

	it("shows the focused item's drawing and hint", () => {
		const { root, trigger, key } = setup();
		trigger.click();
		key("ArrowDown");
		expect(root.querySelector(".create-preview .create-mock.is-slides")).not.toBeNull();
		expect(root.querySelector(".create-preview-hint")?.textContent).toBe("Pitches, reviews, talks");
	});

	it("closes on Escape and gives focus back to the button", () => {
		const { root, trigger, key } = setup();
		trigger.click();
		key("Escape");
		// Only the inert copy that shrinks away (effects.ts exitMorph) may remain.
		expect(root.querySelector(".create-flyout:not(.is-exiting)")).toBeNull();
		expect(trigger.getAttribute("aria-expanded")).toBe("false");
		expect(document.activeElement).toBe(trigger);
	});

	it("starts a new chat making the chosen kind, with the chip and placeholder", () => {
		const { trigger, items, newChat, kinds, afterChoose } = setup();
		trigger.click();
		items()[1]?.click();
		expect(newChat).toHaveBeenCalledOnce();
		expect(kinds).toEqual(["slides"]);
		expect(afterChoose).toHaveBeenCalledOnce();
		const chip = document.querySelector<HTMLElement>(".create-chip");
		expect(chip?.hidden).toBe(false);
		expect(chip?.textContent).toContain("Slides");
		const input = document.getElementById("user-input") as HTMLTextAreaElement;
		expect(input.placeholder).toBe("Describe the talk or pitch…");
		expect(document.activeElement).toBe(input);
	});

	it("opens More to Whiteboard, marked Beta", () => {
		const { trigger, items, kinds } = setup();
		trigger.click();
		items().at(-1)?.click();
		const [whiteboard] = items();
		expect(items()).toHaveLength(1);
		expect(whiteboard?.textContent).toContain("Whiteboard");
		expect(whiteboard?.textContent).toContain("Beta");
		whiteboard?.click();
		expect(kinds.at(-1)).toBe("whiteboard");
	});
});

describe("mockup", () => {
	it("draws a hidden picture for each thing", () => {
		for (const kind of ["doc", "slides", "sheet", "data", "design", "website", "app", "whiteboard", "project", "task"] as const) {
			const drawing = mockup(kind);
			expect(drawing.getAttribute("aria-hidden")).toBe("true");
			expect(drawing.children.length).toBeGreaterThan(0);
		}
	});
});
