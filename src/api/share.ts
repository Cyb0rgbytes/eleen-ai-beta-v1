/**
 * Public links to saved chats: the owner's routes, the public read, and the
 * page at /s/:token (contract in src/shared/share.ts).
 *
 * Nothing here is cached and no page is indexed, so a revoked link is dead on
 * the next request. A link that never existed, was revoked, or whose chat was
 * deleted all answer the same 404.
 */
import type { Env } from "../types";
import { STALE_STREAMING_MS, getConversation } from "../db/conversations";
import { deleteShare, getShare, putShare, readShared, sharedTitle, type ShareRow } from "../db/shares";
import { historyRoute, noContent, notFound, readBody, reply } from "./history";
import { APEX_ORIGIN, isProductionHost } from "../lib/hosts";
import { sendEmail } from "../lib/email";
import { ValidationError, isUuid } from "../lib/validate";
import { SHARE_TOKEN, type ShareInfo } from "../shared/share";

/** Links are opened by strangers, so no address leaks to where they go next. */
const PRIVATE_HEADERS = {
	"cache-control": "no-store",
	"x-robots-tag": "noindex, nofollow",
	"referrer-policy": "no-referrer",
};

function shareUrl(url: URL, token: string): string {
	return `${isProductionHost(url) ? APEX_ORIGIN : url.origin}/s/${token}`;
}

export const handleConversationShare = historyRoute(async (request, env, _ctx, userId, [rawId]) => {
	if (!isUuid(rawId)) return notFound();
	const id = rawId.toLowerCase();
	const conversation = await getConversation(env.DB, userId, id);
	if (!conversation) return notFound();

	const info = (row: ShareRow): ShareInfo => ({
		url: shareUrl(new URL(request.url), row.id),
		leafId: row.leaf_id,
		outdated: row.leaf_id !== conversation.active_leaf_id || row.title !== conversation.title,
		createdAt: row.created_at,
		updatedAt: row.updated_at,
	});

	if (request.method === "GET") {
		const row = await getShare(env.DB, userId, id);
		return reply(200, { share: row && info(row) });
	}

	if (request.method === "DELETE") {
		await deleteShare(env.DB, userId, id);
		return noContent();
	}

	// POST
	const body = await readBody(request, true);
	if (body.leafId !== undefined && !isUuid(body.leafId)) {
		throw new ValidationError([{ field: "leafId", message: "must be a message id" }]);
	}
	const leafId = body.leafId === undefined ? conversation.active_leaf_id : (body.leafId as string).toLowerCase();
	if (!leafId) return reply(409, { error: "This chat has no messages to share yet." });

	const leaf = await env.DB.prepare("SELECT status, created_at FROM messages WHERE id = ? AND conversation_id = ? AND user_id = ?")
		.bind(leafId, id, userId)
		.first<{ status: string; created_at: number }>();
	if (!leaf) return notFound();
	// The link reads the row live, so sharing a reply mid-stream would publish
	// words the owner has not seen yet.
	if (leaf.status === "streaming" && Date.now() - leaf.created_at <= STALE_STREAMING_MS) {
		return reply(409, { error: "This reply is still being written. Share the chat when it is finished." });
	}

	const row = await putShare(env.DB, userId, id, leafId);
	return row ? reply(200, { share: info(row) }) : notFound();
});

/** Anyone with the link; the router has charged the `share` bucket. */
export async function handleShared(_request: Request, env: Env, _ctx: ExecutionContext, _userId: string, [token]: readonly string[]): Promise<Response> {
	const chat = token && SHARE_TOKEN.test(token) ? await readShared(env.DB, token) : null;
	const response = chat ? reply(200, chat) : notFound();
	for (const [name, value] of Object.entries(PRIVATE_HEADERS)) response.headers.set(name, value);
	return response;
}

/**
 * Someone reported a shared chat: the link is emailed to the owner, at most
 * once a day per chat (the idempotency key). 503 while email is off, and the
 * page then opens the reader's own mail app instead.
 */
export async function handleShareReport(request: Request, env: Env, _ctx: ExecutionContext, _userId: string, [token]: readonly string[]): Promise<Response> {
	if (!token || !SHARE_TOKEN.test(token) || (await sharedTitle(env.DB, token)) === null) return notFound();
	if (!env.OWNER_EMAIL) return reply(503, { error: "Reports by email are off." });
	const result = await sendEmail(env, {
		to: env.OWNER_EMAIL,
		subject: "A shared chat was reported",
		text: `Someone reported this shared chat:\n\n${shareUrl(new URL(request.url), token)}\n\nOpen it to review. Nothing has been removed.`,
		idempotencyKey: `share-report/${token}/${new Date().toISOString().slice(0, 10)}`,
	});
	return result === "sent" ? noContent() : reply(503, { error: "The report could not be sent." });
}

const SHARE_PAGE = /^\/(?:s\/([^/]+)|share(?:\.html)?)\/?$/;

/** The token in a page path, "" for the page's own file name, or null for any other path. */
export function sharePageToken(pathname: string): string | null {
	const match = SHARE_PAGE.exec(pathname);
	return match ? (match[1] ?? "") : null;
}

/**
 * The page. Its script fetches the chat; the title goes into the document
 * here because link previews don't run scripts. HTMLRewriter escapes it.
 */
export async function sharePage(request: Request, env: Env, token: string): Promise<Response> {
	const title = SHARE_TOKEN.test(token) ? await sharedTitle(env.DB, token) : null;
	// A plain GET: the visitor's If-None-Match is for a page with another title.
	const asset = await env.ASSETS.fetch(new Request(new URL("/share", request.url)));
	const page = new Response(asset.body, { status: title === null ? 404 : asset.status, headers: asset.headers });
	page.headers.delete("etag");
	page.headers.set("content-type", "text/html; charset=utf-8");
	for (const [name, value] of Object.entries(PRIVATE_HEADERS)) page.headers.set(name, value);
	if (request.method === "HEAD") return new Response(null, page);
	if (!title) return page;
	return new HTMLRewriter()
		.on("title", { element: (element) => void element.setInnerContent(`${title} - EleenAI`) })
		.on('meta[property="og:title"]', { element: (element) => void element.setAttribute("content", title) })
		.transform(page);
}
