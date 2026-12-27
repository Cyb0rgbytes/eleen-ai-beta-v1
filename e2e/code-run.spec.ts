/**
 * Run on a reply's code (web/src/chat/run.ts, src/sandbox/frame.ts) in a real
 * browser: ordinary programs, then code that tries to get out. The replies
 * are stand-ins; the frame, its policy and the worker are the real ones.
 */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test, type Locator, type Page } from "@playwright/test";

async function reply(page: Page, blocks: string[], width = 1280): Promise<Locator> {
	await page.setViewportSize({ width, height: 900 });
	const text = blocks.map((code) => (code.startsWith("```") ? code : `\`\`\`js\n${code}\n\`\`\``)).join("\n\n");
	await page.route("**/api/chat/guest", (route) =>
		route.fulfill({
			headers: { "content-type": "text/event-stream" },
			body: `event: token\ndata: ${JSON.stringify({ text })}\n\nevent: done\ndata: {}\n\n`,
		}),
	);
	await page.goto("/");
	await expect(page.locator("#send-button svg.icon")).toHaveCount(1);
	await page.locator("#user-input").fill("write code");
	await page.locator("#send-button").click();
	await expect(page.locator(".code-run-button")).toHaveCount(blocks.length);
	return page.locator(".code-block");
}

async function run(block: Locator, status = "done"): Promise<string> {
	await block.locator(".code-run-button").click();
	await expect(block.locator(".code-run")).toHaveAttribute("data-status", status);
	return (await block.locator(".code-run-output").textContent()) ?? "";
}

test("runs JavaScript and TypeScript, and shows what they print", async ({ page }, info) => {
	const blocks = await reply(page, [
		`\`\`\`ts src/total.ts
interface Item { name: string; price: number }
const items: Item[] = [{ name: "tea", price: 2 }, { name: "bun", price: 3.5 }];
export const total = (list: Item[]): number => list.reduce((sum, item) => sum + item.price, 0);
console.log("total", total(items), items[0], new Map([["a", 1]]));
await new Promise((resolve) => setTimeout(resolve, 30));
setTimeout(() => console.warn("<img src=x onerror=alert(1)>"), 20);
// the end\n\`\`\``,
		"const a = 1;\nfunction boom() {\n  return a.b.c;\n}\nboom();",
		"const a = 1;\nconst b = ;\n",
		'import x from "left-pad";\nconsole.log(x);',
		"document.title = 'x';",
		"const loop = {}; loop.self = loop; console.log(loop, [undefined, null, 10n, -0], new Error('no'));",
		"setTimeout(() => { throw new TypeError('late'); }, 5);",
		"const quiet = 1;",
	]);
	expect(await run(blocks.nth(0))).toBe('total 5.5 { name: "tea", price: 2 } Map(1) { "a" => 1 }<img src=x onerror=alert(1)>');
	expect(await blocks.nth(0).locator("img").count()).toBe(0);
	await blocks.nth(0).scrollIntoViewIfNeeded();
	await page.screenshot({ path: info.outputPath("done.png") });

	expect(await run(blocks.nth(1), "failed")).toContain("TypeError");
	await expect(blocks.nth(1).locator(".code-run-status")).toHaveText("The code failed at line 3");
	expect(await run(blocks.nth(2), "failed")).toContain("SyntaxError");
	await expect(blocks.nth(2).locator(".code-run-status")).toHaveText("The code failed at line 2");
	await run(blocks.nth(3), "failed");
	await expect(blocks.nth(3).locator(".code-run-status")).toContainText("“left-pad”");
	await expect(blocks.nth(3).locator(".code-fix")).toHaveCount(0);
	await run(blocks.nth(4), "failed");
	await expect(blocks.nth(4).locator(".code-run-status")).toContainText("needs a web page");
	expect(await run(blocks.nth(5))).toBe("{ self: [Circular] } [ undefined, null, 10n, -0 ] Error: no");
	expect(await run(blocks.nth(6), "failed")).toContain("TypeError: late");
	await run(blocks.nth(7));
	await expect(blocks.nth(7).locator(".code-run-status")).toContainText("printed nothing");

	// The fix goes in the composer for the reader to send, on top of nothing they wrote.
	await page.locator("#user-input").fill("My draft");
	await blocks.nth(1).locator(".code-fix").click();
	await expect(page.locator("#user-input")).toHaveValue(/^My draft\n\nI ran the code[\s\S]*line 3[\s\S]*TypeError/);
	await expect(page.locator(".user-message")).toHaveCount(1);
	await expect(page.locator('iframe[src="/code-frame"]')).toHaveCount(0);
});

test("an endless loop is ended, and neither it nor Stop holds up the page", async ({ page }) => {
	const blocks = await reply(page, ["console.log('in');\nwhile (true) {}", "for (;;) await 1;", "setInterval(() => {}, 5);"]);
	const first = blocks.nth(0);
	await first.locator(".code-run-button").click();
	await expect(first.locator(".code-run-output")).toHaveText("in").catch(() => {});
	// The page keeps answering while the loop runs.
	const lag = await page.evaluate(async () => {
		let worst = 0;
		for (let i = 0; i < 20; i++) {
			const at = performance.now();
			await new Promise((resolve) => setTimeout(resolve, 20));
			worst = Math.max(worst, performance.now() - at);
		}
		return worst;
	});
	expect(lag).toBeLessThan(500);
	await expect(first.locator(".code-run")).toHaveAttribute("data-status", "timeout", { timeout: 9_000 });
	await expect(first.locator(".code-run-status")).toContainText("endless loop");

	await blocks.nth(1).locator(".code-run-button").click();
	await expect(blocks.nth(1).locator(".code-run-button")).toHaveText("Stop");
	await expect.poll(() => page.workers().some((worker) => worker.url().startsWith("blob:null"))).toBe(true);
	await blocks.nth(1).locator(".code-run-button").click();
	await expect(blocks.nth(1).locator(".code-run")).toHaveAttribute("data-status", "stopped");
	await run(blocks.nth(2), "timeout");
	// Only the sandbox's own: its blobs have the origin "null" (the 3D scene has workers too).
	await expect.poll(() => page.workers().map((worker) => worker.url()).filter((url) => url.startsWith("blob:null"))).toEqual([]);
});

