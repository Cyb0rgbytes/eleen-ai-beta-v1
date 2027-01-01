import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Creation } from "./creation";
import { createStage, type Stage } from "./stage";

const url = (id: string, sig = "a") => `/api/media/file/${id}?exp=1900000000&sig=${sig.repeat(64)}`;
const made = (patch: Partial<Creation> = {}): Creation => ({
	id: "x",
	kind: "video",
	prompt: "A kitten",
	model: "H3 Max",
	credits: 110,
	createdAt: Date.now() - 5000,
	status: "succeeded",
	mediaUrl: url("x"),
	...patch,
});

let stage: Stage;
const options = { onReuse: vi.fn(), onRemove: vi.fn(async () => {}), onClose: vi.fn(), onStale: vi.fn(async () => {}) };
const find = <T extends HTMLElement>(selector: string) => stage.element.querySelector<T>(selector);
const button = (name: string) => [...stage.element.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === name);
const label = () => find(".stage-label")?.textContent;

beforeEach(() => {
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
	for (const option of Object.values(options)) option.mockReset();
	options.onRemove.mockResolvedValue(undefined);
	options.onStale.mockResolvedValue(undefined);
	stage = createStage(options);
	document.body.append(stage.element);
});

afterEach(() => {
	stage.destroy();
	stage.element.remove();
	vi.useRealTimers();
});

describe("the stage", () => {
	it("calls the diver a camera sample, and shows the chosen move", () => {
		stage.showIdle("video", "orbit");
		expect(label()).toBe("Camera sample");
		expect(find(".stage-sample")?.getAttribute("aria-label")).toContain("Orbit");
		expect(stage.shown()).toBeNull();
	});

	it.each(["image", "audio"] as const)("labels the %s tab's still an example", (kind) => {
		stage.showIdle(kind, "orbit");
		expect(label()).toBe("Example");
		expect(find(".stage-sample")?.hidden).toBe(true);
		expect(find<HTMLImageElement>(".stage-media img")?.alt).not.toBe("");
	});

	it("shows a running creation's prompt and real time, no percentage and no Delete", () => {
		stage.show(made({ status: "running", mediaUrl: null }));
		expect(find(".stage-prompt")?.textContent).toBe("A kitten");
		const bar = find('[role="progressbar"]')!;
		expect(bar.hasAttribute("aria-valuenow")).toBe(false);
		expect(find(".stage-time")?.textContent).toContain("0:05");
		vi.advanceTimersByTime(2000);
		expect(find(".stage-time")?.textContent).toContain("0:07");
		expect(button("Delete")).toBeUndefined();
		expect(stage.shown()).toBe("x");
	});

	it.each([
		["image", "img", "Download image"],
		["video", "video[controls]", "Download MP4"],
		["audio", "audio[controls]", "Download MP3"],
	] as const)("shows a finished %s with its facts and actions", (kind, selector, download) => {
		stage.show(made({ kind }));
		expect(find(`.stage-media ${selector}`)?.getAttribute("src")).toBe(url("x"));
		const link = find<HTMLAnchorElement>("a[download]")!;
		expect([link.textContent, link.getAttribute("href")]).toEqual([download, url("x")]);
		for (const text of ["H3 Max", "110", "A kitten", "Made with AI"]) expect(stage.element.textContent).toContain(text);
		button("Use prompt again")!.click();
		expect(options.onReuse).toHaveBeenCalledWith("A kitten", kind);
		expect(button("Delete")).toBeDefined();
	});

	it.each([
		["failed", { status: "failed", mediaUrl: null }],
		["from elsewhere", { mediaUrl: "https://evil.example/clip.mp4" }],
	] as const)("shows the failure message for a creation that is %s", (_name, patch) => {
		stage.show(made(patch));
		expect(stage.element.textContent).toContain("This couldn't be made.");
		expect(find(".stage-media :is(img, video, audio)")).toBeNull();
		expect(find("a[download]")).toBeNull();
		expect(button("Delete")).toBeDefined();
	});

	it("keeps the same player when only the signed address is new", () => {
		stage.show(made());
		const video = find("video");
		stage.show(made({ mediaUrl: url("x", "b") }));
		expect(find("video")).toBe(video);
		expect(find("a[download]")?.getAttribute("href")).toBe(url("x", "b"));
	});

	it("uncovers the clip once a running creation finishes", async () => {
		stage.show(made({ status: "running", mediaUrl: null }));
		expect(find(".stage-blocks")).not.toBeNull();
		stage.show(made());
		find("video")!.dispatchEvent(new Event("loadeddata"));
		await vi.waitFor(() => expect(find(".stage-blocks")).toBeNull());
		expect(find('[role="progressbar"]')).toBeNull();
	});

	it("uncovers it anyway when the clip is slow to load", async () => {
		stage.show(made({ status: "running", mediaUrl: null }));
		stage.show(made());
		await vi.advanceTimersByTimeAsync(5000);
		await vi.waitFor(() => expect(find(".stage-blocks")).toBeNull());
	});

	it("says so when a file still can't be loaded with a new address", async () => {
		stage.show(made());
		find("video")!.dispatchEvent(new Event("error"));
		expect(options.onStale).toHaveBeenCalledWith("x");
		await vi.waitFor(() => expect(find(".stage-message")?.textContent).toContain("couldn't be loaded"));
		expect(options.onStale).toHaveBeenCalledTimes(1);
	});

	it("renews the address before it runs out, without touching what is playing", () => {
		vi.setSystemTime(1900000000_000 - 120_000);
		stage.show(made());
		const video = find("video");
		vi.advanceTimersByTime(30_000);
		expect(options.onStale).not.toHaveBeenCalled();
		vi.advanceTimersByTime(40_000);
		expect(options.onStale).toHaveBeenCalledTimes(1);
		const fresh = `/api/media/file/x?exp=1900003600&sig=${"b".repeat(64)}`;
		stage.show(made({ mediaUrl: fresh }));
		expect(find("video")).toBe(video);
		expect(find("a[download]")?.getAttribute("href")).toBe(fresh);
	});

	it("closes back to whatever the studio shows when idle", () => {
		stage.show(made());
		button("Close")!.click();
		expect(options.onClose).toHaveBeenCalledOnce();
	});

	it("puts a prompt in as text, never markup", () => {
		stage.show(made({ prompt: "<img src=x onerror=alert(1)>", status: "failed", mediaUrl: null }));
		expect(find(".stage-prompt img")).toBeNull();
		expect(find(".stage-prompt")?.textContent).toContain("<img");
	});
});

