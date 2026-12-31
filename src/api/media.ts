/**
 * Studio's routes: image, video and audio generation for allow-listed users.
 * Paid images and clips go through fal, paid audio through ElevenLabs, both
 * for credits. Flux Schnell and the Aura voice are free, as in the chat.
 *
 * These are separate from /api/image/generate on purpose. That route is free,
 * open to guests, and fired by the chat on the model's say-so; nothing here
 * can be reached from it, from MCP or from the agent surfaces.
 *
 * A job runs: allow-list, price check, moderation, spend reservation, credit
 * hold, fal.
 * Polling the job moves it on: when fal finishes, the clip is copied to R2 and
 * the hold is settled, and any failure releases the credits. An open page
 * polls; sweepMediaJobs does the same for jobs nobody is watching.
 */
import { Env } from "../types";
import { readJson, SMALL_JSON_BYTES, TooLarge } from "../lib/body";
import { isUuid, validatePrompt, ValidationError, validationResponse } from "../lib/validate";
import { balance, hold, release, settle } from "../lib/credits";
import { parseCeiling, releaseSpend, reserveSpend, spendDay } from "../lib/spend";
import { FalError, FalJob, falImage, falStatus, falVideoUrl, submitFal } from "../media/fal";
import { gatewayOptions } from "../ai/gateway";
import { MEDIA_FILE_PREFIX, signMediaUrl, verifyMediaUrl } from "../media/signed";
import { imageObjectKey } from "../db/media-items";
import { moderatePrompt } from "../media/moderation";
import { isAvailable, mediaModel, publicModels, type MediaKind, type MediaModel } from "../media/registry";
import { ElevenLabsError, elevenLabsAudio } from "../media/elevenlabs";

const JSON_HEADERS = { "content-type": "application/json", "cache-control": "no-store" };

function reply(status: number, body: unknown): Response {
	return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
}

const notFound = () => reply(404, { error: "Not found." });

/** Far above a 15 s clip. The clip is buffered, so this also protects the Worker. */
const MAX_CLIP_BYTES = 64 * 1024 * 1024;
/** Far above a 1K PNG. */
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
/** What an image may be stored as, and its file extension. */
const IMAGE_TYPES: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };
/** Far above 30 s of 128 kbps MP3. */
const MAX_AUDIO_BYTES = 10 * 1024 * 1024;
/** A page of the creations list. */
const LIST_LIMIT = 48;

/** STUDIO_USER_IDS, comma-separated. Empty or unset turns Studio off for everyone. */
export function canUseStudio(env: Env, userId: string): boolean {
	return (env.STUDIO_USER_IDS ?? "")
		.split(",")
		.map((id) => id.trim())
		.includes(userId);
}

interface JobRow {
	id: string;
	user_id: string;
	model: string;
	status: "running" | "succeeded" | "failed";
	credits: number;
	cost_micros: number;
	spend_day: string;
	request_id: string | null;
	status_url: string | null;
	response_url: string | null;
	r2_key: string | null;
	deleted_at: number | null;
	prompt: string;
	created_at: number;
}

const getJob = (db: D1Database, id: string, userId: string) =>
	db.prepare("SELECT * FROM media_jobs WHERE id = ?1 AND user_id = ?2").bind(id, userId).first<JobRow>();

/** A job's kind comes from its model. A model no longer listed was a video. */
const kindOf = (job: Pick<JobRow, "model">): MediaKind => mediaModel(job.model)?.kind ?? "video";

async function jobView(env: Env, job: JobRow) {
	const kind = kindOf(job);
	const mediaUrl = job.status === "succeeded" ? await signMediaUrl(env, job.id) : null;
	return {
		id: job.id,
		kind,
		model: job.model,
		label: mediaModel(job.model)?.label ?? job.model,
		prompt: job.prompt,
		status: job.status,
		credits: job.credits,
		createdAt: job.created_at,
		mediaUrl,
		// The first Studio page reads this name.
		videoUrl: kind === "video" ? mediaUrl : null,
	};
}

