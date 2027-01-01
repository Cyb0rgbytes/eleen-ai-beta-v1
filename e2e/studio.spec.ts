import { expect, test, type Page } from "@playwright/test";

test.use({ serviceWorkers: "block", reducedMotion: "reduce" });

const models = [
	{ id: "flux-schnell", label: "Flux Schnell", kind: "image", credits: 0 },
	{ id: "h3-max-turbo", label: "H3 Max Turbo", kind: "video", credits: 55 },
	{ id: "aura-voice", label: "Aura voice", kind: "audio", credits: 0, voices: [{ id: "asteria", label: "Asteria" }] },
];

async function studio(page: Page, outcome: "succeeded" | "failed" | "teaser" = "succeeded", list: (before: number | null) => object = () => ({ jobs: [], next: null })) {
	const starts: { id: string; model: string; prompt: string; quotedCredits: number }[] = [];
	const deletes: string[] = [];
	// Only static assets from the page's own origin can pass through.
	await page.route("**/*", (route) => {
		const request = route.request();
		const url = new URL(request.url());
		const path = url.pathname;
		if (url.hostname === "clerk.eleenai.xyz") {
			return route.fulfill({
				contentType: "application/javascript",
				body: `window.Clerk = {
					loaded: true, user: { id: "user_e2e", fullName: "Test User" },
					session: { getToken: async () => "e2e-token" },
					load: async () => {}, addListener: () => () => {}
				};`,
			});
		}
		if (!path.startsWith("/api/")) {
			return request.isNavigationRequest() || url.origin === new URL(page.url()).origin ? route.continue() : route.abort();
		}
		if (path === "/api/media/studio" && outcome !== "teaser") return route.fulfill({ json: { models, balance: 1000 } });
		if (path === "/api/media/jobs") return route.fulfill({ json: list(Number(url.searchParams.get("before")) || null) });
		if (path === "/api/chat") {
			expect(request.postDataJSON().studio).toBe(true);
			const text = 'Try this.\n```studio\n{"model":"flux-schnell","prompt":"A red fox"}\n```';
			return route.fulfill({
				contentType: "text/event-stream",
				body: `event: meta\ndata: {"protocol":2,"model":"test","tier":"fast"}\n\nevent: token\ndata: ${JSON.stringify({ text })}\n\nevent: done\ndata: {}\n\n`,
			});
		}
		if (path === "/api/media/generate") {
			starts.push(request.postDataJSON());
			return route.fulfill({ status: 202, json: { status: "running" } });
		}
		const job = starts.find((j) => path === `/api/media/jobs/${j.id}`);
		if (job) {
			if (request.method() === "DELETE") {
				deletes.push(job.id);
				return route.fulfill({ status: 204 });
			}
			const model = models.find((m) => m.id === job.model)!;
			const mediaUrl = outcome === "failed" ? null : `/api/media/file/${job.id}?exp=2200000000&sig=${"a".repeat(64)}`;
			return route.fulfill({ json: { ...model, ...job, createdAt: Date.now(), status: outcome, mediaUrl } });
		}
		if (path.startsWith("/api/media/file/")) return route.fulfill({ contentType: "video/mp4", body: "" });
		return route.fulfill({ status: 404, json: { error: "Not found" } });
	});
	const response = page.waitForResponse("**/api/media/studio");
	await page.goto("/studio");
	expect((await response).status()).toBe(outcome === "teaser" ? 404 : 200);
	return { starts, deletes };
}

/** Our own pixels, not the still behind them: the film has drawn its first frame. */
const filmReady = (page: Page) => expect(page.locator(".public.is-ready .film-canvas")).toBeAttached({ timeout: 30_000 });

test("an account outside the allow-list sees the public page, with nothing to buy or generate", async ({ page }) => {
	const errors: string[] = [];
	page.on("pageerror", (error) => errors.push(error.message));
	await studio(page, "teaser");
	await expect(page.getByText("Coming soon", { exact: true })).toBeVisible();
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("Move the camera with words");
	await filmReady(page);
	await expect(page.getByRole("tablist")).toHaveCount(0);
	await expect(page.getByRole("textbox")).toHaveCount(0);
	await expect(page.getByRole("button", { name: /generate/i })).toHaveCount(0);
	expect(errors).toEqual([]);
});

