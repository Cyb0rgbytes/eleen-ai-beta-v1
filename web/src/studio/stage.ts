/**
 * The stage: one thing at a time, always labelled with what it is. With
 * nothing open it is the camera sample or an example; otherwise a creation,
 * being made, finished or failed, with what can be done to it.
 */
import { ts } from "../i18n/studio";
import { icon } from "../ui/icons";
import { createBlocks, type Blocks } from "./blocks";
import { elapsed } from "./catalog";
import { el, expiry, prefersReducedMotion, standing, type Creation, type CreationKind, type CreationStatus } from "./creation";
import { EXAMPLES } from "./examples";
import { createSample } from "./film/sample";

export interface StageOptions {
	onReuse(prompt: string, kind: CreationKind): void;
	onRemove(id: string): Promise<void>;
	onClose(): void;
	/** A file's address has run out, or its file didn't load. Ends with `show` if there is a new one. */
	onStale(id: string): Promise<void>;
}

export interface Stage {
	element: HTMLElement;
	/** Nothing open: the chosen move, or an example for the other kinds. */
	showIdle(kind: CreationKind, move: string): void;
	show(item: Creation): void;
	/** The open creation's id, or null. */
	shown(): string | null;
	/** Move the reader here, after they open something. */
	focus(): void;
	destroy(): void;
}

/** How long before its address runs out a creation's is renewed. */
const RENEW_MS = 60_000;

/** The longest a finished creation stays covered while its file loads. */
const COVER_MS = 4000;

const EXAMPLE_FOR: Record<Exclude<CreationKind, "video">, string> = { image: "bottle", audio: "jellyfish" };

function button(className: string, text: string, press: () => void, mark?: Parameters<typeof icon>[0]): HTMLButtonElement {
	const node = el("button", className);
	node.type = "button";
	if (mark) node.append(icon(mark));
	node.append(el("span", undefined, text));
	node.addEventListener("click", press);
	return node;
}