/**
 * End a job as failed and return what was held. The conditional UPDATE is what
 * makes this once only: two polls can't both refund. `spent` keeps the spend
 * reservation when fal may have run the job, as its cost may be real.
 */
async function failJob(env: Env, job: JobRow, spent: boolean): Promise<void> {
	const row = await env.DB.prepare("UPDATE media_jobs SET status = 'failed', finished_at = ?2 WHERE id = ?1 AND status = 'running' RETURNING id")
		.bind(job.id, Date.now())
		.first();
	if (!row) return;
	await release(env.DB, job.id);
	if (!spent) await releaseSpend(env.DB, job.cost_micros, job.spend_day);
}

/** Copy a finished clip or image into R2, then charge. The key is fixed, so a repeat overwrites the same bytes. */
async function completeJob(env: Env, job: JobRow, falJob: FalJob): Promise<void> {
	const image = kindOf(job) === "image";
	const output = image ? await falImage(env, falJob) : { url: await falVideoUrl(env, falJob), contentType: "video/mp4" };
	const extension = image ? IMAGE_TYPES[output.contentType] : "mp4";
	if (!extension) throw new Error("Image type is not allowed");
	const source = new URL(output.url);
	if (source.protocol !== "https:" || !source.hostname.endsWith(".fal.media")) throw new Error("Output is not on fal's media host");

	const response = await fetch(source);
	if (!response.ok) throw new Error(`Output download answered ${response.status}`);
	const bytes = await response.arrayBuffer();
	if (bytes.byteLength === 0 || bytes.byteLength > (image ? MAX_IMAGE_BYTES : MAX_CLIP_BYTES)) throw new Error("Output size is out of range");

	const key = `u/${job.user_id}/${job.id}.${extension}`;
	await env.MEDIA.put(key, bytes, { httpMetadata: { contentType: output.contentType } });

	const row = await env.DB.prepare("UPDATE media_jobs SET status = 'succeeded', r2_key = ?2, finished_at = ?3 WHERE id = ?1 AND status = 'running' RETURNING id")
		.bind(job.id, key, Date.now())
		.first();
	if (row) await settle(env.DB, job.id);
}

/** Bring a running job up to date with fal. Trouble reaching fal leaves it running for the next poll. */
async function advanceJob(env: Env, job: JobRow): Promise<JobRow> {
	if (job.status !== "running" || !job.request_id || !job.status_url || !job.response_url) return job;
	const falJob: FalJob = { requestId: job.request_id, statusUrl: job.status_url, responseUrl: job.response_url };
	try {
		const status = await falStatus(env, falJob);
		if (status.state !== "COMPLETED") return job;
		if (status.error) await failJob(env, job, true);
		else await completeJob(env, job, falJob);
	} catch (error) {
		console.error("Media job poll failed:", error instanceof Error ? error.message : "unknown");
		return job;
	}
	return (await getJob(env.DB, job.id, job.user_id)) ?? job;
}

/** An open page finishes its own job first. */
const SWEEP_AFTER_MS = 2 * 60 * 1000;
/** Far past any real job. Beyond this, fal lost it or the clip can't be fetched. */
const MAX_JOB_AGE_MS = 60 * 60 * 1000;
/** Each job can mean a clip download, so a run stays small. The next takes the rest. */
const SWEEP_BATCH = 20;

/**
 * Finish jobs nobody is watching, on the 5-minute cron. Oldest first, so a
 * backlog can't starve a job. A job is refunded only on fal's word or past the
 * age limit, and its cost stays reserved, as fal may have run it.
 */
export async function sweepMediaJobs(env: Env, now = Date.now()): Promise<number> {
	const { results } = await env.DB.prepare("SELECT * FROM media_jobs WHERE status = 'running' AND created_at < ?1 ORDER BY created_at LIMIT ?2")
		.bind(now - SWEEP_AFTER_MS, SWEEP_BATCH)
		.all<JobRow & { created_at: number }>();

	for (const job of results) {
		const current = await advanceJob(env, job);
		if (current.status === "running" && now - job.created_at > MAX_JOB_AGE_MS) await failJob(env, job, true);
	}
	return results.length;
}

