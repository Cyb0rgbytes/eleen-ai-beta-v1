import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadStudio, renderStudio, renderTeaser } from "./view";
import { HISTORY_LIMIT, addToHistory, readHistory } from "./history";
import { modelBadge, promptLimit, withCamera, PROMPT_MAX, elapsed } from "./catalog";
import { safeClipUrl } from "./gallery";

const state = {
	balance: 1000,
	models: [
		{ id: "h3-max-turbo", label: "H3 Max Turbo", credits: 55 },
		{ id: "h3-max", label: "H3 Max", credits: 110 },
	],
};

function json(body: unknown, status = 200) {
	return new Response(JSON.stringify(body), { status });
}

function stubFetch(handler: (url: string, init?: RequestInit) => Response) {
	const mock = vi.fn(async (url: URL | string, init?: RequestInit) => handler(String(url), init));
	vi.stubGlobal("fetch", mock);
	return mock;
}

let root: HTMLElement;
let stop: (() => void) | null = null;

beforeEach(() => {
	root = document.createElement("div");
	document.body.append(root);
	localStorage.clear();
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
	// happy-dom has no modal dialogs; these are enough for the details view.
	HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
		this.open = true;
	};
});

afterEach(() => {
	stop?.();
	stop = null;
	root.remove();
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

const status = () => (root.querySelector(".studio-status") as HTMLElement).textContent ?? "";
const generateButton = () => root.querySelector(".studio-generate") as HTMLButtonElement;

async function submit(prompt = "A kitten") {
	const textarea = root.querySelector("textarea") as HTMLTextAreaElement;
	textarea.value = prompt;
	textarea.dispatchEvent(new Event("input"));
	root.querySelector("form")?.dispatchEvent(new Event("submit", { cancelable: true }));
	await vi.waitFor(() => expect(status()).not.toBe("Starting your video..."));
}

describe("the teaser", () => {
	it("says coming soon and shows the three kinds, with nothing to buy and no generator", () => {
		renderTeaser(root);
		expect(root.textContent).toContain("Coming soon");
		expect(root.textContent).toContain("Image");
		expect(root.textContent).toContain("Video");
		expect(root.textContent).toContain("Audio");
		expect(root.querySelector("form")).toBeNull();
		expect(root.textContent).not.toMatch(/credit|price|\$|buy/i);
	});
});

describe("loadStudio", () => {
	it("treats a 404 and a signed-out answer as the teaser", async () => {
		stubFetch(() => json({}, 404));
		expect(await loadStudio()).toBeNull();
		stubFetch(() => json({}, 401));
		expect(await loadStudio()).toBeNull();
	});

	it("returns the models for an allowed account", async () => {
		stubFetch(() => json(state));
		expect(await loadStudio()).toEqual(state);
	});
});

describe("the studio", () => {
	it("shows the balance and each model's price, with the cheapest chosen", () => {
		stop = renderStudio(root, state);
		expect(root.querySelector(".studio-balance")?.textContent).toContain("1,000");
		const models = [...root.querySelectorAll<HTMLLabelElement>(".studio-model")];
		expect(models.map((m) => m.querySelector(".studio-model-price")?.textContent)).toEqual(["55 credits", "110 credits"]);
		expect(models[0]!.querySelector("input")!.checked).toBe(true);
		expect(root.querySelector(".studio-generate-cost")?.textContent).toBe("55 credits");
	});

	it("switches tabs, and Image and Audio say what is coming instead of a form", () => {
		stop = renderStudio(root, state);
		const tab = (name: string) => root.querySelector(`#studio-tab-${name}`) as HTMLButtonElement;
		expect(tab("video").getAttribute("aria-selected")).toBe("true");
		tab("image").click();
		expect(tab("image").getAttribute("aria-selected")).toBe("true");
		expect((root.querySelector(".studio-fields") as HTMLElement).hidden).toBe(true);
		expect(root.querySelector(".studio-soon")?.textContent).toContain("Nano Banana");
		tab("audio").click();
		expect(root.querySelector(".studio-soon")?.textContent).toContain("voiceovers");
		tab("video").click();
		expect((root.querySelector(".studio-fields") as HTMLElement).hidden).toBe(false);
	});

	it("sends the price it showed, a job id, and the camera move in the prompt", async () => {
		const mock = stubFetch(() => json({ id: "x", status: "running" }, 202));
		stop = renderStudio(root, state);
		(root.querySelector('input[name="model"][value="h3-max"]') as HTMLInputElement).checked = true;
		(root.querySelector('input[name="camera"][value="orbit"]') as HTMLInputElement).checked = true;
		await submit("A kitten");
		const [url, init] = mock.mock.calls[0]!;
		expect(String(url)).toContain("/api/media/video");
		const body = JSON.parse(init?.body as string);
		expect(body).toMatchObject({ model: "h3-max", quotedCredits: 110 });
		expect(body.prompt).toBe("A kitten. Camera: smooth orbit around the subject.");
		expect(body.id).toMatch(/^[0-9a-f-]{36}$/);
	});

	it("puts a running card in the grid, holds the credits, and refuses a second click", async () => {
		const mock = stubFetch(() => json({ id: "x", status: "running" }, 202));
		stop = renderStudio(root, state);
		await submit();
		expect(root.querySelector(".studio-card.is-running")?.textContent).toContain("A kitten");
		expect(root.querySelector(".studio-balance")?.textContent).toContain("945");
		expect(generateButton().disabled).toBe(true);
		root.querySelector("form")?.dispatchEvent(new Event("submit", { cancelable: true }));
		expect(mock).toHaveBeenCalledTimes(1);
	});

	it("shows the server's reason when a job can't start, and allows another try", async () => {
		stubFetch(() => json({ error: "Not enough credits." }, 402));
		stop = renderStudio(root, state);
		await submit();
		expect(status()).toContain("Not enough credits.");
		expect(generateButton().disabled).toBe(false);
		expect(root.querySelector(".studio-card")).toBeNull();
	});

	it("turns the card into a playable clip when the job finishes, and opens its details", async () => {
		stubFetch((url) => {
			if (url.includes("/api/media/jobs/")) return json({ status: "succeeded", videoUrl: "/api/media/file/x?exp=1900000000&sig=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" });
			if (url.includes("/api/media/studio")) return json({ ...state, balance: 945 });
			return json({ id: "x", status: "running" }, 202);
		});
		stop = renderStudio(root, state);
		await submit();
		await vi.advanceTimersByTimeAsync(8000);
		await vi.waitFor(() => expect(root.querySelector("button.studio-card.is-done")).not.toBeNull());
		const card = root.querySelector("button.studio-card.is-done") as HTMLButtonElement;
		expect(card.querySelector("video")?.getAttribute("src")).toContain("/api/media/file/x");
		await vi.waitFor(() => expect(root.querySelector(".studio-balance")?.textContent).toContain("945"));
		card.click();
		const dialog = root.querySelector("dialog") as HTMLDialogElement;
		expect(dialog.open).toBe(true);
		expect(dialog.querySelector("a[download]")?.getAttribute("href")).toContain("/api/media/file/x");
		expect(dialog.textContent).toContain("A kitten");
	});

	it("keeps the clip list across a reload and asks the server for each one", async () => {
		addToHistory({ id: "job-1", prompt: "Old clip", model: "H3 Max", credits: 110, createdAt: 1 });
		const mock = stubFetch(() => json({ status: "succeeded", videoUrl: "/api/media/file/job-1?exp=1900000000&sig=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" }));
		stop = renderStudio(root, state);
		await vi.waitFor(() => expect(String(mock.mock.calls[0]?.[0])).toContain("/api/media/jobs/job-1"));
		await vi.waitFor(() => expect(root.querySelector("button.studio-card.is-done")).not.toBeNull());
	});

	it("drops a clip the server no longer knows", async () => {
		addToHistory({ id: "gone", prompt: "Gone", model: "H3 Max", credits: 110, createdAt: 1 });
		stubFetch(() => json({}, 404));
		stop = renderStudio(root, state);
		await vi.waitFor(() => expect(readHistory()).toEqual([]));
		expect(root.querySelector(".studio-card")).toBeNull();
	});

	it("picks up the single job the first Studio page stored", async () => {
		localStorage.setItem("eleenai.studio.job", "job-legacy");
		const mock = stubFetch(() => json({ status: "running" }));
		stop = renderStudio(root, state);
		await vi.waitFor(() => expect(String(mock.mock.calls[0]?.[0])).toContain("/api/media/jobs/job-legacy"));
		expect(localStorage.getItem("eleenai.studio.job")).toBeNull();
	});

	it("never plays a clip from anywhere but our own media route", async () => {
		addToHistory({ id: "evil", prompt: "x", model: "m", credits: 1, createdAt: 1 });
		stubFetch(() => json({ status: "succeeded", videoUrl: "https://evil.example/clip.mp4" }));
		stop = renderStudio(root, state);
		await vi.waitFor(() => expect(root.querySelector(".studio-card.is-failed")).not.toBeNull());
		expect(root.querySelector("video")).toBeNull();
	});

	it("puts server text in as text, not markup", async () => {
		stubFetch(() => json({ error: "<img src=x onerror=alert(1)>" }, 500));
		stop = renderStudio(root, state);
		await submit();
		expect(root.querySelector("img")).toBeNull();
	});
});

describe("catalog and history", () => {
	it("adds camera words once, after the person's text", () => {
		expect(withCamera("  A cat  ", "static")).toBe("A cat");
		expect(withCamera("A cat!", "dolly")).toBe("A cat! Camera: slow dolly in.");
		expect(withCamera("", "dolly")).toBe("");
		expect(promptLimit()).toBeLessThan(PROMPT_MAX);
		expect(withCamera("a".repeat(promptLimit()), "fpv").length).toBeLessThanOrEqual(PROMPT_MAX);
	});

	it("marks the cheapest model Fast and the dearest Best", () => {
		expect(modelBadge(55, state.models)).toBe("fast");
		expect(modelBadge(110, state.models)).toBe("best");
		expect(modelBadge(55, [state.models[0]!])).toBeNull();
	});

	it("formats elapsed time", () => {
		expect(elapsed(65_000)).toBe("1:05");
	});

	it("keeps at most the limit, newest first, and ignores junk", () => {
		for (let i = 0; i < HISTORY_LIMIT + 5; i++) addToHistory({ id: `j${i}`, prompt: "p", model: "m", credits: 1, createdAt: i });
		const entries = readHistory();
		expect(entries).toHaveLength(HISTORY_LIMIT);
		expect(entries[0]!.id).toBe(`j${HISTORY_LIMIT + 4}`);
		localStorage.setItem("eleenai.studio.history", '[{"id":5},"x",null]');
		expect(readHistory()).toEqual([]);
	});

	it("accepts only same-origin media URLs", () => {
		const good = "/api/media/file/a?exp=1900000000&sig=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
		expect(safeClipUrl(good)).toBe(good);
		expect(safeClipUrl("/api/media/file/a?sig=b")).toBeNull();
		expect(safeClipUrl(good + "&x=<script>")).toBeNull();
		expect(safeClipUrl("https://evil.example/api/media/file/a")).toBeNull();
		expect(safeClipUrl("javascript:alert(1)")).toBeNull();
		expect(safeClipUrl("/elsewhere")).toBeNull();
		expect(safeClipUrl(null)).toBeNull();
	});
});
