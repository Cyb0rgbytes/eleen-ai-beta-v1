/**
 * Code blocks in a reply: a frame with the language, the file name and a
 * Copy button from the first line on, so nothing moves when the reply ends.
 *
 * The body is rebuilt on every frame of a stream. A block that has closed
 * will not change again, so its finished element is kept and put back
 * instead of being made anew. What a reader can do with a block beyond
 * copying it (code-tools.ts: colours, line numbers, download, wrap, show
 * all) loads on first use, apart from the page.
 */
import { t } from "../i18n";
import { icon } from "../ui/icons";

/** Longer blocks show this much until the reader asks for the rest. */
export const LONG_BLOCK_LINES = 30;

type Tools = typeof import("./code-tools");
let tools: Tools | null = null;
let loading: Promise<Tools> | null = null;

function loadTools(): Promise<Tools> {
	loading ??= import("./code-tools").then(
		(module) => (tools = module),
		(error: unknown) => {
			loading = null;
			throw error;
		},
	);
	return loading;
}

function span(className: string, text: string): HTMLElement {
	const node = document.createElement("span");
	node.className = className;
	node.textContent = text;
	return node;
}

function frame(code: HTMLElement | null): HTMLElement {
	const block = document.createElement("div");
	block.className = "code-block";
	const head = document.createElement("div");
	head.className = "code-head";
	const lang = code?.dataset.lang ?? "";
	head.append(span("code-lang", tools?.languageName(lang) || lang || t("code")));
	if (code?.dataset.file) head.append(span("code-file", code.dataset.file));
	const copy = document.createElement("button");
	copy.type = "button";
	copy.className = "message-action code-copy";
	copy.dataset.action = "copy-code";
	copy.title = t("copyCode");
	copy.append(icon("copy"), span("sr-only", t("copyCode")));
	head.append(copy);
	block.append(head);
	return block;
}

/** Frames the code blocks of one reply, each time its body is painted. */
export function createCodeFrames(): (body: HTMLElement, streaming: boolean) => void {
	const kept = new Map<string, HTMLElement>();

	return (body, streaming) => {
		const blocks = [...body.querySelectorAll<HTMLPreElement>("pre")];
		blocks.forEach((pre, index) => {
			const code = pre.querySelector("code");
			const source = code?.textContent ?? "";
			const writing = streaming && index === blocks.length - 1 && (body.textContent ?? "").trimEnd().endsWith(source.trimEnd());
			const key = [index, code?.dataset.lang, code?.dataset.file, source].join("\n");
			const finished = kept.get(key);
			if (finished && !writing) {
				pre.replaceWith(finished);
				return;
			}

			const block = frame(code);
			const long = source.split("\n").length > LONG_BLOCK_LINES;
			block.classList.toggle("is-collapsed", long);
			pre.replaceWith(block);
			block.append(pre);
			if (writing) {
				// A long block being written shows its newest lines.
				if (long) pre.scrollTop = pre.scrollHeight;
				void loadTools().catch(() => {});
				return;
			}
			// Drops the fade-in spans of text that had just arrived.
			if (code) code.textContent = source;
			kept.set(key, block);
			if (tools) tools.finishBlock(block);
			else {
				loadTools().then(
					(module) => module.finishBlock(block),
					// Plain code is still readable, as long as all of it shows.
					() => block.classList.remove("is-collapsed"),
				);
			}
		});
	};
}

/** The text a code block's Copy button copies. */
export function codeText(button: Element): string {
	return button.closest(".code-block")?.querySelector("pre code")?.textContent ?? "";
}
