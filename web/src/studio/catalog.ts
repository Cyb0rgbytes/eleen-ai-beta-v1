/**
 * What the Studio panel offers, apart from the models and prices, which only
 * ever come from the server (/api/media/studio).
 *
 * Camera moves are words added to the end of the prompt, so the Worker and
 * fal see an ordinary prompt and nothing new can be requested through them.
 * Those words are English on purpose: they are for the model, not the reader.
 */
import type { IconName } from "../ui/icons";
import type { StudioKey } from "../i18n/studio";

export type StudioKind = "image" | "video" | "audio";

export interface KindInfo {
	id: StudioKind;
	icon: IconName;
	label: StudioKey;
	lead: StudioKey;
}

export const KINDS: readonly KindInfo[] = [
	{ id: "image", icon: "image", label: "studioKindImage", lead: "studioKindImageLead" },
	{ id: "video", icon: "video-camera", label: "studioKindVideo", lead: "studioKindVideoLead" },
	{ id: "audio", icon: "music-notes", label: "studioKindAudio", lead: "studioKindAudioLead" },
];

/**
 * A line on what a model is for, where its price badge doesn't say it. A
 * model the server adds later simply shows its badge's line, or none.
 */
export const MODEL_LEADS: Partial<Record<string, StudioKey>> = {
	"kling-4": "studioLeadKling",
	"seedance-2-fast": "studioLeadSeedance",
	"aura-voice": "studioLeadAura",
	"eleven-voiceover": "studioLeadVoiceover",
	"eleven-sound": "studioLeadSound",
	"eleven-music": "studioLeadMusic",
};

export interface CameraMove {
	id: string;
	label: StudioKey;
	/** Appended to the prompt. Empty for Static, which leaves it as written. */
	direction: string;
}

export const CAMERA_MOVES: readonly CameraMove[] = [
	{ id: "static", label: "studioCamStatic", direction: "" },
	{ id: "dolly", label: "studioCamDolly", direction: "Camera: slow dolly in." },
	{ id: "orbit", label: "studioCamOrbit", direction: "Camera: smooth orbit around the subject." },
	{ id: "crane", label: "studioCamCrane", direction: "Camera: crane shot rising upward." },
	{ id: "handheld", label: "studioCamHandheld", direction: "Camera: handheld, subtle natural shake." },
	{ id: "fpv", label: "studioCamFpv", direction: "Camera: fast FPV drone fly-through." },
];

export const IDEAS: readonly { label: StudioKey; text: StudioKey }[] = [
	{ label: "studioIdeaCity", text: "studioIdeaCityText" },
	{ label: "studioIdeaNature", text: "studioIdeaNatureText" },
	{ label: "studioIdeaProduct", text: "studioIdeaProductText" },
];

/** The server's prompt limit (validatePrompt). The camera words count too. */
export const PROMPT_MAX = 2000;

/** The prompt as sent: the person's words, then the camera direction. */
export function withCamera(prompt: string, moveId: string): string {
	const text = prompt.trim();
	const move = CAMERA_MOVES.find((m) => m.id === moveId);
	if (!move?.direction || !text) return text;
	return `${text}${/[.!?]$/.test(text) ? "" : "."} ${move.direction}`;
}

/** The other way round: a prompt that was sent, as the person's words and a move. */
export function splitCamera(sent: string): { prompt: string; move: string | null } {
	const move = CAMERA_MOVES.find((m) => m.direction && sent.endsWith(` ${m.direction}`));
	return move ? { prompt: sent.slice(0, -move.direction.length - 1), move: move.id } : { prompt: sent, move: null };
}

/** The longest prompt the person can type and still leave room for any camera words. */
export function promptLimit(): number {
	return PROMPT_MAX - Math.max(...CAMERA_MOVES.map((m) => m.direction.length + 2));
}

/** A badge for the model cards: free, the cheapest is Fast, the dearest Best. */
export function modelBadge(credits: number, all: readonly { credits: number }[]): "free" | "fast" | "best" | null {
	if (credits === 0) return "free";
	const prices = all.map((m) => m.credits).filter((c) => c > 0);
	if (prices.length < 2) return null;
	if (credits === Math.min(...prices)) return "fast";
	if (credits === Math.max(...prices)) return "best";
	return null;
}

/** m:ss, for the running card's timer. */
export function elapsed(ms: number): string {
	const seconds = Math.max(0, Math.floor(ms / 1000));
	return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
