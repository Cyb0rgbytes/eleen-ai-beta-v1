/**
 * Draws a shared chat (web/share.html). Everything in it was written by a
 * stranger or a model, so it goes in through textContent and the same
 * markdown renderer the chat uses (chat/markdown.ts): no HTML is ever parsed.
 *
 * A document or an app the model made is shown as its source, never run: this
 * page is on the main domain and open to anyone, so a page made to look like
 * a sign-in must not appear on it.
 */
import type { SharedChat, SharedMessage } from "../../../src/shared/share";
import { splitArtifacts, type ParsedArtifact } from "../../../src/shared/artifacts";
import { KIND_LABEL } from "../artifacts/kinds";
import { renderMarkdown } from "../chat/markdown";
import { extractMarkers } from "../chat/markers";
import { currentLang, t } from "../i18n";
import { ts, type ShareKey } from "../i18n/share";

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
	const node = document.createElement(tag);
	if (className) node.className = className;
	if (text !== undefined) node.textContent = text;
	return node;
}

/** Give a <pre> its language and a Copy button. */
function frameCode(pre: HTMLPreElement): void {
	const code = pre.querySelector("code");
	const frame = el("div", "code-block");
	const head = el("div", "code-head");
	head.append(el("span", "code-lang", code?.dataset.file ?? code?.dataset.lang ?? t("code")));
	const copy = el("button", "code-copy", ts("copyCode"));
	copy.type = "button";
	copy.addEventListener("click", () => {
		navigator.clipboard.writeText(code?.textContent ?? "").then(
			() => {
				copy.textContent = ts("codeCopied");
				setTimeout(() => (copy.textContent = ts("copyCode")), 2000);
			},
			() => (copy.textContent = t("copyFailed")),
		);
	});
	head.append(copy);
	pre.replaceWith(frame);
	// A wide block scrolls on its own, so the keyboard has to reach it.
	pre.tabIndex = 0;
	frame.append(head, pre);
}

function source(artifact: ParsedArtifact): HTMLElement {
	const card = el("details", "shared-made");
	const summary = el("summary");
	const name = el("span", "shared-made-name", ts("made", { kind: t(KIND_LABEL[artifact.kind]), name: artifact.title }));
	name.dir = "auto";
	summary.append(name, el("span", "shared-made-hint", ts("source")));
	const pre = el("pre");
	pre.dir = "ltr";
	const code = el("code", undefined, artifact.html);
	code.dataset.lang = "html";
	pre.append(code);
	card.append(summary, pre);
	return card;
}

function turn(message: SharedMessage): HTMLElement {
	const user = message.role === "user";
	const article = el("article", `shared-turn is-${message.role}`);
	article.append(el("h2", user ? "sr-only" : "shared-who", ts(user ? "person" : "assistant")));
	const body = el("div", "shared-body");
	body.dir = "auto";
	if (user) {
		body.classList.add("is-plain");
		body.textContent = message.content;
	} else {
		const { text, artifacts } = splitArtifacts(extractMarkers(message.content).text);
		body.append(renderMarkdown(text), ...artifacts.map(source));
		for (const pre of body.querySelectorAll("pre")) frameCode(pre);
	}
	article.append(body);
	if (message.attachments) {
		article.append(el("p", "shared-files", message.attachments === 1 ? ts("oneFile") : ts("files", { count: message.attachments })));
	}
	return article;
}

export function drawChat(main: HTMLElement, chat: SharedChat): void {
	const title = el("h1", undefined, chat.title || ts("untitled"));
	title.dir = "auto";
	const date = new Intl.DateTimeFormat(currentLang() === "ar" ? "ar" : "en", { dateStyle: "long" }).format(chat.sharedAt);
	const head = el("div", "shared-head");
	head.append(title, el("p", "shared-date", ts("sharedOn", { date })));

	const end = el("section", "shared-end");
	const start = el("a", "share-start", ts("start"));
	start.href = "https://app.eleenai.xyz/";
	end.append(el("h2", undefined, ts("end")), start);

	main.replaceChildren(head, ...chat.messages.map(turn), end);
	main.removeAttribute("aria-busy");
}

/** Nothing to show: a dead link, or a failure worth another try. */
export function drawProblem(main: HTMLElement, title: ShareKey, detail: ShareKey, retry?: () => void): void {
	const box = el("div", "shared-head");
	box.setAttribute("role", "alert");
	box.append(el("h1", undefined, ts(title)), el("p", undefined, ts(detail)));
	if (retry) {
		const button = el("button", "share-start", ts("retry"));
		button.type = "button";
		button.addEventListener("click", retry);
		box.append(button);
	}
	main.replaceChildren(box);
	main.removeAttribute("aria-busy");
}
