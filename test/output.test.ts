import { describe, expect, it } from "vitest";
import { replyText } from "../src/ai/output";

describe("replyText", () => {
	it("reads the OpenAI shape the current catalog answers with", () => {
		expect(replyText({ choices: [{ message: { role: "assistant", content: "51" } }] })).toBe("51");
	});

	it("still reads the older { response } shape", () => {
		expect(replyText({ response: "51" })).toBe("51");
	});

	it("prefers a non-empty response, then falls back to choices", () => {
		expect(replyText({ response: "", choices: [{ message: { content: "x" } }] })).toBe("x");
	});

	it("is empty for anything else", () => {
		expect(replyText(null)).toBe("");
		expect(replyText("text")).toBe("");
		expect(replyText({ choices: [] })).toBe("");
		expect(replyText({ choices: [{ message: { content: null } }] })).toBe("");
	});
});
