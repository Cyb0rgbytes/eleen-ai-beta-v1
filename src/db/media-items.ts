/**
 * The Images library (workspace, 2026-12): images a signed-in user generated
 * in chat, kept in the MEDIA bucket, listed next to Studio's finished videos.
 */
import type { MediaItem } from "../shared/workspace";
import { signMediaUrl } from "../media/signed";
import { ensureUser } from "./users";
import { Env } from "../types";

/** How many the Images page shows; older ones stay stored. */
export const MEDIA_PAGE = 200;

export function imageKey(userId: string, id: string): string {
	return `i/${userId}/${id}`;
}

/** Store a generated image and record it. Never throws: the chat already has the image. */
export async function saveGeneratedImage(
	env: Env,
	userId: string,
	image: { bytes: Uint8Array; contentType: string; prompt: string; model: string },
	now = Date.now(),
): Promise<string | null> {
	const id = crypto.randomUUID();
	const key = imageKey(userId, id);
	try {
		// A user who signed in but never opened a history route has no row yet.
		await ensureUser(env.DB, userId);
		await env.MEDIA.put(key, image.bytes, { httpMetadata: { contentType: image.contentType } });
		await env.DB.prepare(
			`INSERT INTO media_items (id, user_id, kind, prompt, model, r2_key, content_type, created_at)
			VALUES (?1, ?2, 'image', ?3, ?4, ?5, ?6, ?7)`,
		)
			.bind(id, userId, image.prompt.slice(0, 4000), image.model, key, image.contentType, now)
			.run();
		return id;
	} catch (error) {
		console.error("Saving a generated image failed:", error instanceof Error ? error.message : "unknown");
		await env.MEDIA.delete(key).catch(() => {});
		return null;
	}
}

interface ItemRow {
	id: string;
	kind: "image" | "video";
	prompt: string;
	model: string;
	created_at: number;
}

/** The caller's images and finished Studio videos, newest first, each with a signed URL. */
export async function listMedia(env: Env, userId: string): Promise<MediaItem[]> {
	const { results } = await env.DB.prepare(
		`SELECT id, kind, prompt, model, created_at FROM (
			SELECT id, 'image' AS kind, prompt, model, created_at FROM media_items WHERE user_id = ?1
			UNION ALL
			SELECT id, 'video' AS kind, prompt, model, created_at
				FROM media_jobs WHERE user_id = ?1 AND deleted_at IS NULL AND status = 'succeeded' AND r2_key IS NOT NULL
		) ORDER BY created_at DESC LIMIT ?2`,
	)
		.bind(userId, MEDIA_PAGE)
		.all<ItemRow>();

	const items: MediaItem[] = [];
	for (const row of results) {
		const url = await signMediaUrl(env, row.id);
		if (!url) continue;
		items.push({ id: row.id, kind: row.kind, prompt: row.prompt, model: row.model, url, createdAt: row.created_at });
	}
	return items;
}

/** The R2 key of an image, for the signed file route. The signature already proved ownership. */
export async function imageObjectKey(db: D1Database, id: string): Promise<string | null> {
	const row = await db.prepare("SELECT r2_key FROM media_items WHERE id = ?1").bind(id).first<{ r2_key: string }>();
	return row?.r2_key ?? null;
}

/** Delete one of the caller's images. False when it is not theirs. */
export async function deleteImage(env: Env, userId: string, id: string): Promise<boolean> {
	const row = await env.DB.prepare("DELETE FROM media_items WHERE id = ?1 AND user_id = ?2 RETURNING r2_key")
		.bind(id, userId)
		.first<{ r2_key: string }>();
	if (!row) return false;
	await env.MEDIA.delete(row.r2_key).catch(() => {});
	return true;
}
