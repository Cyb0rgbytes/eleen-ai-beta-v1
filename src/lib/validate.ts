/**
 * Request body validation.
 *
 * The existing `content-length` checks in src/index.ts are advisory at best: a
 * chunked request omits the header entirely and sails past them. These
 * functions validate the parsed body, which is the only thing that reflects
 * what was actually sent.
 */
import { ChatMessage } from "../types";
import { resolveModel } from "../ai/registry";
import { Protocol, isProtocol } from "../ai/sse";
import { MAX_COMPARE_LANES } from "../shared/stream";
import { MAX_FILES_PER_TURN } from "../shared/files";
import { ARTIFACT_KINDS, isArtifactKind, type ArtifactKind } from "../shared/artifacts";

export const MAX_MESSAGES = 40;
export const MAX_CONTENT_CHARS = 8000;
/** The largest base64 image the vision route accepts. */
export const MAX_ATTACHMENT_B64 = 7 * 1024 * 1024;
export const MAX_ATTACHMENT_NAME_CHARS = 128;
export const MAX_PROMPT_CHARS = 2000;
export const MAX_QUERY_CHARS = 1000;

/**
 * Reduce a client-supplied file name to something safe to show a model.
 *
 * The name is attacker-controlled text that lands in the prompt, so it loses
 * control and bidi-override characters (which can visually reorder text) and
 * the brackets and quotes that would let it imitate a prompt delimiter.
 */
