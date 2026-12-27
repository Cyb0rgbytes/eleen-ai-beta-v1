/**
 * The Create menu and artifacts (2026-12) in a real browser: + Create opens
 * a flyout with preview drawings; choosing Doc starts a chat that asks for
 * a doc; the reply's <artifact> becomes a card, and the card opens the
 * preview panel, whose sandboxed frame (the real /artifact-frame route)
 * draws the HTML without reaching this page.
 *
 * Signed-in state is the stand-in Clerk from the other specs; the chat
 * reply is a crafted stream, so nothing reaches a model.
 */
import { expect, test, type Page } from "@playwright/test";

const v2 = (frames: [string, unknown][]) =>
	frames.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join("");

function fakeClerk(): string {
	return `window.Clerk = {
		loaded: true,
		user: { id: "user_e2e", fullName: "Test User", imageUrl: null },
		session: { getToken: async () => "e2e-token" },
		load: async () => {},
		addListener: () => () => {},
		openSignIn: () => {},
		openSignUp: () => {},
		signOut: async () => {},
	};`;
}

const ARTIFACT_HTML =
	'<!doctype html><html><body><h1 id="memo">Launch memo</h1>' +
	"<script>document.getElementById('memo').dataset.ran = 'yes';" +
	"try { parent.document.title = 'escaped'; } catch (e) { document.body.dataset.blocked = 'yes'; }</script>" +
	"</body></html>";

async function mockApi(page: Page, html = ARTIFACT_HTML): Promise<Record<string, unknown>[]> {
	const chats: Record<string, unknown>[] = [];
	await page.route("https://clerk.eleenai.xyz/**", (route) =>
		route.fulfill({ contentType: "application/javascript", body: fakeClerk() }),
	);
	await page.route("**/api/v1/consent", (route) =>
		route.fulfill({ json: { consent: { history: true, memory: false, policyVersion: 1, updatedAt: 1 }, policyVersion: 1 } }),
	);
	await page.route("**/api/v1/folders**", (route) => route.fulfill({ json: { folders: [] } }));
	await page.route(/\/api\/v1\/conversations(\/[^?]*)?(\?.*)?$/, (route) =>
		route.fulfill({ json: { conversations: [], nextCursor: null } }),
	);
	await page.route("**/api/v1/scheduled", (route) => route.fulfill({ json: { tasks: [] } }));
	await page.route("**/api/v1/usage", (route) =>
		route.fulfill({ json: { usage: { quotas: [], resetSeconds: 0, credits: 0, plan: "free" } } }),
	);
	await page.route("**/api/chat", async (route) => {
		chats.push(JSON.parse(route.request().postData() ?? "{}") as Record<string, unknown>);
		await route.fulfill({
			headers: { "content-type": "text/event-stream" },
			body: v2([
				["meta", { model: "m", protocol: 2, conversationId: "c1", userMessageId: "u1", assistantMessageId: "a1" }],
				["token", { text: 'Here is your memo.\n\n<artifact kind="doc" title="Launch memo">\n' }],
				["token", { text: `${html}\n</artifact>\n\nWant changes?` }],
				["usage", { completionTokens: 30 }],
				["done", {}],
			]),
		});
	});
	return chats;
}

test.use({ reducedMotion: "reduce", viewport: { width: 1400, height: 900 } });

