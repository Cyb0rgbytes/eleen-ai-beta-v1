/**
 * The Plans dialog: Free as the active hero experience, with Pro and Max
 * presented honestly as upcoming tiers. Prices, monthly credits and context
 * windows come straight from src/shared/tiers.ts; hourly limits come from
 * the usage snapshot (with the signed-in defaults as fallback when usage
 * failed to load). No checkout controls, no HTML sinks.
 */
import type { Usage, UsageBucket } from "../../../src/shared/account";
import { TIERS, type Tier } from "../../../src/shared/tiers";
import { currentLang, t, type MessageKey } from "../i18n";
import { tp } from "../i18n/plans";
import { icon } from "../ui/icons";
import { el, iconButton } from "../workspace/ui";

const PLAN_NAME_KEY: Record<Tier, MessageKey> = {
	free: "planFree",
	pro: "planPro",
	max: "planMax",
};

const FALLBACK_LIMITS: Record<"chat" | "image", number> = {
	chat: 200,
	image: 50,
};

const NUMBER_FORMAT = new Intl.NumberFormat("en-US");

function formatNumber(value: number): string {
	return NUMBER_FORMAT.format(value);
}

function formatPrice(priceCents: number): string {
	const dollars = priceCents / 100;
	return Number.isInteger(dollars) ? `$${dollars}` : `$${dollars.toFixed(2)}`;
}

function formatContext(tokens: number): string {
	if (currentLang() === "en" && tokens >= 1000 && tokens % 1000 === 0) {
		return `${tokens / 1000}K`;
	}
	return formatNumber(tokens);
}

function buildPrice(priceCents: number): HTMLElement {
	const price = el("p", "plan-price");
	const amount = el("bdi", "plan-price-amount", formatPrice(priceCents));
	amount.dir = "ltr";
	const period = el("span", "plan-price-period", tp("perMonth"));
	price.append(amount, " ", period);
	return price;
}

function buildFeature(text: string): HTMLLIElement {
	const item = el("li", "plan-feature");
	item.append(icon("check"), el("span", "plan-feature-text", text));
	return item;
}

function buildBadge(kind: "current" | "soon"): HTMLElement {
	const badge = el("span", kind === "current" ? "ws-badge is-new plan-badge" : "ws-badge plan-badge is-soon");
	badge.textContent = kind === "current" ? tp("current") : tp("comingSoon");
	return badge;
}

function buildSpecPill(text: string): HTMLElement {
	const pill = el("li", "plan-spec", text);
	return pill;
}

function buildFreeCard(usage: Usage | null, isCurrent: boolean): HTMLElement {
	const tier = TIERS.free;
	const limit = (bucket: "chat" | "image") =>
		usage?.quotas.find((q) => q.bucket === (bucket as UsageBucket))?.limit ?? FALLBACK_LIMITS[bucket];

	const card = el("section", "plan-card is-hero");
	card.dataset.tier = "free";
	if (isCurrent) card.classList.add("is-current");

	const head = el("div", "plan-card-head");
	const identity = el("div", "plan-identity");
	const titleRow = el("div", "plan-title-row");
	const name = el("h3", "plan-name", t(PLAN_NAME_KEY.free));
	titleRow.append(name);
	if (isCurrent) titleRow.append(buildBadge("current"));
	const status = el("p", "plan-status", tp("availableNow"));
	identity.append(titleRow, status);
	head.append(identity, buildPrice(tier.priceCents));

	const tagline = el("p", "plan-tagline", tp("freeTagline"));

	const specs = el("ul", "plan-specs");
	specs.append(
		buildSpecPill(tp("creditsPerMonth", { count: formatNumber(tier.monthlyCredits) })),
		buildSpecPill(tp("contextTokens", { tokens: formatContext(tier.maxContextTokens) })),
	);

	const features = el("ul", "plan-features is-two-col");
	features.append(
		buildFeature(tp("freeChat", { count: formatNumber(limit("chat")) })),
		buildFeature(tp("freeImages", { count: formatNumber(limit("image")) })),
		buildFeature(tp("freeModels")),
		buildFeature(tp("freeTools")),
		buildFeature(tp("freeCompare")),
		buildFeature(tp("freeWorkspace")),
	);

	card.append(head, tagline, specs, features);
	return card;
}

