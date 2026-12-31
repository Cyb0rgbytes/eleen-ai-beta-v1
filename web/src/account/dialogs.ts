/**
 * The account menu's dialogs: Usage, Plans and Get the app. Modal <dialog>s
 * in the workspace dialog style; every value goes in with textContent.
 */
import type { Usage, UsageBucket } from "../../../src/shared/account";
import { t, type MessageKey } from "../i18n";
import { installPrompt, isInstalled } from "../pwa/register";
import { popNumber } from "../ui/effects";
import { showToast } from "../ui/toast";
import { button, el } from "../workspace/ui";
import { populatePlansDialog } from "./plans-dialog";

const QUOTA_LABEL: Record<UsageBucket, MessageKey> = {
	chat: "usageChat",
	image: "usageImage",
	search: "usageSearch",
	voice: "usageVoice",
	upload: "usageUpload",
	compare: "usageCompare",
};

let open: HTMLDialogElement | null = null;

/** A modal with a heading and a Close button; resolves its body to fill. */
function modal(title: string): { body: HTMLElement; actions: HTMLElement; dialog: HTMLDialogElement } {
	open?.close();
	const dialog = el("dialog", "ws-dialog account-dialog");
	const heading = el("h2", "ws-dialog-title", title);
	heading.id = "account-dialog-title";
	dialog.setAttribute("aria-labelledby", heading.id);
	const body = el("div", "account-dialog-body");
	const actions = el("div", "ws-form-actions");
	const close = button("ws-button", t("close"));
	close.addEventListener("click", () => dialog.close());
	actions.append(close);
	dialog.append(heading, body, actions);
	dialog.addEventListener("close", () => {
		dialog.remove();
		if (open === dialog) open = null;
	});
	document.body.append(dialog);
	open = dialog;
	dialog.showModal();
	close.focus();
	return { body, actions, dialog };
}

function minutes(seconds: number): number {
	return Math.max(1, Math.ceil(seconds / 60));
}

function drawUsage(body: HTMLElement, usage: Usage): void {
	const list = el("ul", "usage-list");
	for (const quota of usage.quotas) {
		const item = el("li", "usage-item");
		const row = el("div", "usage-row");
		const label = el("span", "usage-label", t(QUOTA_LABEL[quota.bucket]));
		const amount = el("span", "usage-amount", t("usageOf", { used: quota.used, limit: quota.limit }));
		row.append(label, amount);
		const meter = el("meter", "usage-meter");
		meter.min = 0;
		meter.max = Math.max(1, quota.limit);
		meter.value = Math.min(quota.used, quota.limit);
		meter.low = quota.limit * 0.7;
		meter.high = quota.limit * 0.9;
		meter.optimum = 0;
		meter.setAttribute("aria-label", t(QUOTA_LABEL[quota.bucket]));
		item.append(row, meter);
		list.append(item);
	}
	const credits = el("p", "usage-credits");
	const balance = el("span", "usage-credits-value");
	balance.dataset.value = "0";
	credits.append(el("strong", undefined, t("usageCredits")), " ", balance);
	popNumber(balance, usage.credits, (count) => t("usageCreditsValue", { count }));
	body.replaceChildren(
		el("p", "ws-intro", t("usageIntro", { minutes: minutes(usage.resetSeconds) })),
		list,
		credits,
	);
}

/** This hour's quotas and the Studio balance. */
export function openUsageDialog(load: () => Promise<Usage>): void {
	const { body } = modal(t("accountUsage"));
	body.append(el("p", "ws-hint", t("accountLoading")));
	load().then(
		(usage) => drawUsage(body, usage),
		() => body.replaceChildren(el("p", "ws-form-error", t("workspaceLoadFailed"))),
	);
}

/** Free as the hero plan, with Pro and Max marked as coming soon. */
export function openPlansDialog(usage: Usage | null): void {
	open?.close();
	const dialog = el("dialog", "ws-dialog account-dialog");
	const close = populatePlansDialog(dialog, usage);
	dialog.addEventListener("close", () => {
		dialog.remove();
		if (open === dialog) open = null;
	});
	document.body.append(dialog);
	open = dialog;
	dialog.showModal();
	close.focus();
}

/** Install the app, or say how to. */
export function openAppsDialog(): void {
	if (isInstalled()) {
		showToast(t("appsInstalled"), "info");
		return;
	}
	const prompt = installPrompt();
	if (prompt) {
		void prompt().then((accepted) => {
			if (accepted) showToast(t("appsInstalledNow"), "success");
		});
		return;
	}
	const { body } = modal(t("appsTitle"));
	const list = el("ul", "plan-features");
	list.append(
		el("li", undefined, t("appsDesktop")),
		el("li", undefined, t("appsIphone")),
		el("li", undefined, t("appsAndroid")),
	);
	const api = el("p", "ws-hint");
	const docs = el("a", undefined, t("appsApiLink"));
	docs.href = "/docs";
	api.append(t("appsApi"), " ", docs);
	body.append(el("p", "ws-intro", t("appsIntro")), list, api);
}
