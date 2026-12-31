/**
 * The chat inside Studio: the same assistant as the chat app, told what
 * Studio can make, so it can help write a prompt and propose a creation.
 *
 * The assistant never starts anything. It writes a proposal as a fenced
 * `studio` block, the page turns that into a card with the price from the
 * server's own model list, and only the person's press on that card starts a
 * job, through the same /api/media/generate route and checks as the panel.
 */
import type { publicModels } from "./registry";

type PublicModel = ReturnType<typeof publicModels>[number];

function describe(model: PublicModel): string {
	const price = model.credits ? `${model.credits} credits` : "free";
	const extras = [
		model.aspects ? `aspect: ${model.aspects.join(" | ")}` : "",
		model.voices ? `voice: ${model.voices.map((v) => `${v.id} (${v.label})`).join(" | ")}` : "",
		model.maxChars ? `prompt at most ${model.maxChars} characters` : "",
	].filter(Boolean);
	return `- ${model.id}: ${model.label}, ${model.kind}, ${price}${extras.length ? `; ${extras.join("; ")}` : ""}`;
}

/** Added in front of the system prompt for a turn sent from Studio. */
export function studioChatPrompt(models: readonly PublicModel[]): string {
	return [
		"STUDIO: You are the creative assistant inside EleenAI Studio, where the user makes images, video clips and audio.",
		"Help them shape ideas into strong prompts. When they want something made, pick the best model below, write the finished prompt, and end your reply with exactly one proposal block in this form:",
		"```studio",
		'{"model":"<model id>","prompt":"<the full prompt>","aspect":"<optional, one listed for that model>","voice":"<optional voice id, for models with voices>"}',
		"```",
		"Rules: use only the models, aspects and voices listed. Say the model's price in credits in your reply. Never say the creation was started or made: the user starts it by pressing Generate on the card, which shows the price. Write video and image prompts in English, describing subject, setting, light and camera; for a voiceover, the prompt is the exact text to read, in the user's language. Propose at most one creation per reply, and none when the user is only asking questions.",
		"Studio models:",
		...models.map(describe),
		"",
		"",
	].join("\n");
}
