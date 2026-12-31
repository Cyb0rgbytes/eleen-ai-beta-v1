import { expect, test, type Page } from "@playwright/test";
import { ourScripts } from "./our-scripts";

/**
 * Sharing a saved chat: the dialog in the app, and the public page. The API
 * is intercepted; test/worker/share.test.ts covers the real one.
 */
const TOKEN = "AbCdEfGhIjKlMnOpQrStUv";
const URL_ = `https://eleenai.xyz/s/${TOKEN}`;

const CHAT = {
	title: "Green tea",
	sharedAt: Date.parse("2026-12-31T10:00:00Z"),
	messages: [
		{ role: "user", content: "How hot should the water be?", attachments: 1 },
		{
			role: "assistant",
			content:
				"About **75 °C**.\n\n| Tea | Water |\n|---|---|\n| Green | 75 |\n\n```js\nconst water = 75; // a long line that has to scroll inside its own block and never widen the page\n```\n\n<artifact kind=\"website\" title=\"Tea timer\">\n<h1>Timer</h1>\n</artifact>\n[SUGGEST]Black tea?[/SUGGEST]",
		},
	],
};

/** The page's file answers 404 for a made-up token locally; its script is what is under test. */
async function openShared(page: Page, status = 200, body: unknown = CHAT) {
	await page.route(`**/api/v1/shared/${TOKEN}`, (route) => route.fulfill({ status, json: body }));
	await page.goto(`/s/${TOKEN}`);
}

for (const lang of ["en", "ar"] as const) {
	for (const width of [1280, 390]) {
		test(`a shared chat reads well in ${lang} at ${width}px, with no sign-in script`, async ({ page }) => {
			const problems: string[] = [];
			page.on("pageerror", (error) => problems.push(error.message));
			page.on("console", (message) => message.text().includes("Content Security Policy") && problems.push(message.text()));
			await page.setViewportSize({ width, height: 844 });
			await page.addInitScript((l) => localStorage.setItem("eleen.lang", l), lang);
			await openShared(page);
			await expect(page.getByRole("heading", { level: 1 })).toHaveText("Green tea");
			await expect(page.locator("html")).toHaveAttribute("dir", lang === "ar" ? "rtl" : "ltr");
			await expect(page.locator(".shared-body table")).toBeVisible();
			await expect(page.locator(".tok-keyword").first()).toHaveText("const");
			await expect(page.locator("body")).not.toContainText("SUGGEST");
			await expect(page.locator("iframe")).toHaveCount(0);
			await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
			expect((await ourScripts(page)).some((src) => src.includes("clerk"))).toBe(false);
			expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
			expect(problems).toEqual([]);
		});
	}
}

test("the language link switches the page", async ({ page }) => {
	await openShared(page);
	await page.getByRole("link", { name: "العربية" }).click();
	await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
	await expect(page.locator(".shared-date")).toContainText("شوركت من EleenAI");
});

test("a dead link is a 404 that says so", async ({ page }) => {
	const response = await page.goto(`/s/${TOKEN}`);
	expect(response!.status()).toBe(404);
	expect(response!.headers()["x-robots-tag"]).toContain("noindex");
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("This chat isn't available");
});

test("a failed load can be tried again", async ({ page }) => {
	await openShared(page, 500, { error: "x" });
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("The chat didn't load");
	await page.unroute(`**/api/v1/shared/${TOKEN}`);
	await page.route(`**/api/v1/shared/${TOKEN}`, (route) => route.fulfill({ json: CHAT }));
	await page.getByRole("button", { name: "Try again" }).click();
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("Green tea");
});

const fakeClerk = `window.Clerk = {
	loaded: true,
	user: { id: "user_e2e", fullName: "Test User", imageUrl: null },
	session: { getToken: async () => "e2e-token" },
	load: async () => {},
	addListener: () => () => {},
	openSignIn: () => {},
	openSignUp: () => {},
	signOut: async () => {},
};`;

test("share, copy and stop from the sidebar", async ({ page, context }) => {
	await context.grantPermissions(["clipboard-read", "clipboard-write"]);
	const summary = { id: "c1", title: "Green tea", pinned: false, folderId: null, createdAt: 1, updatedAt: 2 };
	let share: object | null = null;
	await page.route("https://clerk.eleenai.xyz/**", (route) => route.fulfill({ contentType: "application/javascript", body: fakeClerk }));
	await page.route("**/api/v1/consent", (route) =>
		route.fulfill({ json: { consent: { history: true, memory: false, policyVersion: 1, updatedAt: 1 }, policyVersion: 1 } }),
	);
	await page.route(/\/api\/v1\/(conversations|folders)(\/|\?|$)/, (route) => {
		const url = new URL(route.request().url());
		if (url.pathname === "/api/v1/folders") return route.fulfill({ json: { folders: [] } });
		if (url.pathname.endsWith("/share")) {
			const method = route.request().method();
			if (method === "DELETE") {
				share = null;
				return route.fulfill({ status: 204 });
			}
			if (method === "POST") share = { url: URL_, leafId: "a1", outdated: false, createdAt: 1, updatedAt: 1 };
			return route.fulfill({ json: { share } });
		}
		return route.fulfill({ json: { conversations: url.searchParams.get("deleted") ? [] : [summary], nextCursor: null } });
	});

	await page.goto("/");
	const row = page.locator("#sidebar .sidebar-item", { hasText: "Green tea" });
	await row.hover();
	await row.getByRole("button", { name: "Options for Green tea" }).click();
	await page.getByRole("menuitem", { name: "Share link" }).click();
	const dialog = page.getByRole("dialog", { name: "Share this chat" });
	await dialog.getByRole("button", { name: "Create link" }).click();
	await expect(dialog.getByLabel("Link to this chat")).toHaveValue(URL_);
	await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(URL_);
	await dialog.getByRole("button", { name: "Stop sharing" }).click();
	await expect(dialog.getByRole("button", { name: "Create link" })).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(dialog).toHaveCount(0);
});
