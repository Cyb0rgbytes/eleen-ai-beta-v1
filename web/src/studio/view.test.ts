import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadStudio } from "./access";
import { renderStudio } from "./view";
import { HISTORY_LIMIT, addToHistory, readHistory } from "./history";
import { modelBadge, promptLimit, withCamera, PROMPT_MAX, elapsed } from "./catalog";
import { safeClipUrl } from "./creation";
import { readProposal } from "./chat";

const SIG = "a".repeat(64);
const fileUrl = (id: string) => `/api/media/file/${id}?exp=1900000000&sig=${SIG}`;

const state = {
	balance: 1000,
	models: [
		{ id: "h3-max-turbo", label: "H3 Max Turbo", credits: 55, kind: "video" as const },
		{ id: "h3-max", label: "H3 Max", credits: 110, kind: "video" as const },
		{ id: "flux-schnell", label: "Flux Schnell", credits: 0, kind: "image" as const },
		{ id: "nano-banana-2", label: "Nano Banana 2", credits: 19, kind: "image" as const, aspects: ["1:1", "16:9", "9:16"] },
		{ id: "nano-banana-pro", label: "Nano Banana Pro", credits: 35, kind: "image" as const, aspects: ["1:1", "16:9", "9:16"] },
		{ id: "aura-voice", label: "Aura voice", credits: 0, kind: "audio" as const, voices: [{ id: "asteria", label: "Asteria" }, { id: "orion", label: "Orion" }], maxChars: 1500 },
		{ id: "eleven-voiceover", label: "ElevenLabs Voiceover", credits: 19, kind: "audio" as const, voices: [{ id: "v1", label: "Sarah" }], maxChars: 1000 },
		{ id: "eleven-music", label: "ElevenLabs Music", credits: 18, kind: "audio" as const, maxChars: 1000 },
	],
};

const videoModels = state.models.filter((m) => m.kind === "video");
/** The list of creations, which every render asks for. */
const isList = (url: string) => /\/api\/media\/jobs$/.test(url.split("?")[0]!);

function json(body: unknown, status = 200) {
	return new Response(JSON.stringify(body), { status });
}

/** By default the list can't be read, so the page falls back to local history. */
function stubFetch(handler: (url: string, init?: RequestInit) => Response, list: () => Response = () => json({}, 500)) {
	const mock = vi.fn(async (url: URL | string, init?: RequestInit) => (isList(String(url)) ? list() : handler(String(url), init)));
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
	await vi.waitFor(() => expect(status()).not.toMatch(/^Starting your/));
}

const card = (id = "") => root.querySelector<HTMLButtonElement>(id ? `.strip-item[data-id="${id}"]` : ".strip-item[data-id]");
const cards = () => [...root.querySelectorAll<HTMLButtonElement>(".strip-item[data-id]")];
const stage = () => root.querySelector(".studio-stage") as HTMLElement;
const stageButton = (name: string) => [...stage().querySelectorAll("button")].find((b) => b.textContent === name) as HTMLButtonElement;
const tab = (name: string) => root.querySelector(`#studio-tab-${name}`) as HTMLButtonElement;
const posts = (mock: ReturnType<typeof stubFetch>) => mock.mock.calls.filter(([, init]) => init?.method === "POST");

