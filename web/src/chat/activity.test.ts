/**
 * Live activity in the page: the list itself (activity.ts), and how a turn
 * shows, folds, stores and drops it (activity-host.ts, controller.ts).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StreamEvent } from "../../../src/shared/stream";
import type { StoredMessage } from "../../../src/shared/history";

const saved = vi.hoisted(() => ({ detail: null as unknown }));
vi.mock("../history/api", () => ({ getConversation: vi.fn(async () => saved.detail), patchConversation: vi.fn(async () => ({})) }));
vi.mock("../auth/clerk", () => ({ isSignedIn: () => true, openSignIn: vi.fn() }));

const api = vi.hoisted(() => ({ events: [] as unknown[], gate: null as Promise<void> | null }));
vi.mock("../api/client", async (original) => {
	const real = await original<typeof import("../api/client")>();
	return {
		...real,
		streamChat: async function* () {
			for (const event of api.events) {
				if (event === "wait") await api.gate;
				else if (event instanceof Error) throw event;
				else yield event;
			}
		},
	};
});

const { createChat } = await import("./controller");
const { ApiError } = await import("../api/client");
const { renderActivity } = await import("./activity");
const { ACTIVITY_STRINGS } = await import("../i18n/activity");
const { getHistoryState, resetHistoryState, setHistoryState } = await import("../history/state");

const plan = { summary: "A todo app.", tasks: ["Write the markup", "Write the script"] };
const meta: StreamEvent = { type: "meta", data: { protocol: 2, model: "fast" } };
const token: StreamEvent = { type: "token", data: { text: "Hello" } };
const done: StreamEvent = { type: "done", data: {} };
const step = (id: string, kind: string, state: string, extra = {}) => ({ type: "activity", data: { id, kind, state, ...extra } }) as unknown as StreamEvent;
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

let page: HTMLElement;
beforeEach(() => {
	resetHistoryState();
	setHistoryState({ signedIn: true, historyOn: false });
	page = document.createElement("div");
	document.body.append(page);
	api.gate = null;
});
afterEach(() => {
	page.remove();
	document.documentElement.lang = "en";
});

const chat = () => createChat({ messages: page, onBusyChange: () => {}, emptyState: () => document.createElement("div"), labelFor: () => null });
const label = () => page.querySelector(".activity-label")?.textContent;
const rows = (selector: string) => [...page.querySelectorAll<HTMLElement>(`${selector} > li`)].map((li) => `${li.dataset.state}:${li.querySelector(".activity-text")!.textContent}`);

describe("a turn with activity", () => {
	it("shows the plan and each step while it runs, then folds to one line", async () => {
		let open!: () => void;
		api.gate = new Promise((resolve) => (open = resolve));
		api.events = [step("search-1", "search", "running", { detail: "todo apps" }), { type: "plan", data: plan }, step("search-1", "search", "done", { ms: 2100 }), step("write-2", "write", "running"), step("task-1", "task", "running"), meta, token, "wait", done];
		const sending = chat().sendMessage("Build a todo app");
		await settle();

		const details = page.querySelector<HTMLDetailsElement>(".activity")!;
		expect(details.open).toBe(true);
		expect(page.querySelector(".thinking-indicator")).toBeNull();
		expect(label()).toBe("Task 1 of 2: Write the markup");
		expect(rows(".activity-tasks")).toEqual(["running:Write the markup", "waiting:Write the script"]);
		expect(rows(".activity-steps")).toEqual(["done:Searched the web", "running:Writing the answer"]);

		open();
		await sending;
		await settle();
		expect(details.open).toBe(false);
		expect(label()).toBe("Done, 3 steps in 2s");
		// Never claims a task the reply did not reach.
		expect(rows(".activity-tasks")).toEqual(["done:Write the markup", "waiting:Write the script"]);
		expect(page.querySelector(".message-body")!.textContent).toContain("Hello");
	});

	it("adds nothing when all the turn did was answer", async () => {
		api.events = [step("write-1", "write", "running"), meta, token, done];
		await chat().sendMessage("Hi");
		await settle();
		expect(page.querySelector(".activity")).toBeNull();
	});

	it("leaves only the notice when the turn is refused after it began", async () => {
		api.events = [step("search-1", "search", "running"), "wait", new ApiError("forbidden", "no", { status: 402, reason: "insufficient-credits" })];
		await chat().sendMessage("Hi");
		await settle();
		expect(page.querySelector(".activity")).toBeNull();
		expect(page.querySelectorAll(".assistant-message")).toHaveLength(1);
		expect(page.querySelector(".is-limit")).not.toBeNull();
	});

	it("keeps the words of a reply that was cut off", async () => {
		api.events = [step("search-1", "search", "running"), meta, token, new ApiError("network", "gone")];
		await chat().sendMessage("Hi");
		await settle();
		expect(page.textContent).toContain("Hello");
		expect(page.querySelector(".message-error")).not.toBeNull();
	});

	it("shows a saved reply's list again, folded", async () => {
		const base = { seq: 1, reasoning: null, model: null, status: "complete", compareGroup: null, completionTokens: null, createdAt: 1 };
		const messages = [
			{ ...base, id: "u", parentId: null, role: "user", content: "Build" },
			{ ...base, id: "a", seq: 2, parentId: "u", role: "assistant", content: "Built.", activity: { plan, steps: [{ id: "task-1", kind: "task", state: "done", ms: 5 }] } },
		] as StoredMessage[];
		saved.detail = { conversation: { id: "c", title: "t", pinned: false, folderId: null, createdAt: 1, updatedAt: 1, activeLeafId: "a" }, messages };
		await chat().openConversation("c");
		await settle();
		expect(getHistoryState().activeLeafId).toBe("a");
		expect(page.querySelector<HTMLDetailsElement>(".activity")!.open).toBe(false);
		expect(rows(".activity-tasks")[0]).toBe("done:Write the markup");
		expect(page.querySelector(".activity-host [role=status]")!.textContent).toBe("");
	});
});

describe("the list", () => {
	it("shows model and page text as text, never markup", () => {
		const evil = "<img src=x onerror=alert(1)>";
		renderActivity(page, { plan: { summary: evil, tasks: [evil, evil] }, steps: [{ id: "search-1", kind: "search", state: "running", detail: evil }] }, null);
		expect(page.querySelector("img")).toBeNull();
		expect(page.querySelector(".activity-goal")!.textContent).toBe(evil);
	});

	it("ignores a list it does not recognise", () => {
		renderActivity(page, { steps: [{ id: "__proto__", kind: "x", state: "y" }] } as never, null);
		expect(page.childElementCount).toBe(0);
	});

	it("claims nothing about tasks a finished reply never marked", () => {
		renderActivity(page, { plan, steps: [{ id: "write-1", kind: "write", state: "done", ms: 3000 }] }, "complete");
		expect(rows(".activity-tasks")).toEqual(["plain:Write the markup", "plain:Write the script"]);
	});

	it("keeps a row's node when another row changes, and stays open once touched", () => {
		const running = { id: "search-1", kind: "search", state: "running" } as const;
		renderActivity(page, { steps: [running] }, null);
		const node = page.querySelector(".activity-row svg");
		renderActivity(page, { steps: [running, { id: "read-2", kind: "read", state: "running" }] }, null);
		expect(page.querySelector(".activity-row svg")).toBe(node);
		page.querySelector<HTMLElement>(".activity-head")!.dispatchEvent(new Event("click"));
		page.querySelector<HTMLDetailsElement>(".activity")!.open = true;
		renderActivity(page, { steps: [running] }, "complete");
		expect(page.querySelector<HTMLDetailsElement>(".activity")!.open).toBe(true);
	});

	it("speaks Arabic, with the same placeholders", () => {
		const names = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort().join();
		for (const [key, text] of Object.entries(ACTIVITY_STRINGS.en)) {
			if (key === "doneOne") continue;
			expect(names(ACTIVITY_STRINGS.ar[key as keyof typeof ACTIVITY_STRINGS.ar]), key).toBe(names(text));
		}
		document.documentElement.lang = "ar";
		renderActivity(page, { steps: [{ id: "search-1", kind: "search", state: "running" }] }, null);
		expect(label()).toBe("جارٍ البحث في الويب");
	});
});
