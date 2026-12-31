/**
 * Studio's chat (src/media/studio-chat.ts): a chat turn sent with
 * `studio: true` tells the assistant Studio's models, for Studio's
 * allow-listed accounts only.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { TEST_USER_HEADER, chat, fakeAi } from "./helpers";
import { setTestAuthenticator } from "../../src/lib/auth";

beforeAll(() => setTestAuthenticator((request) => request.headers.get(TEST_USER_HEADER)));

const user = () => `studio-chat-${crypto.randomUUID()}`;

async function systemPrompt(userId: string, extra: Record<string, unknown>, envExtra: Record<string, unknown>) {
	const { ai, calls } = fakeAi();
	const result = await chat(userId, { messages: [{ role: "user", content: "A short clip of a fox" }], protocol: 2, ...extra }, ai, undefined, envExtra);
	expect(result.status).toBe(200);
	const messages = calls.filter((c) => c.input.stream).at(-1)!.input.messages!;
	return messages.find((m) => m.role === "system")!.content;
}

describe("Studio's chat", () => {
	it("tells an allow-listed account's assistant the models and how to propose one", async () => {
		const id = user();
		const prompt = await systemPrompt(id, { studio: true }, { STUDIO_USER_IDS: id });
		expect(prompt).toContain("STUDIO:");
		expect(prompt).toContain("```studio");
		expect(prompt).toContain("- kling-4: Kling 4, video, 210 credits; aspect: 16:9 | 9:16 | 1:1");
		expect(prompt).toContain("- flux-schnell: Flux Schnell, image, free");
		// ElevenLabs only once its key is set, and never the owner's cost.
		expect(prompt).not.toContain("eleven-voiceover");
		expect(prompt).not.toMatch(/costMicros|micros/);
	});

	it("lists ElevenLabs once its key is set", async () => {
		const id = user();
		const prompt = await systemPrompt(id, { studio: true }, { STUDIO_USER_IDS: id, ELEVENLABS_API_KEY: "k" });
		expect(prompt).toContain("- eleven-voiceover: ElevenLabs Voiceover, audio, 19 credits; voice: EXAVITQu4vr4xnSDxMaL (Sarah)");
	});

	it("adds nothing for an account that isn't on the list, or without the flag", async () => {
		const id = user();
		expect(await systemPrompt(id, { studio: true }, { STUDIO_USER_IDS: "someone-else" })).not.toContain("STUDIO:");
		expect(await systemPrompt(id, {}, { STUDIO_USER_IDS: id })).not.toContain("STUDIO:");
	});
});
