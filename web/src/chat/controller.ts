/**
 * The conversation: history, sending, stopping, images, feedback.
 *
 * Behaviour carried over from the classic chat.js, deliberately:
 * - History opens with the same assistant greeting and is bounded to 20
 *   turns, keeping the first.
 * - `/imagine <prompt>` goes straight to the image endpoint; an [IMG_GEN]
 *   marker in a reply does the same after the reply finishes.
 * - Feedback is folded into the rated reply's history text.
 * - `eleen:turn-complete` fires when a turn is fully rendered; WebMCP
 *   waits on it. `window.chat` keeps its shape for the same reason.
 *
 * New: the reply streams over protocol 2, Send becomes Stop, usage is
 * shown, errors get a designed state, and the selected mode is sent (the
 * classic page never sent it, so the mode pills did nothing).
 *
 * Saved chats (M4.3): when a chat starts while isSavedMode() (signed in,
 * history on), it is a saved chat for its whole life. Each turn sends only
 * the new user message and the ids (conversationId, parentId or replyTo);
 * the server rebuilds the context from the tree and its meta event returns
 * the new ids. The tree lives in history/state.ts; the page shows the path
 * from the root to activeLeafId. Regenerate adds an assistant sibling, Edit
 * adds a user sibling, and the ‹ n/m › navigator switches between them.
 * A chat started in guest or history-off mode stays a client-history chat
 * exactly as before; it is never migrated.
 */
import { count } from "../observe/idle";
import type { ChatMessage, ChatRequestBody, ResponseMode } from "../../../src/shared/chat";
import type { ConversationSummary, MessageStatus, StoredMessage } from "../../../src/shared/history";
import { MAX_COMPARE_LANES, type SearchMeta } from "../../../src/shared/stream";
import { ApiError, request, streamChat } from "../api/client";
import { isSignedIn, openSignIn } from "../auth/clerk";
import { t } from "../i18n";
import { burst, dissolveText, swapIcon, swapText } from "../ui/effects";
import { showToast } from "../ui/toast";
import { openPlans } from "../account/open-plans";
import { announceConversation, getHistoryState, isSavedMode, setHistoryState, subscribeHistory } from "../history/state";
import { getConversation, patchConversation } from "../history/api";
import { buildTree, compareMembers, deepestLeaf, defaultLeaf, pathTo, siblingInfo } from "../history/tree";
import { createCompareTurn, fallbackModelLabel, type CompareTurn } from "./compare";
import {
	type AssistantView,
	createAssistantMessage,
	createConversationLoading,
	createImageMessage,
	createImageSkeleton,
	createNotice,
	createThinking,
	createUserMessage,
	createUserTurn,
	replyText,
	setBranchNav,
	setTurnId,
} from "./render";
import { createActivityHost, loadActivity } from "./activity-host";
import { openEditor } from "./edit";
import { follow } from "./scroll";
import { createSpeaker, shouldAutoSpeak, type Speaker } from "./speak";
import { codeText } from "./code";
import { appendFileChips, hasPendingUploads, hasReadyFiles, takeFiles } from "./attachments";
import type { FileRef } from "../../../src/shared/files";
import type { ArtifactKind } from "../../../src/shared/artifacts";

/** Fired on document when the chat's artifact kind changes; detail.kind. */
export const ARTIFACT_KIND_EVENT = "eleen:artifact-kind";
/** The Search button's state changed (detail: { on }), including when a send used it up. */
export const SEARCH_EVENT = "eleen:search";

const MAX_HISTORY = 20;
/** A branch switch is saved once the clicking stops. */
const SWITCH_SAVE_MS = 400;
/** The fallback title the sidebar shows until the server's auto-title lands. */
const TITLE_CHARS = 60;

/** A turn in a saved chat: what to send besides the mode and model. */
interface SavedTurn {
	/** The new user message; absent on a regenerate. */
	text?: string;
	/** The user turn already on the page, to receive its id. */
	userNode?: HTMLElement;
	/** The message the new user turn follows (null for a first turn). */
	parentId: string | null;
	/** Regenerate: the user message to answer again. */
	replyTo?: string;
	/** Files attached to the new user turn (M5.2). */
	files?: FileRef[];
}

export interface ChatControllerOptions {
	messages: HTMLElement;
	onBusyChange(busy: boolean): void;
	/** A send failed (the composer shakes). */
	onSendFailed?(): void;
	/** Builds the empty state shown before the first message and on a new chat. */
	emptyState(): HTMLElement;
	/** A registry model id's display name, from the picker's listing (compare lanes). */
	labelFor?(modelId: string): string | null;
}

/** One model chosen for compare (M5.4): what is sent, and what its lane is called. */
export interface CompareChoice {
	value: string;
	label: string;
}

export interface SendOptions {
	/** Asked by voice: the reply is kept speakable and, by default, read aloud. */
	voice?: boolean;
}

export interface ChatApi {
	sendMessage(text?: string, options?: SendOptions): Promise<void>;
	stop(): void;
	clearChat(options?: { confirm?: boolean }): boolean;
	/** Start a fresh, unsaved chat without asking. The sidebar's New chat. */
	newChat(): void;
	/**
	 * Show a saved conversation, on the branch ending at leafId (or the one
	 * it was last left on). Rejects if it cannot be loaded.
	 */
	openConversation(conversationId: string, leafId?: string): Promise<void>;
	/** The open saved conversation, or null for a new or unsaved chat. */
	currentConversationId(): string | null;
	regenerate(): Promise<void>;
	history(): ChatMessage[];
	isProcessing(): boolean;
	setMode(mode: ResponseMode): void;
	/** A tier name or model id from the picker, and its display label. */
	setModel(model: string, label: string): void;
	/**
	 * Compare (M5.4): 2 or 3 models answer each new message side by side, or
	 * null for one model. Signed-in only; ignored for a guest.
	 */
	setCompare(models: readonly CompareChoice[] | null): void;
	compareModels(): readonly CompareChoice[] | null;
	/**
	 * Create (2026-12): the kind of artifact this chat makes, sent with each
	 * turn, or null. Cleared by a new or reopened chat; a saved chat that
	 * already holds one keeps making it on the server's side.
	 */
	setArtifactKind(kind: ArtifactKind | null): void;
	artifactKind(): ArtifactKind | null;
	/** Search the web for the next message only (2026-12, src/chat/web.ts). */
	setSearch(on: boolean): void;
	searchArmed(): boolean;
	/** Reads replies aloud; shared with the composer's voice-out toggle. */
	readonly speaker: Speaker;
}

