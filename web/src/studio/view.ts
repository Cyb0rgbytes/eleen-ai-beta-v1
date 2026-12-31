/**
 * The Studio page's two states: the teaser for everyone, and the studio for
 * allow-listed accounts. The server decides which: a 404 from
 * /api/media/studio is the teaser, so nothing here can open Studio to anyone.
 *
 * The studio is a create panel (Image, Video and Audio tabs) beside a grid
 * of the person's creations, which the server lists.
 *
 * A price is only ever sent back as it was shown, so the server can refuse to
 * charge one the person didn't see. Text from the server goes in with
 * textContent, never as markup.
 */
import { ApiError, request } from "../api/client";
import { t } from "../i18n";
import { ts } from "../i18n/studio";
import { icon } from "../ui/icons";
import type { StudioKey } from "../i18n/studio";
import { MODEL_LEADS, CAMERA_MOVES, IDEAS, KINDS, modelBadge, PROMPT_MAX, promptLimit, withCamera, type StudioKind } from "./catalog";
import { createStudioChat, type Proposal } from "./chat";
import { createGallery, type Creation, type CreationKind, type CreationStatus } from "./gallery";
import { addToHistory, readHistory, removeFromHistory } from "./history";

export interface StudioModel {
	id: string;
	label: string;
	credits: number;
	kind: CreationKind;
	/** Aspect ratios the model offers, the default first. */
	aspects?: string[];
	/** Voices the model reads with, the default first. */
	voices?: { id: string; label: string }[];
	/** The model's own prompt limit, where it has one. */
	maxChars?: number;
}

export interface StudioState {
	models: StudioModel[];
	balance: number;
}

interface Job {
	id: string;
	kind: CreationKind;
	label: string;
	prompt: string;
	credits: number;
	createdAt: number;
	status: CreationStatus;
	mediaUrl: string | null;
}

/** An image is done in seconds, a clip in minutes. */
const POLL_MS: Record<CreationKind, number> = { image: 3000, video: 8000, audio: 3000 };

/** The words that change with what is being made. */
const WORDS: Record<CreationKind, Record<"prompt" | "placeholder" | "spec" | "hint" | "short" | "starting" | "working" | "done" | "failed", StudioKey>> = {
	image: {
		prompt: "studioPromptImage",
		placeholder: "studioPromptPlaceholderImage",
		spec: "studioSpecImage",
		hint: "studioHintImage",
		short: "studioShortImage",
		starting: "studioStartingImage",
		working: "studioWorkingImage",
		done: "studioDoneImage",
		failed: "studioFailedImage",
	},
	video: {
		prompt: "studioPrompt",
		placeholder: "studioPromptPlaceholder",
		spec: "studioSpec",
		hint: "studioHint",
		short: "studioShort",
		starting: "studioStarting",
		working: "studioWorking",
		done: "studioDone",
		failed: "studioFailed",
	},
	audio: {
		prompt: "studioPromptSound",
		placeholder: "studioPromptPlaceholderSound",
		spec: "studioSpecAudio",
		hint: "studioHintAudio",
		short: "studioShortAudio",
		starting: "studioStartingAudio",
		working: "studioWorkingAudio",
		done: "studioDoneAudio",
		failed: "studioFailedAudio",
	},
};

const toCreation = (job: Job): Creation => ({
	id: job.id,
	kind: job.kind,
	prompt: job.prompt,
	model: job.label,
	credits: job.credits,
	createdAt: job.createdAt,
	status: job.status,
	mediaUrl: job.mediaUrl,
});

