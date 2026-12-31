/**
 * Public links to saved chats.
 *
 *   GET    /api/v1/conversations/:id/share   200 { share: ShareInfo | null }
 *   POST   /api/v1/conversations/:id/share   200 { share: ShareInfo }   { leafId? }
 *          Makes the link, or moves an existing one to leafId (the branch on
 *          screen when omitted). 409 while that reply is still being written.
 *   DELETE /api/v1/conversations/:id/share   204: the link stops working at once
 *   GET    /api/v1/shared/:token             200 SharedChat, no sign-in; 404 when revoked
 *
 * The page itself is https://eleenai.xyz/s/:token (web/share.html).
 */

/** 128 random bits, base64url. */
export const SHARE_TOKEN = /^[A-Za-z0-9_-]{22}$/;

/** What the owner sees. */
export interface ShareInfo {
	url: string;
	/** The last message the link shows. */
	leafId: string;
	/** The chat has moved on, or been renamed, since. */
	outdated: boolean;
	createdAt: number;
	updatedAt: number;
}

/** What anyone with the link sees. Never an id, a name, a file or a model's thinking. */
export interface SharedChat {
	title: string;
	sharedAt: number;
	messages: SharedMessage[];
}

export interface SharedMessage {
	role: "user" | "assistant";
	content: string;
	/** How many files were attached. Their names and contents are not shared. */
	attachments?: number;
}
