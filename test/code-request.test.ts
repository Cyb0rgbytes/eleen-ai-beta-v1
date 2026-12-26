/** Which turns get room for a whole file (src/chat/code-request.ts). */
import { describe, expect, it } from "vitest";
import { CODE_MAX_TOKENS, codeCap, wantsCode } from "../src/chat/code-request";
import { MODELS, outputCap } from "../src/ai/registry";

const ask = (content: string, before = "") => [
	...(before ? [{ role: "assistant" as const, content: before }] : []),
	{ role: "user" as const, content },
];

describe("wantsCode", () => {
	it.each(["Write a Python function that checks a password", "fix this bug in my app", "Build a todo app in React", "```js\nx()\n```\nwhy?", "اكتب لي كود بايثون"])("yes: %s", (text) =>
		expect(wantsCode(ask(text))).toBe(true),
	);
	it.each(["Write a poem about the sea", "What is the capital of France?", "Plan a trip to Rome", "Tell me about pythons"])("no: %s", (text) => expect(wantsCode(ask(text))).toBe(false));
	it("follows a thread that is already about code", () => {
		expect(wantsCode(ask("now add a delete button", "```html\n<p>\n```"))).toBe(true);
		expect(wantsCode(ask("thanks!", "```html\n<p>\n```"))).toBe(false);
	});
});

describe("codeCap", () => {
	it("raises a small cap for a signed-in user only, never lowers one, and keeps a ceiling", () => {
		for (const spec of MODELS) {
			expect(codeCap(spec, "user_1")).toBe(Math.max(outputCap(spec, "user_1"), CODE_MAX_TOKENS));
			expect(codeCap(spec, "guest")).toBe(outputCap(spec, "guest"));
			expect(codeCap(spec, "user_1", 512)).toBeLessThanOrEqual(512);
		}
	});
});