function greeting(): ChatMessage[] {
	return [{ role: "assistant", content: t("historyGreeting") }];
}

export function createChat(options: ChatControllerOptions): ChatApi {
	const { messages } = options;
	let history: ChatMessage[] = greeting();
	let busy = false;
	let mode: ResponseMode = "balanced";
	let model = "fast";
	let modelLabel = "";
	let artifactKind: ArtifactKind | null = null;
	const announceKind = () => document.dispatchEvent(new CustomEvent(ARTIFACT_KIND_EVENT, { detail: { kind: artifactKind } }));
	/** The user pressed Search: the next turn searches the web, then this clears. */
	let searchNext = false;
	const announceSearch = () => document.dispatchEvent(new CustomEvent(SEARCH_EVENT, { detail: { on: searchNext } }));
	function takeSearch(): boolean {
		const on = searchNext;
		if (on) {
			searchNext = false;
			announceSearch();
		}
		return on;
	}
	/** Compare (M5.4): the models each new message goes to, or null. */
	let compare: readonly CompareChoice[] | null = null;
	/** Unsaved compare turns on the page, with each lane's text, for Continue. */
	const unsavedCompares = new WeakMap<HTMLElement, { view: CompareTurn; texts: string[] }>();
	let controller: AbortController | null = null;
	/** A check of the last reply's code still under way; the next turn ends it. */
	let checking: AbortController | null = null;
	const speaker = createSpeaker();
	/** This chat saves to the account (decided when its first message is sent, or by opening one). */
	let saved = false;
	/** The open saved conversation's summary, for the sidebar's updates. */
	let summary: ConversationSummary | null = null;
	/**
	 * Bumped whenever the page switches chats, so a turn still winding down
	 * from the old one cannot write into the new one's tree.
	 */
	let epoch = 0;
	let pendingSwitch: { conversationId: string; leafId: string } | null = null;
	let switchTimer: ReturnType<typeof setTimeout> | undefined;

	/** Read one finished reply aloud, showing it on its Speak button. */
	function speakReply(reply: Element) {
		const text = replyText.get(reply);
		const button = reply.querySelector<HTMLButtonElement>(".speak-button");
		if (!text) return;
		const show = (speaking: boolean) => {
			reply.classList.toggle("is-speaking", speaking);
			if (!button) return;
			button.setAttribute("aria-pressed", String(speaking));
			swapIcon(button, speaking ? "stop" : "speaker-high");
			const label = button.querySelector(".sr-only");
			if (label) label.textContent = t(speaking ? "stopSpeaking" : "speak");
			button.title = t(speaking ? "stopSpeaking" : "speak");
		};
		void speaker.speak(text, { onStart: () => show(true), onEnd: () => show(false) });
	}

	document.addEventListener("keydown", (event) => {
		if (event.key === "Escape") speaker.stop();
	});

	function setBusy(next: boolean) {
		if (next) checking?.abort();
		busy = next;
		options.onBusyChange(next);
		syncDisabled();
	}

	/** Branch and edit controls wait while a reply streams. */
	function syncDisabled() {
		messages.querySelectorAll<HTMLButtonElement>(".branch-button").forEach((b) => {
			b.disabled = busy || !b.dataset.branch;
		});
		messages.querySelectorAll<HTMLButtonElement>(".edit-button, .edit-save, .compare-continue").forEach((b) => {
			b.disabled = busy;
		});
	}

	// ─── Saved-chat tree ────────────────────────────────────────────────────

	const tree = () => buildTree(getHistoryState().messages);

	/** The visible thread of a saved chat, root to active leaf. */
	const thread = () => pathTo(tree(), getHistoryState().activeLeafId);

	const turnNode = (id: string) => messages.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(id)}"]`);

	/** Bring every rendered saved turn's navigator up to date with the tree. */
	function refreshTurns() {
		if (!saved) return;
		const current = tree();
		messages.querySelectorAll<HTMLElement>("[data-message-id]").forEach((node) => {
			setBranchNav(node, siblingInfo(current, node.dataset.messageId ?? ""));
		});
		syncDisabled();
	}

	/** Show a stored reply in a view, through the same renderer as a live one. */
	function replayInto(view: AssistantView, message: StoredMessage) {
		view.root.classList.add("is-restored");
		if (message.status === "error") {
			view.fail(t("errorGeneric"));
			return;
		}
		if (message.activity) view.pin(createActivityHost(message.activity, message.status === "complete" ? "complete" : "stopped").root);
		if (message.reasoning) view.restoreReasoning(message.reasoning);
		view.finish(message.content, {
			...(message.completionTokens !== null ? { completionTokens: message.completionTokens } : {}),
			// A row still marked streaming was cut off before the server heard how it ended.
			stopped: message.status === "stopped" || message.status === "streaming",
			stoppedNote: t("replyStoppedSaved"),
		});
	}

	/** A stored assistant message, replayed through the same renderer as a live one. */
	function replayAssistant(message: StoredMessage): HTMLElement {
		const view = createAssistantMessage();
		setTurnId(view.root, message.id);
		replayInto(view, message);
		return view.root;
	}

	const modelName = (id: string | null) => (id && options.labelFor?.(id)) || fallbackModelLabel(id);

	/**
	 * A stored compare turn (M5.4): every model's answer again, the one the
	 * thread continues from marked, the others one click from continuing.
	 */
	function replayCompare(message: StoredMessage, members: readonly StoredMessage[]): HTMLElement {
		const view = createCompareTurn(members.map((m) => modelName(m.model)));
		view.root.classList.add("is-restored");
		view.root.dataset.messageId = message.id;
		members.forEach((member, index) => {
			const lane = view.lanes[index];
			if (!lane) return;
			lane.setMessageId(member.id);
			replayInto(lane.view, member);
			lane.settle();
		});
		const chosen = members.findIndex((m) => m.id === message.id);
		view.setChosen(chosen);
		view.select(Math.max(0, chosen));
		view.setContinuable(true);
		return view.root;
	}

	/** Rebuild the page from the tree: the path from the root to the active leaf. */
	function renderThread() {
		const path = thread();
		if (!path.length) {
			messages.replaceChildren(options.emptyState());
			return;
		}
		const current = tree();
		const nodes = path.map((message) => {
			const members = message.role === "assistant" ? compareMembers(current, message.id) : null;
			if (members && members.length > 1) return replayCompare(message, members);
			if (message.role === "assistant") return replayAssistant(message);
			const node = createUserTurn(message.content, message.id);
			appendFileChips(node, message.files);
			node.classList.add("is-restored");
			return node;
		});
		messages.replaceChildren(...nodes);
		// Only the newest reply offers Regenerate.
		const last = nodes.at(-1);
		messages.querySelectorAll(".regenerate-button").forEach((b) => {
			if (!last?.contains(b)) b.remove();
		});
		refreshTurns();
	}

	/** Add a finished saved turn to the tree and make its reply the active leaf. */
	function commitTurn(turn: SavedTurn, ids: { userId?: string; assistantId: string }, reply: Omit<StoredMessage, "id" | "parentId" | "seq" | "role" | "createdAt" | "compareGroup">) {
		const state = getHistoryState();
		let seq = state.messages.reduce((max, m) => Math.max(max, m.seq), 0);
		const now = Date.now();
		const added: StoredMessage[] = [];
		if (ids.userId && turn.text !== undefined) {
			added.push({
				id: ids.userId,
				parentId: turn.parentId,
				seq: ++seq,
				role: "user",
				content: turn.text,
				reasoning: null,
				model: null,
				status: "complete",
				compareGroup: null,
				completionTokens: null,
				createdAt: now,
				...(turn.files?.length ? { files: turn.files } : {}),
			});
		}
		const parentId = ids.userId ?? turn.replyTo ?? null;
		added.push({ ...reply, id: ids.assistantId, parentId, seq: ++seq, role: "assistant", compareGroup: null, createdAt: now });
		setHistoryState({ messages: [...state.messages, ...added], activeLeafId: ids.assistantId });
		if (summary) {
			summary = { ...summary, updatedAt: now };
			announceConversation(summary);
		}
	}

	/** The meta event named the conversation: adopt it, announcing a new one to the sidebar. */
	function adoptConversation(conversationId: string, firstText: string | undefined) {
		const state = getHistoryState();
		if (state.conversationId === conversationId) return;
		const now = Date.now();
		summary = {
			id: conversationId,
			title: (firstText ?? "").slice(0, TITLE_CHARS),
			pinned: false,
			folderId: null,
			createdAt: now,
			updatedAt: now,
		};
		setHistoryState({ conversationId });
		announceConversation(summary);
	}

	function flushSwitch() {
		clearTimeout(switchTimer);
		const pending = pendingSwitch;
		pendingSwitch = null;
		if (!pending) return;
		patchConversation(pending.conversationId, { activeLeafId: pending.leafId }).catch(() =>
			showToast(t("branchSwitchFailed"), "error"),
		);
	}

	/** Save the visible branch, once the clicking stops. */
	function saveSwitch(conversationId: string, leafId: string) {
		if (pendingSwitch && pendingSwitch.conversationId !== conversationId) flushSwitch();
		pendingSwitch = { conversationId, leafId };
		clearTimeout(switchTimer);
		switchTimer = setTimeout(flushSwitch, SWITCH_SAVE_MS);
	}

	/** A new turn moves the active leaf on the server itself; a pending switch would undo it. */
	function dropSwitch() {
		clearTimeout(switchTimer);
		pendingSwitch = null;
	}

	/** Show the sibling a navigator button points at, down to its newest leaf. */
	function switchBranch(siblingId: string) {
		const state = getHistoryState();
		if (busy || !saved || !state.conversationId) return;
		const current = tree();
		if (!current.byId.has(siblingId)) return;
		const leafId = deepestLeaf(current, siblingId);
		speaker.stop();
		setHistoryState({ activeLeafId: leafId });
		renderThread();
		// Keep the switched turn where the reader is looking.
		turnNode(siblingId)?.querySelector<HTMLButtonElement>(".branch-nav button:not(:disabled)")?.focus({ preventScroll: true });
		turnNode(siblingId)?.scrollIntoView({ block: "nearest" });
		saveSwitch(state.conversationId, leafId);
	}

	/**
	 * A saved chat whose saving was switched off (history turned off in the
	 * panel) carries on as a client-history chat from what is on screen. It
	 * is not migrated anywhere; it just stops sending ids.
	 */
	function leaveSavedMode() {
		history = [...greeting(), ...thread().map((m): ChatMessage => ({ role: m.role, content: m.content }))];
		bound();
		saved = false;
		summary = null;
		dropSwitch();
		messages.querySelectorAll(".branch-nav, .edit-button").forEach((n) => n.remove());
		setHistoryState({ conversationId: null, messages: [], activeLeafId: null });
	}

	/** Re-read the tree after a turn whose ids never arrived (stopped before meta). */
	async function resync(conversationId: string, at: number) {
		try {
			const detail = await getConversation(conversationId);
			if (at !== epoch || busy || getHistoryState().conversationId !== conversationId) return;
			const current = buildTree(detail.messages);
			setHistoryState({
				messages: detail.messages,
				activeLeafId: detail.conversation.activeLeafId ?? defaultLeaf(current),
			});
			renderThread();
		} catch {
			// The page still shows the turn; the next one follows the last known leaf.
		}
	}

	function append(node: HTMLElement, { force = false } = {}) {
		messages.append(node);
		requestAnimationFrame(() => follow(messages, { force }));
	}

	function bound() {
		if (history.length > MAX_HISTORY) {
			const first = history[0];
			history = first ? [first, ...history.slice(-(MAX_HISTORY - 1))] : history.slice(-MAX_HISTORY);
		}
	}

	/** A designed notice for the failures a person can act on. */
	function failureNotice(error: unknown): HTMLElement | null {
		if (!(error instanceof ApiError)) return null;
		// A paid model above the plan, or a message the credits can't cover:
		// say so, with the way to fix it one click away.
		if (error.kind === "forbidden" && (error.reason === "upgrade" || error.reason === "insufficient-credits")) {
			const name = modelLabel || t("thisModel");
			const node = createNotice([
				{ text: t(error.reason === "upgrade" ? "errorUpgrade" : "errorNoCredits", { model: name }), emphasis: true },
			]);
			node.classList.add("is-limit");
			const body = node.querySelector(".message-body");
			const button = document.createElement("button");
			button.type = "button";
			button.className = "auth-button primary-cta";
			const label = document.createElement("span");
			label.textContent = t("viewPlans");
			button.append(label);
			button.addEventListener("click", () => void openPlans());
			body?.append(button);
			return node;
		}
		if (error.kind === "rate-limited") {
			const minutes = error.retryAfter ? Math.max(1, Math.ceil(error.retryAfter / 60)) : null;
			const node = createNotice([
				{ text: t("rateLimitTitle") },
				{ text: minutes ? t("errorRateLimit", { minutes }) : t("errorRateLimitSoon"), emphasis: true },
			]);
			node.classList.add("is-limit");
			if (!isSignedIn()) {
				const body = node.querySelector(".message-body");
				const button = document.createElement("button");
				button.type = "button";
				button.className = "auth-button primary-cta";
				const label = document.createElement("span");
				label.textContent = t("signIn");
				button.append(label);
				button.addEventListener("click", () => void openSignIn());
				body?.append(button);
			}
			return node;
		}
		return null;
	}

	function errorText(error: unknown): string {
		if (error instanceof ApiError) {
			if (error.kind === "network") return t("errorNetwork");
			if (error.kind === "timeout") return t("errorTimeout");
			if (error.kind === "server" && error.status === 502) {
				return t("errorModelUnavailable", { model: modelLabel || t("thisModel") });
			}
			if (error.kind === "forbidden") {
				const name = modelLabel || t("thisModel");
				if (error.reason === "upgrade") return t("errorUpgrade", { model: name });
				if (error.reason === "unavailable") return t("errorModelUnavailable", { model: name });
				if (error.reason === "insufficient-credits") return t("errorNoCredits", { model: name });
				return t("errorSignIn", { model: name });
			}
		}
		return t("errorGeneric");
	}

	async function generateImage(prompt: string): Promise<boolean> {
		// A skeleton where the image will appear, instead of a status line.
		const placeholder = createImageSkeleton(prompt);
		append(placeholder, { force: true });
		try {
			const authenticated = isSignedIn();
			const response = await request(authenticated ? "/api/image/generate" : "/api/image/generate/guest", {
				method: "POST",
				body: { prompt },
				auth: authenticated,
				timeoutMs: 90_000,
			});
			const url = URL.createObjectURL(await response.blob());
			placeholder.replaceWith(createImageMessage(url, prompt));
			return true;
		} catch (error) {
			const notice = failureNotice(error);
			if (notice) placeholder.replaceWith(notice);
			else {
				const view = createAssistantMessage();
				placeholder.replaceWith(view.root);
				view.fail(t("errorImage"));
			}
			return false;
		} finally {
			requestAnimationFrame(() => follow(messages));
		}
	}

	/**
	 * S2: an [IMG_GEN] request from a contained turn, as a button in the reply
	 * instead of a generation already under way. One click, one image.
	 */
	function offerImage(reply: HTMLElement, prompt: string): void {
		const button = document.createElement("button");
		button.type = "button";
		button.className = "image-offer";
		button.textContent = t("imageOffer");
		button.title = t("imageOfferHint", { prompt });
		button.addEventListener("click", () => {
			if (busy) return;
			button.remove();
			void generateImage(prompt);
		});
		reply.append(button);
	}

	/** Nothing sent yet in this chat. */
	function isFresh(): boolean {
		return saved ? getHistoryState().messages.length === 0 && !getHistoryState().conversationId : history.length <= 1;
	}

	function clearInput(input: HTMLTextAreaElement | null, text: string | undefined) {
		if (input && text === undefined) {
			// The sent words dissolve out of the field as it empties.
			dissolveText(input, input.value);
			input.value = "";
			input.dispatchEvent(new Event("input"));
		}
	}

	/** `/imagine` in a saved chat: shown, not saved (the server stores no images). */
	async function imagineTurn(message: string): Promise<void> {
		try {
			await generateImage(message.slice("/imagine ".length).trim());
		} finally {
			setBusy(false);
			document.dispatchEvent(new CustomEvent("eleen:turn-complete"));
		}
	}

	async function sendMessage(text?: string, { voice = false }: SendOptions = {}): Promise<void> {
		const input = document.getElementById("user-input") as HTMLTextAreaElement | null;
		let message = (text ?? input?.value ?? "").trim();
		if (busy) return;
		// M5.2: an upload still running holds the send; finished ones go with it.
		if (hasPendingUploads()) {
			showToast(t("uploadWait"));
			return;
		}
		if (!message && hasReadyFiles()) message = t("attachDefaultPrompt");
		if (!message) return;
		const files = message.toLowerCase().startsWith("/imagine ") ? [] : takeFiles();

		// A chat's mode is fixed by its first message; a chat already under
		// way never changes into the other kind.
		if (isFresh()) {
			saved = isSavedMode();
			count("chat_started");
		}
		else if (saved && !isSavedMode()) leaveSavedMode();

		speaker.stop();
		setBusy(true);
		messages.querySelector(".empty-state")?.remove();
		const imagine = message.toLowerCase().startsWith("/imagine ");

		if (saved) {
			const userNode = createUserTurn(message);
			appendFileChips(userNode, files);
			append(userNode, { force: true });
			clearInput(input, text);
			if (imagine) {
				// Generated images are not saved: the turn stays on the page only.
				await imagineTurn(message);
				return;
			}
			const save = { text: message, userNode, parentId: getHistoryState().activeLeafId, files };
			if (comparing()) await runCompareTurn(save);
			else await runTurn({ voice, save });
			return;
		}

		// An unsaved compare turn can be continued from only while it is the newest.
		messages.querySelectorAll(".compare-turn:not([data-message-id]) .compare-lane-foot").forEach((n) => n.remove());
		const userNode = createUserMessage(message);
		appendFileChips(userNode, files);
		append(userNode, { force: true });
		clearInput(input, text);
		history.push({ role: "user", content: message });

		if (imagine) {
			try {
				const prompt = message.slice("/imagine ".length).trim();
				if (await generateImage(prompt)) history.push({ role: "assistant", content: `[Generated image: ${prompt}]` });
			} finally {
				bound();
				setBusy(false);
				document.dispatchEvent(new CustomEvent("eleen:turn-complete"));
			}
			return;
		}
		if (comparing()) await runCompareTurn(undefined, files);
		else await runTurn({ voice, files });
	}

	/** Compare applies to signed-in users' text turns. */
	function comparing(): boolean {
		return compare !== null && isSignedIn();
	}

	/**
	 * Ask again for the newest reply: drop it from the page and the history,
	 * then stream a fresh one from the same conversation.
	 */
	async function regenerate(): Promise<void> {
		if (busy) return;
		if (saved) {
			await regenerateSaved();
			return;
		}
		const last = history.at(-1);
		if (last?.role !== "assistant" || history.length < 2) return;
		history.pop();
		const replies = messages.querySelectorAll(".assistant-message");
		replies[replies.length - 1]?.remove();
		speaker.stop();
		setBusy(true);
		await runTurn();
	}

	/**
	 * Regenerate in a saved chat: a new assistant sibling answering the same
	 * user turn. The old reply leaves the page but stays in the tree, one
	 * click away on the navigator.
	 */
	async function regenerateSaved(): Promise<void> {
		const leafId = getHistoryState().activeLeafId;
		const leaf = leafId ? tree().byId.get(leafId) : undefined;
		if (!getHistoryState().conversationId || leaf?.role !== "assistant" || !leaf.parentId) return;
		const node = turnNode(leaf.id);
		// The reply and anything shown after it (a generated image).
		while (node?.nextSibling) node.nextSibling.remove();
		node?.remove();
		speaker.stop();
		setBusy(true);
		await runTurn({ save: { parentId: leaf.parentId, replyTo: leaf.parentId } });
	}

	/**
	 * Edit in a saved chat: everything from the edited turn down leaves the
	 * page, and the new text is sent as its sibling (same parent).
	 */
	async function editTurn(turn: HTMLElement, text: string): Promise<void> {
		const id = turn.dataset.messageId;
		const message = id ? tree().byId.get(id) : undefined;
		if (busy || !saved || !message || message.role !== "user") return;
		while (turn.nextSibling) turn.nextSibling.remove();
		speaker.stop();
		setBusy(true);
		setHistoryState({ activeLeafId: message.parentId });
		const userNode = createUserTurn(text);
		turn.replaceWith(userNode);
		requestAnimationFrame(() => follow(messages, { force: true }));
		await runTurn({ save: { text, userNode, parentId: message.parentId } });
	}

	function requestBody(
		save: SavedTurn | undefined,
		voice: boolean,
		files: readonly FileRef[] = save?.files ?? [],
		search = false,
	): ChatRequestBody {
		const shared = {
			mode,
			model,
			...(voice ? { voice: true } : {}),
			...(search ? { search: true } : {}),
			...(files.length ? { files: files.map((f) => f.id) } : {}),
			// Compare refuses an artifact kind; the compare path builds its own body.
			...(artifactKind && !compare ? { artifact: artifactKind } : {}),
		};
		if (!save) return { messages: history, ...shared };
		const conversationId = getHistoryState().conversationId;
		return {
			messages: save.text !== undefined ? [{ role: "user", content: save.text }] : [],
			...shared,
			...(conversationId ? { conversationId } : {}),
			...(save.replyTo ? { replyTo: save.replyTo } : { parentId: save.parentId }),
		};
	}

	/**
	 * Stream one assistant turn: from the client history, or, in a saved
	 * chat, from the tree on the server. Owns busy and the turn-complete event.
	 */
	async function runTurn({ voice = false, save, files }: SendOptions & { save?: SavedTurn; files?: FileRef[] } = {}): Promise<void> {
		const search = takeSearch();
		const thinking = createThinking({ searching: search });
		append(thinking, { force: true });
		// Only the newest reply offers Regenerate.
		messages.querySelectorAll(".regenerate-button").forEach((b) => b.remove());

		const at = epoch;
		let ids: { userId?: string; assistantId: string } | null = null;
		let raw = "";
		let reasoningText = "";
		let completionTokens: number | undefined;
		let charged: number | undefined;
		let status: MessageStatus = "complete";
		let replyModel: string | null = null;
		let searched: SearchMeta | undefined;
		let codeCheck = false;
		// S2: a turn that carried a file or was hardened (meta `contained`).
		let contained = false;
		if (save) dropSwitch();
		void loadActivity();
		const activity = createActivityHost();
		const view = createAssistantMessage();

		try {
			controller = new AbortController();
			let failed: string | null = null;
			let started = false;

			const begin = () => {
				if (started) return;
				started = true;
				// The skeleton gives way to the first words, which come into focus.
				view.root.querySelector(".message-body")?.classList.add("reveal");
				thinking.replaceWith(view.root);
			};
			view.pin(activity.root);

			try {
				for await (const event of streamChat(requestBody(save, voice, files ?? save?.files, search), {
					authenticated: isSignedIn(),
					signal: controller.signal,
				})) {
					if (event.type === "meta") {
						replyModel = event.data.model ?? null;
						if (event.data.contained) contained = true;
						if (event.data.search) searched = event.data.search;
						codeCheck = !!event.data.codeCheck;
						if (save && at === epoch && event.data.conversationId && event.data.assistantMessageId) {
							ids = { assistantId: event.data.assistantMessageId };
							if (event.data.userMessageId) ids.userId = event.data.userMessageId;
							adoptConversation(event.data.conversationId, save.text);
							setTurnId(view.root, ids.assistantId);
							if (ids.userId && save.userNode) setTurnId(save.userNode, ids.userId);
						}
						continue;
					}
					if (event.type === "plan" || event.type === "activity") {
						// The list takes the skeleton's place once it is on screen.
						void activity.push(event).then((shown) => {
							if (shown) begin();
							if (shown) follow(messages);
						});
						continue;
					}
					if (event.type === "reasoning") reasoningText += event.data.text;
					if (event.type === "reasoning") {
						begin();
						view.reason(event.data.text);
						requestAnimationFrame(() => follow(messages));
					} else if (event.type === "token") {
						begin();
						raw += event.data.text;
						view.update(raw);
						requestAnimationFrame(() => follow(messages));
					} else if (event.type === "usage") {
						completionTokens = event.data.completionTokens;
					} else if (event.type === "credits") {
						charged = event.data.charged;
					} else if (event.type === "error") {
						failed = event.data.message;
					}
				}
			} catch (error) {
				if (!(error instanceof ApiError && error.kind === "aborted")) throw error;
			}

			const stopped = controller.signal.aborted;
			if (stopped) status = "stopped";
			activity.end(failed !== null ? "error" : stopped ? "stopped" : "complete");
			begin();
			if (failed !== null) {
				status = "error";
				view.fail(failed);
				options.onSendFailed?.();
			} else {
				const shown = {
					completionTokens,
					...(charged !== undefined ? { credits: charged } : {}),
					...(searched ? { search: searched } : {}),
					stopped,
					...(save && ids ? { stoppedNote: t("replyStoppedSaved") } : {}),
				};
				const extracted = view.finish(raw, shown);
				const messageId = ids?.assistantId;
				if (!save && raw.trim()) history.push({ role: "assistant", content: raw });
				if (!stopped && extracted.text && shouldAutoSpeak(voice)) speakReply(view.root);
				// The tree must hold this turn before an image is shown under it.
				if (save && ids && at === epoch) {
					commitTurn(save, ids, reply());
					ids = null;
				}
				if (codeCheck && !stopped && at === epoch) {
					const { signal } = (checking = new AbortController());
					const turns = save ? thread() : [...history];
					void import("./check")
						.then(({ checkReply }) =>
							checkReply({
								root: view.root,
								answer: raw,
								model: replyModel,
								turns: turns.slice(0, -1),
								conversationId: messageId ? getHistoryState().conversationId : null,
								messageId,
								signal,
								replace(revision) {
									if (at !== epoch || signal.aborted) return false;
									view.finish(revision, shown);
									if (messageId) setHistoryState({ messages: getHistoryState().messages.map((m) => (m.id === messageId ? { ...m, content: revision } : m)) });
									else history = history.map((m) => (m === turns.at(-1) ? { ...m, content: revision } : m));
									return true;
								},
							}),
						)
						.catch(() => {});
				}
				// A reply steered by a file or a likely injection may ask for an
				// image nobody wanted, so that one waits for a click (S2).
				if (extracted.imagePrompt && !stopped) {
					if (contained) offerImage(view.root, extracted.imagePrompt);
					else await generateImage(extracted.imagePrompt);
				}
			}
			requestAnimationFrame(() => follow(messages));
		} catch (error) {
			status = "error";
			activity.end("error");
			thinking.remove();
			// Refused before a word arrived: only the notice stays. A reply cut off part-way keeps its text.
			if (!raw && !reasoningText) view.root.remove();
			options.onSendFailed?.();
			const notice = failureNotice(error);
			if (notice) {
				append(notice, { force: true });
			} else {
				const failure = createAssistantMessage();
				append(failure.root);
				failure.fail(errorText(error));
			}
		} finally {
			const wasStopped = controller?.signal.aborted ?? false;
			controller = null;
			thinking.remove();
			if (save && at === epoch) {
				if (ids) commitTurn(save, ids, reply());
				else if (wasStopped) {
					// Stopped before the ids arrived: the server may still have
					// saved the turn, so read the tree back rather than guess.
					const conversationId = getHistoryState().conversationId;
					if (conversationId) void resync(conversationId, at);
				}
				refreshTurns();
			}
			bound();
			setBusy(false);
			document.dispatchEvent(new CustomEvent("eleen:turn-complete"));
		}

		function reply() {
			const steps = activity.stored();
			return {
				...(steps ? { activity: steps } : {}),
				content: raw,
				reasoning: reasoningText || null,
				model: replyModel,
				status,
				completionTokens: completionTokens ?? null,
			};
		}
	}

	/**
	 * Compare (M5.4): one request, every lane on one stream. Each lane is
	 * rendered and finished on its own as its events arrive; Stop aborts the
	 * request, which stops them all. Owns busy and the turn-complete event.
	 */
	async function runCompareTurn(save?: SavedTurn, files: readonly FileRef[] = save?.files ?? []): Promise<void> {
		const choices = compare ?? [];
		const view = createCompareTurn(choices.map((c) => c.label));
		append(view.root, { force: true });
		void loadActivity();
		// The steps every lane shares (web, files), above the lanes.
		const activity = createActivityHost();
		view.root.querySelector(".compare-head")?.after(activity.root);
		messages.querySelectorAll(".regenerate-button").forEach((b) => b.remove());

		const at = epoch;
		if (save) dropSwitch();
		interface LaneState {
			raw: string;
			reasoning: string;
			completionTokens?: number;
			failed: string | null;
			ended: boolean;
			status: MessageStatus;
			model: string | null;
			id?: string;
			search?: SearchMeta;
		}
		const lanes: LaneState[] = choices.map(() => ({ raw: "", reasoning: "", failed: null, ended: false, status: "complete", model: null }));
		let userId: string | undefined;
		let group: string | undefined;
		let stopped = false;

		const finishLane = (index: number) => {
			const lane = lanes[index];
			const shown = view.lanes[index];
			if (!lane || !shown || lane.ended) return;
			lane.ended = true;
			if (lane.failed !== null) {
				lane.status = "error";
				shown.view.fail(lane.failed);
			} else {
				if (stopped) lane.status = "stopped";
				shown.view.finish(lane.raw, {
					completionTokens: lane.completionTokens,
					...(lane.search ? { search: lane.search } : {}),
					stopped,
					...(save && lane.id ? { stoppedNote: t("replyStoppedSaved") } : {}),
				});
			}
			shown.settle();
		};

		const body: ChatRequestBody = {
			...requestBody(save, false, files, takeSearch()),
			compare: choices.map((c) => c.value),
		};
		delete body.model;

		try {
			controller = new AbortController();
			try {
				for await (const event of streamChat(body, { authenticated: true, signal: controller.signal })) {
					const index = event.data.lane;
					// A frame without a lane in a compare stream: an error is everyone's.
					if (index === undefined) {
						if (event.type === "error") lanes.forEach((lane) => (lane.failed = event.data.message));
						else if (event.type === "plan" || event.type === "activity") void activity.push(event);
						continue;
					}
					const lane = lanes[index];
					const shown = view.lanes[index];
					if (!lane || !shown) continue;
					if (event.type === "meta") {
						lane.model = event.data.model ?? null;
						if (event.data.search) lane.search = event.data.search;
						if (lane.model) shown.setLabel(modelName(lane.model));
						if (save && at === epoch && event.data.conversationId && event.data.assistantMessageId) {
							lane.id = event.data.assistantMessageId;
							shown.setMessageId(lane.id);
							group = event.data.compareGroup ?? group;
							if (event.data.userMessageId && !userId) {
								userId = event.data.userMessageId;
								if (save.userNode) setTurnId(save.userNode, userId);
							}
							adoptConversation(event.data.conversationId, save.text);
						}
					} else if (event.type === "reasoning") {
						lane.reasoning += event.data.text;
						shown.view.reason(event.data.text);
					} else if (event.type === "token") {
						lane.raw += event.data.text;
						shown.view.update(lane.raw);
						requestAnimationFrame(() => follow(messages));
					} else if (event.type === "usage") {
						lane.completionTokens = event.data.completionTokens;
					} else if (event.type === "error") {
						lane.failed = event.data.message;
					} else if (event.type === "done") {
						finishLane(index);
					}
				}
			} catch (error) {
				if (!(error instanceof ApiError && error.kind === "aborted")) throw error;
			}
			stopped = controller.signal.aborted;
			activity.end(stopped ? "stopped" : "complete");
			lanes.forEach((_, index) => finishLane(index));
		} catch (error) {
			if (lanes.some((lane) => lane.model !== null)) {
				// Cut off after the lanes began: each unfinished one shows the failure.
				lanes.forEach((lane) => {
					if (!lane.ended) lane.failed ??= errorText(error);
				});
				lanes.forEach((_, index) => finishLane(index));
				return;
			}
			// Refused before any lane began (rate limit, a model not available).
			const notice = failureNotice(error);
			if (notice) {
				view.root.replaceWith(notice);
			} else {
				const failed = createAssistantMessage();
				view.root.replaceWith(failed.root);
				failed.fail(error instanceof ApiError && error.kind === "forbidden" ? t("compareUnavailable") : errorText(error));
			}
			lanes.forEach((lane) => {
				lane.ended = true;
				lane.status = "error";
			});
		} finally {
			const wasStopped = controller?.signal.aborted ?? false;
			controller = null;
			if (save && at === epoch) {
				const ids = lanes.map((lane) => lane.id);
				if (ids.every((id): id is string => typeof id === "string") && group) {
					commitCompare(save, userId, group, lanes.map((lane, index) => ({ ...lane, id: ids[index]! })));
					view.root.dataset.messageId = getHistoryState().activeLeafId ?? "";
					view.setChosen(0);
					view.setContinuable(true);
				} else if (wasStopped) {
					const conversationId = getHistoryState().conversationId;
					if (conversationId) void resync(conversationId, at);
				}
				refreshTurns();
			} else if (!save && lanes.some((lane) => lane.status !== "error")) {
				// Unsaved: the first lane with an answer is what the next turn
				// follows, until the reader picks another.
				const first = Math.max(0, lanes.findIndex((lane) => lane.raw.trim()));
				const text = lanes[first]?.raw ?? "";
				if (text.trim()) {
					history.push({ role: "assistant", content: text });
					unsavedCompares.set(view.root, { view, texts: lanes.map((lane) => (lane.status === "error" ? "" : lane.raw)) });
					view.setChosen(first);
					view.setContinuable(true);
				}
			}
			bound();
			setBusy(false);
			document.dispatchEvent(new CustomEvent("eleen:turn-complete"));
		}
	}

	/** Add a finished saved compare turn to the tree; lane 0 becomes the active leaf, as on the server. */
	function commitCompare(
		turn: SavedTurn,
		userId: string | undefined,
		group: string,
		lanes: readonly { id: string; raw: string; reasoning: string; model: string | null; status: MessageStatus; completionTokens?: number }[],
	) {
		const state = getHistoryState();
		let seq = state.messages.reduce((max, m) => Math.max(max, m.seq), 0);
		const now = Date.now();
		const added: StoredMessage[] = [];
		if (userId && turn.text !== undefined) {
			added.push({
				id: userId,
				parentId: turn.parentId,
				seq: ++seq,
				role: "user",
				content: turn.text,
				reasoning: null,
				model: null,
				status: "complete",
				compareGroup: null,
				completionTokens: null,
				createdAt: now,
			});
		}
		const parentId = userId ?? turn.replyTo ?? null;
		for (const lane of lanes) {
			added.push({
				id: lane.id,
				parentId,
				seq: ++seq,
				role: "assistant",
				content: lane.raw,
				reasoning: lane.reasoning || null,
				model: lane.model,
				status: lane.status,
				compareGroup: group,
				completionTokens: lane.completionTokens ?? null,
				createdAt: now,
			});
		}
		setHistoryState({ messages: [...state.messages, ...added], activeLeafId: lanes[0]?.id ?? state.activeLeafId });
		if (summary) {
			summary = { ...summary, updatedAt: now };
			announceConversation(summary);
		}
	}

	/**
	 * "Continue with this answer" (M5.4). Saved: the lane becomes the active
	 * leaf (or its newest continuation), and the switch is saved like any
	 * branch switch. Unsaved: the lane's text replaces the reply the next
	 * turn follows.
	 */
	function continueWith(button: HTMLButtonElement) {
		if (busy) return;
		const view = button.closest<HTMLElement>(".compare-turn");
		const index = Number(button.dataset.lane);
		const id = button.dataset.laneMessageId;
		const state = getHistoryState();
		if (saved && id && state.conversationId) {
			const current = tree();
			if (!current.byId.has(id)) return;
			const leafId = deepestLeaf(current, id);
			speaker.stop();
			setHistoryState({ activeLeafId: leafId });
			renderThread();
			turnNode(id)?.querySelector<HTMLElement>(".compare-lane.is-chosen .compare-lane-chosen")?.scrollIntoView({ block: "nearest" });
			saveSwitch(state.conversationId, leafId);
			return;
		}
		const unsaved = view && !saved ? unsavedCompares.get(view) : undefined;
		const text = unsaved?.texts[index];
		const last = history.at(-1);
		if (!unsaved || !text?.trim() || last?.role !== "assistant") return;
		last.content = text;
		unsaved.view.setChosen(index);
	}

	function stop() {
		controller?.abort();
		speaker.stop();
	}

	function newChat() {
		stop();
		epoch++;
		flushSwitch();
		history = greeting();
		saved = false;
		summary = null;
		if (artifactKind) {
			artifactKind = null;
			announceKind();
		}
		messages.replaceChildren(options.emptyState());
		setHistoryState({ conversationId: null, messages: [], activeLeafId: null });
	}

	/**
	 * Show a saved conversation on the branch ending at leafId (followed down
	 * to its newest leaf), or the branch it was last left on.
	 */
	async function openConversation(conversationId: string, leafId?: string): Promise<void> {
		stop();
		if (artifactKind) {
			artifactKind = null;
			announceKind();
		}
		flushSwitch();
		const at = ++epoch;
		const before = [...messages.childNodes];
		const loading = createConversationLoading();
		messages.replaceChildren(loading);

		let detail: Awaited<ReturnType<typeof getConversation>>;
		try {
			detail = await getConversation(conversationId);
		} catch (error) {
			if (at === epoch) {
				// Back to what was there; nothing about it changed.
				messages.replaceChildren(...before);
				showToast(t("conversationLoadFailed"), "error");
			}
			throw error;
		}
		if (at !== epoch) return;

		const current = buildTree(detail.messages);
		const stored = detail.conversation.activeLeafId;
		const leaf =
			leafId && current.byId.has(leafId)
				? deepestLeaf(current, leafId)
				: stored && current.byId.has(stored)
					? stored
					: defaultLeaf(current);
		const c = detail.conversation;
		summary = { id: c.id, title: c.title, pinned: c.pinned, folderId: c.folderId, createdAt: c.createdAt, updatedAt: c.updatedAt };
		saved = true;
		history = greeting();
		setHistoryState({ conversationId, messages: detail.messages, activeLeafId: leaf });
		renderThread();

		const target = leafId ? turnNode(leafId) : null;
		if (target) {
			requestAnimationFrame(() => target.scrollIntoView({ block: "center" }));
		} else {
			requestAnimationFrame(() => follow(messages, { force: true }));
		}
		if (leafId && leaf && leaf !== stored) saveSwitch(conversationId, leaf);
	}

	function clearChat({ confirm: ask = true } = {}): boolean {
		if (ask && !window.confirm(t("clearConfirm"))) return false;
		newChat();
		return true;
	}

	/** Fold a rating into the newest assistant turn, as the classic page did. */
	function rate(kind: "up" | "down") {
		for (let i = history.length - 1; i >= 0; i--) {
			const turn = history[i];
			if (turn?.role !== "assistant") continue;
			const base = turn.content.replace(/\n\n\[User rated this response as: (Good|Bad)\]$/, "");
			turn.content = `${base}\n\n[User rated this response as: ${kind === "up" ? "Good" : "Bad"}]`;
			break;
		}
	}

	// One delegated listener for everything rendered inside messages.
	messages.addEventListener("click", (event) => {
		if (!(event.target instanceof Element)) return;

		const chip = event.target.closest<HTMLElement>(".suggestion-chip, .prompt-card");
		if (chip) {
			if (chip.dataset.search === "true") {
				searchNext = true;
				announceSearch();
			}
			void sendMessage(chip.dataset.suggestion ?? chip.dataset.prompt ?? "");
			return;
		}

		const feedback = event.target.closest<HTMLButtonElement>("[data-feedback]");
		if (feedback) {
			const group = feedback.parentElement;
			group?.querySelectorAll("button").forEach((b) => {
				b.classList.remove("active");
				b.setAttribute("aria-pressed", "false");
			});
			feedback.classList.add("active");
			feedback.setAttribute("aria-pressed", "true");
			if (feedback.dataset.feedback === "up") burst(feedback);
			rate(feedback.dataset.feedback === "up" ? "up" : "down");
			showToast(t("feedbackThanks"), "success", 2000);
			return;
		}

		const branch = event.target.closest<HTMLButtonElement>(".branch-button");
		if (branch) {
			if (!branch.disabled && branch.dataset.branch) switchBranch(branch.dataset.branch);
			return;
		}

		const action = event.target.closest<HTMLButtonElement>("[data-action]");
		if (action) {
			const reply = action.closest(".assistant-message");
			if (action.dataset.action === "edit") {
				const turn = action.closest<HTMLElement>(".user-turn");
				const id = turn?.dataset.messageId;
				const message = id ? tree().byId.get(id) : undefined;
				if (turn && message && !busy) {
					openEditor(turn, message.content, { onSave: (text) => void editTurn(turn, text) });
					syncDisabled();
				}
			} else if (action.dataset.action === "continue") {
				continueWith(action);
			} else if (action.dataset.action === "regenerate") {
				void regenerate();
			} else if (action.dataset.action === "copy" && reply) {
				void copyReply(action, replyText.get(reply) ?? "");
			} else if (action.dataset.action === "copy-code") {
				void copyReply(action, codeText(action), "copyCode");
			} else if (action.dataset.action === "speak" && reply) {
				if (reply.classList.contains("is-speaking")) speaker.stop();
				else speakReply(reply);
			}
			return;
		}

		const image = event.target.closest<HTMLImageElement>(".chat-image");
		if (image) window.open(image.src, "_blank", "noopener");
	});

	// Deleting all history (privacy/panel.ts, HISTORY_DELETED_EVENT; that
	// module loads on demand, so its constant is not imported here) leaves
	// nothing to show for an open saved chat.
	window.addEventListener("eleen:history-deleted", () => {
		if (saved) newChat();
	});

	// Signing out forgets the tree (history/state.ts); the page follows.
	subscribeHistory((state) => {
		if (!state.signedIn && saved) newChat();
	});

	/** Copy a reply's (or a code block's) text; the icon morphs to a check and back (DESIGN.md 7). */
	async function copyReply(button: HTMLButtonElement, text: string, labelKey: "copy" | "copyCode" = "copy"): Promise<void> {
		try {
			await navigator.clipboard.writeText(text);
		} catch {
			showToast(t("copyFailed"), "error");
			return;
		}
		const label = button.querySelector<HTMLElement>(".sr-only, .copy-label");
		const say = (text: string) => {
			if (!label) return;
			if (label.classList.contains("sr-only")) label.textContent = text;
			else swapText(label, text);
		};
		button.classList.add("is-done");
		swapIcon(button, "check");
		say(t("copied"));
		setTimeout(() => {
			button.classList.remove("is-done");
			swapIcon(button, "copy");
			say(t(labelKey));
		}, 1500);
	}

	return {
		sendMessage,
		stop,
		clearChat,
		newChat,
		openConversation,
		currentConversationId: () => getHistoryState().conversationId,
		regenerate,
		// A saved chat's history is the visible thread, read from the tree.
		history: () =>
			saved ? [...greeting(), ...thread().map((m): ChatMessage => ({ role: m.role, content: m.content }))] : history,
		isProcessing: () => busy,
		setMode: (next) => {
			mode = next;
		},
		setModel: (next, label) => {
			model = next;
			modelLabel = label;
		},
		setCompare: (models) => {
			compare = models && models.length >= 2 ? models.slice(0, MAX_COMPARE_LANES) : null;
		},
		compareModels: () => compare,
		setArtifactKind: (kind) => {
			artifactKind = kind;
			announceKind();
		},
		artifactKind: () => artifactKind,
		setSearch: (on) => {
			searchNext = on;
			announceSearch();
		},
		searchArmed: () => searchNext,
		speaker,
	};
}