test("Create › Doc starts a doc chat whose artifact opens in a sandboxed preview", async ({ page }) => {
	const chats = await mockApi(page);
	await page.goto("/");
	await expect(page.locator("html")).toHaveAttribute("data-auth", "signed-in");

	const create = page.getByRole("button", { name: "Create" });
	await create.click();
	const menu = page.getByRole("menu");
	await expect(menu.getByRole("menuitem")).toHaveCount(10);
	await menu.getByRole("menuitem", { name: /Slides/ }).hover();
	await expect(page.locator(".create-preview .create-mock.is-slides")).toBeVisible();
	await expect(page.locator(".create-preview-hint")).toHaveText("Pitches, reviews, talks");
	await page.screenshot({ path: "test-results/create-menu.png" });

	await menu.getByRole("menuitem", { name: /Doc/ }).click();
	await expect(menu).toBeHidden();
	await expect(page.locator(".create-chip")).toContainText("Doc");
	const input = page.locator("#user-input");
	await expect(input).toBeFocused();
	await expect(input).toHaveAttribute("placeholder", "Describe the doc you want…");

	await input.fill("A launch memo for the beta");
	await page.locator("#send-button").click();
	expect(chats[0]).toMatchObject({ artifact: "doc" });

	const card = page.locator(".artifact-card", { hasText: "Launch memo" });
	await expect(card).toBeEnabled();
	await expect(page.locator(".assistant-message")).toContainText("Want changes?");
	await expect(page.locator(".assistant-message")).not.toContainText("<artifact");

	// It opened by itself when the reply finished.
	const panel = page.locator("#artifact-panel");
	await expect(panel).toBeVisible();
	await expect(panel.getByRole("heading", { name: "Launch memo" })).toBeVisible();
	const frame = page.frameLocator("#artifact-panel iframe");
	await expect(frame.locator("#memo")).toHaveText("Launch memo");
	await expect(frame.locator("#memo")).toHaveAttribute("data-ran", "yes");
	await expect(frame.locator("body")).toHaveAttribute("data-blocked", "yes");
	expect(await page.title()).not.toBe("escaped");
	await page.screenshot({ path: "test-results/create-artifact.png" });

	await panel.getByRole("button", { name: "Code", exact: true }).click();
	await expect(panel.locator(".artifact-code")).toContainText("<h1 id=\"memo\">");

	await page.keyboard.press("Escape");
	await expect(panel).toBeHidden();
	await card.click();
	await expect(panel).toBeVisible();

	// The chip's ✕ goes back to a plain chat.
	await page.getByRole("button", { name: "Stop making a Doc" }).click();
	await expect(page.locator(".create-chip")).toBeHidden();
});

test("the Create menu is keyboard-driven, and More opens Whiteboard", async ({ page }) => {
	await mockApi(page);
	await page.goto("/");
	await expect(page.locator("html")).toHaveAttribute("data-auth", "signed-in");
	const create = page.getByRole("button", { name: "Create" });
	await create.focus();
	await page.keyboard.press("Enter");
	await expect(page.getByRole("menuitem", { name: /Doc/ })).toBeFocused();
	await page.keyboard.press("End");
	await expect(page.getByRole("menuitem", { name: /More/ })).toBeFocused();
	await page.keyboard.press("Enter");
	await expect(page.getByRole("menuitem", { name: /Whiteboard/ })).toBeFocused();
	await page.keyboard.press("Escape");
	await expect(page.getByRole("menu")).toBeHidden();
	await expect(create).toBeFocused();
});

test("a preview that fails says why, and offers to have it fixed", async ({ page }) => {
	const chats = await mockApi(page, "<!doctype html><html><body><p>Hi</p>\n<script>missing.call();</script></body></html>");
	await page.goto("/");
	await expect(page.locator("html")).toHaveAttribute("data-auth", "signed-in");
	await page.getByRole("button", { name: "Create" }).click();
	await page.getByRole("menuitem", { name: /Doc/ }).click();
	await page.locator("#user-input").fill("A memo");
	await page.locator("#send-button").click();

	const problem = page.locator(".artifact-problem");
	await expect(problem).toContainText("missing is not defined");
	await page.screenshot({ path: "test-results/preview-error.png" });
	await problem.getByRole("button").click();
	await expect(page.locator("#artifact-panel")).toBeHidden();
	await expect(page.locator("#user-input")).toHaveValue(/missing is not defined[\s\S]*Fix it/);
	// Drafted, not sent.
	expect(chats).toHaveLength(1);
});
