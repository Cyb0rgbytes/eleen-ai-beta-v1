/**
 * What a finished code block offers beyond Copy: its language's proper name,
 * syntax colours, line numbers, Run, Download, Wrap, and Show all on a long one.
 * Loaded with Prism on the first reply that has code (code.ts).
 *
 * The line numbers are generated content (an attribute shown by the
 * stylesheet), so selecting or copying the code never takes them along.
 */
import { tc } from "../i18n/code";
import { icon, type IconName } from "../ui/icons";
import { highlight } from "./highlight";

/** Shorter blocks are commands and one-liners; numbers would be noise. */
const NUMBERED_FROM = 4;

/** Tag: [name, file extension]. */
const LANGUAGES: Record<string, readonly [string, string]> = {
	javascript: ["JavaScript", "js"],
	jsx: ["JSX", "jsx"],
	typescript: ["TypeScript", "ts"],
	tsx: ["TSX", "tsx"],
	python: ["Python", "py"],
	bash: ["Shell", "sh"],
	powershell: ["PowerShell", "ps1"],
	markup: ["HTML", "html"],
	xml: ["XML", "xml"],
	svg: ["SVG", "svg"],
	css: ["CSS", "css"],
	json: ["JSON", "json"],
	yaml: ["YAML", "yml"],
	toml: ["TOML", "toml"],
	sql: ["SQL", "sql"],
	c: ["C", "c"],
	cpp: ["C++", "cpp"],
	csharp: ["C#", "cs"],
	java: ["Java", "java"],
	kotlin: ["Kotlin", "kt"],
	swift: ["Swift", "swift"],
	go: ["Go", "go"],
	rust: ["Rust", "rs"],
	php: ["PHP", "php"],
	ruby: ["Ruby", "rb"],
	docker: ["Dockerfile", "dockerfile"],
	diff: ["Diff", "diff"],
	markdown: ["Markdown", "md"],
	text: ["Text", "txt"],
};
const TAGS: Record<string, string> = {
	js: "javascript", mjs: "javascript", cjs: "javascript", node: "javascript", ts: "typescript", py: "python", python3: "python",
	sh: "bash", shell: "bash", zsh: "bash", console: "bash", ps1: "powershell", pwsh: "powershell", html: "markup", yml: "yaml",
	"c++": "cpp", cs: "csharp", "c#": "csharp", kt: "kotlin", golang: "go", rs: "rust", rb: "ruby", dockerfile: "docker",
	patch: "diff", md: "markdown", txt: "text", plaintext: "text",
};

function language(tag: string): readonly [string, string] | undefined {
	const lower = tag.toLowerCase();
	const name = Object.hasOwn(TAGS, lower) ? TAGS[lower]! : lower;
	return Object.hasOwn(LANGUAGES, name) ? LANGUAGES[name] : undefined;
}

/** A language's proper name, or the tag as it was written. */
export function languageName(tag: string): string {
	return language(tag)?.[0] ?? tag;
}

/** The last part of the block's file name, or code.<extension>. */
export function downloadName(code: HTMLElement): string {
	const name = (code.dataset.file ?? "").split("/").pop();
	return name || `code.${language(code.dataset.lang ?? "")?.[1] ?? "txt"}`;
}

function tool(name: IconName, label: string, onClick: (button: HTMLButtonElement) => void): HTMLButtonElement {
	const button = document.createElement("button");
	button.type = "button";
	button.className = "message-action code-tool";
	button.title = label;
	const sr = document.createElement("span");
	sr.className = "sr-only";
	sr.textContent = label;
	button.append(icon(name), sr);
	button.addEventListener("click", () => onClick(button));
	return button;
}

function download(code: HTMLElement): void {
	const url = URL.createObjectURL(new Blob([code.textContent ?? ""], { type: "text/plain" }));
	const link = document.createElement("a");
	link.href = url;
	link.download = downloadName(code);
	link.click();
	setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

/** What run.ts can compile. */
const RUNNABLE = new Set(["js", "jsx", "ts", "tsx"]);

function runButton(block: HTMLElement, extension: string): HTMLButtonElement {
	const button = document.createElement("button");
	button.type = "button";
	button.className = "message-action code-tool code-run-button";
	button.title = tc("runTitle");
	const label = document.createElement("span");
	const draw = (busy: boolean) => {
		label.textContent = tc(busy ? "stop" : "run");
		button.replaceChildren(icon(busy ? "stop" : "play"), label);
	};
	draw(false);
	button.addEventListener("click", () => {
		void import("./run")
			.then(({ toggleRun }) => toggleRun(block, extension, draw))
			.catch((error: unknown) => console.error("The code runner failed to load:", error));
	});
	return button;
}

export function finishBlock(block: HTMLElement): void {
	const pre = block.querySelector("pre");
	const code = pre?.querySelector<HTMLElement>("code");
	if (!pre || !code || block.dataset.ready !== undefined) return;
	block.dataset.ready = "";

	const lang = block.querySelector(".code-lang");
	if (lang && code.dataset.lang) lang.textContent = languageName(code.dataset.lang);
	if (code.dataset.lang) highlight(code);

	const lines = (code.textContent ?? "").replace(/\n$/, "").split("\n").length;
	if (lines >= NUMBERED_FROM) {
		const gutter = document.createElement("span");
		gutter.className = "code-gutter";
		gutter.setAttribute("aria-hidden", "true");
		gutter.dataset.lines = Array.from({ length: lines }, (_, i) => i + 1).join("\n");
		pre.prepend(gutter);
	}

	const wrap = tool("arrow-elbow-down-left", tc("wrap"), (button) => {
		const on = block.classList.toggle("is-wrapped");
		button.setAttribute("aria-pressed", String(on));
	});
	wrap.setAttribute("aria-pressed", "false");
	block.querySelector(".code-copy")?.before(wrap, tool("download-simple", tc("download"), () => download(code)));

	const extension = language(code.dataset.lang ?? "")?.[1] ?? "";
	if (RUNNABLE.has(extension)) wrap.before(runButton(block, extension));

	if (block.classList.contains("is-collapsed")) {
		const more = document.createElement("button");
		more.type = "button";
		more.className = "code-more";
		const show = (all: boolean) => {
			block.classList.toggle("is-collapsed", !all);
			more.setAttribute("aria-expanded", String(all));
			more.textContent = all ? tc("showLess") : tc("showAll", { count: lines });
		};
		show(false);
		more.addEventListener("click", () => {
			const all = block.classList.contains("is-collapsed");
			show(all);
			// Folding a long block must not leave the reader far below it.
			if (!all) block.scrollIntoView({ block: "nearest" });
		});
		block.append(more);
	}
}
