/**
 * The artifact preview panel (2026-12): one at a time, on the right of the
 * chat on a wide screen and over it on a narrow one. Preview or Code, Copy,
 * Download, Full screen and Close.
 *
 * The preview is an <iframe sandbox="allow-scripts allow-modals"> on
 * /artifact-frame (src/artifacts/frame.ts). Without allow-same-origin it
 * runs in an opaque origin: the artifact cannot reach this page, its
 * storage or its session token. The frame says it is ready; the panel
 * answers with the HTML, to that frame's window only. Every open makes a
 * new frame, as each one writes exactly once.
 */
import type { ParsedArtifact } from "../../../src/shared/artifacts";
import { draftMessage } from "../chat/ask";
import { t } from "../i18n";
import { tc } from "../i18n/code";
import { icon } from "../ui/icons";
import { showToast } from "../ui/toast";
import { KIND_ICON } from "./card";
import { KIND_LABEL } from "./kinds";

type View = "preview" | "code";

interface Panel {
	root: HTMLElement;
	show(artifact: ParsedArtifact, trigger?: HTMLElement): void;
}

let panel: Panel | null = null;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
	const node = document.createElement(tag);
	if (className) node.className = className;
	if (text !== undefined) node.textContent = text;
	return node;
}

function toolButton(label: string, glyph: Parameters<typeof icon>[0]): HTMLButtonElement {
	const button = el("button", "artifact-tool");
	button.type = "button";
	button.title = label;
	button.setAttribute("aria-label", label);
	button.append(icon(glyph));
	return button;
}

/** A file name from a title: letters, digits and dashes. */
export function fileName(title: string): string {
	const slug = title
		.normalize("NFKD")
		.replace(/[^\p{L}\p{N}]+/gu, "-")
		.replace(/^-+|-+$/g, "")
		.toLowerCase()
		.slice(0, 60);
	return `${slug || "artifact"}.html`;
}

