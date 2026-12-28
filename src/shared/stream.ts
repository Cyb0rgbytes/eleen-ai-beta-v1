/**
 * The v2 chat stream, as types both ends agree on.
 *
 * src/ai/sse.ts encodes these; web/src/api/stream.ts decodes them. Each
 * event is one SSE frame, `event: <name>` then `data: <json>`.
 */
import type { ActivityPayload, PlanPayload } from "./activity";
import type { ModelTier } from "./models";

export type Protocol = 1 | 2;

export interface MetaPayload {
	model?: string;
	tier?: ModelTier;
	protocol: 2;
	/**
	 * Present only when the turn is being saved (signed in, history on): the
	 * ids the server minted, so the client can address the conversation and
	 * the new messages without a second request. See SavedTurnMeta.
	 */
	conversationId?: string;
	/** Absent on a regenerate, which adds no user turn. */
	userMessageId?: string;
	assistantMessageId?: string;
	/** Compare (M5.4), saved: the id every lane's reply shares. */
	compareGroup?: string;
	lane?: number;
	/**
	 * S2: the turn carried text from outside the conversation (an uploaded
	 * file or image) or was hardened as a likely injection, so the reply may
	 * have been steered by someone other than the user. The client then asks
	 * before acting on anything in it, such as an [IMG_GEN] request. Sent
	 * only when true.
	 */
	contained?: true;
	/**
	 * How many of the oldest turns were left out so the conversation fits the
	 * plan's context cap (src/ai/meter.ts). Sent only when some were.
	 */
	trimmed?: number;
	/** Web search and pages read for this turn (src/ai/search.ts). Sent only when one was asked for. */
	search?: SearchMeta;
	/** The reply's code may be checked when it ends (src/shared/check.ts). Sent only when true. */
	codeCheck?: true;
}

export interface WebSource {
	title: string;
	url: string;
}

/**
 * used: results reached the model. limited: the hourly search allowance was
 * spent. failed: the search or every page read failed. In each case but
 * `used` the reply is made without web results.
 */
export interface SearchMeta {
	status: "used" | "limited" | "failed";
	query?: string;
	sources?: WebSource[];
}

/**
 * Compare (M5.4): a request with `compare: [a, b, c?]` gets one stream that
 * multiplexes 2 or 3 replies. Every event then carries `lane`, the index of
 * its model in `compare`; each lane has its own meta, tokens, usage, error
 * and `done`, and the stream ends with one `done` without a lane. Without
 * `compare` no event carries `lane`, so the stream is byte-identical to before.
 */
export interface Laned {
	lane?: number;
}

/** Most lanes a compare request may ask for. */
export const MAX_COMPARE_LANES = 3;

export interface TextPayload extends Laned {
	text: string;
}

export interface UsagePayload extends Laned {
	promptTokens?: number;
	completionTokens?: number;
}

/** What the reply cost, sent before `done` when credits were charged. */
export interface CreditsPayload extends Laned {
	charged: number;
	/** Credits left afterwards (allowance and purchased together). */
	balance: number;
}

export interface ErrorPayload extends Laned {
	message: string;
	/**
	 * With `activity` on, a refusal can come after the stream has opened. It
	 * then carries what the HTTP answer would have: its status and the fields
	 * of its body (ModelForbiddenBody), and Retry-After in seconds.
	 */
	status?: number;
	reason?: string;
	needed?: number;
	balance?: number;
	retryAfter?: number;
}

export type StreamEvent =
	| { type: "meta"; data: MetaPayload }
	| { type: "reasoning"; data: TextPayload }
	| { type: "token"; data: TextPayload }
	| { type: "usage"; data: UsagePayload }
	| { type: "credits"; data: CreditsPayload }
	| { type: "error"; data: ErrorPayload }
	| { type: "plan"; data: PlanPayload & Laned }
	| { type: "activity"; data: ActivityPayload & Laned }
	| { type: "done"; data: Laned };

export type StreamEventName = StreamEvent["type"];

export const STREAM_EVENT_NAMES: readonly StreamEventName[] = [
	"meta",
	"reasoning",
	"token",
	"usage",
	"credits",
	"error",
	"plan",
	"activity",
	"done",
];