/** What the Studio page needs to draw itself. A 404 for anyone not allow-listed. */
export async function handleStudio(_request: Request, env: Env, _ctx: ExecutionContext, userId: string): Promise<Response> {
	if (!canUseStudio(env, userId)) return notFound();
	return reply(200, { models: publicModels(env), balance: await balance(env.DB, userId) });
}

/** The aspect ratio to send, or null when the client asked for one the model doesn't offer. */
function aspectFor(model: MediaModel, options: unknown): string | null | undefined {
	if (!model.aspects) return undefined;
	const asked = options && typeof options === "object" ? (options as Record<string, unknown>).aspect : undefined;
	if (asked === undefined) return model.aspects[0];
	return typeof asked === "string" && model.aspects.includes(asked) ? asked : null;
}

/** The voice to send, or null when the client asked for one the model doesn't offer. */
function voiceFor(model: MediaModel, options: unknown): string | null | undefined {
	if (!model.voices) return undefined;
	const asked = options && typeof options === "object" ? (options as Record<string, unknown>).voice : undefined;
	if (asked === undefined) return model.voices[0]!.id;
	return typeof asked === "string" && model.voices.some((v) => v.id === asked) ? asked : null;
}

/** Run a Workers AI model and return its output: Flux's PNG, or Aura's MP3. */
async function runWorkersAi(env: Env, model: MediaModel, prompt: string, voice: string | undefined): Promise<{ bytes: Uint8Array; contentType: string; extension: string }> {
	if (model.kind === "audio") {
		const upstream = await env.AI.run(
			model.endpoint as "@cf/deepgram/aura-1",
			{ text: prompt, speaker: voice, ...model.input } as never,
			{ ...gatewayOptions(env, { route: "speak", model: model.endpoint }), returnRawResponse: true },
		);
		if (!(upstream instanceof Response) || !upstream.ok) throw new Error("Speech failed");
		const bytes = new Uint8Array(await upstream.arrayBuffer());
		if (bytes.byteLength === 0 || bytes.byteLength > MAX_AUDIO_BYTES) throw new Error("Audio size is out of range");
		return { bytes, contentType: "audio/mpeg", extension: "mp3" };
	}
	const result = (await env.AI.run(model.endpoint as "@cf/black-forest-labs/flux-1-schnell", { prompt, ...model.input }, gatewayOptions(env, { route: "image", model: model.endpoint }))) as { image?: unknown };
	if (typeof result.image !== "string") throw new Error("No image");
	const bytes = Uint8Array.from(atob(result.image), (c) => c.charCodeAt(0));
	if (bytes.byteLength === 0 || bytes.byteLength > MAX_IMAGE_BYTES) throw new Error("Image size is out of range");
	return { bytes, contentType: "image/png", extension: "png" };
}

/**
 * Flux Schnell and Aura on Workers AI: free, so no credits or spend move. The
 * output is stored like a paid one, and the job row is written already finished.
 */
async function generateFree(env: Env, userId: string, id: string, model: MediaModel, prompt: string, voice: string | undefined): Promise<Response> {
	let output: Awaited<ReturnType<typeof runWorkersAi>>;
	try {
		output = await runWorkersAi(env, model, prompt, voice);
	} catch (error) {
		console.error("Free generation failed:", error instanceof Error ? error.message : "unknown");
		return reply(502, { error: "This could not be made. Try again.", reason: "generate-failed" });
	}
	const key = `u/${userId}/${id}.${output.extension}`;
	await env.MEDIA.put(key, output.bytes, { httpMetadata: { contentType: output.contentType } });
	const now = Date.now();
	await env.DB.prepare(
		"INSERT INTO media_jobs (id, user_id, model, prompt, status, credits, cost_micros, spend_day, r2_key, created_at, finished_at) VALUES (?1, ?2, ?3, ?4, 'succeeded', 0, 0, ?5, ?6, ?7, ?7)",
	)
		.bind(id, userId, model.id, prompt, spendDay(), key, now)
		.run();
	return reply(200, await jobView(env, (await getJob(env.DB, id, userId)) as JobRow));
}

