/**
 * Scrolling with a finger on a phone. The chat's own scroller must take a
 * drag that starts anywhere on it: when the shell grew with the conversation
 * instead, the scroller had nothing to scroll and swallowed the drag.
 *
 * Drags are raw touch events through CDP, so the browser decides what
 * scrolls, exactly as it does for a real finger.
 */
import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 412, height: 780 }, isMobile: true, hasTouch: true });

async function drag(page: Page, x: number, y: number, dy: number): Promise<void> {
	const cdp = await page.context().newCDPSession(page);
	await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
	for (let step = 1; step <= 12; step++) {
		await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y + (dy * step) / 12 }] });
		await page.waitForTimeout(12);
	}
	await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
	await page.waitForTimeout(250);
}

async function fillChat(page: Page): Promise<void> {
	await page.goto("/");
	await expect(page.locator("#user-input")).toBeVisible();
	await page.evaluate(() => {
		const scroller = document.getElementById("chat-messages")!;
		scroller.replaceChildren(
			...Array.from({ length: 16 }, (_, i) => {
				const message = document.createElement("div");
				message.className = `message ${i % 2 ? "assistant-message" : "user-message"}`;
				const p = document.createElement("p");
				p.textContent = `Message ${i} `.repeat(i % 2 ? 60 : 5);
				message.append(p);
				return message;
			}),
		);
	});
}

const offsets = (page: Page) =>
	page.evaluate(() => ({ page: Math.round(window.scrollY), chat: Math.round(document.getElementById("chat-messages")!.scrollTop) }));

for (const [name, x, y] of [
	["the middle", 206, 400],
	["the left edge", 4, 400],
	["the right edge", 406, 400],
	["just above the composer", 206, 520],
] as const) {
	test(`a drag on ${name} of the chat scrolls the conversation`, async ({ page }) => {
		await fillChat(page);
		await drag(page, x, y, -150);
		const after = await offsets(page);
		expect(after.chat).toBeGreaterThan(60);
		expect(after.page).toBe(0);
	});
}

test("a long conversation leaves the composer on screen and the page still", async ({ page }) => {
	await fillChat(page);
	const composer = await page.locator(".message-input").boundingBox();
	expect(composer!.y + composer!.height).toBeLessThanOrEqual(780);
	await drag(page, 206, 100, -80);
	expect((await offsets(page)).page).toBe(0);
});

test("the composer stays on screen when the keyboard shortens the page", async ({ page }) => {
	await fillChat(page);
	await page.setViewportSize({ width: 412, height: 430 });
	const composer = await page.locator(".message-input").boundingBox();
	expect(composer!.y).toBeGreaterThan(0);
	expect(composer!.y + composer!.height).toBeLessThanOrEqual(430);
});

test("every composer control fits inside the composer", async ({ page }) => {
	await fillChat(page);
	const composer = (await page.locator(".message-input").boundingBox())!;
	for (const id of ["model-trigger", "search-btn", "compare-btn", "voice-out-btn", "enhance-btn"]) {
		const box = (await page.locator(`#${id}`).boundingBox())!;
		expect(box.x, id).toBeGreaterThanOrEqual(composer.x);
		expect(box.x + box.width, id).toBeLessThanOrEqual(composer.x + composer.width);
	}
});

test("a workspace page scrolls on its own, not with the document", async ({ page }) => {
	await page.goto("/library");
	await expect(page.locator("#workspace")).toBeVisible();
	// Styled in rather than added: the page redraws itself as sign-in loads.
	await page.addStyleTag({ content: "#workspace::after { content: \"\"; display: block; block-size: 3000px; }" });
	expect(await page.evaluate(() => document.scrollingElement!.scrollHeight - window.innerHeight)).toBe(0);
	await drag(page, 206, 500, -150);
	expect(await page.evaluate(() => document.getElementById("workspace")!.scrollTop)).toBeGreaterThan(60);
});
