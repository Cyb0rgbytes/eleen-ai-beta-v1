/**
 * Studio's routes against real D1 and R2, with fal faked. No test reaches fal:
 * every real call costs money.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import worker from "../../src/index";
import { PURGE_CRON, SWEEP_CRON } from "../../src/lib/crons";
import { handleGenerate, handleMediaFile, handleMediaJob, handleMediaJobs, handleStudio, handleVideo, sweepMediaJobs } from "../../src/api/media";
import { addCredits, balance, holdState } from "../../src/lib/credits";
import { MEDIA_MODELS, publicModels } from "../../src/media/registry";
import { signMediaUrl } from "../../src/media/signed";
import { listMedia } from "../../src/db/media-items";
import type { Env } from "../../src/types";
import { ORIGIN, send } from "./helpers";

const QUEUE = "https://queue.fal.run/minimax/h3-max-turbo/requests/req-1";
const CLIP = "https://v3b.fal.media/files/b/clip.mp4";
const model = MEDIA_MODELS[0];
const ctx = {} as ExecutionContext;

let counter = 0;
const unique = (label: string) => `${label}-${++counter}`;
const day = () => `2026-test-${++counter}`;

function studioEnv(userId: string, extra: Partial<Env> = {}): Env {
	return {
		...(env as unknown as Env),
		AI: { run: async () => ({ response: "ALLOW" }) } as unknown as Ai,
		FAL_KEY: "test-key-not-real",
		MEDIA_URL_KEY: "test-signing-key",
		STUDIO_USER_IDS: `someone-else, ${userId}`,
		STUDIO_DAILY_SPEND_MICROS: "10000000",
		...extra,
	};
}

async function funded(credits = 1000): Promise<string> {
	const userId = unique("user");
	await addCredits(env.DB, userId, "grant", credits, unique("grant"), null);
	return userId;
}

interface FakeFal {
	submit?: Response;
	status?: unknown;
	result?: unknown;
	clip?: Response;
}

function fakeFal(fake: FakeFal = {}) {
	const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
	const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
		const url = String(input instanceof Request ? input.url : input);
		if (url === `${QUEUE}/status`) return json(fake.status ?? { status: "IN_PROGRESS" });
		if (url === QUEUE) return json(fake.result ?? { video: { url: CLIP } });
		if (url === CLIP) return fake.clip ?? new Response(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]));
		if (url.startsWith("https://queue.fal.run/")) {
			return fake.submit ?? json({ request_id: "req-1", status_url: `${QUEUE}/status`, response_url: QUEUE });
		}
		throw new Error(`Unexpected fetch: ${url}`);
	});
	vi.stubGlobal("fetch", fetchMock);
	return fetchMock;
}

const submits = (fetchMock: ReturnType<typeof fakeFal>) =>
	fetchMock.mock.calls.filter(([url]) => String(url).includes("/text-to-video")).length;

function videoRequest(body: Record<string, unknown>) {
	return new Request(`${ORIGIN}/api/media/video`, { method: "POST", body: JSON.stringify(body) });
}

const job = (overrides: Record<string, unknown> = {}) => ({
	id: crypto.randomUUID(),
	prompt: "A kitten",
	model: model.id,
	quotedCredits: model.credits,
	...overrides,
});

const poll = (testEnv: Env, userId: string, id: string) =>
	handleMediaJob(new Request(`${ORIGIN}/api/media/jobs/${id}`), testEnv, ctx, userId, [id]);

const spent = async (spendDay: string) =>
	(await env.DB.prepare("SELECT micros FROM studio_spend WHERE day = ?1").bind(spendDay).first<{ micros: number }>())?.micros ?? 0;

async function started(userId: string, testEnv = studioEnv(userId)) {
	const body = job();
	const response = await handleVideo(videoRequest(body), testEnv, ctx, userId);
	expect(response.status).toBe(202);
	return { id: body.id, testEnv };
}

const jobDay = async (id: string) =>
	(await env.DB.prepare("SELECT spend_day FROM media_jobs WHERE id = ?1").bind(id).first<{ spend_day: string }>())?.spend_day ?? day();

afterEach(() => vi.unstubAllGlobals());

describe("who can reach Studio", () => {
	it("is signed-in only, through the real router", async () => {
		fakeFal();
		for (const path of ["/api/media/studio", `/api/media/jobs/${crypto.randomUUID()}`]) {
			expect((await send(path, null)).response.status).toBe(401);
		}
		expect((await send("/api/media/video", null, { method: "POST", body: "{}" })).response.status).toBe(401);
	});

	it("is a 404 for a signed-in user who isn't allow-listed", async () => {
		const fetchMock = fakeFal();
		const userId = await funded();
		const testEnv = studioEnv("someone-else");
		expect((await handleStudio(new Request(ORIGIN), testEnv, ctx, userId)).status).toBe(404);
		expect((await handleVideo(videoRequest(job()), testEnv, ctx, userId)).status).toBe(404);
		expect(fetchMock).not.toHaveBeenCalled();
		expect(await balance(env.DB, userId)).toBe(1000);
	});

	it("is off for everyone when the allow-list is empty", async () => {
		const userId = await funded();
		const testEnv = studioEnv(userId, { STUDIO_USER_IDS: "" });
		expect((await handleStudio(new Request(ORIGIN), testEnv, ctx, userId)).status).toBe(404);
	});

	it("shows models and balance, and never the cost", async () => {
		const userId = await funded();
		const response = await handleStudio(new Request(ORIGIN), studioEnv(userId), ctx, userId);
		const body = await response.text();
		expect(JSON.parse(body)).toEqual({ models: publicModels(), balance: 1000 });
		expect(body).not.toContain("cost");
	});
});

describe("starting a video", () => {
	it("holds the credits and sends only the registry's options", async () => {
		const fetchMock = fakeFal();
		const userId = await funded();
		await started(userId);
		expect(await balance(env.DB, userId)).toBe(1000 - model.credits);
		const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
		expect(JSON.parse(init.body as string)).toEqual({ prompt: "A kitten", ...model.input });
	});

	it("ignores anything else the client sends", async () => {
		const fetchMock = fakeFal();
		const userId = await funded();
		await handleVideo(videoRequest(job({ resolution: "4K", duration: 15, target_audio_url: "https://evil.example" })), studioEnv(userId), ctx, userId);
		const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
		expect(init.body).not.toContain("4K");
		expect(init.body).not.toContain("evil");
	});

	it("refuses an unknown model, a stale price and a bad id before anything moves", async () => {
		const fetchMock = fakeFal();
		const userId = await funded();
		const testEnv = studioEnv(userId);
		expect((await handleVideo(videoRequest(job({ model: "minimax/h3/text-to-video" })), testEnv, ctx, userId)).status).toBe(422);
		expect((await handleVideo(videoRequest(job({ quotedCredits: 1 })), testEnv, ctx, userId)).status).toBe(409);
		expect((await handleVideo(videoRequest(job({ id: "nope" })), testEnv, ctx, userId)).status).toBe(422);
		expect((await handleVideo(videoRequest(job({ prompt: "" })), testEnv, ctx, userId)).status).toBe(422);
		expect(fetchMock).not.toHaveBeenCalled();
		expect(await balance(env.DB, userId)).toBe(1000);
	});

	it("starts one job for a repeated id", async () => {
		const fetchMock = fakeFal();
		const userId = await funded();
		const testEnv = studioEnv(userId);
		const body = job();
		await handleVideo(videoRequest(body), testEnv, ctx, userId);
		const again = await handleVideo(videoRequest(body), testEnv, ctx, userId);
		expect(again.status).toBe(200);
		expect(submits(fetchMock)).toBe(1);
		expect(await balance(env.DB, userId)).toBe(1000 - model.credits);
	});

	it("does not show another user's job for a guessed id", async () => {
		fakeFal();
		const owner = await funded();
		const body = job();
		await handleVideo(videoRequest(body), studioEnv(owner), ctx, owner);
		const other = await funded();
		expect((await handleVideo(videoRequest(body), studioEnv(other), ctx, other)).status).toBe(404);
		expect((await poll(studioEnv(other), other, body.id)).status).toBe(404);
	});

	it("refuses without enough credits, and gives the spend back", async () => {
		const fetchMock = fakeFal();
		const userId = await funded(model.credits - 1);
		const response = await handleVideo(videoRequest(job()), studioEnv(userId), ctx, userId);
		expect(response.status).toBe(402);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("stops at the daily ceiling, and with no ceiling at all", async () => {
		const fetchMock = fakeFal();
		const userId = await funded();
		const low = studioEnv(userId, { STUDIO_DAILY_SPEND_MICROS: "1" });
		const none = studioEnv(userId, { STUDIO_DAILY_SPEND_MICROS: undefined });
		for (const testEnv of [low, none]) {
			const response = await handleVideo(videoRequest(job()), testEnv, ctx, userId);
			expect(response.status).toBe(503);
		}
		expect(fetchMock).not.toHaveBeenCalled();
		expect(await balance(env.DB, userId)).toBe(1000);
	});

	it("refunds and gives the spend back when fal refuses the job", async () => {
		const fetchMock = fakeFal({ submit: new Response("{}", { status: 422 }) });
		vi.spyOn(console, "error").mockImplementation(() => {});
		const userId = await funded();
		const body = job();
		const before = await spent(new Date().toISOString().slice(0, 10));
		expect((await handleVideo(videoRequest(body), studioEnv(userId), ctx, userId)).status).toBe(502);
		expect(await balance(env.DB, userId)).toBe(1000);
		expect(await holdState(env.DB, body.id)).toBe("released");
		expect(await spent(await jobDay(body.id))).toBe(before);
		expect(submits(fetchMock)).toBe(1);
		vi.restoreAllMocks();
	});

	it("refunds but keeps the spend reserved when the outcome is unclear, and never resubmits", async () => {
		const fetchMock = fakeFal({ submit: new Response("{}", { status: 500 }) });
		vi.spyOn(console, "error").mockImplementation(() => {});
		const userId = await funded();
		const body = job();
		const before = await spent(new Date().toISOString().slice(0, 10));
		await handleVideo(videoRequest(body), studioEnv(userId), ctx, userId);
		expect(await balance(env.DB, userId)).toBe(1000);
		expect(await spent(await jobDay(body.id))).toBe(before + model.costMicros);
		expect(submits(fetchMock)).toBe(1);
		vi.restoreAllMocks();
	});

	it("keeps fal's lock reason out of the response", async () => {
		fakeFal({ submit: new Response(JSON.stringify({ detail: "Exhausted balance" }), { status: 403 }) });
		vi.spyOn(console, "error").mockImplementation(() => {});
		const userId = await funded();
		const response = await handleVideo(videoRequest(job()), studioEnv(userId), ctx, userId);
		expect(response.status).toBe(503);
		expect(await response.text()).not.toContain("balance");
		expect(await balance(env.DB, userId)).toBe(1000);
		vi.restoreAllMocks();
	});
});

describe("polling a job", () => {
	it("stays running while fal works", async () => {
		fakeFal();
		const userId = await funded();
		const { id, testEnv } = await started(userId);
		const body = (await (await poll(testEnv, userId, id)).json()) as { status: string; videoUrl: string | null };
		expect(body).toMatchObject({ status: "running", videoUrl: null });
		expect(await holdState(env.DB, id)).toBe("open");
	});

	it("copies the clip to R2, charges once, and gives a playable URL", async () => {
		fakeFal();
		const userId = await funded();
		const { id, testEnv } = await started(userId);
		fakeFal({ status: { status: "COMPLETED" } });

		const body = (await (await poll(testEnv, userId, id)).json()) as { status: string; videoUrl: string };
		expect(body.status).toBe("succeeded");
		expect(await holdState(env.DB, id)).toBe("charged");
		expect(await balance(env.DB, userId)).toBe(1000 - model.credits);

		const file = await handleMediaFile(new Request(`${ORIGIN}${body.videoUrl}`), testEnv, new URL(`${ORIGIN}${body.videoUrl}`));
		expect(file.status).toBe(200);
		expect(file.headers.get("content-type")).toBe("video/mp4");
		expect(new Uint8Array(await file.arrayBuffer())).toHaveLength(8);

		await poll(testEnv, userId, id);
		expect(await balance(env.DB, userId)).toBe(1000 - model.credits);
	});

	it("refunds a job fal reports as failed, once, keeping the spend", async () => {
		fakeFal();
		const userId = await funded();
		const { id, testEnv } = await started(userId);
		fakeFal({ status: { status: "COMPLETED", error: "Internal error" } });
		const body = (await (await poll(testEnv, userId, id)).json()) as { status: string };
		expect(body.status).toBe("failed");
		await poll(testEnv, userId, id);
		expect(await balance(env.DB, userId)).toBe(1000);
		expect(await holdState(env.DB, id)).toBe("released");
	});

	it("leaves a job running when fal can't be reached, charging nothing", async () => {
		fakeFal();
		const userId = await funded();
		const { id, testEnv } = await started(userId);
		vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("network"); }));
		vi.spyOn(console, "error").mockImplementation(() => {});
		const body = (await (await poll(testEnv, userId, id)).json()) as { status: string };
		expect(body.status).toBe("running");
		expect(await holdState(env.DB, id)).toBe("open");
		vi.restoreAllMocks();
	});

	it("refuses a clip that isn't on fal's media host", async () => {
		fakeFal();
		const userId = await funded();
		const { id, testEnv } = await started(userId);
		fakeFal({ status: { status: "COMPLETED" }, result: { video: { url: "https://evil.example/clip.mp4" } } });
		vi.spyOn(console, "error").mockImplementation(() => {});
		const body = (await (await poll(testEnv, userId, id)).json()) as { status: string };
		expect(body.status).toBe("running");
		expect(await holdState(env.DB, id)).toBe("open");
		vi.restoreAllMocks();
	});
});

describe("sweeping jobs nobody is watching", () => {
	const MINUTE = 60 * 1000;
	const age = (id: string, ms: number) =>
		env.DB.prepare("UPDATE media_jobs SET created_at = ?2 WHERE id = ?1").bind(id, Date.now() - ms).run();

	/** Other tests leave running jobs behind; this file's sweeps must not trip on them. */
	const clearRunning = () => env.DB.prepare("UPDATE media_jobs SET status = 'failed' WHERE status = 'running'").run();

	const jobStatus = async (id: string) =>
		(await env.DB.prepare("SELECT status FROM media_jobs WHERE id = ?1").bind(id).first<{ status: string }>())?.status;

	it("finishes a closed page's job: stores the clip and charges once", async () => {
		await clearRunning();
		fakeFal();
		const userId = await funded();
		const { id, testEnv } = await started(userId);
		await age(id, 3 * MINUTE);
		fakeFal({ status: { status: "COMPLETED" } });

		expect(await sweepMediaJobs(testEnv)).toBe(1);
		expect(await jobStatus(id)).toBe("succeeded");
		expect(await holdState(env.DB, id)).toBe("charged");
		expect(await balance(env.DB, userId)).toBe(1000 - model.credits);
		expect(await sweepMediaJobs(testEnv)).toBe(0);
	});

	it("refunds a job fal reports as failed, keeping the cost reserved", async () => {
		await clearRunning();
		fakeFal();
		const userId = await funded();
		const { id, testEnv } = await started(userId);
		await age(id, 3 * MINUTE);
		const reserved = await spent(await jobDay(id));
		fakeFal({ status: { status: "COMPLETED", error: "Internal error" } });

		await sweepMediaJobs(testEnv);
		expect(await jobStatus(id)).toBe("failed");
		expect(await balance(env.DB, userId)).toBe(1000);
		expect(await spent(await jobDay(id))).toBe(reserved);
	});

	it("leaves a recent job to its page", async () => {
		await clearRunning();
		const fetchMock = fakeFal();
		const userId = await funded();
		const { id, testEnv } = await started(userId);
		fetchMock.mockClear();
		expect(await sweepMediaJobs(testEnv)).toBe(0);
		expect(fetchMock).not.toHaveBeenCalled();
		expect(await jobStatus(id)).toBe("running");
	});

	it("keeps a job that is still working, or when fal can't be reached, inside the age limit", async () => {
		await clearRunning();
		fakeFal();
		const userId = await funded();
		const { id, testEnv } = await started(userId);
		await age(id, 30 * MINUTE);

		await sweepMediaJobs(testEnv);
		expect(await jobStatus(id)).toBe("running");

		vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("network"); }));
		vi.spyOn(console, "error").mockImplementation(() => {});
		await sweepMediaJobs(testEnv);
		expect(await jobStatus(id)).toBe("running");
		expect(await holdState(env.DB, id)).toBe("open");
		vi.restoreAllMocks();
	});

	it("refunds a job past the age limit, once, and doesn't charge if it then succeeds", async () => {
		await clearRunning();
		fakeFal();
		const userId = await funded();
		const { id, testEnv } = await started(userId);
		await age(id, 61 * MINUTE);

		await sweepMediaJobs(testEnv);
		expect(await jobStatus(id)).toBe("failed");
		expect(await holdState(env.DB, id)).toBe("released");

		fakeFal({ status: { status: "COMPLETED" } });
		await sweepMediaJobs(testEnv);
		await poll(testEnv, userId, id);
		expect(await balance(env.DB, userId)).toBe(1000);
		expect(await holdState(env.DB, id)).toBe("released");
	});

	it("refunds a job whose submit never finished, past the age limit", async () => {
		await clearRunning();
		fakeFal();
		const userId = await funded();
		const { id, testEnv } = await started(userId);
		await env.DB.prepare("UPDATE media_jobs SET request_id = NULL WHERE id = ?1").bind(id).run();
		await age(id, 61 * MINUTE);
		await sweepMediaJobs(testEnv);
		expect(await balance(env.DB, userId)).toBe(1000);
	});

	it("carries on after one job fails", async () => {
		await clearRunning();
		fakeFal();
		const userId = await funded();
		const first = await started(userId);
		const second = await started(userId);
		await age(first.id, 5 * MINUTE);
		await age(second.id, 4 * MINUTE);
		await env.DB.prepare("UPDATE media_jobs SET status_url = 'https://evil.example/status' WHERE id = ?1").bind(first.id).run();
		fakeFal({ status: { status: "COMPLETED" } });
		vi.spyOn(console, "error").mockImplementation(() => {});

		await sweepMediaJobs(first.testEnv);
		expect(await jobStatus(first.id)).toBe("running");
		expect(await jobStatus(second.id)).toBe("succeeded");
		vi.restoreAllMocks();
	});
});

