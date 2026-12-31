/**
 * The Studio page's two states: the teaser for everyone, and the studio for
 * allow-listed accounts. The server decides which: a 404 from
 * /api/media/studio is the teaser, so nothing here can open Studio to anyone.
 *
 * The studio is a create panel (Image, Video and Audio tabs; only Video is
 * live today) beside a grid of the person's creations.
 *
 * A price is only ever sent back as it was shown, so the server can refuse to
 * charge one the person didn't see. Text from the server goes in with
 * textContent, never as markup.
 */
import { ApiError, request } from "../api/client";
import { t } from "../i18n";
import { ts } from "../i18n/studio";
import { icon } from "../ui/icons";
import { CAMERA_MOVES, IDEAS, KINDS, modelBadge, promptLimit, withCamera, type StudioKind } from "./catalog";
import { createGallery, type Creation, type CreationStatus } from "./gallery";
import { addToHistory, readHistory, removeFromHistory } from "./history";

export interface StudioModel {
	id: string;
	label: string;
	credits: number;
}

export interface StudioState {
	models: StudioModel[];
	balance: number;
}

interface Job {
	id: string;
	status: CreationStatus;
	videoUrl: string | null;
}

const POLL_MS = 8000;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
	const node = document.createElement(tag);
	if (className) node.className = className;
	if (text !== undefined) node.textContent = text;
	return node;
}

export async function loadStudio(): Promise<StudioState | null> {
	try {
		return (await (await request("/api/media/studio", { auth: true })).json()) as StudioState;
	} catch (error) {
		if (error instanceof ApiError && (error.status === 404 || error.kind === "unauthorized")) return null;
		throw error;
	}
}

export function renderTeaser(root: HTMLElement): void {
	const hero = el("div", "studio-teaser");
	const kinds = el("ul", "studio-teaser-kinds");
	for (const kind of KINDS) {
		const item = el("li", "studio-teaser-kind");
		const glyph = el("span", "studio-teaser-glyph");
		glyph.append(icon(kind.icon));
		item.append(glyph, el("strong", undefined, ts(kind.label)), el("span", undefined, ts(kind.lead)));
		kinds.append(item);
	}
	const back = el("a", "studio-secondary", ts("studioBack"));
	back.href = "/";
	hero.append(
		el("span", "studio-badge", ts("studioSoon")),
		el("h1", "studio-hero-title", ts("studioTitle")),
		el("p", "studio-lead", ts("studioTeaser")),
		kinds,
		el("p", "studio-fine", ts("studioInvite")),
		back,
	);
	root.replaceChildren(hero);
}

