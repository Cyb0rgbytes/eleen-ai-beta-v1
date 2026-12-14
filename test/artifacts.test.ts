import { describe, expect, it } from "vitest";
import { kindInThread, splitArtifacts } from "../src/shared/artifacts";
import { FRAME_CSP } from "../src/artifacts/frame";
import { ARTIFACT_MAX_TOKENS, artifactCap, artifactPrompt } from "../src/artifacts/prompt";
import { defaultForTier, outputCap } from "../src/ai/registry";

const deck = `<artifact kind="slides" title="Q3 review">
<!DOCTYPE html><html><body><section>Hi</section></body></html>
</artifact>`;

describe("splitArtifacts", () => {
	it("cuts a complete artifact out of the reply, keeping the text around it", () => {
		const { text, artifacts } = splitArtifacts(`Here is your deck.\n${deck}\nPress → to move.`);
		expect(text.replace(/\s+/g, " ").trim()).toBe("Here is your deck. Press → to move.");
		expect(artifacts).toEqual([
			{ kind: "slides", title: "Q3 review", html: "<!DOCTYPE html><html><body><section>Hi</section></body></html>", complete: true },
		]);
	});

	it("marks one still streaming as incomplete and holds back a half-written tag", () => {
		const streaming = splitArtifacts(`Building it.\n<artifact kind="app" title="Timer">\n<!DOCTYPE html><html>`, { streaming: true });
		expect(streaming.text.trim()).toBe("Building it.");
		expect(streaming.artifacts[0]).toMatchObject({ kind: "app", title: "Timer", complete: false });
		expect(splitArtifacts("Here it comes <arti", { streaming: true }).text).toBe("Here it comes ");
		expect(splitArtifacts("a < b", { streaming: false }).text).toBe("a < b");
	});

	it("unwraps a code fence, falls back to a doc for an unknown kind, and caps the title", () => {
		const { artifacts } = splitArtifacts(
			`<artifact kind='poster' title='${"x".repeat(200)}'>\n\`\`\`html\n<p>Hi</p>\n\`\`\`\n</artifact>`,
		);
		expect(artifacts[0]).toMatchObject({ kind: "doc", html: "<p>Hi</p>", complete: true });
		expect(artifacts[0]!.title).toHaveLength(120);
	});

	it("finds several, in order", () => {
		const { artifacts } = splitArtifacts(`${deck}\nand\n${deck.replace("slides", "sheet").replace("Q3 review", "Budget")}`);
		expect(artifacts.map((a) => a.title)).toEqual(["Q3 review", "Budget"]);
	});
});

describe("kindInThread", () => {
	it("is the latest artifact's kind in the earlier replies, or null", () => {
		expect(kindInThread(["plain", deck, '<artifact title="t" kind="data">x</artifact>'])).toBe("data");
		expect(kindInThread(["plain", "no artifact"])).toBeNull();
	});
});

describe("the preview frame's policy", () => {
	it("is sandboxed without same-origin, with no way to send data out", () => {
		expect(FRAME_CSP).toContain("sandbox allow-scripts allow-modals");
		expect(FRAME_CSP).not.toContain("allow-same-origin");
		expect(FRAME_CSP).toContain("connect-src 'none'");
		expect(FRAME_CSP).toContain("img-src data: blob:");
		expect(FRAME_CSP).toContain("form-action 'none'");
		expect(FRAME_CSP).toContain("frame-ancestors 'self'");
		expect(FRAME_CSP).not.toMatch(/https:(?!\/\/cdn\.jsdelivr\.net\/npm\/chart\.js@4\.4\.1\/dist\/)/);
	});
});

describe("artifact prompt and cap", () => {
	it("names the kind and the format", () => {
		const prompt = artifactPrompt("slides");
		expect(prompt).toContain('<artifact kind="slides"');
		expect(prompt).toContain("slide deck");
	});

	it("raises a signed-in caller's cap to fit a whole file, never a guest's, and keeps a ceiling", () => {
		const fast = defaultForTier("fast");
		expect(artifactCap(fast, "user_1")).toBe(Math.max(outputCap(fast, "user_1"), ARTIFACT_MAX_TOKENS));
		expect(artifactCap(fast, "guest")).toBe(outputCap(fast, "guest"));
		expect(artifactCap(fast, "user_1", 1024)).toBe(1024);
	});
});