/** Start an image or a video. POST /api/media/generate, and /api/media/video for the first page. */
export async function handleGenerate(request: Request, env: Env, _ctx: ExecutionContext, userId: string): Promise<Response> {
	if (!canUseStudio(env, userId)) return notFound();

	let prompt: string;
	let body: Record<string, unknown>;
	try {
		body = ((await readJson(request, SMALL_JSON_BYTES)) ?? {}) as Record<string, unknown>;
		prompt = validatePrompt(body);
	} catch (error) {
		if (error instanceof ValidationError) return validationResponse(error);
		if (error instanceof TooLarge) return reply(413, { error: "Request body is too large." });
		return reply(400, { error: "Invalid JSON." });
	}

	const model = mediaModel(body.model);
	if (!model) return reply(422, { error: "Unknown model.", reason: "unknown-model" });
	if (!isUuid(body.id)) return reply(422, { error: "A job id is required.", reason: "bad-id" });
	const id = body.id.toLowerCase();
	// Nothing is charged at a price the person didn't see.
	if (body.quotedCredits !== model.credits) return reply(409, { error: "The price has changed.", reason: "price-changed", credits: model.credits });
	if (!isAvailable(model, env)) return reply(503, { error: "This model isn't available yet.", reason: "model-unavailable" });
	if (model.maxChars && prompt.length > model.maxChars) {
		return reply(422, { error: `This model takes at most ${model.maxChars} characters.`, reason: "prompt-too-long" });
	}
	const aspect = aspectFor(model, body.options);
	if (aspect === null) return reply(422, { error: "Unknown aspect ratio.", reason: "bad-option" });
	const voice = voiceFor(model, body.options);
	if (voice === null) return reply(422, { error: "Unknown voice.", reason: "bad-option" });

	const existing = await env.DB.prepare("SELECT * FROM media_jobs WHERE id = ?1").bind(id).first<JobRow>();
	if (existing) return existing.user_id === userId && existing.deleted_at === null ? reply(200, await jobView(env, existing)) : notFound();

	// Before any money moves, so a refused prompt costs nothing.
	const moderation = await moderatePrompt(env, userId, prompt);
	if (moderation.outcome === "blocked") return reply(403, { error: "This prompt isn't allowed in Studio. No credits were used.", reason: "blocked" });
	if (moderation.outcome === "unavailable") return reply(503, { error: "Studio can't check prompts right now. Try again shortly.", reason: "moderation-unavailable" });

	if (model.provider === "workers-ai") return generateFree(env, userId, id, model, prompt, voice);

	const day = spendDay();
	if (!(await reserveSpend(env.DB, parseCeiling(env.STUDIO_DAILY_SPEND_MICROS), model.costMicros, day))) {
		return reply(503, { error: "Studio has reached its limit for today. Try again tomorrow.", reason: "spend-limit" });
	}

	const held = await hold(env.DB, userId, model.credits, id).catch(async (error) => {
		await releaseSpend(env.DB, model.costMicros, day);
		throw error;
	});
	if (!held.ok || held.replayed) {
		await releaseSpend(env.DB, model.costMicros, day);
		if (held.ok) return reply(409, { error: "This job has already started.", reason: "duplicate" });
		return reply(402, { error: "Not enough credits.", reason: "insufficient-credits" });
	}

	try {
		await env.DB.prepare(
			"INSERT INTO media_jobs (id, user_id, model, prompt, status, credits, cost_micros, spend_day, created_at) VALUES (?1, ?2, ?3, ?4, 'running', ?5, ?6, ?7, ?8)",
		)
			.bind(id, userId, model.id, prompt, model.credits, model.costMicros, day, Date.now())
			.run();
	} catch (error) {
		// No job row means the sweep can't find this hold: give both back now.
		await release(env.DB, id);
		await releaseSpend(env.DB, model.costMicros, day);
		throw error;
	}
	const job = (await getJob(env.DB, id, userId)) as JobRow;

	if (model.provider === "elevenlabs") return generateAudio(env, job, model, prompt, voice);

	try {
		const submitted = await submitFal(env, model.endpoint, { prompt, ...model.input, ...(aspect ? { aspect_ratio: aspect } : {}) });
		await env.DB.prepare("UPDATE media_jobs SET request_id = ?2, status_url = ?3, response_url = ?4 WHERE id = ?1")
			.bind(id, submitted.requestId, submitted.statusUrl, submitted.responseUrl)
			.run();
	} catch (error) {
		console.error("Media submit failed:", error instanceof Error ? error.message : "unknown");
		// fal refused it, so nothing ran. Anything else is unclear: the job may
		// be running, so the customer is refunded but the cost stays reserved.
		const refused = error instanceof FalError && error.status !== null && error.status < 500;
		await failJob(env, job, !refused);
		if (error instanceof FalError && error.status === 403) {
			return reply(503, { error: "Studio is unavailable right now.", reason: "provider-locked" });
		}
		return reply(502, { error: "This could not be started. Your credits were returned.", reason: "submit-failed" });
	}

	return reply(202, await jobView(env, (await getJob(env.DB, id, userId)) as JobRow));
}