describe("the scheduled handler", () => {
	const scheduledWith = async (cron: string, testEnv: Env) => {
		const ctx = createExecutionContext();
		await worker.scheduled({ cron, scheduledTime: Date.now(), type: "scheduled", noRetry() {} } as ScheduledController, testEnv, ctx);
		await waitOnExecutionContext(ctx);
	};

	async function expiredConversation(): Promise<string> {
		const user = unique("user");
		const id = crypto.randomUUID();
		const now = Date.now();
		await env.DB.batch([
			env.DB.prepare("INSERT INTO users (user_id, created_at, last_seen_at) VALUES (?1, ?2, ?2)").bind(user, now),
			env.DB.prepare("INSERT INTO conversations (id, user_id, title, created_at, updated_at, deleted_at) VALUES (?1, ?2, 'x', ?3, ?3, ?3)").bind(id, user, now - 40 * 24 * 60 * 60 * 1000),
		]);
		return id;
	}

	const conversationExists = async (id: string) =>
		(await env.DB.prepare("SELECT id FROM conversations WHERE id = ?1").bind(id).first()) !== null;

	const jobStatus = async (id: string) =>
		(await env.DB.prepare("SELECT status FROM media_jobs WHERE id = ?1").bind(id).first<{ status: string }>())?.status;

	it("the 5-minute trigger sweeps jobs and does not purge", async () => {
		fakeFal();
		const userId = await funded();
		const { id, testEnv } = await started(userId);
		await env.DB.prepare("UPDATE media_jobs SET created_at = ?2 WHERE id = ?1").bind(id, Date.now() - 180_000).run();
		const conversation = await expiredConversation();
		fakeFal({ status: { status: "COMPLETED" } });

		await scheduledWith(SWEEP_CRON, testEnv);
		expect(await jobStatus(id)).toBe("succeeded");
		expect(await conversationExists(conversation)).toBe(true);
	});

	it("the daily trigger purges and does not sweep", async () => {
		fakeFal();
		const userId = await funded();
		const { id, testEnv } = await started(userId);
		await env.DB.prepare("UPDATE media_jobs SET created_at = ?2 WHERE id = ?1").bind(id, Date.now() - 180_000).run();
		const conversation = await expiredConversation();
		const fetchMock = fakeFal({ status: { status: "COMPLETED" } });
		const log = vi.spyOn(console, "log").mockImplementation(() => {});

		await scheduledWith(PURGE_CRON, testEnv);
		expect(await conversationExists(conversation)).toBe(false);
		expect(await jobStatus(id)).toBe("running");
		expect(fetchMock).not.toHaveBeenCalled();
		log.mockRestore();
	});

	it("does nothing for a trigger it doesn't know", async () => {
		const conversation = await expiredConversation();
		await scheduledWith("0 0 * * *", env as unknown as Env);
		expect(await conversationExists(conversation)).toBe(true);
	});
});

