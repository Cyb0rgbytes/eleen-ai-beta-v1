/**
 * The page recovers by itself from a stale build (web/public/prefs.js and
 * pwa/register.ts reloadFresh), and one feature failing to start never
 * leaves the composer dead (main.ts safely()).
 */
import { expect, test, type Page } from "@playwright/test";

function countNavigations(page: Page): string[] {
	const seen: string[] = [];
	page.on("framenavigated", (frame) => {
		if (frame === page.mainFrame()) seen.push(frame.url());
	});
	return seen;
}

test("a missing app bundle reloads once, fresh, and the app starts", async ({ page }) => {
	let failed = 0;
	await page.route(/\/assets\/index-[^/]+\.js$/, async (route) => {
		if (failed++ === 0) return route.fulfill({ status: 404, body: "gone" });
		return route.continue();
	});
	const urls = countNavigations(page);
	await page.goto("/");
	await expect(page.locator("#send-button svg.icon")).toHaveCount(1, { timeout: 15_000 });
	expect(urls.some((u) => u.includes("fresh="))).toBe(true);
	// main.ts drops the marker again.
	await expect.poll(() => page.url()).not.toContain("fresh=");
});

test("a bundle that stays missing reloads only once", async ({ page }) => {
	await page.route(/\/assets\/index-[^/]+\.js$/, (route) => route.fulfill({ status: 404, body: "gone" }));
	const urls = countNavigations(page);
	await page.goto("/");
	await page.waitForTimeout(8000);
	expect(urls.filter((u) => u.includes("fresh=")).length).toBe(1);
});

test("a feature that throws at start leaves the composer working", async ({ page }) => {
	await page.addInitScript(() => {
		const boom = () => {
			throw new Error("boom");
		};
		// The scene (before the composer) and voice input (after it) both read these.
		Object.defineProperty(navigator, "connection", { get: boom, configurable: true });
		Object.defineProperty(navigator, "mediaDevices", { get: boom, configurable: true });
	});
	const errors: string[] = [];
	page.on("console", (m) => {
		if (m.type() === "error") errors.push(m.text());
	});
	await page.route("**/api/chat/guest", (route) =>
		route.fulfill({
			headers: { "content-type": "text/event-stream" },
			body: 'event: token\ndata: {"text":"still here"}\n\nevent: done\ndata: {}\n\n',
		}),
	);
	await page.goto("/");
	await expect(page.locator("#send-button svg.icon")).toHaveCount(1);
	await page.locator("#user-input").fill("hello");
	await page.locator("#send-button").click();
	await expect(page.locator(".assistant-message .message-body p").last()).toHaveText("still here");
	expect(errors.some((e) => e.includes("Scene failed to start"))).toBe(true);
	expect(errors.some((e) => e.includes("Voice input failed to start"))).toBe(true);
});
