/**
 * The workspace views in a real browser: the sidebar's Library, Images,
 * Scheduled and Projects links, their URLs, and Back/Forward between them
 * and the chat. Signed-in state is the stand-in Clerk from sidebar.spec.ts;
 * every workspace route is served from in-memory lists here.
 */
import { expect, test, type Page } from "@playwright/test";

const PROJECT_ID = "11111111-1111-4111-8111-111111111111";

function fakeClerk(signedIn: boolean): string {
	const user = signedIn ? `{ id: "user_e2e", fullName: "Test User", imageUrl: null }` : "null";
	const session = signedIn ? `{ getToken: async () => "e2e-token" }` : "null";
	return `window.Clerk = {
		loaded: true,
		user: ${user},
		session: ${session},
		load: async () => {},
		addListener: () => () => {},
		openSignIn: () => {},
		openSignUp: () => {},
		signOut: async () => {},
	};`;
}

interface Api {
	posts: { path: string; body: unknown }[];
	projects: Record<string, unknown>[];
}

async function mockApi(page: Page, { signedIn = true }: { signedIn?: boolean } = {}): Promise<Api> {
	const api: Api = {
		posts: [],
		projects: [
			{ id: PROJECT_ID, name: "Launch plan", description: "Q1 launch", instructions: "Be brief.", chatCount: 1, createdAt: 1, updatedAt: Date.now() },
		],
	};
	await page.route("https://clerk.eleenai.xyz/**", (route) =>
		route.fulfill({ contentType: "application/javascript", body: fakeClerk(signedIn) }),
	);
	await page.route("**/api/v1/keys", (route) => route.fulfill({ json: { keys: [] } }));
	await page.route("**/api/v1/consent", (route) =>
		route.fulfill({ json: { consent: { history: true, memory: false, policyVersion: 1, updatedAt: 1 }, policyVersion: 1 } }),
	);
	await page.route(/\/api\/v1\/(conversations|folders)(\/|\?|$)/, (route) => {
		const path = new URL(route.request().url()).pathname;
		if (path.endsWith("/folders")) return route.fulfill({ json: { folders: [] } });
		return route.fulfill({
			json: { conversations: [{ id: "c1", title: "Tea brewing guide", pinned: false, folderId: null, createdAt: 1, updatedAt: 2 }], nextCursor: null },
		});
	});
	await page.route(/\/api\/v1\/projects(\/|$)/, async (route) => {
		const request = route.request();
		const path = new URL(request.url()).pathname;
		if (request.method() === "POST" && path === "/api/v1/projects") {
			const body = JSON.parse(request.postData() ?? "{}") as Record<string, unknown>;
			api.posts.push({ path, body });
			const project = { id: "22222222-2222-4222-8222-222222222222", description: "", instructions: "", chatCount: 0, createdAt: 3, updatedAt: 3, ...body };
			api.projects.push(project);
			return route.fulfill({ status: 201, json: { project } });
		}
		const id = path.split("/")[4];
		if (id) {
			const project = api.projects.find((p) => p.id === id);
			if (!project) return route.fulfill({ status: 404, json: { error: "not found" } });
			return route.fulfill({
				json: {
					project: {
						...project,
						files: [],
						chats: id === PROJECT_ID ? [{ id: "c9", title: "Pricing page draft", pinned: false, folderId: null, createdAt: 1, updatedAt: 2, projectId: id }] : [],
					},
				},
			});
		}
		return route.fulfill({ json: { projects: api.projects } });
	});
	await page.route("**/api/v1/media", (route) =>
		route.fulfill({
			json: {
				items: [{ id: "m1", kind: "image", prompt: "a red fox at dawn", model: "flux", url: "/api/media/file/m1?sig=x", createdAt: Date.now() }],
			},
		}),
	);
	await page.route("**/api/media/file/**", (route) =>
		// A 1×1 transparent PNG.
		route.fulfill({
			contentType: "image/png",
			body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64"),
		}),
	);
	await page.route("**/api/v1/scheduled", (route) =>
		route.fulfill({
			json: {
				tasks: [
					{
						id: "t1",
						title: "Morning brief",
						prompt: "Three ideas for today.",
						model: null,
						cadence: "daily",
						minute: 30,
						hour: 8,
						weekday: 1,
						tzOffset: 0,
						enabled: true,
						nextRunAt: Date.now() + 3_600_000,
						conversationId: "c5",
						lastRunAt: Date.now() - 60_000,
						lastStatus: "ok",
						unread: true,
						createdAt: 1,
						updatedAt: 1,
					},
				],
			},
		}),
	);
	await page.route("**/api/v1/usage", (route) =>
		route.fulfill({
			json: {
				usage: {
					quotas: [
						{ bucket: "chat", used: 50, limit: 200 },
						{ bucket: "image", used: 5, limit: 50 },
					],
					resetSeconds: 1500,
					credits: 0,
					plan: "free",
				},
			},
		}),
	);
	return api;
}