/** Draws the studio into `root`, and returns what stops its timers. */
export function renderStudio(root: HTMLElement, state: StudioState): () => void {
	let balance = state.balance;
	let kind: StudioKind = "video";
	let creations: Creation[] = readHistory().map((entry) => ({ ...entry, status: "running", videoUrl: null }));
	const timers = new Map<string, ReturnType<typeof setTimeout>>();

	// ── Toolbar: balance ────────────────────────────────────────────────
	const toolbar = el("div", "studio-toolbar");
	const balancePill = el("p", "studio-balance");
	balancePill.setAttribute("aria-label", ts("studioBalanceLabel"));
	const balanceText = el("span");
	balancePill.append(icon("sparkle"), balanceText);
	toolbar.append(el("h1", "studio-title", ts("studioTitle")), balancePill);
	const showBalance = () => {
		balanceText.textContent = ts("studioBalance", { credits: balance.toLocaleString(document.documentElement.lang || "en") });
	};
	showBalance();

	// ── Create panel ────────────────────────────────────────────────────
	const panel = el("form", "studio-panel studio-form");
	panel.noValidate = false;
	const tabs = el("div", "studio-tabs");
	tabs.setAttribute("role", "tablist");
	tabs.setAttribute("aria-label", ts("studioKinds"));
	const tabPanel = el("div", "studio-tabpanel");
	tabPanel.id = "studio-tabpanel";
	tabPanel.setAttribute("role", "tabpanel");
	const tabButtons = new Map<StudioKind, HTMLButtonElement>();
	for (const info of KINDS) {
		const tab = el("button", "studio-tab");
		tab.type = "button";
		tab.id = `studio-tab-${info.id}`;
		tab.setAttribute("role", "tab");
		tab.setAttribute("aria-controls", tabPanel.id);
		tab.append(icon(info.icon), el("span", undefined, ts(info.label)));
		if (!info.live) tab.append(el("span", "studio-tab-soon", ts("studioTabSoon")));
		tab.addEventListener("click", () => selectKind(info.id));
		tabs.append(tab);
		tabButtons.set(info.id, tab);
	}
	// Arrow keys move between tabs, as the tab pattern expects.
	tabs.addEventListener("keydown", (event) => {
		if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
		const order = KINDS.map((k) => k.id);
		const rtl = document.documentElement.dir === "rtl";
		const step = (event.key === "ArrowRight") !== rtl ? 1 : -1;
		const next = order[(order.indexOf(kind) + step + order.length) % order.length]!;
		selectKind(next);
		tabButtons.get(next)?.focus();
		event.preventDefault();
	});

	// Video fields.
	const fields = el("div", "studio-fields");

	const promptHead = el("div", "studio-field-head");
	const promptLabel = el("label", "studio-label", ts("studioPrompt"));
	promptLabel.htmlFor = "studio-prompt";
	const counter = el("span", "studio-count");
	promptHead.append(promptLabel, counter);
	const prompt = el("textarea", "studio-prompt");
	prompt.id = "studio-prompt";
	prompt.required = true;
	prompt.maxLength = promptLimit();
	prompt.rows = 5;
	prompt.placeholder = ts("studioPromptPlaceholder");
	const countUp = () => {
		counter.textContent = ts("studioCount", { count: prompt.value.length, max: prompt.maxLength });
		updateGenerate();
	};
	prompt.addEventListener("input", countUp);

	const tools = el("div", "studio-chips");
	const improve = el("button", "studio-chip");
	improve.type = "button";
	improve.append(icon("sparkle"), el("span", undefined, ts("studioImprove")));
	improve.addEventListener("click", async () => {
		const text = prompt.value.trim();
		if (!text) return say(ts("studioImproveEmpty"));
		improve.disabled = true;
		try {
			const response = await request("/api/enhance-prompt", { method: "POST", body: { prompt: text } });
			const { enhanced } = (await response.json()) as { enhanced?: string };
			if (enhanced) {
				prompt.value = enhanced.slice(0, prompt.maxLength);
				countUp();
				say(ts("studioImproved"));
			}
		} catch {
			say(ts("studioImproveFailed"), "error");
		} finally {
			improve.disabled = false;
		}
	});
	tools.append(improve);
	for (const idea of IDEAS) {
		const chip = el("button", "studio-chip", ts(idea.label));
		chip.type = "button";
		chip.addEventListener("click", () => {
			prompt.value = ts(idea.text);
			countUp();
			prompt.focus();
		});
		tools.append(chip);
	}

	function choiceGroup(legend: string, className: string): { fieldset: HTMLFieldSetElement; list: HTMLDivElement } {
		const fieldset = el("fieldset", `studio-choices ${className}`);
		fieldset.append(el("legend", "studio-label", legend));
		const list = el("div", "studio-choice-list");
		fieldset.append(list);
		return { fieldset, list };
	}

	function choice(name: string, value: string, checked: boolean, content: Node[]): HTMLLabelElement {
		const label = el("label", "studio-choice");
		const input = el("input");
		input.type = "radio";
		input.name = name;
		input.value = value;
		input.checked = checked;
		label.append(input, ...content);
		return label;
	}

	const camera = choiceGroup(ts("studioCamera"), "is-camera");
	CAMERA_MOVES.forEach((move, index) => camera.list.append(choice("camera", move.id, index === 0, [el("span", "studio-choice-text", ts(move.label))])));

	const models = choiceGroup(ts("studioModel"), "is-models");
	state.models.forEach((model, index) => {
		const badge = modelBadge(model.credits, state.models);
		const name = el("span", "studio-model-name", model.label);
		if (badge) name.append(el("span", "studio-model-badge", ts(badge === "fast" ? "studioModelFast" : "studioModelBest")));
		const text = el("span", "studio-model-text");
		text.append(name);
		if (badge) text.append(el("span", "studio-model-lead", ts(badge === "fast" ? "studioModelFastLead" : "studioModelBestLead")));
		const mark = el("span", "studio-model-mark", model.label.slice(0, 2).toUpperCase());
		mark.setAttribute("aria-hidden", "true");
		const price = el("span", "studio-model-price", ts("studioModelCredits", { credits: model.credits }));
		const option = choice("model", model.id, index === 0, [mark, text, price]);
		option.classList.add("studio-model");
		models.list.append(option);
	});
	models.fieldset.addEventListener("change", () => updateGenerate());

	const spec = el("p", "studio-spec", ts("studioSpec"));

	const generate = el("button", "studio-generate");
	generate.type = "submit";
	const cost = el("span", "studio-generate-cost");
	generate.append(icon("play"), el("span", undefined, ts("studioGenerate")), cost);
	const hint = el("p", "studio-hint", ts("studioHint"));
	const status = el("p", "studio-status");
	status.setAttribute("aria-live", "polite");

	fields.append(promptHead, prompt, tools, camera.fieldset, models.fieldset, spec, generate, hint, status);

	const soon = el("div", "studio-soon");
	const soonGlyph = el("span", "studio-soon-glyph");
	const soonText = el("p");
	soon.append(soonGlyph, el("span", "studio-badge", ts("studioSoon")), soonText);

	tabPanel.append(fields, soon);
	panel.append(tabs, tabPanel);

	function selectKind(next: StudioKind) {
		kind = next;
		const info = KINDS.find((k) => k.id === next)!;
		for (const [id, tab] of tabButtons) {
			const on = id === next;
			tab.setAttribute("aria-selected", String(on));
			tab.tabIndex = on ? 0 : -1;
		}
		tabPanel.setAttribute("aria-labelledby", `studio-tab-${next}`);
		fields.hidden = !info.live;
		soon.hidden = info.live;
		if (!info.live && info.soon) {
			soonGlyph.replaceChildren(icon(info.icon));
			soonText.textContent = ts(info.soon);
		}
	}

	const selectedModel = () => state.models.find((m) => m.id === (panel.elements.namedItem("model") as RadioNodeList | null)?.value);
	const selectedCamera = () => (panel.elements.namedItem("camera") as RadioNodeList | null)?.value ?? "static";
	const busy = () => creations.some((c) => c.status === "running");

	function updateGenerate() {
		const model = selectedModel();
		cost.textContent = model ? ts("studioModelCredits", { credits: model.credits }) : "";
		const short = !!model && model.credits > balance;
		hint.textContent = short && model ? ts("studioShort", { credits: model.credits }) : ts("studioHint");
		hint.dataset.kind = short ? "error" : "info";
		generate.disabled = busy() || !model || short;
	}

	const say = (text: string, kindOf: "info" | "error" = "info") => {
		status.textContent = text;
		status.dataset.kind = kindOf;
	};

	// ── Gallery ─────────────────────────────────────────────────────────
	const gallery = createGallery({
		onReuse(text) {
			selectKind("video");
			prompt.value = text;
			countUp();
			prompt.focus();
		},
		onRemove(id) {
			removeFromHistory(id);
			creations = creations.filter((c) => c.id !== id);
			gallery.render(creations);
		},
	});

	function update(id: string, patch: Partial<Creation>) {
		creations = creations.map((c) => (c.id === id ? { ...c, ...patch } : c));
		gallery.render(creations);
		updateGenerate();
	}

	async function refreshBalance() {
		const fresh = await loadStudio().catch(() => null);
		if (fresh) {
			balance = fresh.balance;
			showBalance();
			updateGenerate();
		}
	}

	async function check(id: string, announce: boolean) {
		timers.delete(id);
		// A hidden tab doesn't need a video yet. It carries on when it's back.
		if (document.hidden) return schedule(id, announce);
		try {
			const job = (await (await request(`/api/media/jobs/${encodeURIComponent(id)}`, { auth: true })).json()) as Job;
			if (job.status === "running") return schedule(id, announce);
			update(id, { status: job.status, videoUrl: job.videoUrl });
			if (announce) {
				say(job.status === "succeeded" ? ts("studioDone") : ts("studioFailed"), job.status === "succeeded" ? "info" : "error");
				void refreshBalance();
			}
		} catch (error) {
			if (error instanceof ApiError && error.status === 404) {
				removeFromHistory(id);
				creations = creations.filter((c) => c.id !== id);
				gallery.render(creations);
				updateGenerate();
				return;
			}
			schedule(id, announce);
		}
	}

	function schedule(id: string, announce: boolean) {
		if (disposed) return;
		timers.set(
			id,
			setTimeout(() => void check(id, announce), POLL_MS),
		);
	}

	panel.addEventListener("submit", async (event) => {
		event.preventDefault();
		const model = selectedModel();
		const text = withCamera(prompt.value, selectedCamera());
		if (!model || !prompt.value.trim() || generate.disabled) return;

		generate.disabled = true;
		say(ts("studioStarting"));
		// A new id per click: a retry of one request can't start a second job.
		const id = crypto.randomUUID();
		try {
			const response = await request("/api/media/video", {
				method: "POST",
				auth: true,
				body: { id, prompt: text, model: model.id, quotedCredits: model.credits },
			});
			await response.json();
			const entry = { id, prompt: text, model: model.label, credits: model.credits, createdAt: Date.now() };
			addToHistory(entry);
			creations = [{ ...entry, status: "running", videoUrl: null }, ...creations.filter((c) => c.id !== id)];
			balance -= model.credits;
			showBalance();
			gallery.render(creations);
			updateGenerate();
			say(ts("studioWorking"));
			schedule(id, true);
		} catch (error) {
			updateGenerate();
			if (error instanceof ApiError && error.status === 403) say(ts("studioBlocked"), "error");
			else say(error instanceof ApiError ? error.message : t("errorGeneric"), "error");
		}
	});

	const layout = el("div", "studio-layout");
	layout.append(panel, gallery.element);
	root.replaceChildren(toolbar, layout);

	selectKind("video");
	countUp();
	gallery.render(creations);
	// Jobs from earlier visits: ask the server where each one is now.
	for (const c of creations) void check(c.id, false);

	let disposed = false;
	const dispose = () => {
		if (disposed) return;
		disposed = true;
		for (const timer of timers.values()) clearTimeout(timer);
		timers.clear();
		gallery.destroy();
	};
	window.addEventListener("pagehide", dispose, { once: true });
	return dispose;
}
