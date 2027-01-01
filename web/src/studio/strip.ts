/**
 * The filmstrip: the person's creations, newest first, in one row that
 * scrolls sideways. Choosing one puts it on the stage.
 *
 * Items are kept between draws, so polling never takes the focus, the scroll
 * position or a loaded picture away.
 */
import { ts, type StudioKey } from "../i18n/studio";
import { icon } from "../ui/icons";
import { elapsed } from "./catalog";
import { el, prefersReducedMotion, standing, type Creation, type CreationKind } from "./creation";
import { EXAMPLES } from "./examples";

export interface StripOptions {
	onOpen(item: Creation): void;
	onExample(text: string): void;
	/** Rejects when the older creations can't be read. */
	onOlder(): Promise<void>;
}

export interface StripView {
	/** The id on the stage. */
	open: string | null;
	/** Whether the server has older ones. */
	more: boolean;
	/** The server says there are none, so examples can stand in. */
	examples: boolean;
}

export interface Strip {
	element: HTMLElement;
	render(items: readonly Creation[], view: StripView): void;
	focusTitle(): void;
	focusItem(id: string): void;
	destroy(): void;
}

const KIND: Record<CreationKind, StudioKey> = { image: "studioKindImage", video: "studioKindVideo", audio: "studioKindAudio" };

interface Frame {
	li: HTMLLIElement;
	button: HTMLButtonElement;
	item: Creation;
	drawn: string;
}

export function createStrip(options: StripOptions): Strip {
	const element = el("section", "studio-strip");
	element.setAttribute("aria-labelledby", "studio-creations-title");
	const head = el("div", "strip-head");
	const title = el("h2", "strip-title", ts("studioCreations"));
	title.id = "studio-creations-title";
	title.tabIndex = -1;
	const lead = el("p", "strip-lead", ts("studioCreationsLead"));
	const problem = el("p", "strip-problem");
	problem.setAttribute("role", "alert");
	const older = el("button", "studio-secondary strip-older", ts("stripOlder"));
	older.type = "button";
	older.hidden = true;
	head.append(title, lead, problem, older);

	const list = el("ul", "strip-list");
	list.tabIndex = 0;
	list.setAttribute("aria-labelledby", title.id);
	const empty = el("p", "strip-empty", ts("studioEmpty"));
	element.append(head, list, empty);

	older.addEventListener("click", async () => {
		if (older.getAttribute("aria-disabled") === "true") return;
		// Not `disabled`, which would drop the keyboard's place.
		older.setAttribute("aria-disabled", "true");
		problem.textContent = "";
		const focused = document.activeElement === older;
		const before = new Set(frames.keys());
		try {
			await options.onOlder();
			const first = [...frames].find(([id]) => !before.has(id));
			if (focused && first) first[1].button.focus();
		} catch {
			problem.textContent = ts("stripOlderFailed");
		} finally {
			older.removeAttribute("aria-disabled");
		}
	});

	// A mouse wheel moves the row sideways, until its end, then the page again.
	list.addEventListener(
		"wheel",
		(event) => {
			if (event.ctrlKey || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
			const from = list.scrollLeft;
			const step = event.deltaMode === 1 ? event.deltaY * 32 : event.deltaY;
			list.scrollLeft += document.documentElement.dir === "rtl" ? -step : step;
			if (Math.abs(list.scrollLeft - from) >= 1) event.preventDefault();
		},
		{ passive: false },
	);

	const frames = new Map<string, Frame>();

	function makeFrame(item: Creation): Frame {
		const li = el("li");
		const button = el("button", "strip-item");
		button.type = "button";
		button.dataset.id = item.id;
		li.append(button);
		const frame: Frame = { li, button, item, drawn: "" };
		button.addEventListener("click", () => options.onOpen(frame.item));
		// Pointing at a clip plays it silently, unless motion is reduced.
		button.addEventListener("pointerenter", () => {
			if (!prefersReducedMotion()) void button.querySelector("video")?.play()?.catch(() => undefined);
		});
		button.addEventListener("pointerleave", () => {
			const video = button.querySelector("video");
			if (!video) return;
			video.pause();
			video.currentTime = 0;
		});
		return frame;
	}

	function fill({ button, item }: Frame) {
		const { status, url } = standing(item);
		button.className = `strip-item is-${status} is-${item.kind}`;
		button.setAttribute("aria-label", ts(status === "running" ? "stripRunning" : status === "failed" ? "stripFailed" : "studioOpen", { prompt: item.prompt || ts(KIND[item.kind]) }));
		const parts: HTMLElement[] = [];
		if (url && item.kind === "image") {
			const image = el("img");
			image.src = url;
			image.alt = "";
			image.decoding = "async";
			image.loading = "lazy";
			parts.push(image);
		} else if (url && item.kind === "video") {
			const video = el("video");
			video.src = url;
			video.muted = video.loop = video.playsInline = true;
			video.preload = "metadata";
			video.tabIndex = -1;
			parts.push(video);
		} else if (status === "succeeded") {
			const glyph = el("span", "strip-glyph");
			glyph.append(icon("music-notes"));
			parts.push(glyph);
		}
		const note = el("span", "strip-note", status === "failed" ? ts("stageFailed") : status === "succeeded" ? ts(KIND[item.kind]) : "");
		if (status === "running") note.dataset.started = String(item.createdAt);
		const prompt = el("span", "strip-prompt", item.prompt);
		prompt.dir = "auto";
		parts.push(note, prompt);
		button.replaceChildren(...parts);
	}

	const examples = EXAMPLES.map((example) => {
		const li = el("li");
		const button = el("button", "strip-item is-example");
		button.type = "button";
		const image = el("img");
		image.alt = "";
		image.loading = "lazy";
		image.src = example.image;
		button.append(image, el("span", "strip-prompt", ts(example.label)));
		button.addEventListener("click", () => options.onExample(ts(example.text)));
		li.append(button);
		return li;
	});

	function tell() {
		for (const note of list.querySelectorAll<HTMLElement>("[data-started]")) note.textContent = elapsed(Date.now() - Number(note.dataset.started));
	}
	const tick = setInterval(tell, 1000);

	return {
		element,
		focusTitle: () => title.focus(),
		focusItem: (id) => (frames.get(id)?.button ?? title).focus(),
		render(items, view) {
			const showExamples = view.examples && !items.length;
			title.textContent = ts(showExamples ? "stripExamples" : "studioCreations");
			lead.textContent = ts(showExamples ? "stripExamplesLead" : "studioCreationsLead");
			empty.hidden = showExamples || items.length > 0;
			list.hidden = !empty.hidden;
			older.hidden = !view.more;

			for (const [id, frame] of frames) {
				if (items.some((item) => item.id === id)) continue;
				frame.li.remove();
				frames.delete(id);
			}
			const wanted = showExamples
				? examples
				: items.map((item) => {
						const frame = frames.get(item.id) ?? makeFrame(item);
						frames.set(item.id, frame);
						frame.item = item;
						const now = standing(item).status;
						if (frame.drawn !== now) {
							frame.drawn = now;
							fill(frame);
						}
						if (item.id === view.open) frame.button.setAttribute("aria-current", "true");
						else frame.button.removeAttribute("aria-current");
						return frame.li;
					});
			if (!showExamples) for (const li of examples) li.remove();
			// Move only what is out of place: moving an item would drop its focus.
			wanted.forEach((li, i) => {
				if (list.children[i] !== li) list.insertBefore(li, list.children[i] ?? null);
			});
			tell();
		},
		destroy: () => clearInterval(tick),
	};
}
