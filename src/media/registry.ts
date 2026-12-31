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

export type MediaKind = "image" | "video";

export interface MediaModel {
	id: string;
	label: string;
	kind: MediaKind;
	/**
	 * Who runs it. `workers-ai` is the free Flux path the chat already uses:
	 * no credits, no spend reservation, only the route's rate limit.
	 */
	provider: "fal" | "workers-ai";
	/** fal endpoint id or Workers AI model id, copied exactly. */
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
}

/** One 1K PNG. num_images and resolution are what the price assumes. */
const IMAGE_1K = { num_images: 1, resolution: "1K", output_format: "png", safety_tolerance: "2", limit_generations: true };
const IMAGE_ASPECTS = ["1:1", "16:9", "9:16", "4:3", "3:4"] as const;

const CLIP_768P = { duration: 5, resolution: "768P", aspect_ratio: "16:9", prompt_expansion_mode: "disabled" };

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
];

export function mediaModel(id: unknown): MediaModel | null {
	return MEDIA_MODELS.find((model) => model.id === id) ?? null;
}

/** The picker's view of the list. */
export function publicModels() {
	return MEDIA_MODELS.map(({ id, label, credits, kind, aspects }) => ({ id, label, credits, kind, ...(aspects ? { aspects: [...aspects] } : {}) }));
}
