/**
 * The Images view: what a signed-in user generated in chat, and their
 * finished Studio videos, newest first. A grid of tiles; a tile opens a
 * viewer with the prompt, Download, "Use prompt in chat" and Delete.
 */
import type { MediaItem } from "../../../src/shared/workspace";
import { t } from "../i18n";
import { showToast } from "../ui/toast";
import { deleteMedia, listMedia } from "./api";
import type { MountView } from "./shell";
import { button, dateTime, el, emptyState, errorState, iconButton, loadingState, pageHead, signInState } from "./ui";

function extensionOf(item: MediaItem): string {
	return item.kind === "video" ? "mp4" : "png";
}

function fileName(item: MediaItem): string {
	const words = item.prompt.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").slice(0, 40);
	return `eleenai-${words || item.id.slice(0, 8)}.${extensionOf(item)}`;
}

function media(item: MediaItem, className: string): HTMLImageElement | HTMLVideoElement {
	if (item.kind === "video") {
		const video = el("video", className);
		video.src = item.url;
		video.muted = true;
		video.playsInline = true;
		video.preload = "metadata";
		return video;
	}
	const img = el("img", className);
	img.src = item.url;
	img.alt = item.prompt;
	img.loading = "lazy";
	img.decoding = "async";
	return img;
}

export const mount: MountView = (root, _view, context) => {
	const grid = el("div", "ws-media-grid");
	const body = el("div", "ws-body");
	root.append(pageHead(t("navImages"), t("imagesIntro")), body);

	if (!context.signedIn()) {
		body.append(signInState("navImages", context.openSignIn));
		return;
	}

	let items: MediaItem[] = [];
	let viewer: HTMLDialogElement | null = null;

	function closeViewer() {
		viewer?.close();
		viewer?.remove();
		viewer = null;
	}

	function openViewer(item: MediaItem, opener: HTMLElement) {
		closeViewer();
		const dialog = el("dialog", "ws-viewer");
		dialog.setAttribute("aria-label", item.prompt || t("navImages"));
		const frame = media(item, "ws-viewer-media");
		if (frame instanceof HTMLVideoElement) {
			frame.controls = true;
			frame.muted = false;
		}
		const caption = el("div", "ws-viewer-caption");
		caption.append(el("p", "ws-viewer-prompt", item.prompt), el("p", "ws-meta", dateTime(item.createdAt)));

		const actions = el("div", "ws-viewer-actions");
		const download = el("a", "ws-button");
		download.href = item.url;
		download.download = fileName(item);
		download.append(el("span", undefined, t("imagesDownload")));
		const reuse = button("ws-button", t("imagesUseInChat"), "chat-circle");
		reuse.addEventListener("click", () => {
			closeViewer();
			context.newChat(item.prompt);
		});
		actions.append(download, reuse);
		if (item.kind === "image") {
			const remove = button("ws-button danger", t("workspaceDelete"), "trash");
			remove.addEventListener("click", async () => {
				remove.disabled = true;
				try {
					await deleteMedia(item.id);
					items = items.filter((i) => i.id !== item.id);
					closeViewer();
					draw();
					showToast(t("imagesDeleted"), "success");
				} catch {
					remove.disabled = false;
					showToast(t("workspaceSaveFailed"), "error");
				}
			});
			actions.append(remove);
		} else {
			actions.append(el("p", "ws-meta", t("imagesStudioVideo")));
		}

		const close = iconButton("ws-viewer-close", t("close"), "x");
		close.addEventListener("click", closeViewer);
		dialog.append(close, frame, caption, actions);
		dialog.addEventListener("close", () => {
			dialog.remove();
			if (viewer === dialog) viewer = null;
			opener.focus();
		});
		dialog.addEventListener("click", (event) => {
			if (event.target === dialog) closeViewer();
		});
		document.body.append(dialog);
		viewer = dialog;
		dialog.showModal();
	}

	function draw() {
		if (!items.length) {
			const action = button("ws-button primary", t("imagesEmptyAction"), "image");
			action.addEventListener("click", () => context.newChat());
			body.replaceChildren(emptyState(t("imagesEmpty"), action));
			return;
		}
		grid.replaceChildren(
			...items.map((item) => {
				const tile = button("ws-media-tile");
				tile.setAttribute("aria-label", t("imagesOpen", { prompt: item.prompt || item.id }));
				tile.append(media(item, "ws-media-thumb"));
				if (item.kind === "video") tile.append(el("span", "ws-badge", t("imagesVideo")));
				tile.addEventListener("click", () => openViewer(item, tile));
				return tile;
			}),
		);
		body.replaceChildren(grid);
	}

	async function load() {
		body.replaceChildren(loadingState());
		try {
			items = await listMedia(context.signal);
			draw();
		} catch (error) {
			if (context.signal.aborted) return;
			console.error("Images failed to load:", error);
			body.replaceChildren(errorState(() => void load()));
		}
	}

	void load();
	return closeViewer;
};