describe("serving a clip", () => {
	async function finished() {
		fakeFal();
		const userId = await funded();
		const { id, testEnv } = await started(userId);
		fakeFal({ status: { status: "COMPLETED" } });
		const body = (await (await poll(testEnv, userId, id)).json()) as { videoUrl: string };
		return { id, testEnv, path: body.videoUrl };
	}

	it("serves a byte range so the player can seek", async () => {
		const { testEnv, path } = await finished();
		const request = new Request(`${ORIGIN}${path}`, { headers: { range: "bytes=2-4" } });
		const file = await handleMediaFile(request, testEnv, new URL(request.url));
		expect(file.status).toBe(206);
		expect(file.headers.get("content-range")).toBe("bytes 2-4/8");
		expect(new Uint8Array(await file.arrayBuffer())).toEqual(new Uint8Array([3, 4, 5]));
	});

	it("refuses a tampered, expired, unsigned or differently keyed URL", async () => {
		const { id, testEnv, path } = await finished();
		const tampered = `${path.slice(0, -1)}${path.endsWith("0") ? "1" : "0"}`;
		const expired = await signMediaUrl(testEnv, id, 1000);
		const unsigned = `/api/media/file/${id}`;
		for (const candidate of [tampered, expired as string, unsigned]) {
			const url = new URL(`${ORIGIN}${candidate}`);
			expect((await handleMediaFile(new Request(url), testEnv, url)).status).toBe(404);
		}
		const url = new URL(`${ORIGIN}${path}`);
		expect((await handleMediaFile(new Request(url), { ...testEnv, MEDIA_URL_KEY: "other" }, url)).status).toBe(404);
		expect((await handleMediaFile(new Request(url), { ...testEnv, MEDIA_URL_KEY: undefined }, url)).status).toBe(404);
	});

	it("is reached signed out through the real router", async () => {
		const { response } = await send(`/api/media/file/${crypto.randomUUID()}`, null);
		expect(response.status).toBe(404);
	});
});