test("the film's buttons go to their move, and the last one leads to the demo", async ({ page }) => {
	await studio(page, "teaser");
	await filmReady(page);
	await page.evaluate(() => window.scrollTo(0, window.innerHeight));
	const moves = page.getByRole("navigation", { name: "Camera" });
	await moves.getByRole("button", { name: "Crane up" }).click();
	await expect(moves.getByRole("button", { name: "Crane up" })).toHaveAttribute("aria-current", "true");
	await expect(page.locator(".film-prompt")).toContainText("Camera: crane shot rising upward.");
	await page.getByRole("button", { name: "Try the camera" }).click();
	await expect(page.getByRole("heading", { name: "Pick a camera move" })).toBeFocused();
	await expect(page.locator(".demo-stage canvas")).toBeVisible();
});

test("the demo changes move by keyboard, plays and pauses", async ({ page }) => {
	await studio(page, "teaser");
	await filmReady(page);
	await page.getByRole("button", { name: "Try the camera" }).click();
	const orbit = page.getByRole("radio", { name: "Orbit" });
	await expect(orbit).toBeChecked();
	await orbit.press("ArrowRight");
	await expect(page.getByRole("radio", { name: "Crane up" })).toBeChecked();
	await expect(page.getByRole("img", { name: /camera move: Crane up/ })).toBeVisible();
	await expect(page.locator(".camera-added")).toContainText("Camera: crane shot rising upward.");
	const slider = page.getByRole("slider", { name: "Position in the move" });
	// Reduced motion: it rests until asked to play.
	const resting = await slider.inputValue();
	await page.waitForTimeout(300);
	expect(await slider.inputValue()).toBe(resting);
	await page.locator(".demo").getByRole("button", { name: "Play motion" }).click();
	await expect.poll(() => slider.inputValue()).not.toBe(resting);
	await page.locator(".demo").getByRole("button", { name: "Pause motion" }).click();
	const paused = await slider.inputValue();
	await page.waitForTimeout(300);
	expect(await slider.inputValue()).toBe(paused);
});

test("losing the graphics mid-film leaves the same move in a readable list", async ({ page }) => {
	await studio(page, "teaser");
	await filmReady(page);
	await page.evaluate(() => window.scrollTo(0, window.innerHeight * 3.3));
	await expect(page.locator('.film-stop[aria-current="true"]')).toHaveText("Orbit");
	await page.evaluate(() => document.querySelector<HTMLCanvasElement>(".film-canvas")!.getContext("webgl2")!.getExtension("WEBGL_lose_context")!.loseContext());
	await expect(page.locator(".is-live")).toHaveCount(0);
	await expect(page.getByRole("heading", { name: "Orbit" })).toBeInViewport();
	await expect(page.locator(".film-moves").getByText("Camera: smooth orbit around the subject.")).toBeVisible();
	await expect(page.locator(".demo")).toBeHidden();
});

test.describe("with motion", () => {
	test.use({ reducedMotion: "no-preference" });

	test("pausing the film stops the picture", async ({ page }) => {
		await studio(page, "teaser");
		await filmReady(page);
		await page.evaluate(() => {
			const counted = window as unknown as { draws: number };
			counted.draws = 0;
			const draw = WebGL2RenderingContext.prototype.drawElements;
			WebGL2RenderingContext.prototype.drawElements = function (...args) {
				counted.draws++;
				return draw.apply(this, args);
			};
		});
		const draws = () => page.evaluate(() => (window as unknown as { draws: number }).draws);
		await expect.poll(draws).toBeGreaterThan(2);
		await page.locator(".film-pause").click();
		await page.waitForTimeout(200);
		const rested = await draws();
		await page.waitForTimeout(400);
		expect(await draws()).toBe(rested);
	});
});