export function sanitizeAttachmentName(raw: unknown): string {
	if (typeof raw !== "string") return "attachment";
	const cleaned = raw
		.replace(/[\u0000-\u001f\u007f​-‏‪-‮⁦-⁩﻿]/g, "")
		.replace(/[<>\[\]{}"'`]/g, "")
		.replace(/\s+/g, " ")
		.trim()
		.slice(0, MAX_ATTACHMENT_NAME_CHARS);
	return cleaned || "attachment";
}

const ALLOWED_ROLES = new Set(["user", "assistant"]);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Every id the history API mints is a random UUID, so anything else cannot
 * name a row and is refused before it reaches a query.
 */
export function isUuid(value: unknown): value is string {
	return typeof value === "string" && UUID.test(value);
}

export interface ValidationFailure {
	field: string;
	message: string;
}

export class ValidationError extends Error {
	constructor(public readonly failures: ValidationFailure[]) {
		super(failures.map((f) => `${f.field}: ${f.message}`).join("; "));
		this.name = "ValidationError";
	}
}

/** 422 rather than 400: the body parsed as JSON but is semantically wrong. */
export function validationResponse(error: ValidationError): Response {
	return new Response(
		JSON.stringify({ error: "Invalid request body.", details: error.failures }),
		{ status: 422, headers: { "content-type": "application/json" } },
	);
}

function requireString(
	value: unknown,
	field: string,
	max: number,
	failures: ValidationFailure[],
): string {
	if (typeof value !== "string") {
		failures.push({ field, message: "must be a string" });
		return "";
	}
	const trimmed = value.trim();
	if (!trimmed) {
		failures.push({ field, message: "must not be empty" });
		return "";
	}
	if (value.length > max) {
		failures.push({ field, message: `must be at most ${max} characters` });
		return trimmed.slice(0, max);
	}
	return trimmed;
}

export function validateChatBody(raw: unknown): {
	messages: ChatMessage[];
	mode?: string;
	/** A registry model id or tier name. Absent means the default model. */
	model?: string;
	/** Stream encoding; absent means the published v1 framing. */
	protocol?: Protocol;
	/** The user asked by voice, so the reply will be read aloud. */
	voice?: boolean;
	/** Sent from Studio's chat: the assistant may propose a creation. */
	studio?: boolean;
	/** Saved chat ids (src/shared/history.ts). Only acted on for a saved turn. */
	conversationId?: string;
	parentId?: string | null;
	replyTo?: string;
	/** M5.4: 2–3 distinct registry model ids answering side by side. */
	compare?: string[];
	/** Uploaded file ids for this turn, deduplicated and lowercased. */
	files?: string[];
	/** Make or edit an artifact of this kind (2026-12, src/shared/artifacts.ts). */
	artifact?: ArtifactKind;
	/** The user pressed Search: search the web for this turn (src/ai/search.ts). */
	search?: boolean;
	/** Stream plan and activity events (src/shared/activity.ts). Protocol 2 only. */
	activity?: boolean;
} {
	const failures: ValidationFailure[] = [];
	const body = (raw ?? {}) as Record<string, unknown>;

	if (!Array.isArray(body.messages)) {
		throw new ValidationError([{ field: "messages", message: "must be an array" }]);
	}

	// A regenerate names the turn to answer again and sends no messages: the
	// server already has them. Anything else needs at least one message.
	const regenerate = isUuid(body.replyTo);

	if (body.conversationId !== undefined && !isUuid(body.conversationId)) {
		failures.push({ field: "conversationId", message: "must be a conversation id" });
	}
	if (body.parentId !== undefined && body.parentId !== null && !isUuid(body.parentId)) {
		failures.push({ field: "parentId", message: "must be a message id or null" });
	}
	if (body.replyTo !== undefined) {
		if (!regenerate) failures.push({ field: "replyTo", message: "must be a message id" });
		if (body.conversationId === undefined) {
			failures.push({ field: "replyTo", message: "requires conversationId" });
		}
		if (body.parentId !== undefined) {
			failures.push({ field: "replyTo", message: "cannot be combined with parentId" });
		}
	}

	if (body.messages.length === 0 && !regenerate) {
		failures.push({ field: "messages", message: "must not be empty" });
	}
	if (body.messages.length > MAX_MESSAGES) {
		failures.push({ field: "messages", message: `must contain at most ${MAX_MESSAGES} entries` });
	}

	const messages: ChatMessage[] = [];

	body.messages.slice(0, MAX_MESSAGES).forEach((entry, index) => {
		const message = (entry ?? {}) as Record<string, unknown>;
		const role = message.role;

		// A client-supplied system message is dropped rather than rejected: the
		// handler unconditionally prepends the real system prompt anyway, so
		// silently discarding it is both safe and kinder to older clients.
		if (role === "system") return;

		if (typeof role !== "string" || !ALLOWED_ROLES.has(role)) {
			failures.push({
				field: `messages[${index}].role`,
				message: 'must be "user" or "assistant"',
			});
			return;
		}
		if (typeof message.content !== "string") {
			failures.push({ field: `messages[${index}].content`, message: "must be a string" });
			return;
		}
		if (message.content.length > MAX_CONTENT_CHARS) {
			failures.push({
				field: `messages[${index}].content`,
				message: `must be at most ${MAX_CONTENT_CHARS} characters`,
			});
			return;
		}

		messages.push({ role: role as ChatMessage["role"], content: message.content });
	});

	// Inline base64 attachments are retired (final audit #1): each one cost a
	// Gemini vision call metered as a single chat request, and their text
	// skipped the injection screen. Files go through POST /api/v1/files and
	// `files` now. An empty array is still accepted, as older examples send it.
	if (body.attachments !== undefined) {
		if (!Array.isArray(body.attachments)) {
			failures.push({ field: "attachments", message: "must be an array" });
		} else if (body.attachments.length) {
			failures.push({
				field: "attachments",
				message: "are no longer accepted: upload with POST /api/v1/files (signed in) and send the ids in files",
			});
		}
	}

	if (body.mode !== undefined && typeof body.mode !== "string") {
		failures.push({ field: "mode", message: "must be a string" });
	}

	// An unknown model is refused here rather than forwarded: the registry is
	// the only source of ids a provider will ever be asked for.
	if (body.model !== undefined) {
		if (typeof body.model !== "string") {
			failures.push({ field: "model", message: "must be a string" });
		} else if (body.model !== "" && resolveModel(body.model) === null) {
			failures.push({ field: "model", message: "is not a known model or tier" });
		}
	}

	if (body.protocol !== undefined && !isProtocol(body.protocol)) {
		failures.push({ field: "protocol", message: "must be 1 or 2" });
	}

	// M5.4 compare: 2 or 3 distinct registry models answer the same turn,
	// multiplexed on one v2 stream. Ids and tier names both resolve, and
	// distinctness is checked on what they resolve to ("fast" and the Fast
	// model's id are the same model). Access is the handler's to check.
	const compare = validateCompare(body, failures);

	if (body.voice !== undefined && typeof body.voice !== "boolean") {
		failures.push({ field: "voice", message: "must be a boolean" });
	}
	if (body.studio !== undefined && typeof body.studio !== "boolean") {
		failures.push({ field: "studio", message: "must be a boolean" });
	}

	// M5.2: uploaded files by id. Ownership is checked by the handler, in R2.
	let files: string[] | undefined;
	if (body.files !== undefined) {
		if (!Array.isArray(body.files)) {
			failures.push({ field: "files", message: "must be an array" });
		} else if (body.files.length > MAX_FILES_PER_TURN) {
			failures.push({ field: "files", message: `must contain at most ${MAX_FILES_PER_TURN} entries` });
		} else if (!body.files.every(isUuid)) {
			failures.push({ field: "files", message: "must be file ids" });
		} else if (body.files.length && regenerate) {
			failures.push({ field: "files", message: "cannot be combined with replyTo" });
		} else {
			files = [...new Set((body.files as string[]).map((id) => id.toLowerCase()))];
		}
	}

	if (body.artifact !== undefined) {
		if (!isArtifactKind(body.artifact)) {
			failures.push({ field: "artifact", message: `must be one of ${ARTIFACT_KINDS.join(", ")}` });
		} else if (body.compare !== undefined) {
			failures.push({ field: "artifact", message: "cannot be combined with compare" });
		}
	}

	if (body.search !== undefined && typeof body.search !== "boolean") {
		failures.push({ field: "search", message: "must be a boolean" });
	}

	if (body.activity !== undefined) {
		if (typeof body.activity !== "boolean") failures.push({ field: "activity", message: "must be a boolean" });
		else if (body.activity && body.protocol !== 2) failures.push({ field: "activity", message: "requires protocol 2" });
	}

	if (failures.length) throw new ValidationError(failures);
	if (!messages.length && !regenerate) {
		throw new ValidationError([
			{ field: "messages", message: "must contain at least one user or assistant message" },
		]);
	}

	return {
		messages,
		mode: body.mode as string | undefined,
		model: typeof body.model === "string" && body.model !== "" ? body.model : undefined,
		protocol: isProtocol(body.protocol) ? body.protocol : undefined,
		voice: body.voice === true ? true : undefined,
		studio: body.studio === true ? true : undefined,
		// Lowercased so a client echoing an id in another case still matches.
		conversationId: isUuid(body.conversationId) ? body.conversationId.toLowerCase() : undefined,
		parentId: isUuid(body.parentId) ? body.parentId.toLowerCase() : body.parentId === null ? null : undefined,
		replyTo: regenerate ? (body.replyTo as string).toLowerCase() : undefined,
		compare,
		files: files?.length ? files : undefined,
		artifact: isArtifactKind(body.artifact) ? body.artifact : undefined,
		search: body.search === true ? true : undefined,
		activity: body.activity === true ? true : undefined,
	};
}

/** M5.4: `compare` as resolved registry ids, or undefined when absent. */
function validateCompare(body: Record<string, unknown>, failures: ValidationFailure[]): string[] | undefined {
	if (body.compare === undefined) return undefined;
	const list = body.compare;
	if (!Array.isArray(list) || list.length < 2 || list.length > MAX_COMPARE_LANES) {
		failures.push({ field: "compare", message: `must be an array of 2 to ${MAX_COMPARE_LANES} models` });
		return undefined;
	}
	const ids: string[] = [];
	list.forEach((entry, index) => {
		const spec = typeof entry === "string" && entry !== "" ? resolveModel(entry) : null;
		if (!spec) failures.push({ field: `compare[${index}]`, message: "is not a known model or tier" });
		else if (ids.includes(spec.id)) failures.push({ field: `compare[${index}]`, message: "repeats a model already listed" });
		else ids.push(spec.id);
	});
	if (body.protocol !== 2) failures.push({ field: "compare", message: "requires protocol 2" });
	if (body.model !== undefined) failures.push({ field: "compare", message: "cannot be combined with model" });
	return ids.length === list.length ? ids : undefined;
}

export function validatePrompt(raw: unknown, field = "prompt", max = MAX_PROMPT_CHARS): string {
	const failures: ValidationFailure[] = [];
	const body = (raw ?? {}) as Record<string, unknown>;
	const value = requireString(body[field], field, max, failures);
	if (failures.length) throw new ValidationError(failures);
	return value;
}

export function validateVisionBody(raw: unknown): {
	image: string;
	mimeType: string;
	question?: string;
} {
	const failures: ValidationFailure[] = [];
	const body = (raw ?? {}) as Record<string, unknown>;

	const image = typeof body.image === "string" ? body.image : "";
	if (!image) failures.push({ field: "image", message: "must be a base64 string" });
	else if (image.length > MAX_ATTACHMENT_B64) {
		failures.push({ field: "image", message: "exceeds the size limit" });
	}

	const mimeType = typeof body.mimeType === "string" ? body.mimeType : "";
	if (!mimeType) failures.push({ field: "mimeType", message: "is required" });
	else if (!/^image\/[a-z0-9.+-]+$/i.test(mimeType)) {
		failures.push({ field: "mimeType", message: "must be an image media type" });
	}

	if (body.question !== undefined && typeof body.question !== "string") {
		failures.push({ field: "question", message: "must be a string" });
	}
	if (typeof body.question === "string" && body.question.length > MAX_CONTENT_CHARS) {
		failures.push({ field: "question", message: `must be at most ${MAX_CONTENT_CHARS} characters` });
	}

	if (failures.length) throw new ValidationError(failures);

	return {
		image,
		mimeType,
		question: typeof body.question === "string" ? body.question : undefined,
	};
}