/**
 * Paid audio from ElevenLabs, made while the request waits. The job is held
 * and recorded first, as for fal, so the sweep can refund it if this Worker
 * stops before the end.
 */
async function generateAudio(env: Env, job: JobRow, model: MediaModel, prompt: string, voice: string | undefined): Promise<Response> {
	let bytes: ArrayBuffer;
	try {
		bytes = await elevenLabsAudio(env, model, prompt, voice);
		if (bytes.byteLength === 0 || bytes.byteLength > MAX_AUDIO_BYTES) throw new ElevenLabsError("Audio size is out of range", null);
	} catch (error) {
		console.error("Audio failed:", error instanceof Error ? error.message : "unknown");
		// ElevenLabs refused it, so nothing ran. Anything else may have been billed.
		const refused = error instanceof ElevenLabsError && error.status !== null && error.status < 500;
		await failJob(env, job, !refused);
		if (error instanceof ElevenLabsError && (error.status === 401 || error.status === 403)) {
			return reply(503, { error: "Studio is unavailable right now.", reason: "provider-locked" });
		}
		return reply(502, { error: "This could not be made. Your credits were returned.", reason: "generate-failed" });
	}
	const key = `u/${job.user_id}/${job.id}.mp3`;
	await env.MEDIA.put(key, bytes, { httpMetadata: { contentType: "audio/mpeg" } });
	const row = await env.DB.prepare("UPDATE media_jobs SET status = 'succeeded', r2_key = ?2, finished_at = ?3 WHERE id = ?1 AND status = 'running' RETURNING id")
		.bind(job.id, key, Date.now())
		.first();
	if (row) await settle(env.DB, job.id);
	return reply(200, await jobView(env, (await getJob(env.DB, job.id, job.user_id)) as JobRow));
}

/** The first Studio page's name for the same route. */
export const handleVideo = handleGenerate;

/**
 * The person's creations, newest first. `before` is the createdAt of the last
 * job of the previous page. Running jobs are listed as they are: the page
 * polls each by id, which is what moves it on.
 */