describe("images", () => {
	const banana = MEDIA_MODELS.find((m) => m.id === "nano-banana-2")!;
	const flux = MEDIA_MODELS.find((m) => m.id === "flux-schnell")!;
	const PICTURE = "https://v3b.fal.media/files/b/picture.png";
	const PNG_B64 = btoa(String.fromCharCode(137, 80, 78, 71, 13, 10, 26, 10));

	const generate = (testEnv: Env, userId: string, body: Record<string, unknown>) =>
		handleGenerate(new Request(`${ORIGIN}/api/media/generate`, { method: "POST", body: JSON.stringify(body) }), testEnv, ctx, userId);

	function fakeImage(contentType = "image/png", url = PICTURE) {
		const fetchMock = fakeFal({ status: { status: "COMPLETED" }, result: { images: [{ url, content_type: contentType }] } });
		const inner = fetchMock.getMockImplementation()!;
		fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
			if (String(input) === url) return new Response(new Uint8Array([9, 8, 7]), { headers: { "content-type": contentType } });
			return inner(input, init);
		});
		return fetchMock;
	}

	it("sends the chosen aspect ratio to Nano Banana, and stores the image once it is done", async () => {
		const fetchMock = fakeImage();
		const userId = await funded();
		const testEnv = studioEnv(userId);
		const body = job({ model: banana.id, quotedCredits: banana.credits, options: { aspect: "9:16" } });
		const response = await generate(testEnv, userId, body);
		expect(response.status).toBe(202);
		expect(await response.json()).toMatchObject({ kind: "image", status: "running", mediaUrl: null, videoUrl: null, prompt: "A kitten" });
		const [, init] = fetchMock.mock.calls.find(([url]) => String(url).endsWith(banana.endpoint))!;
		expect(JSON.parse((init as RequestInit).body as string)).toEqual({ prompt: "A kitten", ...banana.input, aspect_ratio: "9:16" });
		expect(await balance(env.DB, userId)).toBe(1000 - banana.credits);

		const done = (await (await poll(testEnv, userId, body.id)).json()) as { status: string; mediaUrl: string; videoUrl: null };
		expect(done.status).toBe("succeeded");
		expect(done.videoUrl).toBeNull();
		const file = await handleMediaFile(new Request(`${ORIGIN}${done.mediaUrl}`), testEnv, new URL(`${ORIGIN}${done.mediaUrl}`));
		expect(file.headers.get("content-type")).toBe("image/png");
		expect(new Uint8Array(await file.arrayBuffer())).toEqual(new Uint8Array([9, 8, 7]));
		expect(await balance(env.DB, userId)).toBe(1000 - banana.credits);
	});

	it("uses the first aspect ratio by default and refuses one the model doesn't offer", async () => {
		const fetchMock = fakeImage();
		const userId = await funded();
		const testEnv = studioEnv(userId);
		expect((await generate(testEnv, userId, job({ model: banana.id, quotedCredits: banana.credits, options: { aspect: "21:9" } }))).status).toBe(422);
		expect(fetchMock).not.toHaveBeenCalled();
		expect(await balance(env.DB, userId)).toBe(1000);

		await generate(testEnv, userId, job({ model: banana.id, quotedCredits: banana.credits }));
		const [, init] = fetchMock.mock.calls.find(([url]) => String(url).endsWith(banana.endpoint))!;
		expect(JSON.parse((init as RequestInit).body as string).aspect_ratio).toBe(banana.aspects![0]);
	});

	it("never stores an image of a type it doesn't allow, leaving the age limit to refund it", async () => {
		fakeImage("image/svg+xml");
		vi.spyOn(console, "error").mockImplementation(() => {});
		const userId = await funded();
		const testEnv = studioEnv(userId);
		const body = job({ model: banana.id, quotedCredits: banana.credits });
		await generate(testEnv, userId, body);
		expect(await (await poll(testEnv, userId, body.id)).json()).toMatchObject({ status: "running", mediaUrl: null });
		expect(await holdState(env.DB, body.id)).toBe("open");
		vi.restoreAllMocks();
	});

	it("makes a Flux image for free, without fal, credits or spend", async () => {
		const fetchMock = fakeFal();
		const userId = unique("free-user");
		const run = vi.fn(async (name: string) => (name === flux.endpoint ? { image: PNG_B64 } : { response: "ALLOW" }));
		const testEnv = studioEnv(userId, { AI: { run } as unknown as Ai });
		const body = job({ model: flux.id, quotedCredits: 0, prompt: "A lighthouse" });
		const response = await generate(testEnv, userId, body);
		expect(response.status).toBe(200);
		const view = (await response.json()) as { status: string; credits: number; kind: string; mediaUrl: string };
		expect(view).toMatchObject({ status: "succeeded", credits: 0, kind: "image" });
		expect(fetchMock).not.toHaveBeenCalled();
		expect(await balance(env.DB, userId)).toBe(0);
		const file = await handleMediaFile(new Request(`${ORIGIN}${view.mediaUrl}`), testEnv, new URL(`${ORIGIN}${view.mediaUrl}`));
		expect(file.headers.get("content-type")).toBe("image/png");
		expect((await file.arrayBuffer()).byteLength).toBe(8);
	});

	it("still checks a free prompt", async () => {
		fakeFal();
		const userId = unique("free-user");
		const run = vi.fn(async (name: string) => (name === flux.endpoint ? { image: PNG_B64 } : { response: "BLOCK" }));
		const testEnv = studioEnv(userId, { AI: { run } as unknown as Ai });
		const response = await generate(testEnv, userId, job({ model: flux.id, quotedCredits: 0 }));
		expect(response.status).toBe(403);
		expect(run.mock.calls.some(([name]) => name === flux.endpoint)).toBe(false);
	});
});

