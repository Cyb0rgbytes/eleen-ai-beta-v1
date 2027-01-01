/**
 * The chat inside Studio: the chat app's assistant, sent `studio: true` so it
 * knows Studio's models (src/media/studio-chat.ts).
 *
 * The assistant can only propose. A proposal is a fenced `studio` block at the
 * end of its reply; it becomes a card whose model, price, shape and voice come
 * from the server's own model list, never from the reply. Nothing starts until
 * the person presses Generate on the card, which goes through the same route
 * and checks as the create panel.
 *
 * Replies go in as text, never as markup. The conversation lives only in this
 * page: it isn't saved to the chat history.
 */
import { ApiError, streamChat } from "../api/client";
import { t } from "../i18n";
import { ts } from "../i18n/studio";
import { icon } from "../ui/icons";
import type { StudioModel } from "./access";

export interface Proposal {
	model: StudioModel;
	prompt: string;
	aspect?: string;
	voice?: string;
}

export interface StudioChatOptions {
	models: readonly StudioModel[];
	/** Start the creation. Resolves to an error to show, or null once it has started. */
	onGenerate(proposal: Proposal): Promise<string | null>;
	/** Open the proposal in the create panel to change it first. */
	onEdit(proposal: Proposal): void;
}

interface Turn {
	role: "user" | "assistant";
	content: string;
}

/** Earlier turns sent with each message. The server trims further to fit. */
const HISTORY_TURNS = 20;
const MESSAGE_MAX = 4000;

const BLOCK = /```studio\s*\n([\s\S]*?)```\s*$/;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
	const node = document.createElement(tag);
	if (className) node.className = className;
	if (text !== undefined) node.textContent = text;
	return node;
}

/**
 * Split a reply into its text and its proposal. The proposal is kept only if
 * it names a model Studio offers and options that model allows.
 */
export function readProposal(reply: string, models: readonly StudioModel[]): { text: string; proposal: Proposal | null } {
	const match = BLOCK.exec(reply.trimEnd());
	if (!match) return { text: reply.trim(), proposal: null };
	const text = reply.slice(0, match.index).trim();
	let raw: unknown;
	try {
		raw = JSON.parse(match[1]!);
	} catch {
		return { text, proposal: null };
	}
	if (!raw || typeof raw !== "object") return { text, proposal: null };
	const r = raw as Record<string, unknown>;
	const model = models.find((m) => m.id === r.model);
	if (!model || typeof r.prompt !== "string" || !r.prompt.trim()) return { text, proposal: null };
	const prompt = r.prompt.trim().slice(0, model.maxChars ?? 2000);
	const aspect = typeof r.aspect === "string" && model.aspects?.includes(r.aspect) ? r.aspect : model.aspects?.[0];
	const voice = typeof r.voice === "string" && model.voices?.some((v) => v.id === r.voice) ? r.voice : model.voices?.[0]?.id;
	return { text, proposal: { model, prompt, ...(aspect ? { aspect } : {}), ...(voice ? { voice } : {}) } };
}

