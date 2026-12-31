/**
 * What Studio sells: the one list of paid models, read only by the Worker.
 *
 * A client names a model by `id`, and nothing else from the client reaches
 * fal except the prompt, so an unlisted model or option can't be requested.
 *
 * Prices are from each model's page at fal's standard rate, never a
 * promotional one. `costMicros` allows for 5.7 s, as fal can return about 0.7 s
 * more than asked for. Credits are that cost × 233, rounded up to a clean
 * figure, which keeps at least 40% margin at the cheapest credit price.
 *
 * Nothing here may reach src/shared/ or /api/v1/models: `costMicros` is the
 * owner's margin. publicModels() is the only view that leaves the Worker.
 */

export type MediaKind = "image" | "video" | "audio";

export interface MediaVoice {
	/** The provider's voice id, sent as is. */
	id: string;
	label: string;
}

export interface MediaModel {
	id: string;
	label: string;
	kind: MediaKind;
	/**
	 * Who runs it. `workers-ai` is the free Flux path the chat already uses:
	 * no credits, no spend reservation, only the route's rate limit.
	 */
	provider: "fal" | "workers-ai" | "elevenlabs";
	/** fal endpoint id, Workers AI model id, or ElevenLabs API path, copied exactly. */
	endpoint: string;
	/** Fixed provider inputs: each model has its own schema, so these are not shared. */
	input: Record<string, string | number | boolean>;
	credits: number;
	costMicros: number;
	/**
	 * Aspect ratios the person may pick, first is the default. Sent to the
	 * provider as `aspect_ratio`; anything not listed is refused.
	 */
	aspects?: readonly string[];
	/** Voices the person may pick, first is the default. Anything else is refused. */
	voices?: readonly MediaVoice[];
	/** A shorter prompt limit than the usual one, where the price assumes it. */
	maxChars?: number;
}

/** One 1K PNG. num_images and resolution are what the price assumes. */
const IMAGE_1K = { num_images: 1, resolution: "1K", output_format: "png", safety_tolerance: "2", limit_generations: true };
const IMAGE_ASPECTS = ["1:1", "16:9", "9:16", "4:3", "3:4"] as const;

/** Aura's voices: the same model the chat reads replies with. English only. */
const AURA_VOICES: readonly MediaVoice[] = [
	{ id: "asteria", label: "Asteria" },
	{ id: "luna", label: "Luna" },
	{ id: "athena", label: "Athena" },
	{ id: "orion", label: "Orion" },
	{ id: "arcas", label: "Arcas" },
	{ id: "helios", label: "Helios" },
];

/**
 * ElevenLabs' premade voices, which every account has. Multilingual v2 reads
 * Arabic with any of them.
 */
const ELEVEN_VOICES: readonly MediaVoice[] = [
	{ id: "EXAVITQu4vr4xnSDxMaL", label: "Sarah" },
	{ id: "JBFqnCBsd6RMkjVDRZzb", label: "George" },
	{ id: "Xb7hH8MSUJpSbSDYk0k2", label: "Alice" },
	{ id: "nPczCjzI2devNBz1zQrb", label: "Brian" },
	{ id: "cgSgspJ2msm6clMCkdW9", label: "Jessica" },
	{ id: "SAz9YHcvj6GT2YYXdXww", label: "River" },
];

const CLIP_768P = { duration: 5, resolution: "768P", aspect_ratio: "16:9", prompt_expansion_mode: "disabled" };

/** Shapes Kling 4 and Seedance 2 both offer. 16:9 first, as for H3. */
const CLIP_ASPECTS = ["16:9", "9:16", "1:1"] as const;

