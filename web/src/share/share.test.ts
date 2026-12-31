import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SHARE_STRINGS } from "../i18n/share";
import { resetHistoryState, setHistoryState } from "../history/state";
import type { SharedChat, ShareInfo } from "../../../src/shared/share";
import { openShareDialog } from "./dialog";
import { drawChat, drawProblem } from "./page";

const settle = async () => {
	for (let i = 0; i < 12; i++) await Promise.resolve();
	await new Promise((resolve) => setTimeout(resolve, 0));
};

afterEach(() => {
	document.body.replaceChildren();
	document.documentElement.lang = "en";
	resetHistoryState();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe("strings", () => {
	it("say the same placeholders in both languages", () => {
		const holes = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
		for (const key of Object.keys(SHARE_STRINGS.en) as (keyof typeof SHARE_STRINGS.en)[]) {
			expect(SHARE_STRINGS.ar[key], key).toBeTruthy();
			expect(holes(SHARE_STRINGS.ar[key]), key).toEqual(holes(SHARE_STRINGS.en[key]));
		}
	});
});

describe("the public page", () => {
	const draw = (chat: Partial<SharedChat>) => {
		const main = document.createElement("main");
		drawChat(main, { title: "T", sharedAt: Date.UTC(2026, 11, 31), messages: [], ...chat });
		return main;
	};

	it("draws text and markup from strangers as text", () => {
		const main = draw({
			title: "<img src=x onerror=alert(1)>",
			messages: [
				{ role: "user", content: "<b>hi</b>" },
				{ role: "assistant", content: "<img src=x onerror=alert(1)>\n\n![p](https://evil.test/a.png) [x](javascript:alert(1))" },
			],
		});
		expect(main.querySelector("img, b, script")).toBeNull();
		expect(main.querySelector("h1")!.textContent).toBe("<img src=x onerror=alert(1)>");
		expect([...main.querySelectorAll("a")].some((a) => a.href.startsWith("javascript:"))).toBe(false);
	});

	it("leaves out the model's control markers", () => {
		const main = draw({ messages: [{ role: "assistant", content: "Answer.\n[SUGGEST]More?|Why?[/SUGGEST][IMG_GEN]a cube[/IMG_GEN]" }] });
		expect(main.querySelector(".shared-body")!.textContent).toBe("Answer.");
	});

	it("shows a made page as its source and never runs it", () => {
		const main = draw({ messages: [{ role: "assistant", content: '<artifact kind="website" title="Login">\n<h1>Sign in</h1>\n</artifact>' }] });
		expect(main.querySelector("iframe")).toBeNull();
		expect(main.querySelector("details summary")!.textContent).toContain("Login");
		expect(main.querySelector("details code")!.textContent).toBe("<h1>Sign in</h1>");
	});

	it("counts attached files without naming them", () => {
		const main = draw({ messages: [{ role: "user", content: "See", attachments: 2 }] });
		expect(main.querySelector(".shared-files")!.textContent).toBe("2 attached files, not shared");
	});

	it("offers another try only when one could help", () => {
		const main = document.createElement("main");
		drawProblem(main, "missingTitle", "missing");
		expect(main.querySelector("button")).toBeNull();
		const retry = vi.fn();
		drawProblem(main, "errorTitle", "error", retry);
		main.querySelector("button")!.click();
		expect(retry).toHaveBeenCalledOnce();
	});
});

describe("the dialog", () => {
	const URL_ = `https://eleenai.xyz/s/${"a".repeat(22)}`;
	const info = (over: Partial<ShareInfo> = {}): ShareInfo => ({ url: URL_, leafId: "a1", outdated: false, createdAt: 1, updatedAt: 1, ...over });
	let calls: { method: string; path: string; body: unknown }[];
	let answers: Response[];
	let copied: string[];

	const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
	const press = async (label: string) => {
		const button = [...document.querySelectorAll<HTMLButtonElement>("dialog button")].find((b) => b.textContent === label);
		expect(button, label).toBeTruthy();
		button!.click();
		await settle();
	};

	beforeEach(() => {
		calls = [];
		answers = [];
		copied = [];
		vi.stubGlobal("fetch", async (url: URL, init: RequestInit) => {
			calls.push({ method: init.method!, path: new URL(url).pathname, body: init.body ? JSON.parse(init.body as string) : undefined });
			return answers.shift() ?? json({}, 500);
		});
		vi.spyOn(navigator.clipboard, "writeText").mockImplementation(async (text) => void copied.push(text));
	});

	it("says what will be public and shares nothing until asked", async () => {
		answers = [json({ share: null }), json({ share: info() })];
		openShareDialog("c1");
		await settle();
		expect(calls.map((c) => c.method)).toEqual(["GET"]);
		expect(document.querySelector("dialog")!.textContent).toContain("Anyone with the link can read this chat");

		await press("Create link");
		expect(calls[1]).toEqual({ method: "POST", path: "/api/v1/conversations/c1/share", body: {} });
		expect(document.querySelector<HTMLInputElement>(".share-link")!.value).toBe(URL_);
		expect(copied).toEqual([URL_]);
	});

	it("shares the branch on screen when the chat is open", async () => {
		setHistoryState({ signedIn: true, historyOn: true, conversationId: "c1", activeLeafId: "a2" });
		answers = [json({ share: info() }), json({ share: info({ leafId: "a2" }) })];
		openShareDialog("c1");
		await settle();
		// The server thinks it is current; the page knows the branch moved.
		await press("Update link");
		expect(calls[1]!.body).toEqual({ leafId: "a2" });
		expect(document.querySelector(".share-stale")).toBeNull();
	});

	it("stops sharing, and offers a new link", async () => {
		answers = [json({ share: info() }), new Response(null, { status: 204 })];
		openShareDialog("c1");
		await settle();
		await press("Stop sharing");
		expect(calls[1]!.method).toBe("DELETE");
		expect(document.querySelector(".share-link")).toBeNull();
		expect(document.querySelector("dialog")!.textContent).toContain("Create link");
	});

	it("keeps its buttons and says why when a request fails", async () => {
		answers = [json({ share: null }), json({ error: "busy" }, 409)];
		openShareDialog("c1");
		await settle();
		await press("Create link");
		expect(document.querySelector("[role=alert]")!.textContent).toBe("Wait for the reply to finish, then share the chat.");
		expect([...document.querySelectorAll<HTMLButtonElement>("dialog button")].every((b) => !b.disabled)).toBe(true);
	});
});
