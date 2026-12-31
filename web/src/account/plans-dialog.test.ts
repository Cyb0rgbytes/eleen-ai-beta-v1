import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Usage } from "../../../src/shared/account";
import { TIERS, type Tier } from "../../../src/shared/tiers";
import { setLang } from "../i18n";
import { PLANS_STRINGS } from "../i18n/plans";
import { openPlansDialog } from "./dialogs";

function sampleUsage(over: Partial<Usage> = {}): Usage {
	return {
		quotas: [
			{ bucket: "chat", used: 12, limit: 200 },
			{ bucket: "image", used: 2, limit: 50 },
			{ bucket: "search", used: 0, limit: 100 },
			{ bucket: "voice", used: 0, limit: 60 },
			{ bucket: "upload", used: 0, limit: 30 },
			{ bucket: "compare", used: 0, limit: 30 },
		],
		resetSeconds: 1800,
		credits: 100,
		allowance: 100,
		allowanceTotal: TIERS.free.monthlyCredits,
		purchased: 0,
		renewsAt: 1_800_000_000_000,
		plan: "free",
		...over,
	};
}

function getDialog(): HTMLDialogElement {
	const dialog = document.querySelector<HTMLDialogElement>("dialog.plans-dialog");
	if (!dialog) throw new Error("Plans dialog not found");
	return dialog;
}