export const MEDIA_MODELS: readonly MediaModel[] = [
	{
		id: "h3-max-turbo",
		label: "H3 Max Turbo",
		kind: "video",
		provider: "fal",
		endpoint: "minimax/h3-max-turbo/text-to-video",
		input: CLIP_768P,
		credits: 55, // $0.04/s at 768P
		costMicros: 228_000,
	},
	{
		id: "h3-max",
		label: "H3 Max",
		kind: "video",
		provider: "fal",
		endpoint: "minimax/h3-max/text-to-video",
		input: CLIP_768P,
		credits: 110, // $0.08/s at 768P
		costMicros: 456_000,
	},
	{
		id: "kling-4",
		label: "Kling 4",
		kind: "video",
		provider: "fal",
		endpoint: "kling/v4/text-to-video",
		input: { duration: 5, resolution: "720p", hdr: false, aspect_ratio: "16:9" },
		credits: 210, // $0.157/s at 720p SDR
		costMicros: 895_000,
		aspects: CLIP_ASPECTS,
	},
	{
		id: "seedance-2-fast",
		label: "Seedance 2 Fast",
		kind: "video",
		provider: "fal",
		endpoint: "bytedance/seedance-2.0/fast/text-to-video",
		input: { duration: "5", resolution: "720p", aspect_ratio: "16:9", generate_audio: true },
		credits: 325, // $0.2419/s at 720p, with sound
		costMicros: 1_379_000,
		aspects: CLIP_ASPECTS,
	},
	{
		id: "flux-schnell",
		label: "Flux Schnell",
		kind: "image",
		provider: "workers-ai",
		endpoint: "@cf/black-forest-labs/flux-1-schnell",
		input: { steps: 4 },
		credits: 0, // free, as in the chat
		costMicros: 0,
	},
	{
		id: "nano-banana-2",
		label: "Nano Banana 2",
		kind: "image",
		provider: "fal",
		endpoint: "fal-ai/nano-banana-2",
		input: IMAGE_1K,
		credits: 19, // $0.08 per 1K image
		costMicros: 80_000,
		aspects: IMAGE_ASPECTS,
	},
	{
		id: "nano-banana-pro",
		label: "Nano Banana Pro",
		kind: "image",
		provider: "fal",
		endpoint: "fal-ai/nano-banana-pro",
		input: IMAGE_1K,
		credits: 35, // $0.15 per 1K image
		costMicros: 150_000,
		aspects: IMAGE_ASPECTS,
	},
	{
		id: "aura-voice",
		label: "Aura voice",
		kind: "audio",
		provider: "workers-ai",
		endpoint: "@cf/deepgram/aura-1",
		input: { encoding: "mp3" },
		credits: 0, // free, as in the chat
		costMicros: 0,
		voices: AURA_VOICES,
		maxChars: 1500,
	},
	{
		id: "eleven-voiceover",
		label: "ElevenLabs Voiceover",
		kind: "audio",
		provider: "elevenlabs",
		endpoint: "text-to-speech",
		input: { model_id: "eleven_multilingual_v2" },
		credits: 19, // $0.08 per 1,000 characters, and at most 1,000
		costMicros: 80_000,
		voices: ELEVEN_VOICES,
		maxChars: 1000,
	},
	{
		id: "eleven-sound",
		label: "ElevenLabs Sound effect",
		kind: "audio",
		provider: "elevenlabs",
		endpoint: "sound-generation",
		input: { duration_seconds: 10, prompt_influence: 0.3 },
		credits: 5, // $0.12 a minute, 10 s
		costMicros: 20_000,
		maxChars: 450,
	},
	{
		id: "eleven-music",
		label: "ElevenLabs Music",
		kind: "audio",
		provider: "elevenlabs",
		endpoint: "music",
		input: { music_length_ms: 30_000 },
		credits: 18, // $0.15 a minute, 30 s
		costMicros: 75_000,
		maxChars: 1000,
	},
];

export function mediaModel(id: unknown): MediaModel | null {
	return MEDIA_MODELS.find((model) => model.id === id) ?? null;
}

/** Whether a model can run now: ElevenLabs needs the owner's key. */
export function isAvailable(model: MediaModel, env: { ELEVENLABS_API_KEY?: string }): boolean {
	return model.provider !== "elevenlabs" || !!env.ELEVENLABS_API_KEY;
}

/** The picker's view of the models that can run now. */
export function publicModels(env: { ELEVENLABS_API_KEY?: string } = {}) {
	return MEDIA_MODELS.filter((model) => isAvailable(model, env)).map(({ id, label, credits, kind, aspects, voices, maxChars }) => ({
		id,
		label,
		credits,
		kind,
		...(aspects ? { aspects: [...aspects] } : {}),
		...(voices ? { voices: voices.map((v) => ({ ...v })) } : {}),
		...(maxChars ? { maxChars } : {}),
	}));
}
