/**
 * The code checker's side of the page (web/src/chat/check.ts) in a real
 * browser: the tests run in the real sandbox, the server's answers are
 * stand-ins. No model is reached.
 */
import { expect, test, type Page } from "@playwright/test";

const answer = (body: string, note: string) => `Here it is:\n\n\`\`\`js\nfunction half(n) {\n  // ${note}\n  if (n % 2) {\n    throw new RangeError("odd");\n  }\n  const result = ${body};\n  return result;\n}\nconsole.log("demo", half(4));\n\`\`\``;
const WRONG = answer("n / 3", "draft");
const RIGHT = answer("n / 2", "corrected");
// Written the ways models write them: a helper's result asserted, an error kept.
const TESTS = [
	{ name: "halves <b>even</b> numbers", code: "assert(equal(half(4), 2), 'half of 4');" },
	{ name: "refuses odd numbers", code: "const error = await throws(() => half(3)); assert(error instanceof RangeError);" },
];
const ISSUE = { severity: "serious", text: "half(4) gives 1.33 <img src=x onerror=alert(1)>" };

type Post = { step: string; body: Record<string, any> };

async function open(page: Page, draft: string, options: { lang?: string; width?: number; replaced?: boolean; hang?: string } = {}) {
	const posts: Post[] = [];
	const errors: string[] = [];
	page.on("console", (m) => {
		if (m.type() !== "error" || !/Content.Security|Uncaught/i.test(m.text())) return;
		// In production the zone adds two scripts to every page, the sandbox's frame too, whose policy rightly blocks them.
		if (/^Loading the script 'https:\/\/(?:[\w.-]+\/cdn-cgi\/challenge-platform\/|static\.cloudflareinsights\.com\/)/.test(m.text())) return;
		errors.push(m.text());
	});
	await page.setViewportSize({ width: options.width ?? 1280, height: 900 });
	await page.addInitScript((lang) => localStorage.setItem("eleen.lang", lang), options.lang ?? "en");
	await page.route("**/api/chat/guest", (route) =>
		route.fulfill({
			headers: { "content-type": "text/event-stream" },
			body: `event: meta\ndata: ${JSON.stringify({ id: "x", model: "@cf/google/gemma-4-26b-a4b-it", codeCheck: true })}\n\nevent: token\ndata: ${JSON.stringify({ text: draft })}\n\nevent: done\ndata: {}\n\n`,
		}),
	);
	await page.route("**/api/v1/code/checks**", async (route) => {
		const step = /checks(?:\/[^/]+\/(\w+))?$/.exec(new URL(route.request().url()).pathname)?.[1] ?? "start";
		const body = route.request().postDataJSON();
		posts.push({ step, body });
		if (step === options.hang) return;
		const passed = (body.results ?? []).every((result: { ok: boolean }) => result.ok);
		const json = {
			start: { id: "3f0c1b7e-7a55-4a39-9d4a-0a4a3c1c2b11", tests: TESTS },
			review: { judged: true, issues: passed ? [] : [ISSUE], setAside: [], fix: !passed },
			fix: { revision: RIGHT },
			finish: { replaced: options.replaced ?? true, issues: [] },
		}[step];
		await route.fulfill({ json });
	});
	await page.goto("/");
	await expect(page.locator("#send-button svg.icon")).toHaveCount(1);
	await page.locator("#user-input").fill("Write a function half(n)");
	await page.locator("#send-button").click();
	return { posts, errors, panel: page.locator(".code-check") };
}

test("a right draft is tested in the sandbox and kept", async ({ page }) => {
	const { posts, errors, panel } = await open(page, RIGHT);
	await expect(panel).toHaveAttribute("data-state", "ok");
	await expect(panel.locator(".code-check-status")).toHaveText("Tested: 2 of 2 tests passed");
	expect(posts.map((post) => post.step)).toEqual(["start", "review"]);
	expect(posts[1]!.body.results).toEqual([{ ok: true }, { ok: true }]);
	await panel.locator("summary").click();
	await expect(panel.locator(".code-check-tests li")).toHaveCount(2);
	await expect(panel.locator("b, img")).toHaveCount(0);
	await expect(page.locator('iframe[src="/code-frame"]')).toHaveCount(0);
	expect(errors).toEqual([]);
});

for (const [name, lang, width] of [["desktop", "en", 1280], ["Arabic phone", "ar", 412]] as const) {
	test(`a wrong draft is replaced by the correction (${name})`, async ({ page }, info) => {
		const { posts, errors, panel } = await open(page, WRONG, { lang, width });
		await expect(panel).toHaveAttribute("data-state", "ok");
		expect(posts.map((post) => post.step)).toEqual(["start", "review", "fix", "finish"]);
		expect(posts[1]!.body.results[0]).toMatchObject({ ok: false });
		expect(posts[1]!.body.results[1]).toEqual({ ok: true });
		expect(posts[3]!.body.results).toEqual([{ ok: true }, { ok: true }]);
		await expect(page.locator(".code-block")).toHaveCount(1);
		await expect(page.locator(".code-block")).toContainText("corrected");
		for (const summary of await panel.locator("summary").all()) await summary.click();
		await expect(panel.locator(".code-check-draft")).toContainText("n / 3");
		await expect(panel.locator("img")).toHaveCount(0);
		expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
		// Laid out for the reader's language, whatever the reply is written in.
		await expect(panel).toHaveCSS("direction", lang === "ar" ? "rtl" : "ltr");
		await panel.scrollIntoViewIfNeeded();
		await page.screenshot({ path: info.outputPath("corrected.png") });
		expect(errors).toEqual([]);
	});
}

test("a correction that is no better leaves the draft, with what was found", async ({ page }) => {
	const { panel } = await open(page, WRONG, { replaced: false });
	await expect(panel).toHaveAttribute("data-state", "warn");
	await expect(panel.locator(".code-check-status")).toHaveText("Checking found possible problems: 1 of 2 tests passed");
	await expect(page.locator(".code-block")).toContainText("draft");
});

test("Skip ends the check and leaves the reply alone", async ({ page }) => {
	const { panel } = await open(page, WRONG, { hang: "review" });
	await expect(panel).toHaveAttribute("data-state", "running");
	await panel.locator(".code-check-skip").click();
	await expect(panel).toHaveCount(0);
	await expect(page.locator(".code-block")).toContainText("draft");
});
