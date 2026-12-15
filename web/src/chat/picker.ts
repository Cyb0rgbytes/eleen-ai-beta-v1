/**
 * The model picker (DESIGN.md section 7).
 *
 * A trigger at the composer's leading edge shows the current choice. Its
 * popover is a role="listbox" of the three tiers from /api/v1/models, then
 * every other model (2026-12: all paid from credits through AI Gateway),
 * each with its provider and what a message costs, then the response modes
 * as a segmented control.
 *
 * - A tier row sends its tier name as `model`, which the server resolves to
 *   that tier's default model. If the listing cannot load, the tiers still
 *   work, because tier names need no listing.
 * - A locked row does not select: a guest gets the sign-in modal, and a
 *   signed-in user below the model's plan gets the plans dialog. Models the
 *   server says are unavailable are not listed.
 * - Keyboard: the listbox owns focus and points at the active row with
 *   aria-activedescendant. Arrows and Home/End move, Enter or Space picks,
 *   Escape closes and returns focus to the trigger, Tab moves on to the
 *   modes.
 *
 * Every label from the listing reaches the page as textContent.
 */
import type { ResponseMode } from "../../../src/shared/chat";
import type { ModelTier, ModelsDocument, PublicModel } from "../../../src/shared/models";
import { fetchModels } from "../api/client";
import { t, type MessageKey } from "../i18n";
import { tierRank, type Tier } from "../../../src/shared/tiers";
import { exitMorph } from "../ui/effects";
import { icon } from "../ui/icons";

const TIERS: readonly ModelTier[] = ["fast", "smart", "reasoning"];
const MODES: readonly ResponseMode[] = ["balanced", "creative", "logical"];

const TIER_TEXT: Record<ModelTier, { label: MessageKey; note: MessageKey }> = {
	fast: { label: "tierFast", note: "tierFastNote" },
	smart: { label: "tierSmart", note: "tierSmartNote" },
	reasoning: { label: "tierReasoning", note: "tierReasoningNote" },
};

const PROVIDER_NAMES: Record<PublicModel["provider"], string> = {
	"workers-ai": "Cloudflare",
	openai: "OpenAI",
	anthropic: "Anthropic",
	google: "Google",
};

const MODE_TEXT: Record<ResponseMode, MessageKey> = {
	balanced: "modeBalanced",
	creative: "modeCreative",
	logical: "modeLogical",
};

/** Only a tier choice is remembered; access to other models is re-checked each visit. */
const STORAGE_KEY = "eleen.model";

export type Lock = "sign-in" | "upgrade" | null;

interface Row {
	value: string;
	label: string;
	note: string;
	detail: string;
	lock: Lock;
	/** The plan a locked "upgrade" row needs. */
	minTier?: Tier;
	/** Set on the non-tier rows: a model picked by id. */
	model?: true;
}

/** The text a locked row shows in place of its check mark. */
export function lockText(lock: Exclude<Lock, null>, minTier?: Tier): string {
	if (lock === "sign-in") return t("lockedSignIn");
	return t(minTier === "max" ? "lockedMax" : "lockedPro");
}

/** "Free" or "~N credits" for a message on this model. */
export function costText(credits: number): string {
	return credits > 0 ? t("modelCredits", { count: credits }) : t("modelFree");
}

export interface CompareOption {
	/** Sent in `compare`: a tier name or a premium model id. */
	value: string;
	/** The model's own name, which is what a compare lane is headed with. */
	name: string;
	/** The tier, or the provider and cost, as the picker shows it. */
	detail: string;
	lock: Lock;
	minTier?: Tier;
}

export interface PickerOptions {
	onModelChange(model: string, label: string): void;
	onModeChange(mode: ResponseMode): void;
	openSignIn(): void;
	/** The plans dialog, for a model above the caller's plan. */
	openPlans(): void;
	/** Injected for tests; defaults to the real listing. */
	loadModels?: () => Promise<ModelsDocument>;
}