export function createStage(options: StageOptions): Stage {
	const element = el("section", "studio-stage");
	element.setAttribute("aria-labelledby", "studio-stage-title");
	const title = el("h2", "sr-only");
	title.id = "studio-stage-title";
	title.tabIndex = -1;

	const view = el("div", "stage-view");
	const sample = createSample();
	const media = el("div", "stage-media");
	const label = el("span", "stage-label");
	// The heading above says the same.
	label.setAttribute("aria-hidden", "true");
	view.append(sample.element, media, label);
	const bar = el("div", "stage-bar");
	element.append(title, view, bar);

	let current: Creation | null = null;
	let status: CreationStatus | null = null;
	let blocks: Blocks | null = null;
	let download: HTMLAnchorElement | null = null;
	/** The address last asked to be renewed, so each is asked for once. */
	let renewed: string | null = null;
	/** The file on the stage did not load. */
	let broken = false;
	/** Changes whenever the stage shows something else, so late work is dropped. */
	let scene = 0;

	function name(text: string) {
		title.textContent = text;
		label.textContent = text;
	}

	/** Leaves the stage empty and its sample resting. */
	function empty() {
		scene++;
		for (const player of media.querySelectorAll<HTMLMediaElement>("video, audio")) player.pause();
		media.replaceChildren();
		blocks?.stop();
		blocks?.element.remove();
		blocks = null;
		download = null;
		broken = false;
		renewed = null;
		sample.setOn(false);
		sample.element.hidden = true;
	}

	/** Ask for a new address, once for each old one. */
	async function renew(url: string): Promise<void> {
		if (!current || renewed === url) return;
		renewed = url;
		await options.onStale(current.id);
	}

	async function failed(url: string) {
		broken = true;
		const now = scene;
		await renew(url);
		if (scene !== now || !broken) return;
		for (const node of media.children) (node as HTMLElement).hidden = true;
		media.append(el("p", "stage-message", ts("stageNoFile")));
	}

	/** Puts a finished creation on the stage. Resolves when there is something to see. */
	function play(item: Creation, url: string): Promise<unknown> {
		if (item.kind === "image") {
			const image = el("img");
			image.src = url;
			image.alt = item.prompt;
			media.replaceChildren(image);
			return new Promise((resolve) => {
				image.addEventListener("load", resolve, { once: true });
				image.addEventListener("error", () => resolve(failed(url)), { once: true });
			});
		}
		const player = el(item.kind === "audio" ? "audio" : "video") as HTMLMediaElement;
		player.src = url;
		player.controls = true;
		player.preload = "metadata";
		player.setAttribute("aria-label", item.prompt);
		const trouble = new Promise((resolve) => player.addEventListener("error", () => resolve(failed(url)), { once: true }));
		if (item.kind === "audio") {
			const glyph = el("span", "stage-glyph");
			glyph.append(icon("music-notes"));
			media.replaceChildren(glyph, player);
			return Promise.resolve();
		}
		(player as HTMLVideoElement).playsInline = true;
		media.replaceChildren(player);
		return new Promise((resolve) => {
			player.addEventListener("loadeddata", resolve, { once: true });
			void trouble.then(resolve);
		});
	}

	function start() {
		const video = media.querySelector("video");
		if (video && !prefersReducedMotion()) void video.play()?.catch(() => undefined);
	}

	/** Takes the blocks off once the result is there to see. */
	async function uncover(ready: Promise<unknown>) {
		const covering = blocks;
		const now = scene;
		if (!covering) return start();
		let wait: ReturnType<typeof setTimeout> | undefined;
		await Promise.race([ready, new Promise((resolve) => (wait = setTimeout(resolve, COVER_MS)))]);
		clearTimeout(wait);
		if (scene !== now) return;
		start();
		await covering.clear();
		if (scene !== now) return;
		covering.element.remove();
		blocks = null;
	}

	// ── Under the picture ───────────────────────────────────────────────
	function about(item: Creation): HTMLElement {
		const text = el("div", "stage-about");
		const prompt = el("p", "stage-prompt", item.prompt);
		prompt.dir = "auto";
		prompt.tabIndex = 0;
		text.append(prompt);
		return text;
	}

	function close(): HTMLButtonElement {
		const shut = button("studio-icon-button stage-close", ts("studioClose"), () => options.onClose(), "x");
		shut.lastElementChild!.className = "sr-only";
		return shut;
	}

	function showRunning(item: Creation) {
		blocks = createBlocks();
		label.before(blocks.element);
		blocks.run();
		const text = about(item);
		const progress = el("div", "studio-progress");
		progress.setAttribute("role", "progressbar");
		progress.setAttribute("aria-label", ts("studioRendering"));
		const time = el("p", "stage-time");
		time.dataset.started = String(item.createdAt);
		text.append(progress, time);
		bar.replaceChildren(text, close());
		tell();
	}

	function showFinished(item: Creation, url: string | null) {
		const text = about(item);
		const facts = el("dl", "stage-facts");
		const fact = (term: string, value: string) => {
			const pair = el("div");
			pair.append(el("dt", undefined, term), el("dd", undefined, value));
			facts.append(pair);
		};
		if (item.model) fact(ts("studioDetailModel"), item.model);
		if (item.credits) fact(ts("studioDetailCredits"), String(item.credits));
		text.append(facts);
		if (url) text.append(el("p", "studio-fine", ts("studioMadeWithAi")));

		const actions = el("div", "stage-actions");
		if (url) {
			download = el("a", "studio-primary");
			download.href = url;
			download.setAttribute("download", "");
			download.append(icon("download-simple"), el("span", undefined, ts(item.kind === "image" ? "studioDownloadImage" : item.kind === "audio" ? "studioDownloadAudio" : "studioDownload")));
		}
		const reuse = button("studio-secondary", ts("studioReuse"), () => options.onReuse(item.prompt, item.kind), "arrow-clockwise");
		const remove = button("studio-secondary studio-delete", ts("studioRemove"), () => ask(), "trash");
		const shut = close();
		const usual = () => actions.replaceChildren(...(download ? [download] : []), reuse, remove);
		usual();

		function ask() {
			const question = el("p", undefined, ts("studioDeleteQuestion"));
			question.id = "studio-delete-question";
			const error = el("p", "stage-error");
			error.setAttribute("role", "alert");
			const cancel = button("studio-secondary", ts("studioCancel"), () => {
				usual();
				remove.focus();
			});
			const confirm = button("studio-secondary studio-delete", ts("studioRemove"), async () => {
				if (confirm.disabled) return;
				shut.disabled = cancel.disabled = confirm.disabled = true;
				error.textContent = "";
				try {
					await options.onRemove(item.id);
				} catch {
					// Replaced parts are off the page by now, so this can't land on another creation.
					error.textContent = ts("studioDeleteError");
					shut.disabled = cancel.disabled = confirm.disabled = false;
					if (cancel.isConnected) cancel.focus();
				}
			});
			for (const node of [cancel, confirm]) node.setAttribute("aria-describedby", question.id);
			actions.replaceChildren(question, cancel, confirm, error);
			cancel.focus();
		}
		text.append(actions);
		bar.replaceChildren(text, shut);
	}

	/** The real time a running creation has taken. */
	function tell() {
		const time = bar.querySelector<HTMLElement>(".stage-time");
		if (time) time.textContent = ts("studioElapsed", { time: elapsed(Date.now() - Number(time.dataset.started)) });
	}
	const tick = setInterval(() => {
		tell();
		const url = current && standing(current).url;
		if (url && expiry(url) - Date.now() < RENEW_MS) void renew(url);
	}, 1000);

	return {
		element,
		shown: () => current?.id ?? null,
		focus: () => title.focus(),
		showIdle(kind, move) {
			empty();
			current = status = null;
			element.dataset.state = "idle";
			if (kind === "video") {
				name(ts("stageSample"));
				sample.setMove(move);
				sample.element.hidden = false;
				sample.setOn(true);
				bar.replaceChildren(sample.controls);
				return;
			}
			name(ts("stageExample"));
			const example = EXAMPLES.find((e) => e.id === EXAMPLE_FOR[kind])!;
			const image = el("img", "is-filling");
			image.src = example.image;
			image.alt = ts(example.label);
			media.replaceChildren(image);
			bar.replaceChildren();
		},
		show(item) {
			const next = standing(item);
			if (current?.id === item.id && status === next.status) {
				// The same thing with a fresh address: leave what is playing alone.
				current = item;
				if (download && next.url) download.href = next.url;
				if (broken && next.url && next.url !== renewed) {
					broken = false;
					void play(item, next.url).then(start);
				}
				return;
			}
			const finishing = current?.id === item.id && status === "running";
			const covering = finishing && next.url ? blocks : null;
			// Someone reading the running creation stays with it when it finishes.
			const reading = finishing && bar.contains(document.activeElement);
			if (covering) blocks = null;
			empty();
			if (covering) blocks = covering;
			current = item;
			status = next.status;
			element.dataset.state = next.status;
			name(ts(next.status === "running" ? "studioRendering" : next.status === "failed" ? "stageFailed" : "stageYours"));
			if (next.status === "running") return showRunning(item);
			showFinished(item, next.url);
			if (next.url) void uncover(play(item, next.url));
			else media.replaceChildren(el("p", "stage-message", ts("studioCardFailed")));
			if (reading) title.focus();
		},
		destroy() {
			clearInterval(tick);
			empty();
			sample.dispose();
		},
	};
}
