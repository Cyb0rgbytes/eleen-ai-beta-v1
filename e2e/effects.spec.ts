/**
 * The micro-interactions (web/src/ui/effects.ts, styles/effects.css): each
 * one shows up where it should, and under reduced motion the same flows
 * still work with nothing left moving.
 */
import { expect, test, type Page } from "@playwright/test";

const v2 = (frames: [string, unknown][]) =>
	frames.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join("");

async function reply(page: Page, text = "A short answer.") {
	await page.route("**/api/chat/guest", (route) =>
		route.fulfill({
			headers: { "content-type": "text/event-stream" },
			body: v2([
				["meta", { model: "m", protocol: 2 }],
				["token", { text }],
				["done", {}],
			]),
		}),
	);
	await page.goto("/");
	const input = page.locator("#user-input");
	await expect(input).toBeEnabled();
	await input.fill("hello");
	await page.locator("#send-button").click();
	await expect(page.locator(".assistant-message .message-body p").last()).toContainText(text);
}

/** Animations still playing that are not the page's ambient loops (the orb, live states). */
const runningOneShots = (page: Page) =>
	page.evaluate(
		() =>
			document
				.getAnimations()
				.filter((a) => a.playState === "running")
				.filter((a) => {
					const timing = a.effect?.getTiming();
					return timing?.iterations !== Infinity;
				}).length,
	);

test("Like pops, fills and throws sparks", async ({ page }) => {
	await reply(page);
	const reply_ = page.locator(".assistant-message").last();
	await reply_.hover();
	const up = reply_.locator("[data-feedback='up']");
	await up.click();
	await expect(up).toHaveAttribute("aria-pressed", "true");
	await expect(up.locator(".burst i")).toHaveCount(8);
	await expect(up.locator(".burst")).toHaveCount(0, { timeout: 2000 });
});

test("an empty send shakes the composer instead of doing nothing", async ({ page }) => {
	await page.goto("/");
	const input = page.locator("#user-input");
	await expect(input).toBeEnabled();
	await input.press("Enter");
	const moving = await page.evaluate(() => document.querySelector(".message-input")?.getAnimations().length ?? 0);
	expect(moving).toBeGreaterThan(0);
	await expect(page.locator(".user-message")).toHaveCount(0);
});

test("the picker grows open and closes back", async ({ page }) => {
	await page.goto("/");
	const trigger = page.locator("#model-trigger");
	await trigger.click();
	await expect(page.locator("#model-popover")).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(page.locator("#model-popover")).toBeHidden();
	await expect(trigger).toBeFocused();
	// The shrinking copy is gone soon after.
	await expect(page.locator(".model-popover.is-exiting")).toHaveCount(0, { timeout: 2000 });
});

test("toasts stack without covering each other", async ({ page }) => {
	await reply(page);
	const reply_ = page.locator(".assistant-message").last();
	await reply_.hover();
	await reply_.locator("[data-feedback='up']").click();
	await reply_.hover();
	await reply_.locator("[data-feedback='down']").click();
	const toasts = page.locator(".toast:not(.fade-out)");
	await expect(toasts).toHaveCount(2);
	await page.waitForTimeout(700);
	const [a, b] = await Promise.all([toasts.nth(0).boundingBox(), toasts.nth(1).boundingBox()]);
	expect(a && b).toBeTruthy();
	// The older one sits wholly above the newer one.
	expect(a!.y + a!.height).toBeLessThanOrEqual(b!.y + 1);
	// A success toast draws its own check.
	await expect(toasts.first().locator("svg.toast-check")).toHaveCount(1);
});

test("the greeting rises word by word and the cards tilt", async ({ page }) => {
	await page.goto("/");
	await expect(page.locator(".empty-hello .word").first()).toBeVisible();
	await expect(page.locator(".empty-hello")).toHaveText("Hello");
	const card = page.locator(".prompt-card").first();
	const box = (await card.boundingBox())!;
	await page.mouse.move(box.x + box.width * 0.9, box.y + box.height * 0.2);
	await expect(card).toHaveClass(/is-tilting/);
	await page.mouse.move(0, 0);
	await expect(card).not.toHaveClass(/is-tilting/);
});

test.describe("under reduced motion", () => {
	test.use({ reducedMotion: "reduce" });

	test("the same flows work with nothing left moving", async ({ page }) => {
		await reply(page);
		await expect(page.locator(".empty-hello .word")).toHaveCount(0);
		const reply_ = page.locator(".assistant-message").last();
		await reply_.hover();
		const up = reply_.locator("[data-feedback='up']");
		await up.click();
		await expect(up).toHaveAttribute("aria-pressed", "true");
		await expect(up.locator(".burst")).toHaveCount(0);
		await page.locator("#user-input").press("Enter");
		await page.locator("#model-trigger").click();
		await page.keyboard.press("Escape");
		await expect(page.locator(".model-popover.is-exiting")).toHaveCount(0);
		const left = await page.evaluate(() =>
			document
				.getAnimations()
				.filter((a) => a.playState === "running" && a.effect?.getTiming().iterations !== Infinity)
				.map((a) => `${(a as CSSAnimation).animationName ?? "waapi"} on ${(a.effect as KeyframeEffect)?.target?.className}`),
		);
		expect(left).toEqual([]);
	});
});