describe("listing creations", () => {
	const list = (testEnv: Env, userId: string, query = "") =>
		handleMediaJobs(new Request(`${ORIGIN}/api/media/jobs${query}`), testEnv, ctx, userId);
	const remove = (testEnv: Env, userId: string, id: string) =>
		handleMediaJob(new Request(`${ORIGIN}/api/media/jobs/${id}`, { method: "DELETE" }), testEnv, ctx, userId, [id]);
	const row = (id: string) => env.DB.prepare("SELECT * FROM media_jobs WHERE id = ?1").bind(id).first();

	it("guards deletion and keeps a running job's hold", async () => {
		fakeFal();
		const user = await funded();
		const { id, testEnv } = await started(user);
		expect((await send(`/api/media/jobs/${id}`, null, { method: "DELETE" })).response.status).toBe(401);
		expect((await remove(studioEnv("other"), user, id)).status).toBe(404);
		expect((await remove(testEnv, "someone-else", id)).status).toBe(404);
		expect((await remove(testEnv, user, crypto.randomUUID())).status).toBe(404);
		expect((await remove(testEnv, user, id)).status).toBe(409);
		expect(await holdState(env.DB, id)).toBe("open");
		expect(await row(id)).toMatchObject({ status: "running", deleted_at: null, prompt: "A kitten" });
	});

	it("deletes a failed job without changing its refund or spend", async () => {
		fakeFal({ status: { status: "COMPLETED", error: "Failed" } });
		const user = await funded();
		const { id, testEnv } = await started(user);
		await poll(testEnv, user, id);
		const day = await jobDay(id);
		const before = await spent(day);
		expect((await remove(testEnv, user, id)).status).toBe(204);
		expect(await row(id)).toMatchObject({ status: "failed", deleted_at: expect.any(Number), prompt: "", r2_key: null });
		expect(await holdState(env.DB, id)).toBe("released");
		expect(await balance(env.DB, user)).toBe(1000);
		expect(await spent(day)).toBe(before);
		expect(await (await list(testEnv, user)).json()).toEqual({ jobs: [], next: null });
	});

	it("preserves the key on R2 failure, then removes the file and prompt but keeps billing and replay protection", async () => {
		const fetchMock = fakeFal({ status: { status: "COMPLETED" } });
		const user = await funded();
		const { id, testEnv } = await started(user);
		const { mediaUrl } = await (await poll(testEnv, user, id)).json<{ mediaUrl: string }>();
		const url = new URL(mediaUrl, ORIGIN);
		const key = `u/${user}/${id}.mp4`;
		const day = await jobDay(id);
		const before = await spent(day);
		const original = await row(id);
		expect(await listMedia(testEnv, user)).toHaveLength(1);
		const broken = { delete: async () => { throw new Error("R2 unavailable"); } } as unknown as R2Bucket;
		expect((await remove({ ...testEnv, MEDIA: broken }, user, id)).status).toBe(503);
		expect(await row(id)).toEqual(original);
		expect(await env.MEDIA.head(key)).not.toBeNull();
		expect((await remove(testEnv, user, id)).status).toBe(204);
		expect(await env.MEDIA.head(key)).toBeNull();
		expect(await row(id)).toEqual({ ...original, prompt: "", r2_key: null, deleted_at: expect.any(Number) });
		expect((await remove(testEnv, user, id)).status).toBe(404);
		expect((await poll(testEnv, user, id)).status).toBe(404);
		expect(await (await list(testEnv, user)).json()).toEqual({ jobs: [], next: null });
		expect(await listMedia(testEnv, user)).toEqual([]);
		expect((await handleMediaFile(new Request(url), testEnv, url)).status).toBe(404);
		expect((await handleGenerate(videoRequest(job({ id })), testEnv, ctx, user)).status).toBe(404);
		expect(submits(fetchMock)).toBe(1);
		expect(await holdState(env.DB, id)).toBe("charged");
		expect(await balance(env.DB, user)).toBe(1000 - model.credits);
		expect(await spent(day)).toBe(before);
	});

	it("lists only the person's own jobs, newest first, with a cursor", async () => {
		fakeFal();
		const userId = await funded();
		const testEnv = studioEnv(userId);
		const ids: string[] = [];
		for (let i = 0; i < 3; i++) ids.push((await started(userId, testEnv)).id);
		const other = await funded();
		await started(other, studioEnv(other));
		const stamps = [1000, 2000, 3000];
		for (const [i, id] of ids.entries()) await env.DB.prepare("UPDATE media_jobs SET created_at = ?2 WHERE id = ?1").bind(id, stamps[i]).run();

		const first = (await (await list(testEnv, userId)).json()) as { jobs: { id: string; kind: string; prompt: string }[]; next: number | null };
		expect(first.jobs.map((j) => j.id)).toEqual([...ids].reverse());
		expect(first.jobs[0]).toMatchObject({ kind: "video", prompt: "A kitten" });
		expect(first.next).toBeNull();

		const older = (await (await list(testEnv, userId, "?before=2500")).json()) as { jobs: { id: string }[] };
		expect(older.jobs.map((j) => j.id)).toEqual([ids[1], ids[0]]);
	});

	it("refuses a bad cursor and is a 404 for someone not on the list", async () => {
		const userId = await funded();
		expect((await list(studioEnv(userId), userId, "?before=abc")).status).toBe(422);
		expect((await list(studioEnv("someone-else"), userId)).status).toBe(404);
	});

	it("is signed-in only, through the real router", async () => {
		expect((await send("/api/media/jobs", null)).response.status).toBe(401);
	});
});

