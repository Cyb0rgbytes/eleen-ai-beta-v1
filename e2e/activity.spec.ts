/**
 * The live activity list in a real browser, against a stream the test feeds
 * one event at a time (route.fulfill cannot stream). No model is reached.
 */
import { expect, test, type Page } from "@playwright/test";

async function openWithFeed(page: Page, lang = "en"): Promise<(event: string, data: unknown) => Promise<void>> {
	await page.addInitScript(() => {
		const real = window.fetch;
		let feed: ReadableStreamDefaultController<Uint8Array>;
		(window as unknown as { feed: (s: string) => void }).feed = (s) => {
			feed.enqueue(new TextEncoder().encode(s));
			if (s.startsWith("event: done")) feed.close();
		};
		window.fetch = (input, init) => {
			const url = input instanceof Request ? input.url : String(input);
			if (!url.includes("/api/chat")) return real(input, init);
			const body = new ReadableStream<Uint8Array>({ start: (c) => void (feed = c) });
			return Promise.resolve(new Response(body, { headers: { "content-type": "text/event-stream" } }));
		};
	});
	await page.goto("/");
	await expect(page.locator("#send-button svg.icon")).toHaveCount(1);
	if (lang === "ar") {
		await page.evaluate(() => {
			document.documentElement.lang = "ar";
			document.documentElement.dir = "rtl";
		});
	}
	return (event, data) =>
		page.evaluate((s) => (window as unknown as { feed: (s: string) => void }).feed(s), `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

const PLAN = { summary: "A small todo app that saves to the browser.", tasks: ["Write the page markup", "Style the list", "Add and remove items", "Save items between visits"] };

for (const [name, width, lang, scheme] of [
	["phone", 412, "en", "dark"],
	["desktop", 1440, "en", "light"],
	["Arabic phone", 412, "ar", "dark"],
] as const) {
	test(`the list follows a turn and folds when it ends (${name})`, async ({ page }, info) => {
		const errors: string[] = [];
		page.on("console", (m) => m.type() === "error" && /Content.Security|Uncaught/i.test(m.text()) && errors.push(m.text()));
		// The 3D scene is Spline's code and data, and reports its own trouble this way.
		page.on("pageerror", (e) => e.message.includes("end of buffer not reached") || errors.push(e.message));
		await page.setViewportSize({ width, height: 900 });
		const feed = await openWithFeed(page, lang);
		await page.evaluate((s) => (document.documentElement.dataset.theme = s), scheme);
		await page.locator("#user-input").fill("Build a small todo app");
		await page.locator("#send-button").click();

		await feed("activity", { id: "plan-1", kind: "plan", state: "running" });
		const list = page.locator(".activity");
		await expect(list).toBeVisible();
		await expect(page.locator(".thinking-indicator")).toHaveCount(0);

		await feed("activity", { id: "search-2", kind: "search", state: "running", detail: "todo app local storage example for a very long query that has to be cut" });
		await feed("activity", { id: "plan-1", kind: "plan", state: "done", ms: 900 });
		await feed("plan", PLAN);
		await feed("activity", { id: "search-2", kind: "search", state: "done", ms: 2300 });
		await feed("activity", { id: "write-3", kind: "write", state: "running" });
		await feed("activity", { id: "task-1", kind: "task", state: "running" });
		await feed("token", { text: "Here is the page.\n\n" });
		await feed("activity", { id: "task-1", kind: "task", state: "done", ms: 1200 });
		await feed("activity", { id: "task-2", kind: "task", state: "running" });
		await expect(page.locator('.activity-tasks [data-state="done"]')).toHaveCount(1);
		await expect(page.locator('.activity-tasks [data-state="running"]')).toHaveCount(1);
		await expect(page.locator(".message-body", { hasText: "Here is the page." })).toBeVisible();
		await page.waitForTimeout(500);
		await info.attach("running", { body: await page.screenshot({ path: info.outputPath("running.png") }), contentType: "image/png" });

		// Nothing in it is wider than the reply.
		expect(await list.evaluate((n) => n.scrollWidth <= n.clientWidth + 1)).toBe(true);

		await feed("token", { text: "And the styles." });
		await feed("done", {});
		await expect(list).not.toHaveAttribute("open", "");
		await page.waitForTimeout(500);
		await page.screenshot({ path: info.outputPath("done.png") });
		await page.locator(".activity-head").click();
		await expect(page.locator(".activity-goal")).toBeVisible();
		expect(errors).toEqual([]);
	});
}

test("a refusal after the stream opened shows the same notice as one before it", async ({ page }) => {
	const feed = await openWithFeed(page);
	await page.locator("#user-input").fill("hello");
	await page.locator("#send-button").click();
	await feed("activity", { id: "search-1", kind: "search", state: "running" });
	await expect(page.locator(".activity")).toBeVisible();
	await feed("error", { message: "slow down", status: 429, retryAfter: 120 });
	await expect(page.locator(".is-limit")).toBeVisible();
	await expect(page.locator(".activity")).toHaveCount(0);
	await expect(page.locator("#user-input")).toBeEnabled();
});