describe("deleting from the stage", () => {
	it("asks first, with Cancel focused, and Cancel goes back to Delete", () => {
		stage.show(made());
		button("Delete")!.click();
		expect(stage.element.textContent).toContain("Delete this creation and its prompt?");
		expect(document.activeElement).toBe(button("Cancel"));
		button("Cancel")!.click();
		expect(document.activeElement).toBe(button("Delete"));
		expect(options.onRemove).not.toHaveBeenCalled();
	});

	it("sends one request for two presses, and can be tried again after an error", async () => {
		options.onRemove.mockRejectedValueOnce(new Error("503"));
		stage.show(made());
		button("Delete")!.click();
		const confirm = button("Delete")!;
		confirm.click();
		confirm.click();
		await vi.waitFor(() => expect(find('[role="alert"]')?.textContent).toContain("Try again"));
		expect(options.onRemove).toHaveBeenCalledTimes(1);
		expect(options.onRemove).toHaveBeenCalledWith("x");
		button("Delete")!.click();
		await vi.waitFor(() => expect(options.onRemove).toHaveBeenCalledTimes(2));
	});

	it("keeps a late error off another creation", async () => {
		let fail = () => {};
		options.onRemove.mockReturnValueOnce(new Promise<void>((_, reject) => (fail = () => reject(new Error("503")))));
		stage.show(made());
		button("Delete")!.click();
		button("Delete")!.click();
		stage.show(made({ id: "y", mediaUrl: url("y") }));
		fail();
		await vi.advanceTimersByTimeAsync(0);
		expect(stage.element.textContent).not.toContain("Couldn’t delete");
		button("Delete")!.click();
		expect(button("Cancel")!.disabled).toBe(false);
	});
});