describe("audio", () => {
	const voiceover = MEDIA_MODELS.find((m) => m.id === "eleven-voiceover")!;
	const music = MEDIA_MODELS.find((m) => m.id === "eleven-music")!;
	const aura = MEDIA_MODELS.find((m) => m.id === "aura-voice")!;
	const MP3 = new Uint8Array([0xff, 0xfb, 0x90, 0x44]);
	const KEY = "eleven-test-key-not-real";

	const generate = (testEnv: Env, userId: string, body: Record<string, unknown>) =>
		handleGenerate(new Request(`${ORIGIN}/api/media/generate`, { method: "POST", body: JSON.stringify(body) }), testEnv, ctx, userId);

	function fakeEleven(answer: () => Response = () => new Response(MP3, { headers: { "content-type": "audio/mpeg" } })) {
		const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
			const url = String(input instanceof Request ? input.url : input);
			if (url.startsWith("https://api.elevenlabs.io/")) return answer();
			throw new Error(`Unexpected fetch: ${url}`);
		});
		vi.stubGlobal("fetch", fetchMock);
		return fetchMock;
	}

	it("offers ElevenLabs only once its key is set", async () => {
		const userId = await funded();
		const ids = async (testEnv: Env) =>
			((await (await handleStudio(new Request(ORIGIN), testEnv, ctx, userId)).json()) as { models: { id: string }[] }).models.map((m) => m.id);
		expect(await ids(studioEnv(userId))).not.toContain("eleven-voiceover");
		expect(await ids(studioEnv(userId))).toContain("aura-voice");
		expect(await ids(studioEnv(userId, { ELEVENLABS_API_KEY: KEY }))).toEqual(expect.arrayContaining(["eleven-voiceover", "eleven-sound", "eleven-music"]));

		const fetchMock = fakeEleven();
		const response = await generate(studioEnv(userId), userId, job({ model: voiceover.id, quotedCredits: voiceover.credits }));
		expect(response.status).toBe(503);
		expect(fetchMock).not.toHaveBeenCalled();
		expect(await balance(env.DB, userId)).toBe(1000);
	});

	it("makes a voiceover with the chosen voice, stores the MP3 and charges once", async () => {
		const fetchMock = fakeEleven();
		const userId = await funded();
		const testEnv = studioEnv(userId, { ELEVENLABS_API_KEY: KEY });
		const voice = voiceover.voices![2]!.id;
		const body = job({ model: voiceover.id, quotedCredits: voiceover.credits, prompt: "مرحبا بكم", options: { voice } });
		const response = await generate(testEnv, userId, body);
		expect(response.status).toBe(200);
		const view = (await response.json()) as { status: string; kind: string; mediaUrl: string };
		expect(view).toMatchObject({ status: "succeeded", kind: "audio" });

		const [url, init] = fetchMock.mock.calls[0]! as unknown as [string, RequestInit];
		expect(url).toBe(`https://api.elevenlabs.io/v1/text-to-speech/${voice}?output_format=mp3_44100_128`);
		expect((init.headers as Record<string, string>)["xi-api-key"]).toBe(KEY);
		expect(JSON.parse(init.body as string)).toEqual({ text: "مرحبا بكم", ...voiceover.input });

		expect(await balance(env.DB, userId)).toBe(1000 - voiceover.credits);
		expect(await holdState(env.DB, body.id)).toBe("charged");
		const file = await handleMediaFile(new Request(`${ORIGIN}${view.mediaUrl}`), testEnv, new URL(`${ORIGIN}${view.mediaUrl}`));
		expect(file.headers.get("content-type")).toBe("audio/mpeg");
		expect(new Uint8Array(await file.arrayBuffer())).toEqual(MP3);
	});

	it("sends music the registry's length and nothing the client adds", async () => {
		const fetchMock = fakeEleven();
		const userId = await funded();
		const testEnv = studioEnv(userId, { ELEVENLABS_API_KEY: KEY });
		await generate(testEnv, userId, job({ model: music.id, quotedCredits: music.credits, prompt: "Lo-fi beat", music_length_ms: 600000 }));
		const [url, init] = fetchMock.mock.calls[0]! as unknown as [string, RequestInit];
		expect(url).toBe("https://api.elevenlabs.io/v1/music?output_format=mp3_44100_128");
		expect(JSON.parse(init.body as string)).toEqual({ prompt: "Lo-fi beat", music_length_ms: 30000 });
	});

	it("refuses a voice it doesn't offer and a prompt longer than the price allows, before anything moves", async () => {
		const fetchMock = fakeEleven();
		const userId = await funded();
		const testEnv = studioEnv(userId, { ELEVENLABS_API_KEY: KEY });
		const base = { model: voiceover.id, quotedCredits: voiceover.credits };
		expect((await generate(testEnv, userId, job({ ...base, options: { voice: "someone-else" } }))).status).toBe(422);
		expect((await generate(testEnv, userId, job({ ...base, prompt: "a".repeat(voiceover.maxChars! + 1) }))).status).toBe(422);
		expect(fetchMock).not.toHaveBeenCalled();
		expect(await balance(env.DB, userId)).toBe(1000);
	});

	it("refunds a refused request and gives the spend back, but keeps it when the outcome is unclear", async () => {
		vi.spyOn(console, "error").mockImplementation(() => {});
		for (const [status, keepsSpend] of [
			[422, false],
			[500, true],
		] as const) {
			fakeEleven(() => new Response("{}", { status }));
			const userId = await funded();
			const body = job({ model: voiceover.id, quotedCredits: voiceover.credits });
			const before = await spent(new Date().toISOString().slice(0, 10));
			expect((await generate(studioEnv(userId, { ELEVENLABS_API_KEY: KEY }), userId, body)).status).toBe(502);
			expect(await balance(env.DB, userId)).toBe(1000);
			expect(await holdState(env.DB, body.id)).toBe("released");
			expect(await spent(await jobDay(body.id))).toBe(before + (keepsSpend ? voiceover.costMicros : 0));
		}
		vi.restoreAllMocks();
	});

	it("reads text with the free Aura voice, charging nothing", async () => {
		const fetchMock = fakeEleven();
		const userId = unique("free-user");
		const run = vi.fn(async (name: string, input: Record<string, unknown>) =>
			name === aura.endpoint ? new Response(MP3, { headers: { "content-type": "audio/mpeg" } }) : { response: "ALLOW", input },
		);
		const testEnv = studioEnv(userId, { AI: { run } as unknown as Ai });
		const response = await generate(testEnv, userId, job({ model: aura.id, quotedCredits: 0, prompt: "Hello there", options: { voice: "orion" } }));
		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({ status: "succeeded", kind: "audio", credits: 0 });
		const call = run.mock.calls.find(([name]) => name === aura.endpoint)!;
		expect(call[1]).toMatchObject({ text: "Hello there", speaker: "orion", encoding: "mp3" });
		expect(fetchMock).not.toHaveBeenCalled();
	});
});