function createPanel(): Panel {
	const root = el("aside", "artifact-panel");
	root.id = "artifact-panel";
	root.hidden = true;
	const heading = el("h2", "artifact-panel-title");
	heading.id = "artifact-panel-title";
	heading.tabIndex = -1;
	root.setAttribute("aria-labelledby", heading.id);

	const head = el("header", "artifact-panel-head");
	const glyph = el("span", "artifact-panel-icon");
	const titles = el("div", "artifact-panel-titles");
	const kind = el("span", "artifact-panel-kind");
	titles.append(heading, kind);

	const views = el("div", "artifact-views");
	views.setAttribute("role", "group");
	views.setAttribute("aria-label", t("artifactView"));
	const previewTab = el("button", "artifact-view", t("artifactPreview"));
	previewTab.type = "button";
	const codeTab = el("button", "artifact-view", t("artifactCode"));
	codeTab.type = "button";
	views.append(previewTab, codeTab);

	const copy = toolButton(t("artifactCopy"), "copy");
	const download = toolButton(t("artifactDownload"), "download-simple");
	const full = toolButton(t("artifactFullScreen"), "arrows-out");
	const close = toolButton(t("close"), "x");
	const tools = el("div", "artifact-tools");
	tools.append(views, copy, download, full, close);
	head.append(glyph, titles, tools);

	const stage = el("div", "artifact-stage");
	const code = el("pre", "artifact-code");
	const codeText = el("code");
	code.append(codeText);
	code.tabIndex = 0;
	const problem = el("div", "artifact-problem");
	problem.setAttribute("role", "status");
	root.append(head, problem, stage);
	document.body.append(root);

	let current: ParsedArtifact | null = null;
	let frame: HTMLIFrameElement | null = null;
	let view: View = "preview";
	let returnFocus: HTMLElement | null = null;

	window.addEventListener("message", (event) => {
		if (!frame || !current || event.source !== frame.contentWindow) return;
		const data = event.data as { type?: unknown } | null;
		if (data?.type === "eleen:artifact-error") {
			showProblem((event.data as { message?: unknown }).message, current.title);
			return;
		}
		if (data?.type !== "eleen:frame-ready") return;
		// The frame's origin is opaque, so "*" is the only target that reaches
		// it; the source check above makes sure it is our own frame.
		frame.contentWindow?.postMessage({ type: "eleen:artifact", html: current.html }, "*");
	});

	/** The first error a preview reports; its text comes from the artifact. */
	function showProblem(message: unknown, title: string) {
		if (problem.childElementCount) return;
		const error = String(message).replace(/^Uncaught /, "").slice(0, 300);
		const text = tc("previewError", { error });
		const fix = el("button", "artifact-view", tc("askFix"));
		fix.type = "button";
		fix.addEventListener("click", () => {
			hide();
			draftMessage(tc("fixPreview", { title, error }));
		});
		problem.append(el("span", undefined, text), fix);
	}

	function drawView() {
		problem.replaceChildren();
		previewTab.setAttribute("aria-pressed", String(view === "preview"));
		codeTab.setAttribute("aria-pressed", String(view === "code"));
		if (!current) return;
		if (view === "code") {
			frame = null;
			codeText.textContent = current.html;
			stage.replaceChildren(code);
			return;
		}
		const next = el("iframe", "artifact-frame");
		next.setAttribute("sandbox", "allow-scripts allow-modals");
		next.referrerPolicy = "no-referrer";
		next.title = current.title;
		next.src = "/artifact-frame";
		frame = next;
		stage.replaceChildren(next);
	}

	function hide() {
		if (root.hidden) return;
		root.hidden = true;
		delete document.documentElement.dataset.artifact;
		stage.replaceChildren();
		frame = null;
		current = null;
		if (document.fullscreenElement === stage) void document.exitFullscreen().catch(() => {});
		returnFocus?.focus();
		returnFocus = null;
	}

	previewTab.addEventListener("click", () => {
		view = "preview";
		drawView();
	});
	codeTab.addEventListener("click", () => {
		view = "code";
		drawView();
	});
	copy.addEventListener("click", () => {
		if (!current) return;
		navigator.clipboard.writeText(current.html).then(
			() => showToast(t("artifactCopied"), "success"),
			() => showToast(t("artifactCopyFailed"), "error"),
		);
	});
	download.addEventListener("click", () => {
		if (!current) return;
		const url = URL.createObjectURL(new Blob([current.html], { type: "text/html" }));
		const link = el("a");
		link.href = url;
		link.download = fileName(current.title);
		document.body.append(link);
		link.click();
		link.remove();
		setTimeout(() => URL.revokeObjectURL(url), 1000);
	});
	full.addEventListener("click", () => {
		if (!stage.requestFullscreen) return;
		void stage.requestFullscreen().catch(() => {});
	});
	close.addEventListener("click", hide);
	root.addEventListener("keydown", (event) => {
		if (event.key === "Escape" && !document.fullscreenElement) {
			event.stopPropagation();
			hide();
		}
	});

	return {
		root,
		show(artifact, trigger) {
			current = artifact;
			returnFocus = trigger ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
			glyph.replaceChildren(icon(KIND_ICON[artifact.kind]));
			heading.textContent = artifact.title;
			kind.textContent = t(KIND_LABEL[artifact.kind]);
			view = "preview";
			root.hidden = false;
			document.documentElement.dataset.artifact = "open";
			drawView();
			heading.focus({ preventScroll: true });
		},
	};
}

export function showArtifact(artifact: ParsedArtifact, trigger?: HTMLElement): void {
	panel ??= createPanel();
	panel.show(artifact, trigger);
}

/** Close the panel if it is open (a new chat, a different view). */
export function hideArtifact(): void {
	panel?.root.querySelector<HTMLButtonElement>(".artifact-tool:last-child")?.click();
}
