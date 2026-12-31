/**
 * The creations grid and the details dialog.
 *
 * Everything here is built with DOM APIs and textContent: prompts are the
 * person's own text, but they come back from storage and the server, so they
 * are never parsed as markup. A clip's or an image's address is only ever the
 * signed /api/media/file/ URL the server returned for this job.
 */
import { ts } from "../i18n/studio";
import { icon } from "../ui/icons";
import { elapsed } from "./catalog";

const prefersReducedMotion = (): boolean => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

export type CreationStatus = "running" | "succeeded" | "failed";
export type CreationKind = "image" | "video" | "audio";

export interface Creation {
	id: string;
	prompt: string;
	model: string;
	credits: number;
	createdAt: number;
	kind: CreationKind;
	status: CreationStatus;
	mediaUrl: string | null;
}

export interface GalleryOptions {
	onReuse(prompt: string, kind: CreationKind): void;
	onRemove(id: string): Promise<void>;
}

export interface Gallery {
	element: HTMLElement;
	render(items: readonly Creation[]): void;
	destroy(): void;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
	const node = document.createElement(tag);
	if (className) node.className = className;
	if (text !== undefined) node.textContent = text;
	return node;
}

/**
 * Only our own signed media route can be a clip's or an image's source, in the exact shape
 * src/media/signed.ts makes: /api/media/file/<job id>?exp=<seconds>&sig=<hex>.
 * The whole string must match, so nothing else can ride along in it.
 */
const CLIP_URL = /^\/api\/media\/file\/([0-9A-Za-z-]{1,64})\?exp=(\d{1,12})&sig=([0-9a-f]{64})$/;

export function safeClipUrl(url: string | null): string | null {
	if (typeof url !== "string" || !CLIP_URL.test(url)) return null;
	return url;
}

/** A prompt in its own direction: an English prompt stays LTR on the Arabic page. */
function promptText(className: string, text: string): HTMLSpanElement {
	const span = el("span", className, text);
	span.dir = "auto";
	return span;
}

function picture(url: string, className: string, alt: string): HTMLImageElement {
	const img = el("img", className);
	img.src = url;
	img.alt = alt;
	img.decoding = "async";
	img.loading = "lazy";
	return img;
}

function clip(url: string, className: string): HTMLVideoElement {
	const video = el("video", className);
	video.src = url;
	video.muted = true;
	video.playsInline = true;
	video.preload = "metadata";
	video.setAttribute("aria-hidden", "true");
	return video;
}