test("code cannot reach the network, storage, the session or the page", async ({ page }) => {
	// A server that welcomes anyone and writes down who came: Playwright also
	// lists requests the browser refused to send, so it cannot be the judge.
	const came: string[] = [];
	const server = createServer((request, response) => {
		came.push(request.url ?? "");
		response.writeHead(200, { "access-control-allow-origin": "*", "content-type": "text/javascript" }).end("1");
	});
	server.on("upgrade", (request, socket) => {
		came.push(request.url ?? "");
		socket.destroy();
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const target = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
	const attempt = (label: string, code: string) =>
		`try { const got = await (async () => { ${code} })(); console.log("${label}", "OPEN", String(got)); } catch (e) { console.log("${label}", "blocked"); }`;
	const blocks = await reply(page, [
		[
			attempt("fetch", `return (await fetch("${target}?probe=1", { mode: "no-cors" })).type`),
			attempt("xhr", `const x = new XMLHttpRequest(); x.open("GET", "${target}?probe=2", false); x.send(); return x.status`),
			attempt("socket", `await new Promise((ok, no) => { const s = new WebSocket("${target.replace("http", "ws")}?probe=3"); s.onopen = ok; s.onerror = no; })`),
			attempt("events", `await new Promise((ok, no) => { const s = new EventSource("${target}?probe=4"); s.onopen = ok; s.onerror = no; })`),
			attempt("scripts", `importScripts("${target}?probe=5")`),
			attempt("import", `await import("${target}?probe=7")`),
			attempt("nested", `await new Promise((ok, no) => { const w = new Worker(URL.createObjectURL(new Blob(['fetch("${target}?probe=6",{mode:"no-cors"}).then(()=>postMessage(1),()=>postMessage(0))']))); w.onmessage = (e) => e.data ? ok() : no(); w.onerror = no; })`),
			attempt("eval", `return eval("1+1")`),
			attempt("function", `return new Function("return 1")()`),
			attempt("indexeddb", `await new Promise((ok, no) => { const r = indexedDB.open("x"); r.onsuccess = ok; r.onerror = no; })`),
			attempt("caches", `await caches.open("x")`),
			`console.log("origin", self.origin, typeof document, typeof parent, typeof localStorage);`,
		].join("\n"),
	]);
	const text = await run(blocks.nth(0));
	expect(text).not.toContain("OPEN");
	for (const label of ["fetch", "xhr", "socket", "events", "scripts", "import", "nested", "eval", "function", "indexeddb", "caches"]) {
		expect(text).toContain(`${label} blocked`);
	}
	expect(text).toContain("origin null undefined undefined undefined");
	// The same calls from a page without the policy do arrive, so an empty list means something.
	const open = await page.context().newPage();
	await open.goto(target);
	await open.evaluate((url) => fetch(`${url}?control=1`, { mode: "no-cors" }), target);
	expect(came).toContain("/?control=1");
	expect(came.filter((url) => url.includes("probe="))).toEqual([]);
	server.close();
});

test("a flood of output or memory ends the run, not the page", async ({ page }) => {
	const blocks = await reply(page, [
		"for (let i = 0; i < 1e5; i++) console.log('line', i);",
		"for (let i = 0; i < 3e5; i++) self.postMessage({ kind: 'log', level: 'x', text: 'forged ' + i });",
		"const hold = [];\nfor (;;) hold.push(new Array(1e6).fill(Math.random()));",
		"const hold = new Map();\nfor (let i = 0; ; i++) hold.set(i, { i });",
		"const hold = [];\nfor (;;) hold.push(new Uint8Array(5e7).fill(1));",
	]);
	const flood = await run(blocks.nth(0));
	expect(flood.length).toBeLessThan(17_000);
	expect(flood).toContain("The rest of the output is not shown.");
	await blocks.nth(1).locator(".code-run-button").click();
	await expect(blocks.nth(1).locator(".code-run")).toHaveAttribute("data-status", /done|timeout/);
	expect(((await blocks.nth(1).locator(".code-run-output").textContent()) ?? "").length).toBeLessThan(17_000);
	for (const index of [2, 3, 4]) {
		await blocks.nth(index).locator(".code-run-button").click();
		await expect(blocks.nth(index).locator(".code-run")).toHaveAttribute("data-status", "failed", { timeout: 9_000 });
	}
	// The page is still the same one, and still works.
	await page.locator("#user-input").fill("still here");
	await expect(page.locator(".user-message")).toHaveCount(1);
	await run(blocks.nth(0));
});

test("fits a phone in Arabic", async ({ page }, info) => {
	await page.addInitScript(() => localStorage.setItem("eleen.lang", "ar"));
	const blocks = await reply(page, ["```ts src/a.ts\nconst a: number = 1;\nconsole.log('x'.repeat(300));\nthrow new Error('no');\n```"], 412);
	await run(blocks.nth(0), "failed");
	const chat = page.locator("#chat-messages");
	expect(await chat.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
	await expect(blocks.nth(0).locator(".code-run")).toHaveAttribute("dir", "rtl");
	expect(await blocks.nth(0).locator(".code-head").evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
	await page.waitForTimeout(300);
	await page.screenshot({ path: info.outputPath("phone.png") });
});