export function createStudioChat(options: StudioChatOptions): { element: HTMLElement; focus(): void } {
	const element = el("section", "studio-chat");
	element.setAttribute("aria-label", ts("studioChat"));

	const log = el("div", "studio-chat-log");
	log.setAttribute("role", "log");
	log.setAttribute("aria-live", "polite");
	const intro = el("div", "studio-chat-intro");
	const glyph = el("span", "studio-chat-glyph");
	glyph.append(icon("chat-circle"));
	intro.append(glyph, el("strong", undefined, ts("studioChatTitle")), el("span", undefined, ts("studioChatLead")));
	log.append(intro);

	const form = el("form", "studio-chat-form");
	const input = el("textarea", "studio-chat-input");
	input.rows = 2;
	input.maxLength = MESSAGE_MAX;
	input.placeholder = ts("studioChatPlaceholder");
	input.setAttribute("aria-label", ts("studioChatPlaceholder"));
	const send = el("button", "studio-chat-send");
	send.type = "submit";
	send.append(icon("arrow-up"), el("span", "sr-only", ts("studioChatSend")));
	form.append(input, send);
	element.append(log, form);

	const turns: Turn[] = [];
	let busy = false;

	const scroll = () => {
		log.scrollTop = log.scrollHeight;
	};

	function bubble(role: Turn["role"], text: string): HTMLDivElement {
		const item = el("div", `studio-chat-msg is-${role}`);
		const body = el("p", "studio-chat-text", text);
		body.dir = "auto";
		item.append(body);
		log.append(item);
		scroll();
		return item;
	}

	function card(proposal: Proposal): HTMLElement {
		const { model } = proposal;
		const box = el("div", "studio-proposal");
		const head = el("div", "studio-proposal-head");
		head.append(el("strong", undefined, model.label), el("span", "studio-proposal-price", model.credits ? ts("studioModelCredits", { credits: model.credits }) : ts("studioModelFree")));
		const prompt = el("p", "studio-proposal-prompt", proposal.prompt);
		prompt.dir = "auto";
		const facts = el("p", "studio-proposal-facts");
		const voiceLabel = model.voices?.find((v) => v.id === proposal.voice)?.label;
		facts.textContent = [proposal.aspect, voiceLabel].filter(Boolean).join(" · ");
		const actions = el("div", "studio-proposal-actions");
		const go = el("button", "studio-primary");
		go.type = "button";
		go.append(icon("play"), el("span", undefined, ts("studioGenerate")));
		const edit = el("button", "studio-secondary");
		edit.type = "button";
		edit.append(icon("pencil-simple"), el("span", undefined, ts("studioChatEdit")));
		const note = el("p", "studio-proposal-note");
		note.setAttribute("aria-live", "polite");
		go.addEventListener("click", async () => {
			go.disabled = true;
			note.textContent = ts("studioChatStarting");
			const error = await options.onGenerate(proposal);
			note.textContent = error ?? ts("studioChatStarted");
			note.dataset.kind = error ? "error" : "info";
			go.disabled = !error;
		});
		edit.addEventListener("click", () => options.onEdit(proposal));
		actions.append(go, edit);
		box.append(head, prompt);
		if (facts.textContent) box.append(facts);
		box.append(actions, note);
		return box;
	}

	async function ask(text: string) {
		busy = true;
		send.disabled = true;
		turns.push({ role: "user", content: text });
		bubble("user", text);
		const reply = bubble("assistant", "");
		reply.classList.add("is-typing");
		const body = reply.querySelector("p")!;
		let full = "";
		try {
			for await (const event of streamChat({ messages: turns.slice(-HISTORY_TURNS), studio: true }, { authenticated: true })) {
				if (event.type === "token" && !event.data.lane) {
					full += event.data.text;
					// The proposal block is shown as a card, not as raw text.
					body.textContent = full.replace(/```studio[\s\S]*$/, "").trim();
					scroll();
				}
			}
			const { text: said, proposal } = readProposal(full, options.models);
			body.textContent = said || (proposal ? "" : ts("studioChatEmpty"));
			if (proposal) reply.append(card(proposal));
			turns.push({ role: "assistant", content: full });
		} catch (error) {
			turns.pop();
			body.textContent = error instanceof ApiError ? error.message : t("errorGeneric");
			reply.classList.add("is-error");
		} finally {
			reply.classList.remove("is-typing");
			busy = false;
			send.disabled = false;
			scroll();
		}
	}

	form.addEventListener("submit", (event) => {
		event.preventDefault();
		const text = input.value.trim();
		if (!text || busy) return;
		input.value = "";
		void ask(text);
	});
	// Enter sends, Shift+Enter starts a new line, as in the chat app.
	input.addEventListener("keydown", (event) => {
		if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
			event.preventDefault();
			form.requestSubmit();
		}
	});

	return { element, focus: () => input.focus() };
}
