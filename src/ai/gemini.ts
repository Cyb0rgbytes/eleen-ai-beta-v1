import type { Env } from "../types";

export const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta";

/**
 * Gemini models. `gemini-2.0-flash-exp`, which used to serve every call here,
 * was retired from the API (404 as of 2026-10-16), and the 2.5 family refuses
 * new projects. 3.6-flash answers text, image-input and grounded-search
 * requests once the Google project has prepaid credit; with none, Google
 * answers 402 and search and vision fail.
 */
export const GEMINI_TEXT_MODEL = "gemini-3.6-flash"; // vision, grounded search
export const GEMINI_IMAGE_MODEL = "gemini-3.1-flash-image"; // supports responseModalities: ["IMAGE"]

/**
 * Headers for a Gemini call. The key travels in a header rather than the
 * `?key=` query parameter: query strings land in access logs, proxy logs and
 * error reports.
 */
export function geminiHeaders(env: Env): Record<string, string> {
	return {
		"Content-Type": "application/json",
		"x-goog-api-key": env.GEMINI_API_KEY,
	};
}
