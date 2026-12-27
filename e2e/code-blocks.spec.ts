/** Code blocks in a real browser: layout, sideways scroll, copy and screenshots. No model is reached. */
import { expect, test } from "@playwright/test";

const LONG = Array.from({ length: 40 }, (_, i) => `  const value${i} = await store.get("item-${i}"); // line ${i + 1}`).join("\n");
const REPLY = `Here it is.

\`\`\`ts src/items.ts
export async function load(store: Store): Promise<void> {
${LONG}
}
\`\`\`

\`\`\`diff
-const a = 1;
+const a = 2;
\`\`\`

\`\`\`bash
npm install a-package-with-a-rather-long-name another-package-with-a-rather-long-name
\`\`\`
`;

for (const [name, width, scheme] of [
	["phone", 412, "dark"],
	["desktop", 1440, "light"],
] as const) {
	test(`code blocks fit, scroll and copy (${name})`, async ({ page, context }, info) => {
		await context.grantPermissions(["clipboard-read", "clipboard-write"]);
		await page.setViewportSize({ width, height: 900 });
		await page.route("**/api/chat/guest", (route) =>
			route.fulfill({
				headers: { "content-type": "text/event-stream" },
				body: `event: token\ndata: ${JSON.stringify({ text: REPLY })}\n\nevent: done\ndata: {}\n\n`,
			}),
		);
		await page.goto("/");
		await expect(page.locator("#send-button svg.icon")).toHaveCount(1);
		await page.evaluate((s) => (document.documentElement.dataset.theme = s), scheme);
		await page.locator("#user-input").fill("write code");
		await page.locator("#send-button").click();

		const long = page.locator(".code-block").first();
		await expect(long.locator(".code-more")).toHaveText("Show all 42 lines");
		await expect(long.locator(".code-lang")).toHaveText("TypeScript");
		await expect(long.locator(".code-file")).toHaveText("src/items.ts");
		const folded = (await long.boundingBox())!;
		expect(folded.height).toBeLessThan(500);
		// Only the block scrolls sideways.
		const chat = page.locator("#chat-messages");
		expect(await chat.evaluate((n) => n.scrollWidth <= n.clientWidth)).toBe(true);

		await long.scrollIntoViewIfNeeded();
		await chat.evaluate((n) => (n.scrollTop = 0));
		await page.waitForTimeout(400);
		await page.screenshot({ path: info.outputPath("folded.png") });

		await long.locator(".code-more").click();
		expect((await long.boundingBox())!.height).toBeGreaterThan(folded.height + 200);
		await long.locator("pre").evaluate((n) => (n.scrollLeft = 80));
		// The numbers stay at the block's edge while the code moves under them.
		const [block, gutter] = [(await long.boundingBox())!, (await long.locator(".code-gutter").boundingBox())!];
		expect(Math.abs(gutter.x - block.x)).toBeLessThan(3);
		await page.waitForTimeout(200);
		await page.screenshot({ path: info.outputPath("scrolled.png") });

		await long.locator(".code-copy").click();
		const copied = await page.evaluate(() => navigator.clipboard.readText());
		expect(copied.replace(/\r/g, "")).toBe(`export async function load(store: Store): Promise<void> {\n${LONG}\n}`);

		// Selecting the block by hand takes the code without its numbers.
		const selected = await long.locator("pre").evaluate((n) => {
			getSelection()!.selectAllChildren(n);
			return getSelection()!.toString();
		});
		expect(selected.trimStart().startsWith("export async")).toBe(true);

		const download = page.waitForEvent("download");
		await long.getByRole("button", { name: "Download" }).click();
		expect((await download).suggestedFilename()).toBe("items.ts");
	});
}
