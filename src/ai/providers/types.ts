/**
 * The shape every chat provider implements.
 */
import { ChatMessage } from "../../types";
import { ModelSpec } from "../registry";

export interface ProviderRequest {
	messages: ChatMessage[];
	maxTokens: number;
	/** Label for the gateway log: "chat", "mcp", … */
	route: string;
	/** Who the call is for, on the gateway log (spend policies key on it). Never a name or email. */
	userId?: string;
	/** The caller's plan, on the gateway log. */
	plan?: string;
	/**
	 * Images for the newest user turn (M5.2). Only ever set for a model whose
	 * registry entry has `vision`; other models get a text description instead.
	 */
	images?: ImagePart[];
}

/** An uploaded image, base64, for a vision model. */
export interface ImagePart {
	mimeType: string;
	data: string;
}

export interface ChatRun {
	/** The provider's raw SSE bytes. */
	stream: ReadableStream<Uint8Array>;
	spec: ModelSpec;
}
