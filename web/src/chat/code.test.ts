/** Code blocks in a reply (code.ts, code-tools.ts): framed as they stream, finished once closed. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAssistantMessage } from "./render";
import { renderMarkdown } from "./markdown";
import { downloadName, languageName } from "./code-tools";
import { LONG_BLOCK_LINES, codeText } from "./code";
import { CODE_STRINGS } from "../i18n/code";

afterEach(() => vi.useRealTimers());

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
const lines = (n: number) => Array.from({ length: n }, (_, i) => `const a${i} = ${i};`).join("\n");
const codeOf = (source: string) => renderMarkdown(source).querySelector<HTMLElement>("code")!;

describe("the fence line", () => {
	it.each([
		["```ts src/app.ts\nx\n```", "ts", "src/app.ts"],
		["```ts:src/app.ts\nx\n```", "ts", "src/app.ts"],
		['```js title="app.js"\nx\n```', "js", "app.js"],
		["```docker Dockerfile\nx\n```", "docker", "Dockerfile"],
		["```py\nx\n```", "py", undefined],
		["```py some words\nx\n```", "py", undefined],
		["```ts ../../etc/passwd\nx\n```", "ts", undefined],
		['```ts <img/src=x>\nx\n```', "ts", undefined],
	])("%j", (source, lang, file) => {
		const code = codeOf(source);
		expect([code.dataset.lang, code.dataset.file]).toEqual([lang, file]);
	});

	it("names a download after the file, or by its language", () => {
		expect(downloadName(codeOf("```ts src/app.ts\nx\n```"))).toBe("app.ts");
		expect(downloadName(codeOf("```python\nx\n```"))).toBe("code.py");
		expect(downloadName(codeOf("```\nx\n```"))).toBe("code.txt");
		expect(downloadName(codeOf("```constructor\nx\n```"))).toBe("code.txt");
		expect(languageName("ts")).toBe("TypeScript");
		expect(languageName("brainfuck")).toBe("brainfuck");
	});
});

describe("a block in a reply", () => {
	it("is framed while it streams, and kept once it has closed", async () => {
		const view = createAssistantMessage();
		document.body.append(view.root);
		const frame = () => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
		view.update("Look:\n```ts src/a.ts\nconst a = 1;");
		await frame();
		expect(view.root.querySelector(".code-file")?.textContent).toBe("src/a.ts");
		await settle();

		const closed = "Look:\n```ts src/a.ts\nconst a = 1;\n```\nand then";
		view.update(closed);
		await frame();
		const block = view.root.querySelector(".code-block")!;
		expect(block.querySelector(".code-lang")?.textContent).toBe("TypeScript");
		expect(block.querySelector(".tok-keyword")?.textContent).toBe("const");
		expect(block.querySelector(".fresh")).toBeNull();

		view.update(`${closed} more`);
		await frame();
		expect(view.root.querySelector(".code-block")).toBe(block);
		view.finish(`${closed} more.`);
		expect(view.root.querySelectorAll(".code-block")).toHaveLength(1);
		expect(view.root.querySelector(".code-block")).toBe(block);
		// Run, Wrap and Download.
		expect(block.querySelectorAll(".code-tool")).toHaveLength(3);
		view.root.remove();
	});

	it("numbers lines without putting the numbers in the text", async () => {
		const view = createAssistantMessage();
		view.finish(`\`\`\`ts\n${lines(5)}\n\`\`\``);
		await settle();
		expect(view.root.querySelector<HTMLElement>(".code-gutter")!.dataset.lines).toBe("1\n2\n3\n4\n5");
		expect(codeText(view.root.querySelector(".code-copy")!)).toBe(lines(5));
		expect(view.root.querySelector("pre")!.textContent).toBe(lines(5));
	});

	it("folds a long block and shows all of it on request", async () => {
		const view = createAssistantMessage();
		view.finish(`\`\`\`ts\n${lines(LONG_BLOCK_LINES + 1)}\n\`\`\`\n\n\`\`\`ts\n${lines(LONG_BLOCK_LINES)}\n\`\`\``);
		await settle();
		const [long, short] = [...view.root.querySelectorAll(".code-block")];
		const more = long!.querySelector<HTMLButtonElement>(".code-more")!;
		expect(long!.classList.contains("is-collapsed")).toBe(true);
		expect(more.textContent).toBe("Show all 31 lines");
		more.click();
		expect(long!.classList.contains("is-collapsed")).toBe(false);
		expect(more.getAttribute("aria-expanded")).toBe("true");
		expect(short!.querySelector(".code-more")).toBeNull();
	});

	it("wraps on request, and says so", async () => {
		const view = createAssistantMessage();
		view.finish("```ts\nconst a = 1;\n```");
		await settle();
		const wrap = view.root.querySelector<HTMLButtonElement>(".code-tool[aria-pressed]")!;
		expect(wrap.getAttribute("aria-pressed")).toBe("false");
		wrap.click();
		expect(wrap.getAttribute("aria-pressed")).toBe("true");
		expect(view.root.querySelector(".code-block")!.classList.contains("is-wrapped")).toBe(true);
	});

	it("has every string in Arabic", () => {
		expect(CODE_STRINGS.ar.showAll).toContain("{count}");
		expect(Object.keys(CODE_STRINGS.ar)).toEqual(Object.keys(CODE_STRINGS.en));
	});
});
