/**
 * What this browser has started, newest first. The server's list of
 * creations comes first; this is what the grid shows when it can't be read.
 *
 * Only ids and what the person typed are kept. A clip's address is never
 * stored: it is signed and short-lived, so each visit asks the server for the
 * job again (/api/media/jobs/:id), and the server only answers its owner.
 */

export interface HistoryEntry {
	id: string;
	/** Missing on entries from before images: those are all clips. */
	kind?: "image" | "video" | "audio";
	prompt: string;
	model: string;
	credits: number;
	createdAt: number;
}

const KEY = "eleenai.studio.history";
/** The single running job, as the first Studio page stored it. */
const LEGACY_KEY = "eleenai.studio.job";
export const HISTORY_LIMIT = 24;

function isEntry(value: unknown): value is HistoryEntry {
	if (!value || typeof value !== "object") return false;
	const v = value as Record<string, unknown>;
	return (
		typeof v.id === "string" &&
		v.id.length > 0 &&
		v.id.length <= 64 &&
		typeof v.prompt === "string" &&
		typeof v.model === "string" &&
		typeof v.credits === "number" &&
		typeof v.createdAt === "number" &&
		(v.kind === undefined || v.kind === "image" || v.kind === "video" || v.kind === "audio")
	);
}

export function readHistory(): HistoryEntry[] {
	let entries: HistoryEntry[] = [];
	try {
		const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
		if (Array.isArray(parsed)) entries = parsed.filter(isEntry).slice(0, HISTORY_LIMIT);
		const legacy = localStorage.getItem(LEGACY_KEY);
		if (legacy) {
			localStorage.removeItem(LEGACY_KEY);
			if (!entries.some((e) => e.id === legacy)) {
				entries.unshift({ id: legacy, prompt: "", model: "", credits: 0, createdAt: Date.now() });
				writeHistory(entries);
			}
		}
	} catch {
		// Storage off or corrupt: start empty. Jobs themselves are unaffected.
	}
	return entries;
}

function writeHistory(entries: HistoryEntry[]): void {
	try {
		localStorage.setItem(KEY, JSON.stringify(entries.slice(0, HISTORY_LIMIT)));
	} catch {
		// Private mode or full: the grid forgets on reload, nothing else breaks.
	}
}

export function addToHistory(entry: HistoryEntry): HistoryEntry[] {
	const entries = [entry, ...readHistory().filter((e) => e.id !== entry.id)];
	writeHistory(entries);
	return entries.slice(0, HISTORY_LIMIT);
}

export function removeFromHistory(id: string): HistoryEntry[] {
	const entries = readHistory().filter((e) => e.id !== id);
	writeHistory(entries);
	return entries;
}