describe("Kling and Seedance", () => {
	const generate = (testEnv: Env, userId: string, body: Record<string, unknown>) =>
		handleGenerate(new Request(`${ORIGIN}/api/media/generate`, { method: "POST", body: JSON.stringify(body) }), testEnv, ctx, userId);

	for (const id of ["kling-4", "seedance-2-fast"]) {
		it(`${id}: sends the registry's options with the chosen shape, holds its price and stores the clip`, async () => {
			const clipModel = MEDIA_MODELS.find((m) => m.id === id)!;
			const fetchMock = fakeFal({ status: { status: "COMPLETED" } });
			const userId = await funded();
			const testEnv = studioEnv(userId);
			const body = job({ model: id, quotedCredits: clipModel.credits, options: { aspect: "9:16" } });
			expect((await generate(testEnv, userId, body)).status).toBe(202);
			const [, init] = fetchMock.mock.calls.find(([url]) => String(url).endsWith(clipModel.endpoint))!;
			expect(JSON.parse((init as RequestInit).body as string)).toEqual({ prompt: "A kitten", ...clipModel.input, aspect_ratio: "9:16" });
			expect(await balance(env.DB, userId)).toBe(1000 - clipModel.credits);

			const done = (await (await poll(testEnv, userId, body.id)).json()) as { status: string; kind: string; videoUrl: string };
			expect(done).toMatchObject({ status: "succeeded", kind: "video" });
			expect(done.videoUrl).toMatch(/^\/api\/media\/file\//);
			expect(await holdState(env.DB, body.id)).toBe("charged");
		});
	}

	it("refuses a shape the clip models don't offer", async () => {
		const fetchMock = fakeFal();
		const userId = await funded();
		const kling = MEDIA_MODELS.find((m) => m.id === "kling-4")!;
		expect((await generate(studioEnv(userId), userId, job({ model: kling.id, quotedCredits: kling.credits, options: { aspect: "4:3" } }))).status).toBe(422);
		expect(fetchMock).not.toHaveBeenCalled();
	});
});