export async function handleMediaJobs(request: Request, env: Env, _ctx: ExecutionContext, userId: string): Promise<Response> {
	if (!canUseStudio(env, userId)) return notFound();
	const url = new URL(request.url);
	const before = Number(url.searchParams.get("before") ?? Number.MAX_SAFE_INTEGER);
	if (!Number.isSafeInteger(before) || before < 0) return reply(422, { error: "Invalid cursor.", reason: "bad-cursor" });
	const { results } = await env.DB.prepare("SELECT * FROM media_jobs WHERE user_id = ?1 AND deleted_at IS NULL AND created_at < ?2 ORDER BY created_at DESC LIMIT ?3")
		.bind(userId, before, LIST_LIMIT + 1)
		.all<JobRow>();
	const page = results.slice(0, LIST_LIMIT);
	const jobs = await Promise.all(page.map((job) => jobView(env, job)));
	const next = results.length > LIST_LIMIT ? page[page.length - 1]!.created_at : null;
	return reply(200, { jobs, next });
}

export async function handleMediaJob(
	request: Request,
	env: Env,
	_ctx: ExecutionContext,
	userId: string,
	[rawId]: readonly string[],
): Promise<Response> {
	if (!canUseStudio(env, userId) || !isUuid(rawId)) return notFound();
	const job = await getJob(env.DB, rawId.toLowerCase(), userId);
	if (!job || job.deleted_at !== null) return notFound();
	if (request.method === "DELETE") {
		if (job.status === "running") return reply(409, { error: "This job is still running." });
		// Keep the key until R2 confirms removal. Repeating a delete in R2 is safe.
		if (job.r2_key) {
			try {
				await env.MEDIA.delete(job.r2_key);
			} catch {
				return reply(503, { error: "Could not delete this creation. Try again." });
			}
		}
		const removed = await env.DB.prepare(
			"UPDATE media_jobs SET deleted_at = ?3, prompt = '', r2_key = NULL WHERE id = ?1 AND user_id = ?2 AND deleted_at IS NULL RETURNING id",
		)
			.bind(job.id, userId, Date.now())
			.first();
		return removed ? new Response(null, { status: 204 }) : notFound();
	}
	const current = await advanceJob(env, job);
	return current.deleted_at === null ? reply(200, await jobView(env, current)) : notFound();
}

/**
 * A generated clip, above the auth gate: the signed URL is the credential.
 * Range requests are what let the player seek.
 */
export async function handleMediaFile(request: Request, env: Env, url: URL): Promise<Response> {
	if (request.method !== "GET" && request.method !== "HEAD") return new Response(null, { status: 405, headers: { allow: "GET, HEAD" } });
	const id = url.pathname.slice(MEDIA_FILE_PREFIX.length).toLowerCase();
	if (!isUuid(id) || !(await verifyMediaUrl(env, id, url))) return new Response("Not found", { status: 404 });

	// A Studio clip, or an image from the chat (the Images library). Both ids
	// are random UUIDs, and the signature already proved who it was minted for.
	const job = await env.DB.prepare("SELECT r2_key, deleted_at FROM media_jobs WHERE id = ?1").bind(id).first<Pick<JobRow, "r2_key" | "deleted_at">>();
	if (job?.deleted_at != null) return new Response("Not found", { status: 404 });
	const key = job?.r2_key ?? (await imageObjectKey(env.DB, id));
	if (!key) return new Response("Not found", { status: 404 });

	const object = await env.MEDIA.get(key, { range: request.headers });
	if (!object) return new Response("Not found", { status: 404 });

	const headers = new Headers({ "accept-ranges": "bytes", "cache-control": "private, max-age=3600" });
	object.writeHttpMetadata(headers);
	headers.set("etag", object.httpEtag);

	const range = object.range as { offset?: number; length?: number } | undefined;
	if (range && request.headers.has("range")) {
		const start = range.offset ?? 0;
		const length = range.length ?? object.size - start;
		headers.set("content-range", `bytes ${start}-${start + length - 1}/${object.size}`);
		headers.set("content-length", String(length));
		return new Response(object.body, { status: 206, headers });
	}
	headers.set("content-length", String(object.size));
	return new Response(object.body, { headers });
}