/** The person's creations, newest first, or null when the list can't be read. */
async function loadCreations(): Promise<Creation[] | null> {
	try {
		const { jobs } = (await (await request("/api/media/jobs", { auth: true })).json()) as { jobs: Job[] };
		return jobs.map(toCreation);
	} catch {
		return null;
	}
}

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
	let kind: StudioKind = "image";
	// Until the server's list arrives, this browser's own history stands in.
	let creations: Creation[] = readHistory().map((entry) => ({ kind: "video", ...entry, status: "running", mediaUrl: null }));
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
	// The tabs, then the form for the three kinds or the chat, which has its
	// own form, so the two are siblings rather than nested.
	const shell = el("div", "studio-panel");
	const panel = el("form", "studio-form");
	const tabs = el("div", "studio-tabs");
	tabs.setAttribute("role", "tablist");
	tabs.setAttribute("aria-label", ts("studioKinds"));
	const tabPanel = el("div", "studio-tabpanel");
	tabPanel.id = "studio-tabpanel";
	tabPanel.setAttribute("role", "tabpanel");
	type Tab = StudioKind | "chat";
	let tab: Tab = "image";
	const tabButtons = new Map<Tab, HTMLButtonElement>();
	const tabInfo: { id: Tab; icon: Parameters<typeof icon>[0]; label: string }[] = [
		...KINDS.map((k) => ({ id: k.id as Tab, icon: k.icon, label: ts(k.label) })),
		{ id: "chat", icon: "chat-circle", label: ts("studioChatTab") },
	];
	for (const info of tabInfo) {
		const button = el("button", "studio-tab");
		button.type = "button";
		button.id = `studio-tab-${info.id}`;
		button.setAttribute("role", "tab");
		button.setAttribute("aria-controls", tabPanel.id);
		button.append(icon(info.icon), el("span", undefined, info.label));
		button.addEventListener("click", () => selectTab(info.id));
		tabs.append(button);
		tabButtons.set(info.id, button);
	}
	// Arrow keys move between tabs, as the tab pattern expects.
	tabs.addEventListener("keydown", (event) => {
		if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
		const order = tabInfo.map((k) => k.id);
		const rtl = document.documentElement.dir === "rtl";
		const step = (event.key === "ArrowRight") !== rtl ? 1 : -1;
		const next = order[(order.indexOf(tab) + step + order.length) % order.length]!;
		selectTab(next);
		tabButtons.get(next)?.focus();
		event.preventDefault();
	});

	const fields = el("div", "studio-fields");

	const promptHead = el("div", "studio-field-head");
	const promptLabel = el("label", "studio-label");
	promptLabel.htmlFor = "studio-prompt";
	const counter = el("span", "studio-count");
	promptHead.append(promptLabel, counter);
	const prompt = el("textarea", "studio-prompt");
	prompt.id = "studio-prompt";
	prompt.required = true;
	prompt.maxLength = promptLimit();
	prompt.rows = 5;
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

	const BADGES = {
		free: { name: "studioModelFree", lead: { image: "studioModelFreeLead", video: "studioModelFreeLead", audio: "studioModelFreeLead" } },
		fast: { name: "studioModelFast", lead: { image: "studioModelFastLeadImage", video: "studioModelFastLead", audio: "studioModelFastLead" } },
		best: { name: "studioModelBest", lead: { image: "studioModelBestLeadImage", video: "studioModelBestLead", audio: "studioModelBestLead" } },
	} as const;

	const models = choiceGroup(ts("studioModel"), "is-models");
	const aspects = choiceGroup(ts("studioAspect"), "is-aspects");
	const voices = choiceGroup(ts("studioVoice"), "is-voices");

	/** The model cards for one kind. The first is chosen. */
	function showModels(of: CreationKind) {
		const offered = state.models.filter((m) => m.kind === of);
		models.list.replaceChildren(
			...offered.map((model, index) => {
				// Audio models do different jobs, so price says nothing about speed or quality.
				const badge = of === "audio" ? (model.credits ? null : "free") : modelBadge(model.credits, offered);
				const name = el("span", "studio-model-name", model.label);
				if (badge) name.append(el("span", "studio-model-badge", ts(BADGES[badge].name)));
				const text = el("span", "studio-model-text");
				text.append(name);
				const lead = MODEL_LEADS[model.id] ?? (badge ? BADGES[badge].lead[of] : undefined);
				if (lead) text.append(el("span", "studio-model-lead", ts(lead)));
				const mark = el("span", "studio-model-mark", model.label.slice(0, 2).toUpperCase());
				mark.setAttribute("aria-hidden", "true");
				const price = el("span", "studio-model-price", model.credits ? ts("studioModelCredits", { credits: model.credits }) : ts("studioModelFree"));
				const option = choice("model", model.id, index === 0, [mark, text, price]);
				option.classList.add("studio-model");
				return option;
			}),
		);
		fitModel();
	}

	/** What follows from the chosen model: its prompt, limit, shapes and voices. */
	function fitModel() {
		const model = selectedModel();
		const speaks = kind === "audio" && !!model?.voices;
		const words = WORDS[making()];
		promptLabel.textContent = ts(speaks ? "studioPromptSpeak" : words.prompt);
		prompt.placeholder = ts(speaks ? "studioPromptPlaceholderSpeak" : words.placeholder);
		// Camera words are only added to clips, so only clips leave room for them.
		prompt.maxLength = model?.maxChars ?? (kind === "video" ? promptLimit() : PROMPT_MAX);
		if (prompt.value.length > prompt.maxLength) prompt.value = prompt.value.slice(0, prompt.maxLength);
		countUp();
		showAspects();
		showVoices();
	}

	/** The chosen model's voices, keeping the last choice where it is offered. */
	function showVoices() {
		const offered = selectedModel()?.voices ?? [];
		const was = (panel.elements.namedItem("voice") as RadioNodeList | null)?.value;
		const keep = offered.some((v) => v.id === was) ? was : offered[0]?.id;
		voices.list.replaceChildren(...offered.map((v) => choice("voice", v.id, v.id === keep, [el("span", "studio-choice-text", v.label)])));
		voices.fieldset.hidden = offered.length === 0;
	}

	/** The chosen model's shapes, keeping the last choice where it is offered. */
	function showAspects() {
		const offered = selectedModel()?.aspects ?? [];
		const was = selectedAspect();
		const keep = was && offered.includes(was) ? was : offered[0];
		aspects.list.replaceChildren(...offered.map((ratio) => choice("aspect", ratio, ratio === keep, [el("span", "studio-choice-text", ratio)])));
		aspects.fieldset.hidden = offered.length === 0;
	}

	models.fieldset.addEventListener("change", () => {
		fitModel();
		updateGenerate();
	});

	const spec = el("p", "studio-spec");

	const generate = el("button", "studio-generate");
	generate.type = "submit";
	const cost = el("span", "studio-generate-cost");
	generate.append(icon("play"), el("span", undefined, ts("studioGenerate")), cost);
	const hint = el("p", "studio-hint", ts("studioHint"));
	const status = el("p", "studio-status");
	status.setAttribute("aria-live", "polite");

	fields.append(promptHead, prompt, tools, models.fieldset, aspects.fieldset, voices.fieldset, camera.fieldset, spec, generate, hint, status);

	panel.append(fields);
	const chat = createStudioChat({
		models: state.models,
		onGenerate: (proposal) => start(proposal.model, proposal.prompt, proposal),
		onEdit(proposal) {
			selectTab(proposal.model.kind);
			const pick = (name: string, value: string | undefined) => {
				const input = value ? panel.querySelector<HTMLInputElement>(`input[name="${name}"][value="${CSS.escape(value)}"]`) : null;
				if (input) input.checked = true;
			};
			pick("model", proposal.model.id);
			fitModel();
			pick("aspect", proposal.aspect);
			pick("voice", proposal.voice);
			prompt.value = proposal.prompt.slice(0, prompt.maxLength);
			countUp();
			prompt.focus();
		},
	});
	tabPanel.append(panel, chat.element);
	shell.append(tabs, tabPanel);

	function selectTab(next: Tab) {
		tab = next;
		for (const [id, button] of tabButtons) {
			const on = id === next;
			button.setAttribute("aria-selected", String(on));
			button.tabIndex = on ? 0 : -1;
		}
		tabPanel.setAttribute("aria-labelledby", `studio-tab-${next}`);
		panel.hidden = next === "chat";
		chat.element.hidden = next !== "chat";
		if (next === "chat") chat.focus();
		else selectKind(next);
	}

	function selectKind(next: StudioKind) {
		kind = next;
		spec.textContent = ts(WORDS[next].spec);
		camera.fieldset.hidden = next !== "video";
		// Prompt ideas and the prompt improver are written for pictures.
		tools.hidden = next === "audio";
		showModels(next);
		updateGenerate();
	}

	const selectedModel = () => state.models.find((m) => m.id === (panel.elements.namedItem("model") as RadioNodeList | null)?.value);
	const selectedCamera = () => (panel.elements.namedItem("camera") as RadioNodeList | null)?.value ?? "static";
	const selectedAspect = () => (panel.elements.namedItem("aspect") as RadioNodeList | null)?.value || undefined;
	const making = (): CreationKind => kind;
	const busy = () => creations.some((c) => c.status === "running");

	function updateGenerate() {
		const model = selectedModel();
		cost.textContent = !model ? "" : model.credits ? ts("studioModelCredits", { credits: model.credits }) : ts("studioModelFree");
		const short = !!model && model.credits > balance;
		const words = WORDS[making()];
		hint.textContent = short && model ? ts(words.short, { credits: model.credits }) : ts(words.hint);
		hint.dataset.kind = short ? "error" : "info";
		generate.disabled = busy() || !model || short;
	}

	const say = (text: string, kindOf: "info" | "error" = "info") => {
		status.textContent = text;
		status.dataset.kind = kindOf;
	};

	// ── Gallery ─────────────────────────────────────────────────────────
	const gallery = createGallery({
		onReuse(text, from) {
			selectTab(from);
			prompt.value = text;
			countUp();
			prompt.focus();
		},
		async onRemove(id) {
			await request(`/api/media/jobs/${encodeURIComponent(id)}`, { method: "DELETE", auth: true });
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
		if (typeof fresh?.balance === "number") {
			balance = fresh.balance;
			showBalance();
			updateGenerate();
		}
	}

	const kindOf = (id: string): CreationKind => creations.find((c) => c.id === id)?.kind ?? "video";

	async function check(id: string, announce: boolean) {
		timers.delete(id);
		// A hidden tab doesn't need a video yet. It carries on when it's back.
		if (document.hidden) return schedule(id, announce);
		try {
			const job = (await (await request(`/api/media/jobs/${encodeURIComponent(id)}`, { auth: true })).json()) as Job;
			if (job.status === "running") return schedule(id, announce);
			update(id, toCreation(job));
			if (announce) finished(job);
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

	function finished(job: Job) {
		const words = WORDS[job.kind];
		say(ts(job.status === "succeeded" ? words.done : words.failed), job.status === "succeeded" ? "info" : "error");
		void refreshBalance();
	}

	function schedule(id: string, announce: boolean) {
		if (disposed) return;
		timers.set(
			id,
			setTimeout(() => void check(id, announce), POLL_MS[kindOf(id)]),
		);
	}

	panel.addEventListener("submit", async (event) => {
		event.preventDefault();
		const model = selectedModel();
		const text = kind === "video" ? withCamera(prompt.value, selectedCamera()) : prompt.value.trim();
		if (!model || !prompt.value.trim() || generate.disabled) return;
		generate.disabled = true;
		say(ts(WORDS[model.kind].starting));
		const aspect = model.aspects ? selectedAspect() : undefined;
		const voice = model.voices ? (panel.elements.namedItem("voice") as RadioNodeList | null)?.value || undefined : undefined;
		const error = await start(model, text, { aspect, voice });
		if (error) say(error, "error");
	});

	/**
	 * Start a creation with the price the person saw. Resolves to an error to
	 * show, or null once it has started. The panel and the chat's cards both
	 * come here.
	 */
	async function start(model: StudioModel, text: string, choice: Pick<Proposal, "aspect" | "voice">): Promise<string | null> {
		if (busy()) return ts("studioChatBusy");
		if (model.credits > balance) return ts(WORDS[model.kind].short, { credits: model.credits });
		const of = model.kind;
		const words = WORDS[of];
		// A new id per click: a retry of one request can't start a second job.
		const id = crypto.randomUUID();
		const aspect = model.aspects ? choice.aspect : undefined;
		const voice = model.voices ? choice.voice : undefined;
		const options = { ...(aspect ? { aspect } : {}), ...(voice ? { voice } : {}) };
		try {
			const response = await request("/api/media/generate", {
				method: "POST",
				auth: true,
				body: { id, prompt: text, model: model.id, quotedCredits: model.credits, ...(aspect || voice ? { options } : {}) },
			});
			const job = (await response.json()) as Partial<Job>;
			const entry = { id, kind: of, prompt: text, model: model.label, credits: model.credits, createdAt: Date.now() };
			addToHistory(entry);
			const now: Creation =
				job.status === "succeeded" || job.status === "failed"
					? { ...entry, status: job.status, mediaUrl: job.mediaUrl ?? null }
					: { ...entry, status: "running", mediaUrl: null };
			creations = [now, ...creations.filter((c) => c.id !== id)];
			balance -= model.credits;
			showBalance();
			gallery.render(creations);
			updateGenerate();
			if (now.status === "running") {
				say(ts(words.working));
				schedule(id, true);
			} else {
				finished({ ...now, label: now.model } as Job);
			}
			return null;
		} catch (error) {
			updateGenerate();
			if (error instanceof ApiError && error.status === 403) return ts("studioBlocked");
			return error instanceof ApiError ? error.message : t("errorGeneric");
		}
	}

	const layout = el("div", "studio-layout");
	layout.append(shell, gallery.element);
	root.replaceChildren(toolbar, layout);

	selectTab("image");
	countUp();
	gallery.render(creations);
	// Jobs from earlier visits: the server's list, or if that can't be read,
	// this browser's history, each asked for where it is now.
	void loadCreations().then((listed) => {
		if (disposed) return;
		if (listed) {
			const started = creations.filter((c) => !listed.some((l) => l.id === c.id) && timers.has(c.id));
			creations = [...started, ...listed];
			gallery.render(creations);
			updateGenerate();
			for (const c of listed) if (c.status === "running" && !timers.has(c.id)) schedule(c.id, false);
		} else {
			for (const c of creations) void check(c.id, false);
		}
	});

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
