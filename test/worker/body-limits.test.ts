/** Bodies past the cap are refused while streaming, whether or not they declare a length. */
import { describe, expect, it } from "vitest";
import { env, exports } from "cloudflare:workers";
import { handleVideo } from "../../src/api/media";
import { handleImageGenerate } from "../../src/index";
import { MalformedJson, readJson, TooLarge } from "../../src/lib/body";
import { addCredits, balance, holdState } from "../../src/lib/credits";
import { MEDIA_MODELS } from "../../src/media/registry";
import type { Env } from "../../src/types";

const ORIGIN = "https://eleenai.xyz";

/** A chunked body: no Content-Length, so only counting the stream can stop it. */
function chunked(path: string, bytes: number, pulled: { n: number } = { n: 0 }): Request {
	const chunk = new TextEncoder().encode(" ".repeat(64 * 1024));
	const body = new ReadableStream<Uint8Array>({
		pull(controller) {
			if (pulled.n >= bytes) return controller.close();
			pulled.n += chunk.byteLength;
			controller.enqueue(chunk);
		},
	});
	return new Request(ORIGIN + path, { method: "POST", headers: { "content-type": "application/json" }, body });
}

describe("readJson", () => {
	it("stops reading a chunked body at the cap", async () => {
		const pulled = { n: 0 };
		await expect(readJson(chunked("/", 50 * 1024 * 1024, pulled), 256 * 1024)).rejects.toBeInstanceOf(TooLarge);
		expect(pulled.n).toBeLessThan(1024 * 1024);
	});

	it("tells malformed JSON apart", async () => {
		await expect(readJson(new Request(ORIGIN, { method: "POST", body: "{" }))).rejects.toBeInstanceOf(MalformedJson);
	});
});

describe("routes", () => {
	const post = (path: string, body: string) =>
		exports.default.fetch(new Request(ORIGIN + path, { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": "203.0.113.77" }, body }));

	it("/mcp answers 413 to an oversized body, before auth", async () => {
		const response = await post("/mcp", JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping", params: { x: "a".repeat(300 * 1024) } }));
		expect(response.status).toBe(413);
	});

	it("/mcp treats inherited property names as unknown tools", async () => {
		for (const name of ["__proto__", "constructor", "toString"]) {
			const response = await post("/mcp", `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"${name}","arguments":{}}}`);
			expect(response.status).toBe(200);
			expect(await response.text()).toContain("Unknown tool");
		}
	});

	it("/mcp still answers a normal request", async () => {
		expect((await post("/mcp", JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }))).status).toBe(200);
	});

	it("image generation answers 400 to malformed JSON and 413 to an oversized body", async () => {
		const request = (body: string) => new Request(ORIGIN + "/api/image/generate", { method: "POST", body });
		const testEnv = env as unknown as Env;
		expect((await handleImageGenerate(request("{"), testEnv)).status).toBe(400);
		expect((await handleImageGenerate(request(JSON.stringify({ prompt: "a".repeat(300 * 1024) })), testEnv)).status).toBe(413);
	});
});

describe("Studio", () => {
	it("gives the credits back when the job row can't be written", async () => {
		const userId = "user-insert-fails";
		const model = MEDIA_MODELS[0]!;
		await addCredits(env.DB, userId, "grant", 1000, "grant-insert-fails", null);
		const db = new Proxy(env.DB, {
			get(target, key) {
				if (key !== "prepare") return Reflect.get(target, key).bind(target);
				return (sql: string) => {
					if (sql.startsWith("INSERT INTO media_jobs")) throw new Error("D1 is down");
					return target.prepare(sql);
				};
			},
		});
		const studio = {
			...(env as unknown as Env),
			DB: db,
			AI: { run: async () => ({ response: "ALLOW" }) } as unknown as Ai,
			FAL_KEY: "test-key-not-real",
			MEDIA_URL_KEY: "test-signing-key",
			STUDIO_USER_IDS: userId,
			STUDIO_DAILY_SPEND_MICROS: "10000000",
		} as Env;
		const id = crypto.randomUUID();
		const request = new Request(`${ORIGIN}/api/media/video`, {
			method: "POST",
			body: JSON.stringify({ id, prompt: "A kitten", model: model.id, quotedCredits: model.credits }),
		});
		await expect(handleVideo(request, studio, {} as ExecutionContext, userId)).rejects.toThrow("D1 is down");
		expect(await balance(env.DB, userId)).toBe(1000);
		expect(await holdState(env.DB, id)).toBe("released");
	});
});
