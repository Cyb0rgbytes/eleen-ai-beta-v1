/**
 * The system prompt's addendum for a chat that makes an artifact (2026-12):
 * the format (src/shared/artifacts.ts), what the preview frame allows
 * (src/artifacts/frame.ts), and what each kind should be.
 */
import { outputCap, type ModelSpec } from "../ai/registry";
import type { ArtifactKind } from "../shared/artifacts";
import { CHART_BUILD } from "./frame";

/** Signed-in artifact turns may run this long; a full HTML file needs room. */
export const ARTIFACT_MAX_TOKENS = 4096;

/**
 * The output cap for an artifact turn: the model's own cap raised to
 * ARTIFACT_MAX_TOKENS for a signed-in caller. A ceiling (the MCP tool's)
 * still lowers it.
 */
export function artifactCap(spec: ModelSpec, userId: string, ceiling?: number): number {
	const own = userId === "guest" ? outputCap(spec, userId) : Math.max(outputCap(spec, userId), ARTIFACT_MAX_TOKENS);
	return ceiling === undefined ? own : Math.min(own, ceiling);
}

const KIND: Record<ArtifactKind, { name: string; brief: string }> = {
	doc: {
		name: "document",
		brief:
			"A well-structured document such as a memo, spec or report: a clear title, short headings, readable line length (about 70 characters), tables where they help, and print-friendly styles.",
	},
	slides: {
		name: "slide deck",
		brief:
			"A slide deck: each slide a full-viewport <section>, one shown at a time, moved with the arrow keys and on-screen previous/next buttons, with a slide counter. Large type, one idea per slide, a title slide first.",
	},
	sheet: {
		name: "spreadsheet",
		brief:
			"An interactive spreadsheet-style table such as a budget or tracker: editable cells (contenteditable), totals and other formulas recalculated in JavaScript as cells change, an Add row button, and number formatting.",
	},
	data: {
		name: "data dashboard",
		brief: `A dashboard of charts and key metrics. Draw charts with inline SVG, or load Chart.js with <script src="${CHART_BUILD}chart.umd.min.js"></script>. Use realistic sample data and label it as sample data unless the user gave real figures.`,
	},
	design: {
		name: "visual design",
		brief:
			"A visual design such as a mockup, poster or app screen, made with HTML, CSS and inline SVG. In this chat, build the design as an artifact rather than generating an image.",
	},
	website: {
		name: "website",
		brief:
			"A complete single-page website such as a landing page or portfolio: navigation, a hero, content sections and a footer, responsive from phone to desktop. Links between sections use #anchors.",
	},
	app: {
		name: "web app",
		brief:
			"A small interactive web app with working logic in JavaScript. Keep state in memory: localStorage and network requests are unavailable in the preview.",
	},
	whiteboard: {
		name: "whiteboard",
		brief:
			"A whiteboard: a canvas to draw on with the pointer, sticky notes that can be added, edited and dragged, a few colours, and a Clear button.",
	},
};

export function artifactLabel(kind: ArtifactKind): string {
	return KIND[kind].name;
}

/** Appended after the base prompt when the turn makes or edits an artifact. */
export function artifactPrompt(kind: ArtifactKind): string {
	const { name, brief } = KIND[kind];
	return `

ARTIFACT MODE:
The user is making a ${name} with you. Write it as ONE complete, self-contained HTML document inside an artifact tag, exactly like this:
<artifact kind="${kind}" title="A short, specific title">
<!DOCTYPE html>
<html>…</html>
</artifact>
Rules for the artifact:
- Before the tag, one or two sentences on what you made. After it, at most a short note on how to use or change it. Never put the HTML anywhere else, and never in a code block.
- Everything inline: CSS in <style>, JavaScript in <script>. It runs in a sandbox with no network: external stylesheets, fonts, images and requests will not load${kind === "data" ? " (the Chart.js build named below is the one exception)" : ""}. Use system fonts, CSS, inline SVG and emoji for visuals.
- Make it polished: modern system-ui typography, generous spacing, a coherent colour palette, responsive layout, and real, specific content rather than placeholder text.
- When the user asks for a change, reply with the whole updated artifact again, with the same title. Never send only the changed part.
- If the request is unclear, make a sensible first version anyway and suggest what could change.
What this ${name} should be: ${brief}`;
}