export interface Picker {
	setSignedIn(signedIn: boolean): void;
	/** The signed-in caller's plan (`plan` in /api/v1/usage). Free until known. */
	setPlan(plan: Tier): void;
	open(): void;
	close(options?: { restoreFocus?: boolean }): void;
	focusTrigger(): void;
	selected(): string;
	/** Compare (M5.4): every row as a choice, with the name its lane shows and any lock. */
	choices(): CompareOption[];
	/** A model id's display name from the listing, or null before it loads. */
	labelFor(modelId: string): string | null;
	/** Resolves once the listing has loaded or failed. */
	readonly ready: Promise<void>;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string): HTMLElementTagNameMap[K] {
	const node = document.createElement(tag);
	if (className) node.className = className;
	return node;
}

function readStored(): string | null {
	try {
		return window.localStorage.getItem(STORAGE_KEY);
	} catch {
		return null;
	}
}

function writeStored(value: string): void {
	try {
		if ((TIERS as readonly string[]).includes(value)) window.localStorage.setItem(STORAGE_KEY, value);
	} catch {
		// Storage is a convenience; private windows may refuse it.
	}
}

/** Keep only listing entries with the fields the picker shows. */
function usable(model: unknown): model is PublicModel {
	if (typeof model !== "object" || model === null) return false;
	const m = model as Record<string, unknown>;
	return typeof m.id === "string" && typeof m.label === "string" && typeof m.tier === "string";
}

