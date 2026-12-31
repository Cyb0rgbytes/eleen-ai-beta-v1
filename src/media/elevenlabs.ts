/**
 * ElevenLabs' audio API (https://elevenlabs.io/docs/api-reference), for
 * Studio's paid voiceovers, sound effects and music.
 *
 * Server side only: ELEVENLABS_API_KEY is the owner's key, and every call
 * spends the owner's money. Each call returns the audio itself, so there is no
 * job to poll, and a call whose outcome is unclear is never retried.
 */
import { Env } from "../types";
import type { MediaModel } from "./registry";

const API = "https://api.elevenlabs.io/v1";
const FORMAT = "mp3_44100_128";

export class ElevenLabsError extends Error {
	constructor(
		message: string,
		/** The HTTP status, or null when no answer came back. */
		readonly status: number | null,
	) {
		super(message);
	}
}

/** The request for one model. Only the registry's options and the prompt reach ElevenLabs. */
function requestFor(model: MediaModel, prompt: string, voice: string | undefined): { url: string; body: Record<string, unknown> } {
	switch (model.endpoint) {
		case "text-to-speech":
			if (!voice) throw new ElevenLabsError("A voice is required", null);
			return { url: `${API}/text-to-speech/${encodeURIComponent(voice)}?output_format=${FORMAT}`, body: { text: prompt, ...model.input } };
		case "sound-generation":
			return { url: `${API}/sound-generation?output_format=${FORMAT}`, body: { text: prompt, ...model.input } };
		case "music":
			return { url: `${API}/music?output_format=${FORMAT}`, body: { prompt, ...model.input } };
		default:
			throw new ElevenLabsError(`Unknown ElevenLabs endpoint ${model.endpoint}`, null);
	}
}

/** Make the audio and return its MP3 bytes. */
export async function elevenLabsAudio(env: Env, model: MediaModel, prompt: string, voice?: string): Promise<ArrayBuffer> {
	if (!env.ELEVENLABS_API_KEY) throw new ElevenLabsError("ELEVENLABS_API_KEY is not set", null);
	const { url, body } = requestFor(model, prompt, voice);
	const response = await fetch(url, {
		method: "POST",
		headers: { "xi-api-key": env.ELEVENLABS_API_KEY, "content-type": "application/json", accept: "audio/mpeg" },
		body: JSON.stringify(body),
	});
	// The body may echo the prompt, so only the status is reported.
	if (!response.ok) throw new ElevenLabsError(`ElevenLabs answered ${response.status}`, response.status);
	return response.arrayBuffer();
}
