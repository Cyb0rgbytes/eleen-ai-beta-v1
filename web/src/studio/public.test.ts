import html from "../../studio.html?raw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STUDIO_STRINGS } from "../i18n/studio";
import { CAMERA_MOVES } from "./catalog";

const markup = html.slice(html.indexOf('<div id="studio-root">'), html.indexOf("</main>"));

let root: HTMLElement;
let openPublic: typeof import("./public").openPublic;

beforeEach(async () => {
	document.body.innerHTML = markup;
	root = document.getElementById("studio-root")!;
	vi.resetModules();
	({ openPublic } = await import("./public"));
});

afterEach(() => {
	document.documentElement.lang = "en";
	document.documentElement.dir = "ltr";
	vi.unstubAllGlobals();
});

describe("the public page's HTML", () => {
	it("says in English what the strings say", () => {
		const nodes = [...root.querySelectorAll<HTMLElement>("[data-ts]")];
		expect(nodes.length).toBeGreaterThan(20);
		for (const node of nodes) expect(node.textContent).toBe(STUDIO_STRINGS.en[node.dataset.ts as keyof typeof STUDIO_STRINGS.en]);
	});

	it("lists every camera move with the words Studio really adds", () => {
		const items = [...root.querySelectorAll<HTMLElement>(".film-moves li")];
		expect(items.map((li) => li.dataset.move)).toEqual(CAMERA_MOVES.map((m) => m.id));
		expect(items.map((li) => li.querySelector("bdi")?.textContent ?? "")).toEqual(CAMERA_MOVES.map((m) => m.direction));
	});

	it("says coming soon and by invitation, with nothing to buy and no generator", () => {
		expect(root.textContent).toContain("Coming soon");
		expect(root.textContent).toContain("by invitation first");
		expect(root.querySelector("form, textarea, input")).toBeNull();
		expect(root.textContent).not.toMatch(/generate|credit|price|\$|buy/i);
	});
});

describe("openPublic", () => {
	it("stays the readable list where there is no WebGL", () => {
		openPublic(root);
		expect(root.querySelector(".public")!.classList.contains("is-live")).toBe(false);
		expect(root.querySelector<HTMLElement>(".demo")!.hidden).toBe(true);
	});

	it("puts every word in Arabic, and leaves the camera words in English", () => {
		document.documentElement.lang = "ar";
		openPublic(root);
		for (const node of root.querySelectorAll<HTMLElement>("[data-ts]")) {
			expect(node.textContent).toBe(STUDIO_STRINGS.ar[node.dataset.ts as keyof typeof STUDIO_STRINGS.ar]);
		}
		expect(root.querySelector("bdi")!.textContent).toBe("Camera: slow dolly in.");
	});

	it("brings the whole page back after the studio replaced it", () => {
		openPublic(root)();
		root.replaceChildren(document.createElement("form"));
		openPublic(root);
		expect(root.querySelector("form")).toBeNull();
		expect(root.querySelectorAll(".film-moves li")).toHaveLength(6);
	});

	it("adds the film and demo where WebGL exists, and removes them again", () => {
		vi.stubGlobal("WebGL2RenderingContext", class {});
		const before = root.innerHTML;
		const stop = openPublic(root);
		const page = root.querySelector(".public")!;
		expect(page.classList.contains("is-live")).toBe(true);
		expect(root.querySelectorAll(".film-stop")).toHaveLength(6);
		expect(root.querySelectorAll('input[name="demo-camera"]')).toHaveLength(6);
		expect(root.textContent).not.toMatch(/generate|credit|price/i);
		stop();
		expect(page.classList.contains("is-live")).toBe(false);
		expect(root.querySelectorAll(".film-stop, canvas, .demo-body")).toHaveLength(0);
		expect(root.querySelector<HTMLElement>(".demo")!.hidden).toBe(true);
		expect(root.querySelectorAll("*")).toHaveLength(new DOMParser().parseFromString(before, "text/html").body.querySelectorAll("*").length);
	});

	it("doesn't film for someone saving data", () => {
		vi.stubGlobal("WebGL2RenderingContext", class {});
		vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { connection: { saveData: true } }));
		openPublic(root);
		expect(root.querySelector(".is-live")).toBeNull();
	});
});
