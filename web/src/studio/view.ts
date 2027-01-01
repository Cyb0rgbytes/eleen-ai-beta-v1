/**
 * The studio, for allow-listed accounts only (access.ts). Everyone else gets
 * the public page (public.ts).
 *
 * It is laid out like an editing suite: a panel that says what to make, a
 * stage (stage.ts) that shows one thing at a time, and a filmstrip (strip.ts)
 * of the person's creations, which the server lists. This file holds the
 * form, the jobs, the prices and the credits.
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
import { loadStudio, type StudioModel, type StudioState } from "./access";
import { MODEL_LEADS, IDEAS, KINDS, modelBadge, PROMPT_MAX, promptLimit, splitCamera, withCamera, type StudioKind } from "./catalog";
import { createStudioChat, type Proposal } from "./chat";
import { el, prefersReducedMotion, type Creation, type CreationKind, type CreationStatus } from "./creation";
import { createPicker } from "./film/camera";
import { addToHistory, readHistory, removeFromHistory } from "./history";
import { createStage } from "./stage";
import { createStrip } from "./strip";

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

/** A page of the person's creations, newest first, or null when it can't be read. */
async function loadCreations(before?: number): Promise<{ items: Creation[]; next: number | null } | null> {
	try {
		const path = `/api/media/jobs${before === undefined ? "" : `?before=${before}`}`;
		const { jobs, next } = (await (await request(path, { auth: true })).json()) as { jobs: Job[]; next?: number | null };
		return { items: jobs.map(toCreation), next: next ?? null };
	} catch {
		return null;
	}
}

