import { expect, test, type Page } from "@playwright/test";

test.use({ serviceWorkers: "block", reducedMotion: "reduce" });

const models = [
	{ id: "flux-schnell", label: "Flux Schnell", kind: "image", credits: 0 },
	{ id: "h3-max-turbo", label: "H3 Max Turbo", kind: "video", credits: 55 },
	{ id: "aura-voice", label: "Aura voice", kind: "audio", credits: 0, voices: [{ id: "asteria", label: "Asteria" }] },
];

async function studio(page: Page, outcome: "succeeded" | "failed" | "teaser" = "succeeded") {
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
		if (path === "/api/media/jobs") return route.fulfill({ json: { jobs: [], next: null } });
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

test("an account outside the allow-list sees the teaser", async ({ page }) => {
	await studio(page, "teaser");
	await expect(page.getByText("Coming soon", { exact: true })).toBeVisible();
	await expect(page.getByRole("tablist")).toHaveCount(0);
});

test("arrow keys select Image, Video and Audio and switch the model choices", async ({ page }) => {
	await studio(page);
	await page.getByRole("tab", { name: "Image" }).focus();
	for (const [index, name] of ["Image", "Video", "Audio"].entries()) {
		if (index) await page.keyboard.press("ArrowRight");
		await expect(page.getByRole("tab", { name, selected: true })).toBeFocused();
		await expect(page.getByRole("tabpanel").getByText(models[index]!.label, { exact: false })).toBeVisible();
	}
	await expect(page.getByText("Asteria")).toBeVisible();
});

test("a running clip finishes, opens in Details and is deleted only after confirmation", async ({ page }) => {
	const { starts, deletes } = await studio(page);
	await page.getByRole("tab", { name: "Video" }).click();
	await page.getByRole("textbox").fill("A moving train");
	await page.getByRole("button", { name: /^Generate/ }).click();
	await expect(page.getByRole("progressbar")).toBeVisible();
	expect(starts).toMatchObject([{ model: "h3-max-turbo", quotedCredits: 55 }]);
	const card = page.getByRole("button", { name: /Open: A moving train/ });
	await expect(card).toBeVisible();
	await card.press("Enter");
	const dialog = page.getByRole("dialog", { name: "Details" });
	await expect(dialog.locator("video")).toHaveAttribute("src", new RegExp(starts[0]!.id));
	const remove = dialog.getByRole("button", { name: "Delete" });
	await remove.click();
	await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
	await page.keyboard.press("Enter");
	await expect(remove).toBeFocused();
	expect(deletes).toEqual([]);
	await remove.click();
	await remove.click();
	await expect(dialog).toHaveCount(0);
	await expect(card).toHaveCount(0);
	await expect(page.locator("#studio-creations-title")).toBeFocused();
	expect(deletes).toEqual([starts[0]!.id]);
	expect(await page.evaluate(() => localStorage.getItem("eleenai.studio.history"))).toBe("[]");
});

test("a failed image leaves the form ready to try again", async ({ page }) => {
	await studio(page, "failed");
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

test("Arabic tabs move right to left and fit a 390 px phone", async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await page.addInitScript(() => localStorage.setItem("eleen.lang", "ar"));
	await studio(page);
	await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
	await page.getByRole("tab", { name: "صورة" }).press("ArrowLeft");
	await expect(page.getByRole("tab", { name: "فيديو", selected: true })).toBeFocused();
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