function buildUpcomingCard(tierName: "pro" | "max", isCurrent: boolean): HTMLElement {
	const tier = TIERS[tierName];
	const card = el("section", "plan-card is-upcoming");
	card.dataset.tier = tierName;
	if (isCurrent) card.classList.add("is-current");

	const head = el("div", "plan-card-head");
	const titleRow = el("div", "plan-title-row");
	const name = el("h3", "plan-name", t(PLAN_NAME_KEY[tierName]));
	titleRow.append(name, buildBadge(isCurrent ? "current" : "soon"));
	head.append(titleRow, buildPrice(tier.priceCents));

	const tagline = el("p", "plan-tagline", tp(tierName === "pro" ? "proTagline" : "maxTagline"));

	const features = el("ul", "plan-features");
	features.append(
		buildFeature(tp(tierName === "pro" ? "proIncludes" : "maxIncludes")),
		buildFeature(tp("creditsPerMonth", { count: formatNumber(tier.monthlyCredits) })),
		buildFeature(tp("contextTokens", { tokens: formatContext(tier.maxContextTokens) })),
		buildFeature(tp(tierName === "pro" ? "proModels" : "maxHeavy")),
	);

	card.append(head, tagline, features);
	return card;
}

function buildFooter(usage: Usage | null): HTMLElement {
	const footer = el("div", "plans-footer");

	if (usage !== null) {
		const balance = el("p", "plans-balance");
		balance.append(icon("sparkle"), el("span", undefined, tp("balance", { count: formatNumber(usage.credits) })));
		footer.append(balance);
	}

	const studioWrap = el("div", "plans-studio");
	const link = el("a", "plans-studio-link");
	link.href = "/studio";
	link.append(el("span", undefined, tp("studioLink")), icon("arrow-square-out"));
	const note = el("span", "plans-studio-note", tp("studioNote"));
	studioWrap.append(link, note);
	footer.append(studioWrap);

	return footer;
}

/** Populate a <dialog> with the redesigned Plans view and return its close button. */
export function populatePlansDialog(dialog: HTMLDialogElement, usage: Usage | null): HTMLButtonElement {
	dialog.classList.add("plans-dialog");

	const head = el("header", "plans-head");
	const titles = el("div", "plans-titles");
	const heading = el("h2", "plans-title", tp("title"));
	heading.id = "plans-dialog-title";
	dialog.setAttribute("aria-labelledby", heading.id);
	const intro = el("p", "plans-intro", tp("intro"));
	titles.append(heading, intro);

	const close = iconButton("plans-close", t("close"), "x");
	close.addEventListener("click", () => dialog.close());
	head.append(titles, close);

	const currentTier: Tier = usage?.plan ?? "free";

	const body = el("div", "plans-body");
	const hero = buildFreeCard(usage, currentTier === "free");

	const upcoming = el("div", "plans-upcoming");
	const upcomingLabel = el("p", "plans-upcoming-label", tp("plannedHeading"));
	const upcomingGrid = el("div", "plans-upcoming-grid");
	upcomingGrid.append(
		buildUpcomingCard("pro", currentTier === "pro"),
		buildUpcomingCard("max", currentTier === "max"),
	);
	upcoming.append(upcomingLabel, upcomingGrid);

	body.append(hero, upcoming, buildFooter(usage));
	dialog.append(head, body);

	// Clicking the backdrop closes the dialog.
	dialog.addEventListener("click", (event) => {
		if (event.target === dialog) dialog.close();
	});

	return close;
}
