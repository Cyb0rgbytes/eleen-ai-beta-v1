/** Removes what must never reach an error tracker. Pure, shared by the Worker and the browser. */

const PATTERNS: [RegExp, string][] = [
	[/[\w.+-]+@[\w-]+\.[\w.-]+/g, "[email]"],
	[/\beyJ[\w-]+\.[\w-]+\.[\w-]*/g, "[token]"],
	[/\b(?:sk|pk|re|whsec|phc|phx)_[\w-]{8,}/g, "[key]"],
	[/\bBearer\s+\S+/gi, "Bearer [token]"],
	// Share links, invites and signed URLs: the secret is in the address.
	[/\/(s|invite|join)\/[\w-]{8,}/g, "/$1/[token]"],
	[/\?[^\s"')]+/g, ""],
];

export function scrubText(text: string, max = 300): string {
	let out = text;
	for (const [pattern, replacement] of PATTERNS) out = out.replace(pattern, replacement);
	return out.slice(0, max);
}

interface ErrorEvent {
	message?: string;
	transaction?: string;
	request?: unknown;
	user?: unknown;
	extra?: unknown;
	breadcrumbs?: unknown;
	server_name?: string;
	exception?: { values?: { value?: string }[] };
}

/** Keeps the error's type, message (scrubbed) and stack. Drops everything about the person or the request body. */
export function scrubEvent<T extends ErrorEvent>(event: T): T {
	delete event.user;
	delete event.extra;
	delete event.breadcrumbs;
	delete event.server_name;
	const request = event.request as { url?: string; method?: string } | undefined;
	if (request) event.request = { method: request.method, url: request.url && scrubText(request.url) };
	if (event.message) event.message = scrubText(event.message);
	if (event.transaction) event.transaction = scrubText(event.transaction);
	for (const value of event.exception?.values ?? []) if (value.value) value.value = scrubText(value.value);
	return event;
}
