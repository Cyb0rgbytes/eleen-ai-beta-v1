/**
 * The cookie notice (web/src/privacy/cookie-notice.ts), the policy pages, and
 * the landing page's language toggle. These start from a clean origin: the
 * rest of the suite presets the cookie choice (playwright.config.ts).
 */
import { expect, test } from "@playwright/test";
import { ourScripts } from "./our-scripts";

test.use({ storageState: { cookies: [], origins: [] } });

test("the notice shows once, and Accept keeps it away across reloads", async ({ page }) => {
	await page.goto("/");
	const notice = page.getByRole("region", { name: "Cookie settings" });
	await expect(notice).toBeVisible();
	await expect(notice.getByRole("link", { name: "Cookie policy" })).toHaveAttribute("href", "/cookies");
	await notice.getByRole("button", { name: "Accept" }).click();
	await expect(notice).toHaveCount(0);
	await page.reload();
	await expect(page.locator("#user-input")).toBeEnabled();
	await expect(page.locator(".cookie-notice")).toHaveCount(0);
});

test("Cookie settings in the footer turns preference storage off", async ({ page }) => {
	await page.addInitScript(() => localStorage.setItem("eleen.theme", "light"));
	await page.goto("/");
	await page.locator("footer").getByRole("button", { name: "Cookie settings" }).click();
	const dialog = page.getByRole("dialog", { name: "Cookie settings" });
	await expect(dialog).toBeVisible();
	await expect(dialog.getByRole("switch", { name: "Essential" })).toBeDisabled();
	await dialog.getByRole("switch", { name: "Remember my theme and language" }).uncheck();
	await dialog.getByRole("button", { name: "Save choices" }).click();
	await expect(dialog).toBeHidden();
	const stored = await page.evaluate(() => [localStorage.getItem("eleen.cookies"), localStorage.getItem("eleen.theme")]);
	expect(stored).toEqual(['{"v":1,"prefs":false}', null]);
});

test("the landing page switches to Arabic and tells the app", async ({ page }) => {
	await page.goto("/landing");
	await page.locator(".cookie-notice").getByRole("button", { name: "Accept" }).click();
	await page.getByRole("button", { name: "اقرأ هذه الصفحة بالعربية" }).click();
	const html = page.locator("html");
	await expect(html).toHaveAttribute("lang", "ar");
	await expect(html).toHaveAttribute("dir", "rtl");
	await expect(page.getByRole("heading", { level: 1 })).toHaveAccessibleName("مساعد يتحدث، ويبحث، ويرسم");
	await expect(page.locator(".bar-link")).toHaveAttribute("href", "https://app.eleenai.xyz/?lang=ar");
	// Remembered for the next visit, and back to English on a second press.
	await page.reload();
	await expect(html).toHaveAttribute("lang", "ar");
	await page.getByRole("button", { name: "Read this page in English" }).click();
	await expect(html).toHaveAttribute("lang", "en");
});

test("a ?lang from the landing page opens the app in that language, and leaves the URL clean", async ({ page }) => {
	await page.goto("/?lang=ar");
	await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
	await expect(page.locator("#user-input")).toBeEnabled();
	expect(new URL(page.url()).search).toBe("");
});

for (const [path, heading] of [
	["/terms", "Terms of use"],
	["/cookies", "Cookie policy"],
] as const) {
	test(`${path} is a plain bilingual page`, async ({ page }) => {
		await page.goto(path);
		await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
		await expect(page.locator('section[lang="ar"][dir="rtl"] h1')).toBeVisible();
		await page.waitForLoadState("load");
		expect(await ourScripts(page)).toEqual([]);
	});
}
