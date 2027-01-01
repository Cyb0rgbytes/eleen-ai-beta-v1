/**
 * One creation, and the few helpers the stage, the filmstrip and the form
 * share.
 *
 * Prompts are the person's own text, but they come back from storage and the
 * server, so they only ever go in with textContent. A clip's or an image's
 * address is only ever the signed /api/media/file/ URL the server returned.
 */
export type CreationStatus = "running" | "succeeded" | "failed";
export type CreationKind = "image" | "video" | "audio";

export interface Creation {
	id: string;
	prompt: string;
	model: string;
	credits: number;
	createdAt: number;
	kind: CreationKind;
	status: CreationStatus;
	mediaUrl: string | null;
}

/**
 * Only our own signed media route can be a clip's or an image's source, in the exact shape
 * src/media/signed.ts makes: /api/media/file/<job id>?exp=<seconds>&sig=<hex>.
 * The whole string must match, so nothing else can ride along in it.
 */
const CLIP_URL = /^\/api\/media\/file\/([0-9A-Za-z-]{1,64})\?exp=(\d{1,12})&sig=([0-9a-f]{64})$/;

export function safeClipUrl(url: string | null): string | null {
	if (typeof url !== "string" || !CLIP_URL.test(url)) return null;
	return url;
}

/** When a signed address stops working, in milliseconds. */
export const expiry = (url: string): number => Number(CLIP_URL.exec(url)?.[2] ?? 0) * 1000;

/** Where a creation stands. One whose file can't be shown counts as failed. */
export function standing(item: Creation): { status: CreationStatus; url: string | null } {
	const url = safeClipUrl(item.mediaUrl);
	if (item.status === "running") return { status: "running", url: null };
	return item.status === "succeeded" && url ? { status: "succeeded", url } : { status: "failed", url: null };
}

export const prefersReducedMotion = (): boolean => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
	const node = document.createElement(tag);
	if (className) node.className = className;
	if (text !== undefined) node.textContent = text;
	return node;
}