export function createGallery(options: GalleryOptions): Gallery {
	const element = el("section", "studio-gallery");
	element.setAttribute("aria-labelledby", "studio-creations-title");

	const head = el("div", "studio-gallery-head");
	const title = el("h2", "studio-gallery-title", ts("studioCreations"));
	title.id = "studio-creations-title";
	title.tabIndex = -1;
	head.append(title, el("p", "studio-gallery-lead", ts("studioCreationsLead")));

	const grid = el("ul", "studio-grid");
	grid.setAttribute("aria-live", "polite");
	const empty = el("p", "studio-empty", ts("studioEmpty"));
	element.append(head, grid, empty);

	// ── Details dialog ──────────────────────────────────────────────────
	const dialog = el("dialog", "studio-dialog");
	dialog.setAttribute("aria-labelledby", "studio-dialog-title");
	const stage = el("div", "studio-dialog-stage");
	const side = el("div", "studio-dialog-side");
	const dialogHead = el("div", "studio-dialog-head");
	const dialogTitle = el("h2", "studio-dialog-title", ts("studioDetails"));
	dialogTitle.id = "studio-dialog-title";
	const close = el("button", "studio-icon-button");
	close.type = "button";
	close.append(icon("x"), el("span", "sr-only", ts("studioClose")));
	close.addEventListener("click", () => dialog.close());
	dialogHead.append(dialogTitle, close);
	const dialogPrompt = el("p", "studio-dialog-prompt");
	dialogPrompt.dir = "auto";
	const facts = el("dl", "studio-facts");
	const actions = el("div", "studio-dialog-actions");
	const download = el("a", "studio-primary");
	const downloadText = el("span");
	download.append(icon("download-simple"), downloadText);
	download.setAttribute("download", "");
	const reuse = el("button", "studio-secondary");
	reuse.type = "button";
	reuse.append(icon("arrow-clockwise"), el("span", undefined, ts("studioReuse")));
	const remove = el("button", "studio-secondary studio-delete");
	remove.append(icon("trash"), ts("studioRemove"));
	const cancel = el("button", "studio-secondary", ts("studioCancel"));
	const confirm = el("button", "studio-secondary studio-delete", ts("studioRemove"));
	const question = el("p", undefined, ts("studioDeleteQuestion"));
	question.id = "studio-delete-question";
	cancel.setAttribute("aria-describedby", question.id);
	confirm.setAttribute("aria-describedby", question.id);
	const error = el("p", "studio-status");
	error.dataset.kind = "error";
	error.setAttribute("role", "alert");
	function showActions() {
		actions.replaceChildren(...(current?.mediaUrl ? [download] : []), reuse, remove);
	}
	remove.addEventListener("click", () => {
		error.textContent = "";
		actions.replaceChildren(question, cancel, confirm, error);
		cancel.focus();
	});
	cancel.addEventListener("click", () => {
		showActions();
		remove.focus();
	});
	confirm.addEventListener("click", async () => {
		if (!current || confirm.disabled) return;
		close.disabled = cancel.disabled = confirm.disabled = true;
		error.textContent = "";
		try {
			await options.onRemove(current.id);
			if (element.isConnected) title.focus();
		} catch {
			error.textContent = ts("studioDeleteError");
		} finally {
			close.disabled = cancel.disabled = confirm.disabled = false;
			if (dialog.open) cancel.focus();
		}
	});
	dialog.addEventListener("cancel", (event) => {
		if (confirm.disabled) event.preventDefault();
	});
	side.append(dialogHead, dialogPrompt, facts, actions, el("p", "studio-fine", ts("studioMadeWithAi")));
	dialog.append(stage, side);
	// A click on the backdrop (the dialog element itself) closes it.
	dialog.addEventListener("click", (event) => {
		if (event.target === dialog && !confirm.disabled) dialog.close();
	});
	dialog.addEventListener("close", () => {
		stage.querySelector("video")?.pause();
		stage.querySelector("audio")?.pause();
		stage.replaceChildren();
	});
	element.append(dialog);

	let current: Creation | null = null;
	reuse.addEventListener("click", () => {
		if (current) options.onReuse(current.prompt, current.kind);
		dialog.close();
	});

	function fact(term: string, value: string) {
		facts.append(el("dt", undefined, term), el("dd", undefined, value));
	}

	function openDetails(item: Creation, url: string | null, opener: HTMLElement) {
		current = { ...item, mediaUrl: url };
		showActions();
		let video: HTMLVideoElement | null = null;
		if (!url) {
			stage.replaceChildren(el("p", "studio-dialog-side", ts("studioCardFailed")));
		} else if (item.kind === "audio") {
			const audio = el("audio", "studio-dialog-audio");
			audio.src = url;
			audio.controls = true;
			audio.preload = "metadata";
			audio.setAttribute("aria-label", item.prompt);
			const glyph = el("span", "studio-dialog-glyph");
			glyph.append(icon("music-notes"));
			stage.replaceChildren(glyph, audio);
		} else if (item.kind === "image") {
			stage.replaceChildren(picture(url, "studio-dialog-image", item.prompt));
		} else {
			video = clip(url, "studio-dialog-video");
			video.controls = true;
			video.muted = false;
			video.removeAttribute("aria-hidden");
			video.setAttribute("aria-label", item.prompt);
			stage.replaceChildren(video);
		}
		downloadText.textContent = ts(item.kind === "image" ? "studioDownloadImage" : item.kind === "audio" ? "studioDownloadAudio" : "studioDownload");
		dialogPrompt.textContent = item.prompt;
		facts.replaceChildren();
		if (item.model) fact(ts("studioDetailModel"), item.model);
		if (item.credits) fact(ts("studioDetailCredits"), String(item.credits));
		if (url) download.href = url;
		dialog.addEventListener("close", () => opener.focus(), { once: true });
		dialog.showModal();
		if (video && !prefersReducedMotion()) void video.play().catch(() => undefined);
	}

	// ── Cards ───────────────────────────────────────────────────────────
	function runningCard(item: Creation): HTMLElement {
		const card = el("div", "studio-card is-running");
		card.dataset.id = item.id;
		const top = el("span", "studio-pill is-live", ts("studioRendering"));
		const body = el("div", "studio-card-body");
		const prompt = promptText("studio-card-prompt", item.prompt);
		const bar = el("div", "studio-progress");
		bar.setAttribute("role", "progressbar");
		bar.setAttribute("aria-label", ts("studioRendering"));
		const timer = el("span", "studio-card-meta");
		timer.dataset.started = String(item.createdAt);
		timer.textContent = ts("studioElapsed", { time: elapsed(Date.now() - item.createdAt) });
		body.append(prompt, bar, timer);
		card.append(el("span", "studio-card-sweep"), top, body);
		return card;
	}

	function failedCard(item: Creation): HTMLElement {
		const card = el("div", "studio-card is-failed");
		card.dataset.id = item.id;
		const body = el("div", "studio-card-body");
		body.append(promptText("studio-card-prompt", item.prompt), el("span", "studio-card-meta", ts("studioCardFailed")));
		const remove = el("button", "studio-icon-button studio-card-remove");
		remove.type = "button";
		remove.append(icon("trash"), el("span", "sr-only", ts("studioRemove")));
		remove.addEventListener("click", () => openDetails(item, null, remove));
		card.append(body, remove);
		return card;
	}

	function overlayFor(item: Creation): HTMLElement {
		const overlay = el("span", "studio-card-overlay");
		overlay.append(promptText("studio-card-prompt", item.prompt));
		if (item.model) overlay.append(el("span", "studio-card-meta", item.model));
		return overlay;
	}

	function doneImageCard(item: Creation, url: string): HTMLElement {
		const card = el("button", "studio-card is-done is-image");
		card.type = "button";
		card.dataset.id = item.id;
		card.setAttribute("aria-label", ts("studioOpen", { prompt: item.prompt || ts("studioKindImage") }));
		const img = picture(url, "studio-card-image", "");
		card.append(img, el("span", "studio-pill", ts("studioKindImage")), overlayFor(item));
		card.addEventListener("click", () => openDetails(item, url, card));
		return card;
	}

	function doneAudioCard(item: Creation, url: string): HTMLElement {
		const card = el("button", "studio-card is-done is-audio");
		card.type = "button";
		card.dataset.id = item.id;
		card.setAttribute("aria-label", ts("studioOpen", { prompt: item.prompt || ts("studioKindAudio") }));
		const glyph = el("span", "studio-card-glyph");
		glyph.append(icon("music-notes"));
		card.append(glyph, el("span", "studio-pill", ts("studioKindAudio")), overlayFor(item));
		card.addEventListener("click", () => openDetails(item, url, card));
		return card;
	}

	function doneCard(item: Creation, url: string): HTMLElement {
		if (item.kind === "image") return doneImageCard(item, url);
		if (item.kind === "audio") return doneAudioCard(item, url);
		const card = el("button", "studio-card is-done");
		card.type = "button";
		card.dataset.id = item.id;
		card.setAttribute("aria-label", ts("studioOpen", { prompt: item.prompt || ts("studioKindVideo") }));
		const preview = clip(url, "studio-card-video");
		preview.loop = true;
		const play = el("span", "studio-card-play");
		play.append(icon("play"));
		card.append(preview, el("span", "studio-pill", ts("studioKindVideo")), play, overlayFor(item));
		// Hover previews play silently; a reduced-motion setting keeps them still.
		card.addEventListener("pointerenter", () => {
			if (!prefersReducedMotion()) void preview.play().catch(() => undefined);
		});
		card.addEventListener("pointerleave", () => {
			preview.pause();
			preview.currentTime = 0;
		});
		card.addEventListener("click", () => openDetails(item, url, card));
		return card;
	}

	function card(item: Creation): HTMLElement {
		const url = safeClipUrl(item.mediaUrl);
		if (item.status === "running") return runningCard(item);
		if (item.status === "succeeded" && url) return doneCard(item, url);
		return failedCard(item);
	}

	const tick = setInterval(() => {
		for (const timer of grid.querySelectorAll<HTMLElement>("[data-started]")) {
			timer.textContent = ts("studioElapsed", { time: elapsed(Date.now() - Number(timer.dataset.started)) });
		}
	}, 1000);

	return {
		element,
		render(items) {
			const open = dialog.open;
			grid.replaceChildren(
				...items.map((item) => {
					const li = el("li", "studio-grid-item");
					li.append(card(item));
					return li;
				}),
			);
			empty.hidden = items.length > 0;
			if (open && current && !items.some((i) => i.id === current?.id)) dialog.close();
		},
		destroy() {
			clearInterval(tick);
			if (dialog.open) dialog.close();
		},
	};
}
