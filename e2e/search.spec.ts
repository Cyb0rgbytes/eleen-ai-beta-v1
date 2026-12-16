/**
 * Web search in chat (2026-12): the composer's Search button, the starter
 * card, and the sources under a reply. Every chat call is intercepted, so
 * nothing here searches or costs inference.
 */
import { expect, test, type Page } from "@playwright/test";

const v2 = (frames: [string, unknown][]) =>
	frames.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join("");

const SEARCHED = v2([
	[
		"meta",
		{
			model: "@cf/google/gemma-4-26b-a4b-it",
			tier: "fast",
			protocol: 2,
			contained: true,
			search: {
				status: "used",
				query: "latest node",
				sources: [
					{ title: "Node.js", url: "https://nodejs.org/en" },
					{ title: "Release notes", url: "https://www.example.com/notes" },
				],
			},
		},
	],
	["token", { text: "Node.js 26 is current [1](https://nodejs.org/en)." }],
	["done", {}],
]);

async function captureChat(page: Page, body: string): Promise<Record<string, unknown>[]> {
	const sent: Record<string, unknown>[] = [];
	await page.route("**/api/chat/guest", async (route) => {
		sent.push(JSON.parse(route.request().postData() ?? "{}"));
		await route.fulfill({ headers: { "content-type": "text/event-stream" }, body });
	});
	return sent;
}

test("Search sends the next message with search on, then turns itself off", async ({ page }) => {
	const sent = await captureChat(page, SEARCHED);
	await page.goto("/");

	const button = page.locator("#search-btn");
	await expect(button).toHaveAttribute("aria-pressed", "false");
	await button.click();
	await expect(button).toHaveAttribute("aria-pressed", "true");

	await page.locator("#user-input").fill("What is the latest Node.js?");
	await page.locator("#send-button").click();

	const reply = page.locator("#chat-messages .assistant-message").last();
	await expect(reply.locator(".web-sources-label")).toHaveText("Searched the web");
	const chips = reply.locator("a.web-source");
	await expect(chips).toHaveCount(2);
	await expect(chips.first()).toHaveAttribute("href", "https://nodejs.org/en");
	await expect(chips.first()).toHaveAttribute("target", "_blank");
	await expect(chips.nth(1)).toContainText("example.com");

	expect(sent[0]?.search).toBe(true);
	await expect(button).toHaveAttribute("aria-pressed", "false");

	await page.locator("#user-input").fill("And the one before?");
	await page.locator("#send-button").click();
	await expect(page.locator("#chat-messages .assistant-message")).toHaveCount(2);
	expect(sent[1]?.search).toBeUndefined();
});

test("the Search the web card sends its prompt with search on", async ({ page }) => {
	const sent = await captureChat(page, SEARCHED);
	await page.goto("/");
	await page.locator(".prompt-card", { hasText: "Search the web" }).click();
	await expect(page.locator("#chat-messages .web-source")).toHaveCount(2);
	expect(sent[0]?.search).toBe(true);
});

test("a search that hit the hourly limit says so under the reply", async ({ page }) => {
	await captureChat(
		page,
		v2([
			["meta", { model: "m", protocol: 2, search: { status: "limited", query: "x" } }],
			["token", { text: "From what I know..." }],
			["done", {}],
		]),
	);
	await page.goto("/");
	await page.locator("#search-btn").click();
	await page.locator("#user-input").fill("latest news");
	await page.locator("#send-button").click();
	await expect(page.locator("#chat-messages .web-note")).toContainText("limit reached");
	await expect(page.locator("#chat-messages .web-source")).toHaveCount(0);
});
