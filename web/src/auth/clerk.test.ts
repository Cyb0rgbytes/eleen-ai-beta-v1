import { afterEach, beforeEach, expect, it, vi } from "vitest";

const HISTORY = "eleenai.studio.history";
const OLD_JOB = "eleenai.studio.job";

type User = { id: string } | null;

/** The page's Clerk, signed in as `user`, and a way to change who that is. */
async function load(user: User) {
	let changed: (state: { user: User }) => void = () => {};
	const sdk = {
		loaded: true,
		user,
		addListener(listener: typeof changed) {
			changed = listener;
			return () => {};
		},
	};
	vi.stubGlobal("Clerk", sdk);
	const { initAuth } = await import("./clerk");
	await initAuth(() => {});
	return (next: User) => {
		sdk.user = next;
		changed({ user: next });
	};
}

beforeEach(() => {
	vi.resetModules();
	localStorage.setItem(HISTORY, "[1]");
	localStorage.setItem(OLD_JOB, "job");
});
afterEach(() => {
	vi.unstubAllGlobals();
	localStorage.clear();
});

it("forgets the studio's prompts when the person signs out", async () => {
	const become = await load({ id: "a" });
	expect(localStorage.getItem(HISTORY)).toBe("[1]");
	become(null);
	expect(localStorage.getItem(HISTORY)).toBeNull();
	expect(localStorage.getItem(OLD_JOB)).toBeNull();
});

it("forgets them on the next visit when the session ended elsewhere", async () => {
	await load(null);
	expect(localStorage.getItem(HISTORY)).toBeNull();
});