const nav = (page: Page) => page.getByRole("navigation", { name: "Workspace" });

test.use({ reducedMotion: "reduce" });

test("the sidebar links open each view at its own URL, and Back returns to the chat", async ({ page }) => {
	await mockApi(page);
	await page.goto("/");
	await expect(nav(page).getByRole("button", { name: "Projects" })).toBeVisible();

	await nav(page).getByRole("button", { name: "Projects" }).click();
	await expect(page).toHaveURL(/\/projects$/);
	await expect(page.getByRole("heading", { level: 1, name: "Projects" })).toBeVisible();
	await expect(page.locator("#workspace")).toBeVisible();
	await expect(page.locator(".gateway-container")).toBeHidden();
	await expect(nav(page).getByRole("button", { name: "Projects" })).toHaveAttribute("aria-current", "page");
	await expect(page.getByRole("button", { name: /Launch plan/ })).toBeVisible();

	await nav(page).getByRole("button", { name: "Images" }).click();
	await expect(page).toHaveURL(/\/images$/);
	await expect(page.getByRole("button", { name: /a red fox at dawn/ })).toBeVisible();

	await page.goBack();
	await expect(page).toHaveURL(/\/projects$/);
	await page.goBack();
	await expect(page).toHaveURL(/\/$/);
	await expect(page.locator("#workspace")).toBeHidden();
	await expect(page.locator(".message-input")).toBeVisible();
});

test("a new project is created from the dialog and opens its page", async ({ page }) => {
	const api = await mockApi(page);
	await page.goto("/projects");
	await page.getByRole("button", { name: "New project" }).first().click();
	const dialog = page.getByRole("dialog", { name: "New project" });
	await dialog.getByLabel("Name").fill("Research");
	await dialog.getByLabel("Instructions").fill("Cite sources.");
	await dialog.getByRole("button", { name: "Create project" }).click();

	await expect(page).toHaveURL(/\/projects\/22222222-2222-4222-8222-222222222222$/);
	await expect(page.getByRole("heading", { level: 1, name: "Research" })).toBeVisible();
	expect(api.posts).toEqual([{ path: "/api/v1/projects", body: { name: "Research", description: "", instructions: "Cite sources." } }]);
});

test("a project page lists its chats, instructions and files", async ({ page }) => {
	await mockApi(page);
	await page.goto(`/projects/${PROJECT_ID}`);
	await expect(page.getByRole("heading", { level: 1, name: "Launch plan" })).toBeVisible();
	await expect(page.getByRole("button", { name: /Pricing page draft/ })).toBeVisible();
	await expect(page.getByText("Be brief.")).toBeVisible();
	await expect(page.getByRole("button", { name: "Add file" })).toBeEnabled();
	await page.screenshot({ path: "test-results/workspace-project.png", fullPage: true });
});

test("Scheduled lists tasks, and an unread answer is badged in the sidebar", async ({ page }) => {
	await mockApi(page);
	await page.goto("/scheduled");
	await expect(page.getByRole("heading", { level: 1, name: "Scheduled" })).toBeVisible();
	await expect(page.getByText("Morning brief")).toBeVisible();
	await expect(page.getByText("New answer").first()).toBeVisible();
	await expect(nav(page).locator(".sidebar-nav-badge")).toBeVisible();
	await page.screenshot({ path: "test-results/workspace-scheduled.png", fullPage: true });
});