/** Draws the studio into `root`, and returns what stops its timers. */
export function renderStudio(root: HTMLElement, state: StudioState): () => void {
	let balance = state.balance;
	let kind: StudioKind = "video";
	// Until the server's list arrives, this browser's own history stands in.
	let creations: Creation[] = readHistory().map((entry) => ({ kind: "video", ...entry, status: "running", mediaUrl: null }));
	/** Where the server's next page starts, or null when there is none. */
	let next: number | null = null;
	/** Whether the server has said what there is. Until then nothing is "empty". */
	let known = false;
	/** The job being sent. It is on the page, and counts as running, from the press. */
	let sending: string | null = null;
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
	let tab: Tab = "video";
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
	prompt.rows = 3;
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

	const picker = createPicker("camera", "static");
	const camera = el("div", "is-camera");
	camera.append(picker.element, picker.added);
	picker.onChange(() => idle());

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

	fields.append(promptHead, prompt, tools, camera, models.fieldset, aspects.fieldset, voices.fieldset, spec);
	// Always in view, however long the fields are.
	const go = el("div", "studio-go");
	go.append(generate, hint);
	panel.append(fields, go);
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
	shell.append(tabPanel);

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
		// Beside Generate, or under the chat while that hides the form.
		(next === "chat" ? shell : go).append(status);
		if (next === "chat") chat.focus();
		else selectKind(next);
	}

	function selectKind(next: StudioKind) {
		kind = next;
		spec.textContent = ts(WORDS[next].spec);
		camera.hidden = next !== "video";
		// Prompt ideas and the prompt improver are written for pictures.
		tools.hidden = next === "audio";
		showModels(next);
		updateGenerate();
		idle();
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

	// ── Stage and filmstrip ─────────────────────────────────────────────
	/** Put a prompt back in the form, with its camera words as a choice again. */
	function reuse(text: string, from: CreationKind) {
		if (from !== "video") return write(text, from);
		const { prompt: words, move } = splitCamera(text);
		// A clip without camera words was Static: don't add the current move's.
		picker.choose(move ?? "static");
		write(words, from);
	}

	function write(words: string, to: CreationKind) {
		selectTab(to);
		prompt.value = words.slice(0, prompt.maxLength);
		countUp();
		prompt.focus();
	}

	const stage = createStage({
		onReuse: reuse,
		async onRemove(id) {
			await request(`/api/media/jobs/${encodeURIComponent(id)}`, { method: "DELETE", auth: true });
			removeFromHistory(id);
			const watched = stage.shown() === id;
			drop(id);
			if (watched) strip.focusTitle();
		},
		async onStale(id) {
			const fresh = await ask(id).catch(() => null);
			if (fresh && !disposed) update(id, fresh);
		},
		onClose() {
			const was = stage.shown();
			rest();
			if (was) strip.focusItem(was);
		},
	});
	const strip = createStrip({
		onOpen(item) {
			open(item);
			stage.focus();
		},
		onExample: (text) => write(text, kind === "audio" || tab === "chat" ? "video" : kind),
		async onOlder() {
			if (next === null) return;
			const page = await loadCreations(next);
			if (disposed) return;
			if (!page) throw new Error("The older creations could not be read.");
			next = page.next;
			const fresh = page.items.filter((item) => !creations.some((c) => c.id === item.id));
			creations = [...creations, ...fresh];
			for (const c of fresh) if (c.status === "running") schedule(c.id, false);
			draw();
		},
	});

	const draw = () => strip.render(creations, { open: stage.shown(), more: next !== null, examples: known });

	function open(item: Creation) {
		stage.show(item);
		draw();
	}

	/** Nothing open: the stage follows the tab and the camera move. */
	function rest() {
		stage.showIdle(kind, selectedCamera());
		draw();
	}

	/** The same, unless a creation has the stage. */
	function idle() {
		if (stage.shown() === null) rest();
	}

	function drop(id: string) {
		creations = creations.filter((c) => c.id !== id);
		if (stage.shown() === id) rest();
		else draw();
		updateGenerate();
	}

	function update(id: string, patch: Partial<Creation>) {
		creations = creations.map((c) => (c.id === id ? { ...c, ...patch } : c));
		// Only what is still being watched changes the stage.
		const now = creations.find((c) => c.id === id);
		if (now && stage.shown() === id) stage.show(now);
		draw();
		updateGenerate();
	}

	async function refreshBalance() {
		const fresh = await loadStudio().catch(() => null);
		if (disposed) return;
		if (typeof fresh?.balance === "number") {
			balance = fresh.balance;
			showBalance();
			updateGenerate();
		}
	}

	const kindOf = (id: string): CreationKind => creations.find((c) => c.id === id)?.kind ?? "video";

	/** Where a creation is now, with a fresh address for its file. */
	async function ask(id: string): Promise<Creation> {
		const job = (await (await request(`/api/media/jobs/${encodeURIComponent(id)}`, { auth: true })).json()) as Job;
		return { ...toCreation(job), id };
	}

	async function check(id: string, announce: boolean) {
		timers.delete(id);
		// A hidden tab doesn't need a video yet. It carries on when it's back.
		if (document.hidden) return schedule(id, announce);
		try {
			const now = await ask(id);
			if (disposed) return;
			if (now.status === "running") return schedule(id, announce);
			update(id, now);
			if (announce) finished(now);
		} catch (error) {
			if (disposed) return;
			if (error instanceof ApiError && error.status === 404) {
				removeFromHistory(id);
				return drop(id);
			}
			schedule(id, announce);
		}
	}

	function finished(job: Pick<Creation, "kind" | "status">) {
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
		const entry = { id, kind: of, prompt: text, model: model.label, credits: model.credits, createdAt: Date.now() };
		// On the stage at once: some models answer only when they have finished,
		// and nothing else can start meanwhile.
		sending = id;
		creations = [{ ...entry, status: "running", mediaUrl: null }, ...creations];
		open(creations[0]!);
		updateGenerate();
		// On a phone the stage is above the form.
		if (stage.element.getBoundingClientRect().top < 0) stage.element.scrollIntoView({ block: "start", behavior: prefersReducedMotion() ? "auto" : "smooth" });
		const options = { ...(aspect ? { aspect } : {}), ...(voice ? { voice } : {}) };
		try {
			const response = await request("/api/media/generate", {
				method: "POST",
				auth: true,
				body: { id, prompt: text, model: model.id, quotedCredits: model.credits, ...(aspect || voice ? { options } : {}) },
			});
			const job = (await response.json()) as Partial<Job>;
			sending = null;
			if (disposed) return null;
			addToHistory(entry);
			balance -= model.credits;
			showBalance();
			if (job.status === "succeeded" || job.status === "failed") {
				update(id, { status: job.status, mediaUrl: job.mediaUrl ?? null });
				finished({ kind: of, status: job.status });
			} else {
				say(ts(words.working));
				schedule(id, true);
			}
			return null;
		} catch (error) {
			sending = null;
			if (disposed) return null;
			drop(id);
			if (error instanceof ApiError && error.status === 403) return ts("studioBlocked");
			return error instanceof ApiError ? error.message : t("errorGeneric");
		}
	}

	toolbar.insertBefore(tabs, balancePill);
	const suite = el("div", "studio-suite");
	suite.append(toolbar, shell, stage.element, strip.element);
	root.replaceChildren(suite);

	let disposed = false;
	selectTab("video");
	// Jobs from earlier visits: the server's list, or if that can't be read,
	// this browser's history, each asked for where it is now.
	void loadCreations().then((listed) => {
		if (disposed) return;
		if (listed) {
			const { items } = listed;
			const started = creations.filter((c) => !items.some((l) => l.id === c.id) && (timers.has(c.id) || c.id === sending || c.status !== "running"));
			creations = [...started, ...items];
			next = listed.next;
			known = true;
			const watched = creations.find((c) => c.id === stage.shown());
			if (watched) open(watched);
			else rest();
			updateGenerate();
			for (const c of items) if (c.status === "running" && !timers.has(c.id)) schedule(c.id, false);
		} else {
			// Not the one being sent: the server may not know it yet, and its
			// "not found" would let a second one be paid for.
			for (const c of creations) if (c.status === "running" && c.id !== sending && !timers.has(c.id)) void check(c.id, false);
		}
	});

	const dispose = () => {
		if (disposed) return;
		disposed = true;
		window.removeEventListener("pagehide", leave);
		for (const timer of timers.values()) clearTimeout(timer);
		timers.clear();
		stage.destroy();
		strip.destroy();
	};
	// A page kept for the Back button carries on when it comes back.
	const leave = (event: PageTransitionEvent) => {
		if (!event.persisted) dispose();
	};
	window.addEventListener("pagehide", leave);
	return dispose;
}
