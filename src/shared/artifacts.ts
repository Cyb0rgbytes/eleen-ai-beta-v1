/**
 * Artifacts (2026-12): a document, deck, sheet, dashboard, design, website,
 * app or whiteboard the model writes as one self-contained HTML file inside
 * its reply:
 *
 *   <artifact kind="slides" title="Q3 review">
 *   <!DOCTYPE html>…
 *   </artifact>
 *
 * The browser shows each as a card and previews it in a sandboxed frame
 * (/artifact-frame, src/artifacts/frame.ts) that has no access to the page,
 * its storage or the network. The server indexes them for the Library.
 *
 *   GET /api/v1/artifacts   200 { artifacts: ArtifactSummary[] }   signed in
 *
 * A chat request may name a kind (`artifact` in the body) to ask for one.
 */

export const ARTIFACT_KINDS = ["doc", "slides", "sheet", "data", "design", "website", "app", "whiteboard"] as const;
export type ArtifactKind = (typeof ARTIFACT_KINDS)[number];

export const MAX_ARTIFACT_TITLE_CHARS = 120;

export function isArtifactKind(value: unknown): value is ArtifactKind {
	return typeof value === "string" && (ARTIFACT_KINDS as readonly string[]).includes(value);
}

export interface ArtifactSummary {
	id: string;
	kind: ArtifactKind;
	title: string;
	conversationId: string;
	messageId: string;
	position: number;
	createdAt: number;
}

export interface ParsedArtifact {
	kind: ArtifactKind;
	title: string;
	/** The HTML body, without any code fence the model wrapped it in. */
	html: string;
	/** False while the closing tag has not arrived. */
	complete: boolean;
}

export interface SplitReply {
	/** The reply with each artifact cut out. */
	text: string;
	artifacts: ParsedArtifact[];
}

const OPEN = /<artifact\b([^>]*)>/i;
const CLOSE = /<\/artifact\s*>/i;

function attribute(attributes: string, name: string): string {
	const match = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i").exec(attributes);
	return (match?.[1] ?? match?.[2] ?? "").trim();
}

/** Drop a ```html … ``` fence wrapped around the whole body. */
function unfence(body: string): string {
	const trimmed = body.trim();
	const fenced = /^```[\w-]*\s*\n([\s\S]*?)\n?```\s*$/.exec(trimmed);
	if (fenced) return fenced[1]!.trim();
	// Still streaming: an opening fence with no close yet.
	return trimmed.replace(/^```[\w-]*\s*\n/, "");
}

/**
 * Cut every artifact out of a reply. An artifact whose closing tag has not
 * arrived yet runs to the end and is marked incomplete. While streaming, a
 * trailing "<art…" that may become an opening tag is held back from the text.
 */
export function splitArtifacts(reply: string, { streaming = false } = {}): SplitReply {
	const artifacts: ParsedArtifact[] = [];
	let text = "";
	let rest = reply;
	for (;;) {
		const open = OPEN.exec(rest);
		if (!open) break;
		text += rest.slice(0, open.index);
		const attributes = open[1] ?? "";
		const after = rest.slice(open.index + open[0].length);
		const close = CLOSE.exec(after);
		const body = close ? after.slice(0, close.index) : after;
		const kind = attribute(attributes, "kind").toLowerCase();
		const title = attribute(attributes, "title").slice(0, MAX_ARTIFACT_TITLE_CHARS);
		artifacts.push({
			kind: isArtifactKind(kind) ? kind : "doc",
			title: title || "Untitled",
			html: unfence(body),
			complete: Boolean(close),
		});
		if (!close) {
			rest = "";
			break;
		}
		// Keep a paragraph break where the artifact was.
		text += "\n\n";
		rest = after.slice(close.index + close[0].length);
	}
	text += rest;
	// While streaming, a partial opening tag at the very end ("<arti") is not text yet.
	if (streaming) text = text.replace(/<(?:a(?:r(?:t(?:i(?:f(?:a(?:c(?:t[^>]*)?)?)?)?)?)?)?)?$/i, "");
	return { text, artifacts };
}

/** The kind a conversation is already making, from its latest artifact. */
export function kindInThread(replies: readonly string[]): ArtifactKind | null {
	for (let i = replies.length - 1; i >= 0; i--) {
		const match = /<artifact\b[^>]*\bkind\s*=\s*["']?([a-z]+)/i.exec(replies[i] ?? "");
		if (match && isArtifactKind(match[1]!.toLowerCase())) return match[1]!.toLowerCase() as ArtifactKind;
	}
	return null;
}