test("the Library gathers everything, and its tabs, search, sort and layout narrow it", async ({ page }) => {
	await mockApi(page);
	await page.goto("/library");
	await expect(page.getByRole("heading", { level: 1, name: "Your library" })).toBeVisible();
	const panel = page.getByRole("tabpanel");
	const cards = panel.locator(".lib-card");
	await expect(page.getByRole("tab", { name: "Recents" })).toHaveAttribute("aria-selected", "true");
	await expect(cards).toHaveCount(4);
	await expect(panel.locator(".lib-card", { hasText: "Morning brief" })).toContainText("New answer");
	await expect(panel.locator(".lib-card img")).toHaveCount(1);
	await page.screenshot({ path: "test-results/library-grid.png", fullPage: true });

	// Arrow keys move between tabs; the tab is kept in the URL.
	await page.getByRole("tab", { name: "Recents" }).focus();
	await page.keyboard.press("ArrowRight");
	await expect(page.getByRole("tab", { name: "Projects" })).toHaveAttribute("aria-selected", "true");
	await expect(page).toHaveURL(/\/library\?tab=projects$/);
	await expect(cards).toHaveCount(1);
	await page.reload();
	await expect(page.getByRole("tab", { name: "Projects" })).toHaveAttribute("aria-selected", "true");

	// Ctrl+F searches the library rather than the page.
	await page.getByRole("tab", { name: "Recents" }).click();
	await page.keyboard.press("Control+f");
	await expect(page.getByRole("searchbox", { name: "Search your library" })).toBeFocused();
	await page.keyboard.type("tea");
	await expect(cards).toHaveCount(1);
	await expect(cards.first()).toContainText("Tea brewing guide");
	await page.keyboard.press("Escape");
	await expect(cards).toHaveCount(4);

	// The type filter, the sort and the list layout.
	await page.getByRole("button", { name: "Type", exact: true }).click();
	await page.getByRole("menuitemradio", { name: "Scheduled task" }).click();
	await expect(cards).toHaveCount(1);
	await page.getByRole("button", { name: "Scheduled task", exact: true }).click();
	await page.getByRole("menuitemradio", { name: "All types" }).click();
	await page.getByRole("button", { name: "Recent activity", exact: true }).click();
	await page.getByRole("menuitemradio", { name: "Name" }).click();
	await expect(cards.first()).toContainText("a red fox at dawn");
	await page.getByRole("button", { name: "List view" }).click();
	await expect(page.getByRole("button", { name: "List view" })).toHaveAttribute("aria-pressed", "true");
	await expect(panel.locator(".lib-row")).toHaveCount(4);
	await page.reload();
	await expect(panel.locator(".lib-row")).toHaveCount(4);
	await page.screenshot({ path: "test-results/library-list.png", fullPage: true });

	// Opening a project card goes to its page.
	await panel.locator(".lib-row", { hasText: "Launch plan" }).click();
	await expect(page).toHaveURL(new RegExp(`/projects/${PROJECT_ID}$`));
});

test("the Library's New menu opens the project form", async ({ page }) => {
	await mockApi(page);
	await page.goto("/library");
	await page.getByRole("button", { name: "New", exact: true }).click();
	await expect(page.getByRole("menuitem")).toHaveText(["Chat", "Project", "Scheduled task"]);
	await page.getByRole("menuitem", { name: "Project" }).click();
	await expect(page.getByRole("dialog", { name: "New project" })).toBeVisible();
	await page.keyboard.press("Escape");
	await page.getByRole("button", { name: "New", exact: true }).click();
	await page.getByRole("menuitem", { name: "Scheduled task" }).click();
	await expect(page.getByRole("dialog", { name: "New task" })).toBeVisible();
});

test("the account menu at the foot of the sidebar replaces the corner's name and Logout", async ({ page }) => {
	await mockApi(page);
	await page.goto("/");
	const account = page.getByRole("button", { name: "Account: Test User" });
	await expect(account).toBeVisible();
	await expect(account).toContainText("Free");
	await expect(account).toContainText("TU");
	await expect(page.locator("#logout-button")).toBeHidden();

	await account.click();
	const menu = page.getByRole("menu");
	await expect(menu.getByRole("menuitem")).toHaveText([
		/Settings/,
		/Usage\s*25%/,
		/Language/,
		/Help/,
		"View all plans",
		"Get the app",
		"API keys",
		"Logout",
	]);
	await page.screenshot({ path: "test-results/account-menu.png" });

	// Usage: this hour's quotas.
	await menu.getByRole("menuitem", { name: "Usage" }).click();
	const usage = page.getByRole("dialog", { name: "Usage" });
	await expect(usage).toContainText("Limits reset in 25 min");
	await expect(usage.locator(".usage-item").first()).toContainText("Messages50 of 200");
	await usage.getByRole("button", { name: "Close" }).click();
	await expect(usage).toBeHidden();

	// Plans: Free is current.
	await account.click();
	await page.getByRole("menuitem", { name: "View all plans" }).click();
	const plans = page.getByRole("dialog", { name: "Plans" });
	await expect(plans.locator(".plan-card.is-current")).toContainText("Free");
	await expect(plans).toContainText("200 messages an hour");
	await page.keyboard.press("Escape");

	// Language is a submenu with the current one checked.
	await account.click();
	await page.getByRole("menuitem", { name: "Language" }).click();
	await expect(page.getByRole("menuitemradio", { name: "English" })).toHaveAttribute("aria-checked", "true");
	await page.keyboard.press("Escape");

	// Ctrl+Shift+, opens Settings.
	await page.keyboard.press("Control+Shift+Comma");
	await expect(page.getByRole("dialog", { name: "Memory and privacy" })).toBeVisible();
});

test("a guest on a workspace URL is asked to sign in", async ({ page }) => {
	await mockApi(page, { signedIn: false });
	await page.goto("/images");
	await expect(page.getByText("Sign in to use Images.")).toBeVisible();
});
