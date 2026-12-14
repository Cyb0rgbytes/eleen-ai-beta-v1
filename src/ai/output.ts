/**
 * The text of a non-streamed Workers AI reply.
 *
 * Older Workers AI models answered `{ response: "…" }`. The current catalog
 * (checked 2026-12-14, including Llama 3.3 70B) answers in the OpenAI shape,
 * `{ choices: [{ message: { content: "…" } }] }`, with no `response` field, so
 * a caller that read only `response` silently got nothing. Read both.
 */
export function replyText(result: unknown): string {
	if (typeof result !== "object" || result === null) return "";
	const { response, choices } = result as { response?: unknown; choices?: unknown };
	if (typeof response === "string" && response) return response;
	if (Array.isArray(choices)) {
		const content = (choices[0] as { message?: { content?: unknown } } | undefined)?.message?.content;
		if (typeof content === "string") return content;
	}
	return typeof response === "string" ? response : "";
}