describe("openPlansDialog", () => {
	beforeEach(() => {
		setLang("en");
		document.body.replaceChildren();
		// happy-dom implements HTMLDialogElement; stub showModal/close if missing.
		if (!HTMLDialogElement.prototype.showModal) {
			HTMLDialogElement.prototype.showModal = function () {
				this.setAttribute("open", "");
			};
		}
		if (!HTMLDialogElement.prototype.close) {
			HTMLDialogElement.prototype.close = function () {
				this.removeAttribute("open");
				this.dispatchEvent(new Event("close"));
			};
		}
	});

	afterEach(() => {
		for (const d of document.querySelectorAll("dialog")) d.close();
		document.body.replaceChildren();
		setLang("en");
		vi.restoreAllMocks();
	});

	it("shows Free, Pro, and Max with figures derived from TIERS and usage quotas", () => {
		openPlansDialog(
			sampleUsage({
				quotas: [
					{ bucket: "chat", used: 5, limit: 240 },
					{ bucket: "image", used: 1, limit: 60 },
				],
				credits: 145,
			}),
		);

		const dialog = getDialog();
		expect(dialog.getAttribute("aria-labelledby")).toBe("plans-dialog-title");
		expect(dialog.querySelector("h2")?.textContent).toBe("Plans");

		const cards = [...dialog.querySelectorAll<HTMLElement>(".plan-card")];
		expect(cards.map((c) => c.dataset.tier)).toEqual(["free", "pro", "max"]);
		expect(cards.map((c) => c.querySelector("h3")?.textContent)).toEqual(["Free", "Pro", "Max"]);

		const [free, pro, max] = cards as [HTMLElement, HTMLElement, HTMLElement];
		const fmt = (n: number) => new Intl.NumberFormat("en-US").format(n);
		const dollars = (cents: number) => `$${cents / 100}`;
		const k = (tokens: number) => `${tokens / 1000}K`;

		expect(free.classList.contains("is-hero")).toBe(true);
		expect(free.textContent).toContain(dollars(TIERS.free.priceCents));
		expect(free.textContent).toContain(`${fmt(TIERS.free.monthlyCredits)} credits / month`);
		expect(free.textContent).toContain(`${k(TIERS.free.maxContextTokens)} token context`);
		expect(free.textContent).toContain("240 messages an hour");
		expect(free.textContent).toContain("60 images an hour");

		expect(pro.textContent).toContain(dollars(TIERS.pro.priceCents));
		expect(pro.textContent).toContain(`${fmt(TIERS.pro.monthlyCredits)} credits / month`);
		expect(pro.textContent).toContain(`${k(TIERS.pro.maxContextTokens)} token context`);
		expect(pro.textContent).toContain("Coming soon");

		expect(max.textContent).toContain(dollars(TIERS.max.priceCents));
		expect(max.textContent).toContain(`${fmt(TIERS.max.monthlyCredits)} credits / month`);
		expect(max.textContent).toContain(`${k(TIERS.max.maxContextTokens)} token context`);
		expect(max.textContent).toContain("Coming soon");

		// Quiet footer shows balance and invite-only Studio link, not a plan card.
		expect(dialog.querySelector(".plans-balance")?.textContent).toContain("145 credits");
		const studioLink = dialog.querySelector<HTMLAnchorElement>(".plans-studio-link");
		expect(studioLink?.getAttribute("href")).toBe("/studio");
		expect(dialog.querySelector(".plans-studio-note")?.textContent).toBe("Invite-only");

		// Honest claims only: never mentions disabled providers or video.
		expect(dialog.textContent).not.toMatch(/claude|gpt|gemini|video/i);
	});

	it("has no checkout, waitlist, or subscribe controls", () => {
		openPlansDialog(sampleUsage());
		const dialog = getDialog();

		// The only button inside the dialog is the Close button.
		const buttons = [...dialog.querySelectorAll("button")];
		expect(buttons).toHaveLength(1);
		expect(buttons[0]?.getAttribute("aria-label")).toBe("Close");

		expect(dialog.querySelectorAll("form, input, select, textarea")).toHaveLength(0);
		expect(dialog.querySelectorAll(".plan-card button, .plan-card a")).toHaveLength(0);
		expect(dialog.textContent).not.toMatch(/buy|subscribe|checkout|waitlist|upgrade now/i);
	});

	it("opens through the openPlans() entry point even when usage fails to load", async () => {
		const fetchMock = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));
		const { openPlans } = await import("./open-plans");
		await openPlans();

		const dialog = getDialog();
		expect(dialog.querySelector(".plan-card.is-current")?.getAttribute("data-tier")).toBe("free");
		expect(dialog.querySelector(".plans-balance")).toBeNull();
		fetchMock.mockRestore();
	});

	it.each<Tier>(["free", "pro", "max"])("marks %s as the current plan", (tier) => {
		openPlansDialog(sampleUsage({ plan: tier }));
		const dialog = getDialog();

		const current = [...dialog.querySelectorAll<HTMLElement>(".plan-card.is-current")];
		expect(current).toHaveLength(1);
		expect(current[0]?.dataset.tier).toBe(tier);
		expect(current[0]?.querySelector(".ws-badge.is-new")?.textContent).toBe("Current");

		// Paid tiers that are not the current plan remain clearly marked Coming soon.
		for (const paid of ["pro", "max"] as const) {
			const card = dialog.querySelector<HTMLElement>(`.plan-card[data-tier="${paid}"]`);
			if (paid === tier) {
				expect(card?.querySelector(".plan-badge.is-soon")).toBeNull();
			} else {
				expect(card?.querySelector(".plan-badge.is-soon")?.textContent).toBe("Coming soon");
			}
		}
	});

	it("still works when usage is null (failed to load)", () => {
		openPlansDialog(null);
		const dialog = getDialog();

		const current = dialog.querySelector<HTMLElement>(".plan-card.is-current");
		expect(current?.dataset.tier).toBe("free");
		expect(current?.textContent).toContain("200 messages an hour");
		expect(current?.textContent).toContain("50 images an hour");
		// Does not invent a 0 credit balance when usage failed to load.
		expect(dialog.querySelector(".plans-balance")).toBeNull();
		expect(dialog.querySelector<HTMLAnchorElement>(".plans-studio-link")?.getAttribute("href")).toBe("/studio");
	});

	it("renders natural Arabic in RTL with bidi-isolated prices and Western numerals", () => {
		setLang("ar");
		openPlansDialog(sampleUsage({ credits: 250 }));
		const dialog = getDialog();

		expect(document.documentElement.dir).toBe("rtl");
		expect(dialog.querySelector("h2")?.textContent).toBe("الخطط");

		const cards = [...dialog.querySelectorAll<HTMLElement>(".plan-card")];
		expect(cards.map((c) => c.querySelector("h3")?.textContent)).toEqual(["مجاني", "احترافي", "ماكس"]);
		expect(cards[0]?.classList.contains("is-current")).toBe(true);
		expect(cards[0]?.querySelector(".ws-badge.is-new")?.textContent).toBe("خطتك الحالية");
		expect(cards[1]?.querySelector(".plan-badge.is-soon")?.textContent).toBe("قريبًا");
		expect(cards[2]?.querySelector(".plan-badge.is-soon")?.textContent).toBe("قريبًا");

		// Currency amounts are wrapped in <bdi dir="ltr"> so $20 stays "$20" in RTL.
		const amounts = [...dialog.querySelectorAll<HTMLElement>(".plan-price-amount")];
		expect(amounts.map((el) => [el.tagName, el.dir, el.textContent])).toEqual([
			["BDI", "ltr", "$0"],
			["BDI", "ltr", "$20"],
			["BDI", "ltr", "$50"],
		]);

		// Arabic uses full formatted token counts (8,000 / 32,000 / 128,000) with Western digits.
		expect(cards[0]?.textContent).toContain("8,000");
		expect(cards[1]?.textContent).toContain("32,000");
		expect(cards[2]?.textContent).toContain("128,000");
		expect(cards[0]?.textContent).toContain("200 رسالة في الساعة");
		expect(dialog.querySelector(".plans-balance")?.textContent).toContain("250");
	});

	it("keeps English and Arabic string tables in sync with no emoji", () => {
		const enKeys = Object.keys(PLANS_STRINGS.en).sort();
		const arKeys = Object.keys(PLANS_STRINGS.ar).sort();
		expect(arKeys).toEqual(enKeys);
		for (const key of enKeys) {
			const k = key as keyof typeof PLANS_STRINGS.en;
			expect(PLANS_STRINGS.en[k].trim().length).toBeGreaterThan(0);
			expect(PLANS_STRINGS.ar[k].trim().length).toBeGreaterThan(0);
			expect(PLANS_STRINGS.en[k]).not.toMatch(/\p{Extended_Pictographic}/u);
			expect(PLANS_STRINGS.ar[k]).not.toMatch(/\p{Extended_Pictographic}/u);
		}
	});
});
