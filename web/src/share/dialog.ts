/**
 * The Share dialog of a saved chat: says what the link shows before making
 * one, then copies, updates or revokes it. Loaded when first opened.
 */
import type { ShareInfo } from "../../../src/shared/share";
import { ApiError, request } from "../api/client";
import { getHistoryState } from "../history/state";
import { t } from "../i18n";
import { ts, type ShareKey } from "../i18n/share";
import { showToast } from "../ui/toast";
import { button, el } from "../workspace/ui";
import "../styles/share-dialog.css";

const TIMEOUT_MS = 15_000;

let open: HTMLDialogElement | null = null;

export function openShareDialog(conversationId: string): void {
	open?.close();
	const path = `/api/v1/conversations/${encodeURIComponent(conversationId)}/share`;
	// The branch on screen, when this chat is the open one. The server's own
	// copy can be a moment behind a branch switch.
	const state = getHistoryState();
	const leafId = state.conversationId === conversationId ? state.activeLeafId : null;

	const dialog = el("dialog", "ws-dialog share-dialog");
	const heading = el("h2", "ws-dialog-title", ts("title"));
	heading.id = "share-dialog-title";
	dialog.setAttribute("aria-labelledby", heading.id);
	const body = el("div", "share-dialog-body");
	const status = el("p", "ws-form-error");
	status.setAttribute("role", "alert");
	const actions = el("div", "ws-form-actions");
	const close = button("ws-button", t("close"));
	close.addEventListener("click", () => dialog.close());
	dialog.append(heading, body, status, actions);
	dialog.addEventListener("close", () => {
		dialog.remove();
		if (open === dialog) open = null;
	});

	const call = (method: "GET" | "POST" | "DELETE") =>
		request(path, { method, auth: true, timeoutMs: TIMEOUT_MS, ...(method === "POST" ? { body: leafId ? { leafId } : {} } : {}) });
	const shareOf = async (response: Response) => ((await response.json()) as { share: ShareInfo | null }).share;

	/** One request at a time; a failure stays in the dialog, with its buttons back. */
	async function act(work: () => Promise<void>): Promise<void> {
		status.textContent = "";
		const buttons = [...dialog.querySelectorAll("button")].filter((b) => b !== close);
		for (const b of buttons) b.disabled = true;
		try {
			await work();
		} catch (error) {
			status.textContent = ts(error instanceof ApiError && error.status === 409 ? "busy" : "failed");
			for (const b of buttons) b.disabled = false;
		}
	}

	const note = (key: ShareKey, className = "share-note") => el("p", className, ts(key));

	function drawPrivate(): void {
		const create = button("ws-button primary", ts("create"));
		create.addEventListener("click", () =>
			void act(async () => {
				const share = await shareOf(await call("POST"));
				if (!share) throw new Error("No share in the answer");
				drawShared(share);
				await copy();
			}),
		);
		body.replaceChildren(note("intro"), note("shows"), note("hides"));
		actions.replaceChildren(close, create);
		create.focus();
	}

	async function copy(): Promise<void> {
		const field = dialog.querySelector<HTMLInputElement>(".share-link");
		if (!field) return;
		try {
			await navigator.clipboard.writeText(field.value);
			showToast(ts("copied"), "success");
		} catch {
			field.select();
			status.textContent = ts("copyByHand");
		}
	}

	function drawShared(share: ShareInfo): void {
		const label = el("label", "ws-field");
		const field = el("input", "ws-input share-link");
		field.readOnly = true;
		field.dir = "ltr";
		field.value = share.url;
		field.addEventListener("focus", () => field.select());
		label.append(el("span", "ws-label", ts("link")), field);

		const outdated = share.outdated || (leafId !== null && leafId !== share.leafId);
		body.replaceChildren(note("intro"), label);
		if (outdated) {
			const update = button("ws-button", ts("update"));
			update.addEventListener("click", () =>
				void act(async () => {
					const next = await shareOf(await call("POST"));
					if (!next) throw new Error("No share in the answer");
					drawShared(next);
					showToast(ts("updated"), "success");
				}),
			);
			const row = el("div", "share-stale");
			row.append(note("stale"), update);
			body.append(row);
		} else {
			body.append(note("shows"));
		}

		const stop = button("ws-button danger", ts("stop"));
		stop.addEventListener("click", () =>
			void act(async () => {
				await call("DELETE");
				showToast(ts("stopped"), "success");
				drawPrivate();
			}),
		);
		const copyButton = button("ws-button primary", ts("copy"), "copy");
		copyButton.addEventListener("click", () => void copy());
		actions.replaceChildren(stop, close, copyButton);
		copyButton.focus();
	}

	body.append(note("loadingShare"));
	actions.append(close);
	document.body.append(dialog);
	open = dialog;
	dialog.showModal();
	close.focus();
	call("GET")
		.then(shareOf)
		.then(
			(share) => (share ? drawShared(share) : drawPrivate()),
			() => {
				body.replaceChildren();
				status.textContent = ts("failed");
			},
		);
}