test("someone who has used the studio never sees the film while it loads", async ({ page }) => {
	await page.addInitScript(() => localStorage.setItem("eleenai.studio.history", '[{"id":"x"}]'));
	let answer = () => {};
	const held = new Promise<void>((resolve) => (answer = resolve));
	await page.route("**/api/media/studio", async (route) => {
		await held;
		await route.fallback();
	});
	const opened = studio(page);
	await expect(page.locator(".studio-back-link")).toBeVisible();
	await expect(page.getByText("Coming soon")).toBeHidden();
	answer();
	await opened;
	await expect(page.getByRole("tablist")).toBeVisible();
	await expect(page.locator(".film")).toHaveCount(0);
});

test("Studio stays dark for a reader who chose light, and keeps their choice", async ({ page }) => {
	await page.addInitScript(() => localStorage.setItem("eleen.theme", "light"));
	await studio(page, "teaser");
	await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
	expect(await page.evaluate(() => localStorage.getItem("eleen.theme"))).toBe("light");
});

test("the public page mirrors in Arabic and fits a 390 px phone", async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await page.addInitScript(() => localStorage.setItem("eleen.lang", "ar"));
	await studio(page, "teaser");
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("حرّك الكاميرا بالكلمات");
	const right = await page.getByRole("heading", { level: 1 }).evaluate((h) => window.innerWidth - h.parentElement!.getBoundingClientRect().right);
	expect(right).toBeLessThan(40);
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("arrow keys select Image, Video and Audio and switch the model choices", async ({ page }) => {
	await studio(page);
	await page.getByRole("tab", { name: "Video", selected: true }).press("ArrowLeft");
	for (const [index, name] of ["Image", "Video", "Audio"].entries()) {
		if (index) await page.keyboard.press("ArrowRight");
		await expect(page.getByRole("tab", { name, selected: true })).toBeFocused();
		await expect(page.getByRole("tabpanel").getByText(models[index]!.label, { exact: false })).toBeVisible();
	}
	await expect(page.getByText("Asteria")).toBeVisible();
});

test("a clip is made, watched on the stage and deleted only after confirmation", async ({ page }) => {
	const { starts, deletes } = await studio(page);
	const stage = page.locator(".studio-stage");
	await expect(stage.locator(".stage-label")).toHaveText("Camera sample");
	await page.getByRole("textbox").fill("A moving train");
	await page.getByRole("button", { name: /^Generate/ }).click();
	await expect(stage.getByRole("progressbar")).toBeVisible();
	expect(starts).toMatchObject([{ model: "h3-max-turbo", quotedCredits: 55 }]);
	await expect(stage.locator("video")).toHaveAttribute("src", new RegExp(starts[0]!.id));
	const item = page.getByRole("button", { name: /Open: A moving train/ });
	await expect(item).toBeVisible();
	const remove = stage.getByRole("button", { name: "Delete" });
	await remove.click();
	await expect(stage.getByRole("button", { name: "Cancel" })).toBeFocused();
	await page.keyboard.press("Enter");
	await expect(remove).toBeFocused();
	expect(deletes).toEqual([]);
	await remove.click();
	await remove.click();
	await expect(item).toHaveCount(0);
	await expect(stage.locator(".stage-label")).toHaveText("Camera sample");
	await expect(page.locator("#studio-creations-title")).toBeFocused();
	expect(deletes).toEqual([starts[0]!.id]);
	expect(await page.evaluate(() => localStorage.getItem("eleenai.studio.history"))).toBe("[]");
});

test("a failed image leaves the form ready to try again", async ({ page }) => {
	await studio(page, "failed");
	await page.getByRole("tab", { name: "Image" }).click();
	await page.getByRole("textbox").fill("A kitten");
	const generate = page.getByRole("button", { name: /^Generate/ });
	await generate.click();
	await expect(page.getByRole("progressbar")).toBeVisible();
	await expect(page.getByText("This couldn't be made. Any credits were returned.")).toBeVisible();
	await expect(generate).toBeEnabled();
});

test("Chat proposes without starting a job until Generate", async ({ page }) => {
	const { starts } = await studio(page);
	await page.getByRole("tab", { name: "Chat" }).click();
	await page.getByRole("textbox").fill("Make a fox");
	await page.getByRole("button", { name: "Send" }).click();
	await expect(page.getByText("A red fox")).toBeVisible();
	expect(starts).toEqual([]);
	await page.getByRole("button", { name: "Generate", exact: true }).click();
	await expect(page.getByRole("progressbar")).toBeVisible();
	expect(starts).toMatchObject([{ model: "flux-schnell", prompt: "A red fox", quotedCredits: 0 }]);
});

test("without WebGL the studio shows a still of the move and still generates", async ({ page }) => {
	await page.addInitScript(() => Reflect.deleteProperty(window, "WebGL2RenderingContext"));
	const { starts } = await studio(page);
	await page.getByRole("radio", { name: "FPV" }).check({ force: true });
	await expect(page.locator(".stage-sample img")).toHaveAttribute("src", /fpv/);
	await expect(page.locator(".studio-stage canvas")).toHaveCount(0);
	await page.getByRole("textbox").fill("A canyon");
	await page.getByRole("button", { name: /^Generate/ }).click();
	await expect(page.getByRole("progressbar")).toBeVisible();
	expect(starts[0]!.prompt).toBe("A canyon. Camera: fast FPV drone fly-through.");
});

test("the keyboard alone can choose a move, generate, close the clip and open it again", async ({ page }) => {
	const { starts } = await studio(page);
	await page.getByRole("textbox").focus();
	await page.keyboard.type("A lighthouse");
	await page.getByRole("radio", { name: "Static" }).focus();
	await page.keyboard.press("ArrowRight");
	await expect(page.getByText("Camera: slow dolly in.")).toBeVisible();
	await page.getByRole("button", { name: /^Generate/ }).press("Enter");
	const stage = page.locator(".studio-stage");
	await expect(stage.locator("video")).toBeAttached();
	expect(starts[0]!.prompt).toBe("A lighthouse. Camera: slow dolly in.");
	await stage.getByRole("button", { name: "Close" }).press("Enter");
	const item = page.getByRole("button", { name: /Open: A lighthouse/ });
	await expect(item).toBeFocused();
	await page.keyboard.press("Enter");
	await expect(stage.locator("video")).toBeAttached();
	await expect(page.locator("#studio-stage-title")).toBeFocused();
});

test("a long list scrolls sideways by wheel and loads the older ones", async ({ page }) => {
	const jobs = (from: number, count: number) =>
		Array.from({ length: count }, (_, i) => ({ id: `job-${from - i}`, kind: "image", status: "failed", mediaUrl: null, prompt: `Picture ${from - i}`, label: "Flux", credits: 0, createdAt: from - i }));
	await studio(page, "succeeded", (before) => (before ? { jobs: jobs(before - 1, 12), next: null } : { jobs: jobs(60, 48), next: 13 }));
	const items = page.locator(".strip-item[data-id]");
	await expect(items).toHaveCount(48);
	const list = page.locator(".strip-list");
	await list.hover();
	await page.mouse.wheel(0, 400);
	await expect.poll(() => list.evaluate((node) => node.scrollLeft)).toBeGreaterThan(200);
	await page.getByRole("button", { name: "Load older" }).click();
	await expect(items).toHaveCount(60);
	await expect(page.getByRole("button", { name: "Load older" })).toBeHidden();
});

for (const [lang, generate] of [["en", /^Generate/], ["ar", /^إنشاء/]] as const) {
	test(`the studio fits a 390 px phone, with Generate in reach (${lang})`, async ({ page }) => {
		await page.setViewportSize({ width: 390, height: 844 });
		await page.addInitScript((value) => localStorage.setItem("eleen.lang", value), lang);
		await studio(page);
		await expect(page.getByRole("button", { name: generate })).toBeInViewport({ ratio: 1 });
		expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
		// Generate is pressed from the bottom of the form; the stage comes back into view.
		await page.getByRole("textbox").fill("A boat");
		await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
		await page.getByRole("button", { name: generate }).click();
		await expect(page.getByRole("progressbar")).toBeInViewport();
	});
}

test("Arabic tabs move right to left", async ({ page }) => {
	await page.addInitScript(() => localStorage.setItem("eleen.lang", "ar"));
	await studio(page);
	await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
	await page.getByRole("tab", { name: "صورة" }).click();
	await page.keyboard.press("ArrowLeft");
	await expect(page.getByRole("tab", { name: "فيديو", selected: true })).toBeFocused();
});
