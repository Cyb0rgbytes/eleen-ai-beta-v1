import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const reduced = vi.hoisted(() => ({ on: false }));
vi.mock("./motion", async (importOriginal) => ({
	...(await importOriginal<typeof import("./motion")>()),
	prefersReducedMotion: () => reduced.on,
}));

import { burst, celebrate, dissolveText, exitMorph, popNumber, revealWords, shake, swapIcon, swapText } from "./effects";

beforeEach(() => {
	document.body.replaceChildren();
	reduced.on = false;
});

afterEach(() => {
	vi.useRealTimers();
});

describe("micro-interactions", () => {
	it("swapText always ends on the new text", async () => {
		const label = document.createElement("span");
		label.textContent = "Copy";
		document.body.append(label);
		swapText(label, "Copied");
		await vi.waitFor(() => expect(label.textContent).toBe("Copied"));
	});

	it("swapIcon replaces the icon and marks the new one", () => {
		const button = document.createElement("button");
		swapIcon(button, "copy");
		swapIcon(button, "check");
		const icons = button.querySelectorAll("svg.icon");
		expect(icons).toHaveLength(1);
		expect((icons[0] as SVGElement).dataset.icon).toBe("check");
		expect(icons[0]?.classList.contains("swap-in")).toBe(true);
	});

	it("popNumber ends at the value, rendered by the caller", async () => {
		const el = document.createElement("span");
		el.dataset.value = "0";
		document.body.append(el);
		popNumber(el, 42, (n) => `${n} credits`);
		await vi.waitFor(() => expect(el.textContent).toBe("42 credits"), { timeout: 2000 });
	});

	it("dissolveText leaves a decorative overlay that removes itself", () => {
		vi.useFakeTimers();
		const field = document.createElement("textarea");
		document.body.append(field);
		vi.spyOn(field, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 10, 300, 40));
		dissolveText(field, "hello there world");
		const ghost = document.querySelector(".dissolve-ghost");
		expect(ghost?.getAttribute("aria-hidden")).toBe("true");
		expect(ghost?.textContent).toBe("hello there world");
		expect(ghost?.querySelectorAll("span")).toHaveLength(3);
		vi.advanceTimersByTime(2000);
		expect(document.querySelector(".dissolve-ghost")).toBeNull();
	});

	it("burst adds a ring of eight sparks that removes itself", () => {
		vi.useFakeTimers();
		const button = document.createElement("button");
		document.body.append(button);
		burst(button);
		expect(button.querySelectorAll(".burst i")).toHaveLength(8);
		vi.advanceTimersByTime(1000);
		expect(button.querySelector(".burst")).toBeNull();
	});

	it("revealWords keeps the text and splits it into words", () => {
		const el = document.createElement("span");
		revealWords(el, "Hello, Mona Lisa");
		expect(el.textContent).toBe("Hello, Mona Lisa");
		expect(el.querySelectorAll(".word")).toHaveLength(3);
	});

	it("exitMorph leaves only an inert copy with no ids or roles", () => {
		const menu = document.createElement("ul");
		menu.id = "menu";
		menu.setAttribute("role", "menu");
		menu.innerHTML = '<li role="none"><button id="a" role="menuitem">A</button></li>';
		document.body.append(menu);
		exitMorph(menu);
		menu.remove();
		const ghost = document.body.firstElementChild as HTMLElement;
		expect(ghost.getAttribute("aria-hidden")).toBe("true");
		expect(ghost.querySelector("[id], [role]")).toBeNull();
		expect(document.querySelector("[role='menu']")).toBeNull();
	});

	describe("under reduced motion", () => {
		beforeEach(() => {
			reduced.on = true;
		});

		it("every effect is an instant state change", () => {
			const label = document.createElement("span");
			label.textContent = "Off";
			document.body.append(label);
			swapText(label, "On");
			expect(label.textContent).toBe("On");

			const count = document.createElement("span");
			count.dataset.value = "1";
			popNumber(count, 7);
			expect(count.textContent).toBe("7");

			const words = document.createElement("span");
			revealWords(words, "Hello there");
			expect(words.querySelector(".word")).toBeNull();
			expect(words.textContent).toBe("Hello there");

			const button = document.createElement("button");
			document.body.append(button);
			burst(button);
			shake(button);
			swapIcon(button, "check");
			expect(button.querySelector(".burst")).toBeNull();
			expect(button.querySelector(".swap-in")).toBeNull();

			const field = document.createElement("textarea");
			document.body.append(field);
			dissolveText(field, "gone");
			expect(document.querySelector(".dissolve-ghost")).toBeNull();

			const menu = document.createElement("div");
			document.body.append(menu);
			exitMorph(menu);
			expect(document.body.querySelectorAll("div")).toHaveLength(1);
		});

		it("celebrate does not load or draw confetti", async () => {
			celebrate();
			await new Promise((r) => setTimeout(r, 20));
			expect(document.querySelector(".confetti-canvas")).toBeNull();
		});
	});
});
