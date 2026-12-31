/**
 * Transactional email through Resend's HTTP API (docs/INTEGRATIONS.md). Off
 * until RESEND_API_KEY and EMAIL_FROM are both set. Never throws, and never
 * logs an address or a body.
 */

export interface EmailEnv {
	/** Secret. A "sending access" key limited to this domain. */
	RESEND_API_KEY?: string;
	/** "Name <address@verified-domain>". */
	EMAIL_FROM?: string;
	EMAIL_REPLY_TO?: string;
}

export interface Email {
	to: string;
	subject: string;
	text: string;
	html?: string;
	replyTo?: string;
	/** Same key within 24 hours = sent once, however often it is retried. */
	idempotencyKey: string;
}

export type EmailResult = "sent" | "off" | "failed";

const ENDPOINT = "https://api.resend.com/emails";
const ATTEMPTS = 3;
const TIMEOUT_MS = 8000;

export const emailOn = (env: EmailEnv): boolean => Boolean(env.RESEND_API_KEY && env.EMAIL_FROM);

export async function sendEmail(
	env: EmailEnv,
	email: Email,
	fetcher: typeof fetch = fetch,
	wait: (ms: number) => Promise<unknown> = (ms) => new Promise((done) => setTimeout(done, ms)),
): Promise<EmailResult> {
	if (!emailOn(env)) return "off";
	const body = JSON.stringify({
		from: env.EMAIL_FROM,
		to: [email.to],
		subject: email.subject.replace(/[\r\n]+/g, " ").slice(0, 200),
		text: email.text,
		...(email.html ? { html: email.html } : {}),
		...((email.replyTo ?? env.EMAIL_REPLY_TO) ? { reply_to: email.replyTo ?? env.EMAIL_REPLY_TO } : {}),
	});
	let status = 0;
	for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
		if (attempt) await wait(500 * 2 ** (attempt - 1));
		try {
			const response = await fetcher(ENDPOINT, {
				method: "POST",
				headers: {
					authorization: `Bearer ${env.RESEND_API_KEY}`,
					"content-type": "application/json",
					"idempotency-key": email.idempotencyKey.slice(0, 256),
				},
				body,
				signal: AbortSignal.timeout(TIMEOUT_MS),
			});
			await response.body?.cancel();
			if (response.ok) return "sent";
			status = response.status;
			// Only a busy or broken provider is worth another try.
			if (status !== 429 && status < 500) break;
		} catch {
			status = 0;
		}
	}
	console.error("Email failed", { status });
	return "failed";
}