export function initPicker(root: HTMLElement, options: PickerOptions): Picker {
	const part = <T extends Element>(selector: string): T => {
		const found = root.querySelector<T>(selector);
		if (!found) throw new Error(`Model picker markup is missing ${selector}`);
		return found;
	};
	const trigger = part<HTMLButtonElement>(".model-trigger");
	const popover = part<HTMLElement>(".model-popover");
	const listbox = part<HTMLElement>("[role='listbox']");
	const modeGroup = part<HTMLElement>(".mode-segment");

	const triggerLabel = el("span", "model-trigger-label");
	trigger.replaceChildren(triggerLabel, icon("caret-down"));
	listbox.setAttribute("aria-label", t("modelPicker"));
	listbox.tabIndex = 0;
	modeGroup.setAttribute("aria-label", t("responseMode"));

	let doc: ModelsDocument | null = null;
	let failed = false;
	let signedIn = false;
	let plan: Tier = "free";
	const stored = readStored();
	let selected = stored && (TIERS as readonly string[]).includes(stored) ? stored : "fast";
	let rows: Row[] = [];
	let active = 0;

	function lockFor(m: PublicModel): Lock {
		if (m.access === "guest") return null;
		if (!signedIn) return "sign-in";
		return m.minTier && tierRank(m.minTier) > tierRank(plan) ? "upgrade" : null;
	}

	function tierRows(): Row[] {
		return TIERS.map((tier) => {
			const model = doc?.models.find((m) => m.defaultFor === tier);
			// Without the listing, fall back to what the docs promise: only
			// Fast is open to guests.
			const lock: Lock = model ? lockFor(model) : tier !== "fast" && !signedIn ? "sign-in" : null;
			return {
				value: tier,
				label: t(TIER_TEXT[tier].label),
				note: t(TIER_TEXT[tier].note),
				detail: model?.label ?? "",
				lock,
				...(model?.minTier ? { minTier: model.minTier } : {}),
			};
		});
	}

	function modelRows(): Row[] {
		if (!doc) return [];
		return doc.models
			.filter((m) => !m.defaultFor && m.access !== "unavailable")
			.map((m) => ({
				value: m.id,
				label: m.label,
				note: `${PROVIDER_NAMES[m.provider] ?? m.provider} · ${costText(typeof m.credits === "number" ? m.credits : 0)}`,
				detail: "",
				lock: lockFor(m),
				...(m.minTier ? { minTier: m.minTier } : {}),
				model: true as const,
			}));
	}

	function labelFor(value: string): string {
		return rows.find((r) => r.value === value)?.label ?? t(TIER_TEXT.fast.label);
	}

	function optionId(index: number): string {
		return `model-option-${index}`;
	}

	function renderOption(row: Row, index: number, current: string): HTMLElement {
		const option = el("div", "model-option");
		option.id = optionId(index);
		option.setAttribute("role", "option");
		option.setAttribute("aria-selected", String(row.value === current));
		option.dataset.value = row.value;
		option.dataset.index = String(index);
		if (row.lock) option.dataset.lock = row.lock;

		const text = el("span", "model-option-text");
		const label = el("span", "model-option-label");
		label.textContent = row.label;
		text.append(label);
		if (row.note) {
			const note = el("span", "model-option-note");
			note.textContent = row.note;
			text.append(note);
		}
		option.append(text);

		const side = el("span", "model-option-side");
		if (row.lock) {
			side.append(icon("lock-simple"));
			const reason = el("span", "model-option-lock");
			reason.textContent = lockText(row.lock, row.minTier);
			side.append(reason);
		} else if (row.value === current) {
			side.append(icon("check"));
		}
		if (row.detail) {
			const detail = el("span", "model-option-detail");
			detail.textContent = row.detail;
			side.prepend(detail);
		}
		option.append(side);
		return option;
	}

	/**
	 * What is actually sent. `selected` is the person's choice; while that is
	 * locked (auth still loading, signed out, plan ended) Fast stands in,
	 * and the choice comes back by itself once it unlocks.
	 */
	function effective(): string {
		const row = rows.find((r) => r.value === selected);
		return row && !row.lock ? selected : "fast";
	}

	let reported = "";
	function report() {
		const value = effective();
		if (value === reported) return;
		reported = value;
		options.onModelChange(value, labelFor(value));
	}

	function render() {
		rows = [...tierRows(), ...modelRows()];
		const current = effective();

		const tiers = el("div", "model-group");
		tiers.setAttribute("role", "group");
		tiers.setAttribute("aria-label", t("modelPicker"));
		const premium = el("div", "model-group is-premium");
		premium.setAttribute("role", "group");
		const head = el("div", "model-group-head");
		head.id = "model-premium-head";
		head.textContent = t("premiumModels");
		premium.setAttribute("aria-labelledby", head.id);
		premium.append(head);

		rows.forEach((row, index) => {
			(row.model ? premium : tiers).append(renderOption(row, index, current));
		});
		const parts: HTMLElement[] = [tiers];
		if (premium.childElementCount > 1) parts.push(premium);
		if (failed) {
			const note = el("p", "model-list-note");
			note.textContent = t("modelsUnavailable");
			parts.push(note);
		}
		listbox.replaceChildren(...parts);

		triggerLabel.textContent = labelFor(current);
		trigger.setAttribute("aria-label", t("modelTriggerLabel", { model: labelFor(current) }));
		setActive(Math.min(active, rows.length - 1));
		report();
	}

	function setActive(index: number) {
		active = Math.max(0, Math.min(index, rows.length - 1));
		for (const option of listbox.querySelectorAll<HTMLElement>("[role='option']")) {
			option.classList.toggle("is-active", option.dataset.index === String(active));
		}
		listbox.setAttribute("aria-activedescendant", optionId(active));
		listbox.querySelector(`#${optionId(active)}`)?.scrollIntoView?.({ block: "nearest" });
	}

	function select(value: string) {
		selected = value;
		writeStored(value);
		render();
	}

	function activate(index: number) {
		const row = rows[index];
		if (!row) return;
		if (row.lock === "sign-in") {
			close({ restoreFocus: true });
			options.openSignIn();
		} else if (row.lock === "upgrade") {
			close({ restoreFocus: false });
			options.openPlans();
		} else {
			select(row.value);
			close({ restoreFocus: true });
		}
	}

	function isOpen() {
		return !popover.hidden;
	}

	function open() {
		if (isOpen()) return;
		render();
		popover.hidden = false;
		trigger.setAttribute("aria-expanded", "true");
		setActive(Math.max(0, rows.findIndex((r) => r.value === effective())));
		listbox.focus();
	}

	function close({ restoreFocus = true } = {}) {
		if (!isOpen()) return;
		// A copy shrinks back toward the trigger; the popover hides at once.
		exitMorph(popover, true);
		popover.hidden = true;
		trigger.setAttribute("aria-expanded", "false");
		if (restoreFocus) trigger.focus();
	}

	trigger.setAttribute("aria-haspopup", "listbox");
	trigger.setAttribute("aria-expanded", "false");
	trigger.addEventListener("click", () => (isOpen() ? close() : open()));
	trigger.addEventListener("keydown", (event) => {
		if (event.key === "ArrowDown" || event.key === "ArrowUp") {
			event.preventDefault();
			open();
		}
	});

	listbox.addEventListener("keydown", (event) => {
		const moves: Record<string, number> = { ArrowDown: active + 1, ArrowUp: active - 1, Home: 0, End: rows.length - 1 };
		if (event.key in moves) {
			event.preventDefault();
			setActive(moves[event.key] as number);
		} else if (event.key === "Enter" || event.key === " ") {
			event.preventDefault();
			activate(active);
		}
	});

	listbox.addEventListener("click", (event) => {
		const option = event.target instanceof Element ? event.target.closest<HTMLElement>("[role='option']") : null;
		if (option) activate(Number(option.dataset.index));
	});
	listbox.addEventListener("pointermove", (event) => {
		const option = event.target instanceof Element ? event.target.closest<HTMLElement>("[role='option']") : null;
		if (option && Number(option.dataset.index) !== active) setActive(Number(option.dataset.index));
	});

	// Escape anywhere in the popover closes it, and the composer's own
	// Escape (stop streaming) does not also fire.
	popover.addEventListener("keydown", (event) => {
		if (event.key === "Escape") {
			event.preventDefault();
			event.stopPropagation();
			close();
		}
	});

	// Outside a click or focus, the popover closes without stealing focus.
	document.addEventListener("pointerdown", (event) => {
		if (isOpen() && event.target instanceof Node && !root.contains(event.target)) close({ restoreFocus: false });
	});
	root.addEventListener("focusout", (event) => {
		const next = event.relatedTarget;
		if (isOpen() && next instanceof Node && !root.contains(next)) close({ restoreFocus: false });
	});

	// The segmented control: a radio group with a roving tab stop. The
	// buttons keep .mode-btn and data-mode, which WebMCP's set_model clicks.
	const modeButtons = [...modeGroup.querySelectorAll<HTMLButtonElement>(".mode-btn")];
	function setMode(mode: ResponseMode, focus = false) {
		for (const b of modeButtons) {
			const on = b.dataset.mode === mode;
			b.classList.toggle("active", on);
			b.setAttribute("aria-checked", String(on));
			b.tabIndex = on ? 0 : -1;
			if (on && focus) b.focus();
		}
		options.onModeChange(mode);
	}
	for (const b of modeButtons) {
		const mode = b.dataset.mode as ResponseMode;
		if (!MODES.includes(mode)) continue;
		b.type = "button";
		b.setAttribute("role", "radio");
		b.textContent = t(MODE_TEXT[mode]);
		b.addEventListener("click", () => setMode(mode));
		b.addEventListener("keydown", (event) => {
			// Arrow keys follow the reading direction.
			const rtl = document.documentElement.dir === "rtl";
			const step = { ArrowRight: rtl ? -1 : 1, ArrowLeft: rtl ? 1 : -1, ArrowDown: 1, ArrowUp: -1 }[event.key];
			if (!step) return;
			event.preventDefault();
			const index = MODES.indexOf(mode);
			const next = MODES[(index + step + MODES.length) % MODES.length] as ResponseMode;
			setMode(next, true);
		});
	}
	const initialMode = (modeButtons.find((b) => b.classList.contains("active"))?.dataset.mode as ResponseMode) ?? "balanced";
	for (const b of modeButtons) {
		const on = b.dataset.mode === initialMode;
		b.setAttribute("aria-checked", String(on));
		b.tabIndex = on ? 0 : -1;
	}

	render();

	const ready = (options.loadModels ?? (() => fetchModels()))()
		.then((loaded) => {
			doc = { ...loaded, models: Array.isArray(loaded.models) ? loaded.models.filter(usable) : [] };
		})
		.catch(() => {
			failed = true;
		})
		.finally(() => render());

	return {
		setSignedIn(next) {
			if (next === signedIn) return;
			signedIn = next;
			if (!next) plan = "free";
			render();
		},
		setPlan(next) {
			if (next === plan) return;
			plan = next;
			render();
		},
		open,
		close,
		focusTrigger: () => trigger.focus(),
		selected: () => effective(),
		choices: () =>
			rows.map((row) => ({
				value: row.value,
				// A tier row is named by its model when the listing has loaded.
				name: row.model ? row.label : row.detail || row.label,
				detail: row.model ? row.note : row.label,
				lock: row.lock,
				...(row.minTier ? { minTier: row.minTier } : {}),
			})),
		labelFor: (modelId) => doc?.models.find((m) => m.id === modelId)?.label ?? null,
		ready,
	};
}
