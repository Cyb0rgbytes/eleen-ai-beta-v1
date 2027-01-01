import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Creation } from "./creation";
import { createStrip, type Strip } from "./strip";

const url = (id: string, sig = "a") => `/api/media/file/${id}?exp=1900000000&sig=${sig.repeat(64)}`;
const made = (id: string, patch: Partial<Creation> = {}): Creation => ({
	id,
	kind: "image",
	prompt: `Prompt ${id}`,
	model: "Flux",
	credits: 0,
	createdAt: Date.now(),
	status: "succeeded",
	mediaUrl: url(id),
	...patch,
});
const plain = { open: null, more: false, examples: false };

let strip: Strip;
const options = { onOpen: vi.fn(), onExample: vi.fn(), onOlder: vi.fn(async () => {}) };
const items = () => [...strip.element.querySelectorAll<HTMLButtonElement>(".strip-item[data-id]")];
const ids = () => items().map((i) => i.dataset.id);
const older = () => strip.element.querySelector<HTMLButtonElement>(".strip-older")!;

beforeEach(() => {
	vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
	for (const option of Object.values(options)) option.mockReset();
	strip = createStrip(options);
	document.body.append(strip.element);
});

afterEach(() => {
	strip.destroy();
	strip.element.remove();
	vi.useRealTimers();
});

describe("the filmstrip", () => {
	it("lists creations in order, marks the open one, and opens any of them", () => {
		const list = [made("r", { status: "running", mediaUrl: null }), made("f", { status: "failed", mediaUrl: null }), made("v", { kind: "video" }), made("a", { kind: "audio" })];
		strip.render(list, { ...plain, open: "v" });
		expect(ids()).toEqual(["r", "f", "v", "a"]);
		expect(items().map((i) => i.getAttribute("aria-current"))).toEqual([null, null, "true", null]);
		for (const item of items()) item.click();
		expect(options.onOpen.mock.calls.map(([c]) => c.id)).toEqual(["r", "f", "v", "a"]);
	});

	it("counts a running creation's real time", () => {
		strip.render([made("r", { status: "running", mediaUrl: null })], plain);
		vi.advanceTimersByTime(3000);
		expect(items()[0]!.textContent).toContain("0:03");
	});

	it("keeps unchanged items, their focus and the scroll position when it is drawn again", () => {
		strip.render([made("a"), made("b")], plain);
		const [a, b] = items();
		b!.focus();
		const list = strip.element.querySelector(".strip-list")!;
		list.scrollLeft = 40;
		strip.render([made("new"), made("a", { mediaUrl: url("a", "b") }), made("b")], plain);
		expect(items().slice(1)).toEqual([a, b]);
		expect(document.activeElement).toBe(b);
		expect(list.scrollLeft).toBe(40);
		// The newest signed address is the one that opens.
		a!.click();
		expect(options.onOpen.mock.calls[0]![0].mediaUrl).toBe(url("a", "b"));
	});

	it("keeps focus on an item that finishes while it is focused", () => {
		strip.render([made("a", { status: "running", mediaUrl: null })], plain);
		items()[0]!.focus();
		strip.render([made("a")], plain);
		expect(items()[0]!.querySelector("img")).not.toBeNull();
		expect(document.activeElement).toBe(items()[0]);
	});

	it("never loads a picture from anywhere but our own media route", () => {
		strip.render([made("evil", { mediaUrl: "https://evil.example/x.png" })], plain);
		expect(strip.element.querySelector("img")).toBeNull();
	});

	it("offers five labelled examples to someone with none, until their first creation", () => {
		strip.render([], { ...plain, examples: true });
		expect(strip.element.textContent).toContain("Examples");
		const examples = [...strip.element.querySelectorAll<HTMLButtonElement>(".is-example")];
		expect(examples).toHaveLength(5);
		examples[0]!.click();
		expect(options.onExample).toHaveBeenCalledWith(expect.stringContaining("horse"));
		strip.render([made("a")], { ...plain, examples: true });
		expect(strip.element.querySelector(".is-example")).toBeNull();
	});

	it("says it is empty, without examples, when it isn't known to be empty", () => {
		strip.render([], plain);
		expect(strip.element.querySelector(".is-example")).toBeNull();
		expect(strip.element.textContent).toContain("Nothing here yet");
	});

	it("moves the keyboard on to the first older one", async () => {
		strip.render([made("a")], { ...plain, more: true });
		options.onOlder.mockImplementationOnce(async () => strip.render([made("a"), made("b"), made("c")], plain));
		older().focus();
		older().click();
		expect(document.activeElement).toBe(older());
		await vi.waitFor(() => expect(document.activeElement).toBe(items()[1]));
	});

	it("loads older ones once for two presses, and lets a failure be tried again", async () => {
		strip.render([made("a")], plain);
		expect(older().hidden).toBe(true);
		strip.render([made("a")], { ...plain, more: true });
		expect(older().hidden).toBe(false);
		options.onOlder.mockRejectedValueOnce(new Error("500"));
		older().click();
		older().click();
		expect(options.onOlder).toHaveBeenCalledTimes(1);
		await vi.waitFor(() => expect(strip.element.textContent).toContain("Couldn't load older creations. Try again."));
		options.onOlder.mockResolvedValueOnce(undefined);
		older().click();
		await vi.waitFor(() => expect(strip.element.textContent).not.toContain("Couldn't load"));
		expect(options.onOlder).toHaveBeenCalledTimes(2);
	});
});
