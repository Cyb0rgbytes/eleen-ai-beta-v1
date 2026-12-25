/** Reading request bodies that come from outside with a hard size limit. */

export class TooLarge extends Error {}

/** The body is not JSON. */
export class MalformedJson extends Error {}

/** Most JSON a route reads: chat's 40 messages of 8,000 characters, however they are escaped. */
export const MAX_JSON_BYTES = 3 * 1024 * 1024;
/** For routes whose fields are all short. */
export const SMALL_JSON_BYTES = 256 * 1024;

/**
 * The body, read with a hard cap. Content-Length is checked first as a fast
 * path, but a chunked body has none, so the stream itself is counted too.
 */
export async function readCapped(request: Request, max: number): Promise<Uint8Array> {
	const declared = Number(request.headers.get("content-length"));
	if (Number.isFinite(declared) && declared > max) throw new TooLarge();
	if (!request.body) return new Uint8Array();
	const reader = request.body.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		total += value.byteLength;
		if (total > max) {
			await reader.cancel().catch(() => {});
			throw new TooLarge();
		}
		chunks.push(value);
	}
	const out = new Uint8Array(total);
	let offset = 0;
	for (const chunk of chunks) {
		out.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return out;
}

/** The body as JSON, read with a hard cap: `request.json()` would buffer any size. */
export async function readJson(request: Request, max = MAX_JSON_BYTES): Promise<unknown> {
	const bytes = await readCapped(request, max);
	try {
		return JSON.parse(new TextDecoder().decode(bytes));
	} catch {
		throw new MalformedJson();
	}
}

/** The answer to a body that could not be read (413 or 400), or null for any other error. */
export function bodyErrorResponse(error: unknown): Response | null {
	const [status, message] =
		error instanceof TooLarge ? [413, "Request body is too large."] : error instanceof MalformedJson ? [400, "Malformed JSON."] : [0, ""];
	return status ? new Response(JSON.stringify({ error: message }), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } }) : null;
}