describe("loadStudio", () => {
	it("treats a 404 and a signed-out answer as not invited", async () => {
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
	it("opens on Video, with the first model chosen and the camera on the stage", () => {
		stubFetch(() => json({}));
		stop = renderStudio(root, state);
		expect(tab("video").getAttribute("aria-selected")).toBe("true");
		expect((root.querySelector('input[name="model"]:checked') as HTMLInputElement).value).toBe("h3-max-turbo");
		expect(stage().textContent).toContain("Camera sample");
		const orbit = root.querySelector('input[name="camera"][value="orbit"]') as HTMLInputElement;
		orbit.checked = true;
		orbit.dispatchEvent(new Event("change", { bubbles: true }));
		expect(stage().querySelector(".stage-sample")?.getAttribute("aria-label")).toContain("Orbit");
		expect(root.querySelector(".camera-added bdi")?.textContent).toBe("Camera: smooth orbit around the subject.");
	});

	it("offers images: Flux is free and chosen, with shapes only for Nano Banana", () => {
		stubFetch(() => json({}));
		stop = renderStudio(root, state);
		tab("image").click();
		expect(tab("image").getAttribute("aria-selected")).toBe("true");
		const models = [...root.querySelectorAll<HTMLLabelElement>(".studio-model")];
		expect(models.map((m) => m.querySelector(".studio-model-price")?.textContent)).toEqual(["Free", "19 credits", "35 credits"]);
		expect(models[0]!.querySelector("input")!.checked).toBe(true);
		const shapes = root.querySelector(".is-aspects") as HTMLElement;
		expect(shapes.hidden).toBe(true);
		expect((root.querySelector(".is-camera") as HTMLElement).hidden).toBe(true);
		models[1]!.querySelector("input")!.checked = true;
		models[1]!.querySelector("input")!.dispatchEvent(new Event("change", { bubbles: true }));
		expect(shapes.hidden).toBe(false);
		expect([...shapes.querySelectorAll("input")].map((i) => i.value)).toEqual(["1:1", "16:9", "9:16"]);
		expect(root.querySelector(".studio-generate-cost")?.textContent).toBe("19 credits");
	});

	it("sends the chosen shape with a Nano Banana image, and polls it quickly", async () => {
		const mock = stubFetch((url) => {
			if (url.includes("/api/media/jobs/")) return json({ id: "x", kind: "image", status: "succeeded", mediaUrl: fileUrl("x"), prompt: "A fox", label: "Nano Banana 2", credits: 19, createdAt: 1 });
			if (url.includes("/api/media/studio")) return json(state);
			return json({ id: "x", kind: "image", status: "running", mediaUrl: null }, 202);
		});
		stop = renderStudio(root, state);
		tab("image").click();
		(root.querySelector('input[name="model"][value="nano-banana-2"]') as HTMLInputElement).checked = true;
		root.querySelector(".is-models")!.dispatchEvent(new Event("change"));
		(root.querySelector('input[name="aspect"][value="9:16"]') as HTMLInputElement).checked = true;
		await submit("A fox");
		const [url, init] = posts(mock)[0]!;
		expect(String(url)).toContain("/api/media/generate");
		expect(JSON.parse(init?.body as string)).toMatchObject({ prompt: "A fox", model: "nano-banana-2", quotedCredits: 19, options: { aspect: "9:16" } });
		expect(status()).toContain("Making your image");
		await vi.advanceTimersByTimeAsync(3000);
		await vi.waitFor(() => expect(card()?.querySelector("img")).not.toBeNull());
		expect(card()!.querySelector("video")).toBeNull();
		expect(stage().querySelector(".stage-media img")?.getAttribute("src")).toBe(fileUrl("x"));
		expect(stage().querySelector("a[download]")?.textContent).toContain("Download image");
	});

	it("shows a free Flux image as soon as the server answers, sending no shape", async () => {
		const mock = stubFetch(() => json({ id: "x", kind: "image", status: "succeeded", mediaUrl: fileUrl("x") }));
		stop = renderStudio(root, state);
		tab("image").click();
		await submit("A lighthouse");
		const body = JSON.parse(posts(mock)[0]![1]?.body as string);
		expect(body).toMatchObject({ model: "flux-schnell", quotedCredits: 0 });
		expect(body.options).toBeUndefined();
		expect(status()).toBe("Your image is ready.");
		expect(card()?.querySelector("img")?.getAttribute("src")).toBe(fileUrl("x"));
		expect(root.querySelector(".studio-balance")?.textContent).toContain("1,000");
	});

	it("lists creations from the server, images and clips, and polls the running ones", async () => {
		const mock = stubFetch(
			() => json({ id: "r", kind: "video", status: "running", mediaUrl: null }),
			() =>
				json({
					jobs: [
						{ id: "r", kind: "video", status: "running", mediaUrl: null, prompt: "Running", label: "H3 Max", credits: 110, createdAt: 3 },
						{ id: "i", kind: "image", status: "succeeded", mediaUrl: fileUrl("i"), prompt: "Picture", label: "Flux Schnell", credits: 0, createdAt: 2 },
						{ id: "v", kind: "video", status: "succeeded", mediaUrl: fileUrl("v"), prompt: "Clip", label: "H3 Max", credits: 110, createdAt: 1 },
					],
					next: null,
				}),
		);
		addToHistory({ id: "stale", prompt: "Only here", model: "m", credits: 1, createdAt: 1 });
		stop = renderStudio(root, state);
		await vi.waitFor(() => expect(cards()).toHaveLength(3));
		expect(root.textContent).not.toContain("Only here");
		expect(card("i")!.querySelector("img")).not.toBeNull();
		expect(card("v")!.querySelector("video")).not.toBeNull();
		await vi.advanceTimersByTimeAsync(8000);
		expect(mock.mock.calls.some(([url]) => String(url).includes("/api/media/jobs/r"))).toBe(true);
	});

	it("offers voices for reading models, with each model's own prompt limit", () => {
		stubFetch(() => json({}));
		stop = renderStudio(root, state);
		tab("audio").click();
		const names = [...root.querySelectorAll(".studio-model-name")].map((n) => n.firstChild?.textContent);
		expect(names).toEqual(["Aura voice", "ElevenLabs Voiceover", "ElevenLabs Music"]);
		expect(root.querySelector(".studio-label")?.textContent).toBe("Text to read aloud");
		expect((root.querySelector("textarea") as HTMLTextAreaElement).maxLength).toBe(1500);
		const voices = root.querySelector(".is-voices") as HTMLElement;
		expect([...voices.querySelectorAll("input")].map((i) => i.value)).toEqual(["asteria", "orion"]);
		const pick = (id: string) => {
			const input = root.querySelector(`input[name="model"][value="${id}"]`) as HTMLInputElement;
			input.checked = true;
			input.dispatchEvent(new Event("change", { bubbles: true }));
		};
		pick("eleven-music");
		expect(voices.hidden).toBe(true);
		expect(root.querySelector(".studio-label")?.textContent).toBe("Describe the sound");
		expect((root.querySelector("textarea") as HTMLTextAreaElement).maxLength).toBe(1000);
	});

	it("sends the chosen voice and shows the audio, with a player on the stage", async () => {
		const mock = stubFetch(() => json({ id: "x", kind: "audio", status: "succeeded", mediaUrl: fileUrl("x"), prompt: "Hello there", label: "Aura voice", credits: 0, createdAt: 1 }));
		stop = renderStudio(root, state);
		tab("audio").click();
		(root.querySelector('input[name="voice"][value="orion"]') as HTMLInputElement).checked = true;
		await submit("Hello there");
		expect(JSON.parse(posts(mock)[0]![1]?.body as string)).toMatchObject({ model: "aura-voice", quotedCredits: 0, options: { voice: "orion" } });
		expect(status()).toBe("Your audio is ready.");
		expect(card()!.textContent).toContain("Hello there");
		expect(stage().querySelector("audio")?.getAttribute("src")).toBe(fileUrl("x"));
		expect(stage().querySelector("a[download]")?.textContent).toContain("Download MP3");
	});

	it("shows the balance and each video model's price, with the cheapest chosen", () => {
		stubFetch(() => json({}));
		stop = renderStudio(root, state);
		tab("video").click();
		expect(root.querySelector(".studio-balance")?.textContent).toContain("1,000");
		const models = [...root.querySelectorAll<HTMLLabelElement>(".studio-model")];
		expect(models.map((m) => m.querySelector(".studio-model-price")?.textContent)).toEqual(["55 credits", "110 credits"]);
		expect(models[0]!.querySelector("input")!.checked).toBe(true);
		expect(root.querySelector(".studio-generate-cost")?.textContent).toBe("55 credits");
	});

	it("switches tabs: the camera is only for video, and prompt ideas aren't for audio", () => {
		stubFetch(() => json({}));
		stop = renderStudio(root, state);
		tab("video").click();
		expect(tab("video").getAttribute("aria-selected")).toBe("true");
		expect((root.querySelector(".is-camera") as HTMLElement).hidden).toBe(false);
		expect((root.querySelector(".is-aspects") as HTMLElement).hidden).toBe(true);
		expect(root.querySelector(".studio-label")?.textContent).toBe("Describe your shot");
		tab("audio").click();
		expect((root.querySelector(".studio-chips") as HTMLElement).hidden).toBe(true);
		expect((root.querySelector(".is-camera") as HTMLElement).hidden).toBe(true);
		tab("image").click();
		expect((root.querySelector(".studio-chips") as HTMLElement).hidden).toBe(false);
		expect((root.querySelector(".studio-fields") as HTMLElement).hidden).toBe(false);
		expect(root.querySelector(".studio-label")?.textContent).toBe("Describe your image");
	});

	it("sends the price it showed, a job id, and the camera move in the prompt", async () => {
		const mock = stubFetch(() => json({ id: "x", status: "running" }, 202));
		stop = renderStudio(root, state);
		tab("video").click();
		(root.querySelector('input[name="model"][value="h3-max"]') as HTMLInputElement).checked = true;
		(root.querySelector('input[name="camera"][value="orbit"]') as HTMLInputElement).checked = true;
		await submit("A kitten");
		const [url, init] = posts(mock)[0]!;
		expect(String(url)).toContain("/api/media/generate");
		const body = JSON.parse(init?.body as string);
		expect(body).toMatchObject({ model: "h3-max", quotedCredits: 110 });
		expect(body.prompt).toBe("A kitten. Camera: smooth orbit around the subject.");
		expect(body.id).toMatch(/^[0-9a-f-]{36}$/);
	});

	it("puts a running creation on the stage and in the strip, holds the credits, and refuses a second click", async () => {
		const mock = stubFetch(() => json({ id: "x", status: "running" }, 202));
		stop = renderStudio(root, state);
		tab("video").click();
		await submit();
		expect(card()?.textContent).toContain("A kitten");
		expect(stage().querySelector('[role="progressbar"]')).not.toBeNull();
		expect(stage().textContent).toContain("A kitten");
		expect(root.querySelector(".studio-balance")?.textContent).toContain("945");
		expect(generateButton().disabled).toBe(true);
		root.querySelector("form")?.dispatchEvent(new Event("submit", { cancelable: true }));
		expect(posts(mock)).toHaveLength(1);
	});

	it("shows the server's reason when a job can't start, and allows another try", async () => {
		stubFetch(() => json({ error: "Not enough credits." }, 402));
		stop = renderStudio(root, state);
		tab("video").click();
		await submit();
		expect(status()).toContain("Not enough credits.");
		expect(generateButton().disabled).toBe(false);
		expect(card()).toBeNull();
	});

	it("turns it into a playable clip when the job finishes, if it is still being watched", async () => {
		stubFetch((url) => {
			if (url.includes("/api/media/jobs/")) return json({ id: "x", kind: "video", status: "succeeded", mediaUrl: fileUrl("x"), prompt: "A kitten", label: "H3 Max Turbo", credits: 55, createdAt: 1 });
			if (url.includes("/api/media/studio")) return json({ ...state, balance: 945 });
			return json({ id: "x", status: "running" }, 202);
		});
		stop = renderStudio(root, state);
		tab("video").click();
		await submit();
		await vi.advanceTimersByTimeAsync(8000);
		await vi.waitFor(() => expect(card()?.querySelector("video")).toBeTruthy());
		expect(card()!.querySelector("video")?.getAttribute("src")).toContain("/api/media/file/x");
		await vi.waitFor(() => expect(root.querySelector(".studio-balance")?.textContent).toContain("945"));
		expect(stage().querySelector("video")?.getAttribute("src")).toContain("/api/media/file/x");
		expect(stage().querySelector("a[download]")?.getAttribute("href")).toContain("/api/media/file/x");
		expect(stage().textContent).toContain("A kitten");
	});

	it.each(["succeeded", "failed"])("confirms deletion of a %s job and keeps its history until success", async (status) => {
		const entry = { id: "x", kind: "image" as const, prompt: "A kitten", model: "Flux", credits: 0, createdAt: 1 };
		addToHistory(entry);
		const mock = stubFetch(
			() => json({}, 503),
			() => json({ jobs: [{ ...entry, status, label: entry.model, mediaUrl: status === "failed" ? null : fileUrl("x") }] }),
		);
		stop = renderStudio(root, state);
		await vi.waitFor(() => expect(card()?.classList.contains("is-running")).toBe(false));
		card()!.click();
		stageButton("Delete").click();
		expect(document.activeElement).toBe(stageButton("Cancel"));
		stageButton("Cancel").click();
		expect(document.activeElement).toBe(stageButton("Delete"));
		expect(mock).toHaveBeenCalledTimes(1);
		stageButton("Delete").click();
		stageButton("Delete").click();
		await vi.waitFor(() => expect(stage().querySelector('[role="alert"]')?.textContent).toContain("Try again"));
		expect(card()).not.toBeNull();
		expect(readHistory()).toEqual([entry]);
		mock.mockResolvedValueOnce(new Response(null, { status: 204 }));
		stageButton("Delete").click();
		await vi.waitFor(() => expect(card()).toBeNull());
		expect(mock).toHaveBeenLastCalledWith(expect.objectContaining({ pathname: "/api/media/jobs/x" }), expect.objectContaining({ method: "DELETE" }));
		expect(readHistory()).toEqual([]);
		expect(stage().textContent).toContain("Camera sample");
		expect(document.activeElement).toBe(root.querySelector("#studio-creations-title"));
	});

	it("falls back to this browser's list when the server's can't be read", async () => {
		addToHistory({ id: "job-1", prompt: "Old clip", model: "H3 Max", credits: 110, createdAt: 1 });
		const mock = stubFetch(() => json({ id: "job-1", kind: "video", status: "succeeded", mediaUrl: fileUrl("job-1"), prompt: "Old clip", label: "H3 Max", credits: 110, createdAt: 1 }));
		stop = renderStudio(root, state);
		await vi.waitFor(() => expect(mock.mock.calls.some(([url]) => String(url).includes("/api/media/jobs/job-1"))).toBe(true));
		await vi.waitFor(() => expect(card("job-1")?.querySelector("video")).toBeTruthy());
	});

	it("drops a clip the server no longer knows", async () => {
		addToHistory({ id: "gone", prompt: "Gone", model: "H3 Max", credits: 110, createdAt: 1 });
		stubFetch(() => json({}, 404));
		stop = renderStudio(root, state);
		await vi.waitFor(() => expect(readHistory()).toEqual([]));
		await vi.waitFor(() => expect(card()).toBeNull());
	});

	it("picks up the single job the first Studio page stored", async () => {
		localStorage.setItem("eleenai.studio.job", "job-legacy");
		const mock = stubFetch(() => json({ status: "running" }));
		stop = renderStudio(root, state);
		await vi.waitFor(() => expect(mock.mock.calls.some(([url]) => String(url).includes("/api/media/jobs/job-legacy"))).toBe(true));
		expect(localStorage.getItem("eleenai.studio.job")).toBeNull();
	});

	it("never plays a clip from anywhere but our own media route", async () => {
		addToHistory({ id: "evil", prompt: "x", model: "m", credits: 1, createdAt: 1 });
		stubFetch(() => json({ id: "evil", kind: "video", status: "succeeded", mediaUrl: "https://evil.example/clip.mp4", prompt: "x", label: "m", credits: 1, createdAt: 1 }));
		stop = renderStudio(root, state);
		await vi.waitFor(() => expect(card("evil")?.textContent).toContain("Not made"));
		card("evil")!.click();
		expect(root.querySelector("video")).toBeNull();
		expect(root.innerHTML).not.toContain("evil.example");
	});

	it("puts server text in as text, not markup", async () => {
		stubFetch(() => json({ error: "<img src=x onerror=alert(1)>" }, 500));
		stop = renderStudio(root, state);
		await submit();
		expect(root.querySelector('img[src="x"]')).toBeNull();
		expect(status()).toContain("<img");
	});
});

/** A finished job as the server lists it. */
const listed = (id: string, createdAt: number, patch = {}) => ({ id, kind: "image", status: "succeeded", mediaUrl: fileUrl(id), prompt: `Picture ${id}`, label: "Flux Schnell", credits: 0, createdAt, ...patch });

describe("the stage and the strip together", () => {
	it("leaves the stage alone when something else was opened, and says the new one is ready", async () => {
		let id = "";
		stubFetch(
			(url, init) => {
				if (url.includes("/api/media/jobs/")) return json({ ...listed(id, 9), kind: "video", prompt: "A kitten", label: "H3 Max Turbo", credits: 55 });
				if (url.includes("/api/media/studio")) return json(state);
				id = JSON.parse(init?.body as string).id;
				return json({ id, status: "running" }, 202);
			},
			() => json({ jobs: [listed("old", 1)], next: null }),
		);
		stop = renderStudio(root, state);
		await vi.waitFor(() => expect(card("old")).not.toBeNull());
		await submit();
		card("old")!.click();
		await vi.advanceTimersByTimeAsync(8000);
		await vi.waitFor(() => expect(card(id)?.querySelector("video")).toBeTruthy());
		expect(stage().textContent).toContain("Picture old");
		expect(card("old")!.getAttribute("aria-current")).toBe("true");
		expect(status()).toBe("Your video is ready.");
	});

	it("keeps an open creation through changes of tab and camera move, until it is closed", async () => {
		stubFetch(() => json({}), () => json({ jobs: [listed("old", 1)], next: null }));
		stop = renderStudio(root, state);
		await vi.waitFor(() => expect(card("old")).not.toBeNull());
		card("old")!.click();
		tab("audio").click();
		tab("video").click();
		root.querySelector<HTMLInputElement>('input[name="camera"][value="fpv"]')!.click();
		expect(stage().textContent).toContain("Picture old");
		stageButton("Close").click();
		expect(stage().textContent).toContain("Camera sample");
		expect(stage().querySelector(".stage-sample")?.getAttribute("aria-label")).toContain("FPV");
		expect(document.activeElement).toBe(card("old"));
	});

	it("loads older ones from the server's cursor, without repeats, until there are none", async () => {
		const asked: string[] = [];
		vi.stubGlobal("fetch", vi.fn(async (url: URL | string) => {
			asked.push(String(url));
			return String(url).includes("before=") ? json({ jobs: [listed("b", 20), listed("c", 10)], next: null }) : json({ jobs: [listed("a", 30), listed("b", 20)], next: 20 });
		}));
		stop = renderStudio(root, state);
		const older = () => root.querySelector(".strip-older") as HTMLButtonElement;
		await vi.waitFor(() => expect(older().hidden).toBe(false));
		older().click();
		await vi.waitFor(() => expect(cards().map((c) => c.dataset.id)).toEqual(["a", "b", "c"]));
		expect(asked.at(-1)).toMatch(/\/api\/media\/jobs\?before=20$/);
		expect(older().hidden).toBe(true);
	});

	it("shows examples only when the server says there are no creations", async () => {
		stubFetch(() => json({}), () => json({ jobs: [], next: null }));
		stop = renderStudio(root, state);
		await vi.waitFor(() => expect(root.querySelectorAll(".is-example")).toHaveLength(5));
		root.querySelector<HTMLButtonElement>(".is-example")!.click();
		expect(root.querySelector("textarea")!.value).toContain("horse");
		stop();
		const failed = stubFetch(() => json({}));
		stop = renderStudio(root, state);
		await vi.waitFor(() => expect(failed).toHaveBeenCalled());
		await vi.advanceTimersByTimeAsync(0);
		expect(root.querySelector(".is-example")).toBeNull();
	});

	it("brings a creation opened from this browser's list up to date when the server's arrives", async () => {
		addToHistory({ id: "a", prompt: "Mine", model: "m", credits: 1, createdAt: 1 });
		addToHistory({ id: "gone", prompt: "Gone", model: "m", credits: 1, createdAt: 2 });
		for (const id of ["a", "gone"]) {
			stubFetch(() => json({}), () => json({ jobs: [listed("a", 1)], next: null }));
			stop = renderStudio(root, state);
			card(id)!.click();
			expect(stage().querySelector('[role="progressbar"]')).not.toBeNull();
			await vi.waitFor(() => expect(card("gone")).toBeNull());
			expect(stage().textContent).toContain(id === "a" ? "Picture a" : "Camera sample");
			stop();
		}
	});

	/** A server that answers a start only when told to. */
	function slowStart(list = () => json({ jobs: [listed("old", 1)], next: null })) {
		let answer = (_: Response) => {};
		const mock = vi.fn((url: URL | string, init?: RequestInit) => {
			if (init?.method === "POST") return new Promise<Response>((resolve) => (answer = resolve));
			return Promise.resolve(isList(String(url)) ? list() : json({ status: "running" }));
		});
		vi.stubGlobal("fetch", mock);
		return { posts: () => mock.mock.calls.filter(([, init]) => init?.method === "POST"), answer: (response: Response) => answer(response) };
	}
	const press = (text: string) => {
		const field = root.querySelector("textarea") as HTMLTextAreaElement;
		field.value = text;
		field.dispatchEvent(new Event("input"));
		root.querySelector("form")!.dispatchEvent(new Event("submit", { cancelable: true }));
	};

	it("never starts a second paid job while the first is being sent", async () => {
		const server = slowStart();
		stop = renderStudio(root, state);
		press("A kitten");
		press("A kitten!");
		await vi.waitFor(() => expect(server.posts().length).toBeGreaterThan(0));
		tab("image").click();
		press("A fox");
		expect(generateButton().disabled).toBe(true);
		await vi.advanceTimersByTimeAsync(0);
		expect(server.posts()).toHaveLength(1);
		server.answer(json({ error: "No." }, 402));
		await vi.waitFor(() => expect(status()).toContain("No."));
		expect(generateButton().disabled).toBe(false);
		expect(stage().querySelector('[role="progressbar"]')).toBeNull();
	});

	it("shows a job on the stage as soon as it is sent, and leaves it if something else is opened", async () => {
		const server = slowStart();
		stop = renderStudio(root, state);
		await vi.waitFor(() => expect(card("old")).not.toBeNull());
		press("A kitten");
		expect(stage().querySelector('[role="progressbar"]')).not.toBeNull();
		expect(stage().textContent).toContain("A kitten");
		card("old")!.click();
		await vi.waitFor(() => expect(server.posts()).toHaveLength(1));
		server.answer(json({ kind: "video", status: "succeeded", mediaUrl: fileUrl("x") }));
		await vi.waitFor(() => expect(status()).toBe("Your video is ready."));
		expect(stage().textContent).toContain("Picture old");
		expect(cards()).toHaveLength(2);
	});

	it("keeps a job that is being sent when the server's list arrives without it", async () => {
		const server = slowStart();
		stop = renderStudio(root, state);
		press("A kitten");
		await vi.waitFor(() => expect(card("old")).not.toBeNull());
		expect(cards()).toHaveLength(2);
		expect(stage().textContent).toContain("A kitten");
		server.answer(json({ status: "running" }, 202));
		await vi.waitFor(() => expect(status()).toContain("Making your video"));
	});

	it("keeps a job that is being sent when the list fails and the server doesn't know it yet", async () => {
		let sent = 0;
		vi.stubGlobal(
			"fetch",
			vi.fn((url: URL | string, init?: RequestInit) => {
				if (init?.method !== "POST") return Promise.resolve(json({}, isList(String(url)) ? 500 : 404));
				sent++;
				return new Promise<Response>(() => {});
			}),
		);
		stop = renderStudio(root, state);
		press("A kitten");
		for (let i = 0; i < 20; i++) await vi.advanceTimersByTimeAsync(0);
		expect(cards()).toHaveLength(1);
		press("A kitten");
		await vi.advanceTimersByTimeAsync(0);
		expect(sent).toBe(1);
	});

	it("survives being kept for the Back button", async () => {
		stubFetch(() => json({}), () => json({ jobs: [listed("old", 1)], next: null }));
		stop = renderStudio(root, state);
		await vi.waitFor(() => expect(card("old")).not.toBeNull());
		card("old")!.click();
		window.dispatchEvent(Object.assign(new Event("pagehide"), { persisted: true }));
		expect(stage().querySelector(".stage-media img")).not.toBeNull();
		window.dispatchEvent(Object.assign(new Event("pagehide"), { persisted: false }));
		expect(stage().querySelector(".stage-media img")).toBeNull();
	});

	it("asks for a new address when a creation's has run out", async () => {
		const fresh = `/api/media/file/old?exp=1999999999&sig=${SIG}`;
		const mock = stubFetch(() => json(listed("old", 1, { mediaUrl: fresh })), () => json({ jobs: [listed("old", 1)], next: null }));
		stop = renderStudio(root, state);
		await vi.waitFor(() => expect(card("old")).not.toBeNull());
		card("old")!.click();
		stage().querySelector(".stage-media img")!.dispatchEvent(new Event("error"));
		await vi.waitFor(() => expect(stage().querySelector(".stage-media img")?.getAttribute("src")).toBe(fresh));
		expect(stage().querySelector("a[download]")?.getAttribute("href")).toBe(fresh);
		expect(mock.mock.calls.filter(([url]) => String(url).endsWith("/api/media/jobs/old"))).toHaveLength(1);
	});

	it("goes back to Static with a clip that had no camera words, but lets an example keep the move", async () => {
		const pick = () => root.querySelector<HTMLInputElement>('input[name="camera"][value="orbit"]')!.click();
		const move = () => root.querySelector<HTMLInputElement>('input[name="camera"]:checked')!.value;
		stubFetch(() => json({}), () => json({ jobs: [listed("v", 1, { kind: "video", prompt: "A kitten" })], next: null }));
		stop = renderStudio(root, state);
		await vi.waitFor(() => expect(card("v")).not.toBeNull());
		pick();
		card("v")!.click();
		stageButton("Use prompt again").click();
		expect(move()).toBe("static");
		stop();
		stubFetch(() => json({}), () => json({ jobs: [], next: null }));
		stop = renderStudio(root, state);
		await vi.waitFor(() => expect(root.querySelector(".is-example")).not.toBeNull());
		pick();
		root.querySelector<HTMLButtonElement>(".is-example")!.click();
		expect(move()).toBe("orbit");
	});

	it("does nothing with an answer that comes after the studio has closed", async () => {
		const server = slowStart();
		stop = renderStudio(root, state);
		press("A kitten");
		await vi.waitFor(() => expect(server.posts()).toHaveLength(1));
		stop();
		const before = vi.getTimerCount();
		server.answer(json({ status: "succeeded", mediaUrl: fileUrl("x") }));
		await vi.advanceTimersByTimeAsync(0);
		expect(vi.getTimerCount()).toBe(before);
		// It may have closed because the person signed out: keep no prompt.
		expect(readHistory()).toHaveLength(0);
		expect(stage().querySelector("video")).toBeNull();
	});

	it("empties the stage when the server no longer knows what is on it", async () => {
		stubFetch((url) => (url.includes("/api/media/jobs/") ? json({}, 404) : json({ id: "x", status: "running" }, 202)));
		stop = renderStudio(root, state);
		await submit();
		await vi.advanceTimersByTimeAsync(8000);
		await vi.waitFor(() => expect(stage().textContent).toContain("Camera sample"));
		expect(card()).toBeNull();
	});

	it("uses a clip's prompt again without adding its camera words twice", async () => {
		stubFetch(() => json({}), () => json({ jobs: [listed("v", 1, { kind: "video", prompt: "A kitten. Camera: crane shot rising upward." })], next: null }));
		stop = renderStudio(root, state);
		await vi.waitFor(() => expect(card("v")).not.toBeNull());
		tab("image").click();
		card("v")!.click();
		stageButton("Use prompt again").click();
		expect(tab("video").getAttribute("aria-selected")).toBe("true");
		expect(root.querySelector("textarea")!.value).toBe("A kitten.");
		expect(root.querySelector<HTMLInputElement>('input[name="camera"]:checked')!.value).toBe("crane");
		expect(root.querySelector(".camera-added")?.textContent).toContain("crane shot");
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

	it("marks a free model Free, the cheapest paid one Fast and the dearest Best", () => {
		expect(modelBadge(55, videoModels)).toBe("fast");
		expect(modelBadge(110, videoModels)).toBe("best");
		expect(modelBadge(55, [videoModels[0]!])).toBeNull();
		const images = state.models.filter((m) => m.kind === "image");
		expect(images.map((m) => modelBadge(m.credits, images))).toEqual(["free", "fast", "best"]);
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

/** A v2 chat stream that says `text`, as the server frames it. */
function sse(text: string) {
	const frames = [
		`event: meta\ndata: ${JSON.stringify({ protocol: 2, model: "@cf/x", tier: "fast" })}\n\n`,
		`event: token\ndata: ${JSON.stringify({ text })}\n\n`,
		"event: done\ndata: {}\n\n",
	];
	return new Response(frames.join(""), { headers: { "content-type": "text/event-stream" } });
}

const PROPOSAL = 'Kling 4 suits this, for 210 credits.\n```studio\n{"model":"nano-banana-2","prompt":"A red fox in snow","aspect":"9:16"}\n```';

describe("the chat", () => {
	async function talk(mock: ReturnType<typeof stubFetch>, text = "A fox") {
		tab("chat").click();
		const input = root.querySelector(".studio-chat-input") as HTMLTextAreaElement;
		input.value = text;
		root.querySelector(".studio-chat-form")!.dispatchEvent(new Event("submit", { cancelable: true }));
		await vi.waitFor(() => expect(mock.mock.calls.some(([url]) => String(url).includes("/api/chat"))).toBe(true));
		await vi.waitFor(() => expect(root.querySelector(".studio-chat-msg.is-typing")).toBeNull());
	}

	it("sends the conversation with the Studio flag and shows a proposal card with the server's price", async () => {
		const mock = stubFetch((url) => (url.includes("/api/chat") ? sse(PROPOSAL) : json({})));
		stop = renderStudio(root, state);
		await talk(mock);
		const [, init] = mock.mock.calls.find(([url]) => String(url).includes("/api/chat"))!;
		expect(JSON.parse(init?.body as string)).toMatchObject({ studio: true, messages: [{ role: "user", content: "A fox" }] });
		const reply = root.querySelector(".studio-chat-msg.is-assistant") as HTMLElement;
		expect(reply.querySelector(".studio-chat-text")?.textContent).toBe("Kling 4 suits this, for 210 credits.");
		expect(reply.textContent).not.toContain("```");
		const card = reply.querySelector(".studio-proposal") as HTMLElement;
		expect(card.textContent).toContain("Nano Banana 2");
		// The price comes from the server's list, not from the reply's words.
		expect(card.querySelector(".studio-proposal-price")?.textContent).toBe("19 credits");
		expect(card.textContent).toContain("9:16");
		expect(posts(mock).filter(([url]) => String(url).includes("/api/media/generate"))).toHaveLength(0);
	});

	it("starts the creation only when Generate is pressed, at the listed price", async () => {
		const mock = stubFetch((url) => {
			if (url.includes("/api/chat")) return sse(PROPOSAL);
			if (url.includes("/api/media/generate")) return json({ id: "x", kind: "image", status: "running", mediaUrl: null }, 202);
			return json({});
		});
		stop = renderStudio(root, state);
		await talk(mock);
		(root.querySelector(".studio-proposal .studio-primary") as HTMLButtonElement).click();
		await vi.waitFor(() => expect(root.querySelector(".studio-proposal-note")?.textContent).toContain("Started"));
		const [, init] = mock.mock.calls.find(([url]) => String(url).includes("/api/media/generate"))!;
		expect(JSON.parse(init?.body as string)).toMatchObject({ model: "nano-banana-2", quotedCredits: 19, prompt: "A red fox in snow", options: { aspect: "9:16" } });
		expect(card("x") ?? card()).not.toBeNull();
		expect(stage().querySelector('[role="progressbar"]')).not.toBeNull();
	});

	it("opens a proposal in the panel to change it first", async () => {
		const mock = stubFetch((url) => (url.includes("/api/chat") ? sse(PROPOSAL) : json({})));
		stop = renderStudio(root, state);
		await talk(mock);
		(root.querySelector(".studio-proposal .studio-secondary") as HTMLButtonElement).click();
		expect(tab("image").getAttribute("aria-selected")).toBe("true");
		expect((root.querySelector('input[name="model"][value="nano-banana-2"]') as HTMLInputElement).checked).toBe(true);
		expect((root.querySelector('input[name="aspect"][value="9:16"]') as HTMLInputElement).checked).toBe(true);
		expect((root.querySelector("#studio-prompt") as HTMLTextAreaElement).value).toBe("A red fox in snow");
	});

	it("shows replies as text, never markup", async () => {
		const mock = stubFetch((url) => (url.includes("/api/chat") ? sse("<img src=x onerror=alert(1)>") : json({})));
		stop = renderStudio(root, state);
		await talk(mock);
		expect(root.querySelector(".studio-chat img")).toBeNull();
		expect(root.querySelector(".studio-chat-msg.is-assistant")?.textContent).toContain("<img");
	});

	it("keeps a proposal only for a listed model, and only the options that model allows", () => {
		const models = state.models;
		expect(readProposal("Just chatting.", models)).toEqual({ text: "Just chatting.", proposal: null });
		expect(readProposal('Hi\n```studio\n{"model":"made-up","prompt":"x"}\n```', models).proposal).toBeNull();
		expect(readProposal("Hi\n```studio\nnot json\n```", models)).toEqual({ text: "Hi", proposal: null });
		const odd = readProposal('```studio\n{"model":"nano-banana-pro","prompt":"x","aspect":"21:9","voice":"zz"}\n```', models).proposal!;
		expect(odd.aspect).toBe("1:1");
		expect(odd.voice).toBeUndefined();
		const voiced = readProposal('```studio\n{"model":"aura-voice","prompt":"Hello","voice":"orion"}\n```', models).proposal!;
		expect(voiced.voice).toBe("orion");
	});
});
