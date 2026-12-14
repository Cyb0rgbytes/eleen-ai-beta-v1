/**
 * The card an artifact becomes in a reply (2026-12): its kind's glyph, its
 * title, and Open, which shows it in the preview panel. The panel is its own
 * module, fetched the first time one is opened.
 *
 * Titles are model output and go in with textContent; the HTML is handed to
 * the sandboxed frame only (web/src/artifacts/preview.ts).
 */
import type { ArtifactKind, ParsedArtifact } from "../../../src/shared/artifacts";
import { t, type MessageKey } from "../i18n";
import { icon } from "../ui/icons";
import type { IconName } from "../ui/icons.data";

export const KIND_ICON: Record<ArtifactKind, IconName> = {
	doc: "file-text",
	slides: "presentation",
	sheet: "table",
	data: "chart-bar",
	design: "palette",
	website: "globe",
	app: "app-window",
	whiteboard: "chalkboard-simple",
};

export const KIND_LABEL: Record<ArtifactKind, MessageKey> = {
	doc: "artifactDoc",
	slides: "artifactSlides",
	sheet: "artifactSheet",
	data: "artifactData",
	design: "artifactDesign",
	website: "artifactWebsite",
	app: "artifactApp",
	whiteboard: "artifactWhiteboard",
};

/** Show an artifact in the preview panel, loading the panel on first use. */
export function openArtifact(artifact: ParsedArtifact, trigger?: HTMLElement): void {
	void import("./preview")
		.then(({ showArtifact }) => showArtifact(artifact, trigger))
		.catch((error: unknown) => console.error("Artifact preview failed to load:", error));
}

function card(artifact: ParsedArtifact, stopped: boolean): HTMLElement {
	const button = document.createElement("button");
	button.type = "button";
	button.className = `artifact-card is-${artifact.kind}`;
	const glyph = document.createElement("span");
	glyph.className = "artifact-card-icon";
	glyph.append(icon(KIND_ICON[artifact.kind]));
	const text = document.createElement("span");
	text.className = "artifact-card-text";
	const title = document.createElement("span");
	title.className = "artifact-card-title";
	title.textContent = artifact.title;
	const meta = document.createElement("span");
	meta.className = "artifact-card-meta";
	const kind = t(KIND_LABEL[artifact.kind]);
	if (artifact.complete) {
		meta.textContent = `${kind} · ${t("artifactOpen")}`;
		button.addEventListener("click", () => openArtifact(artifact, button));
	} else {
		button.disabled = true;
		button.classList.add(stopped ? "is-stopped" : "is-building");
		meta.textContent = `${kind} · ${t(stopped ? "artifactUnfinished" : "artifactBuilding")}`;
		if (!stopped) button.setAttribute("aria-busy", "true");
	}
	text.append(title, meta);
	button.append(glyph, text);
	if (artifact.complete) button.append(icon("arrows-out"));
	return button;
}

/** The cards for a reply's artifacts. `stopped`: the reply ended, so an unfinished one never will. */
export function artifactCards(artifacts: readonly ParsedArtifact[], { stopped = false } = {}): HTMLElement {
	const wrap = document.createElement("div");
	wrap.className = "artifact-cards";
	wrap.append(...artifacts.map((artifact) => card(artifact, stopped)));
	return wrap;
}
