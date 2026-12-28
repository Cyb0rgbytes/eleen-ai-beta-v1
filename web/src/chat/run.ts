/**
 * Runs a reply's JavaScript or TypeScript in the sealed frame of
 * src/sandbox/frame.ts and shows what it printed. Loaded on the first Run,
 * with the compiler (sucrase) that turns TypeScript and JSX into JavaScript.
 *
 * Everything shown comes from code a model wrote and goes in as text.
 */
import { transform, type Transform } from "sucrase";
import { tc } from "../i18n/code";
import { draftMessage } from "./ask";

export interface RunResult {
	status: "done" | "failed" | "timeout" | "frozen" | "stopped" | "unavailable";
	ms: number;
	name?: string;
	message?: string;
	/** A package or file the code asked for. */
	missing?: string;
	line?: number;
}
export interface RunLog {
	level: string;
	text: string;
	cut: boolean;
}

const CODE_LIMIT = 65_536;
/** How long the frame may take to load. */
const LOAD_MS = 10_000;
/** The frame ends a run after 5 s. Past this it has crashed or frozen, as when memory runs out. */
const FROZEN_MS = 7_000;

/** Plain JavaScript with the same line numbers. Throws a SyntaxError. */
export function compile(source: string, extension: string): string {
	const transforms: Transform[] = ["imports"];
	if (extension === "ts" || extension === "tsx") transforms.push("typescript");
	if (extension === "jsx" || extension === "tsx") transforms.push("jsx");
	return transform(source, { transforms, production: true }).code;
}

export function runCode(code: string, onLog: (log: RunLog) => void, signal: AbortSignal): Promise<RunResult> {
	return new Promise((resolve) => {
		const started = performance.now();
		const frame = document.createElement("iframe");
		frame.setAttribute("sandbox", "allow-scripts");
		frame.referrerPolicy = "no-referrer";
		frame.hidden = true;
		frame.title = tc("run");
		frame.src = "/code-frame";

		const finish = (result: RunResult) => {
			clearTimeout(timer);
			window.removeEventListener("message", receive);
			signal.removeEventListener("abort", stop);
			// Removing the frame ends its worker as well.
			frame.remove();
			resolve(result);
		};
		const early = (status: RunResult["status"]) => finish({ status, ms: Math.round(performance.now() - started) });
		const stop = () => early("stopped");
		let timer = setTimeout(() => early("unavailable"), LOAD_MS);
		const receive = (event: MessageEvent) => {
			if (event.source !== frame.contentWindow || !event.data) return;
			const data = event.data as Record<string, unknown>;
			if (data.type === "eleen:code-ready") {
				clearTimeout(timer);
				timer = setTimeout(() => early("frozen"), FROZEN_MS);
				// The frame's origin is opaque, so "*" is the only target that reaches it.
				frame.contentWindow?.postMessage({ type: "eleen:run", code }, "*");
			} else if (data.type === "eleen:run-log") {
				onLog({ level: String(data.level), text: String(data.text), cut: data.cut === true });
			} else if (data.type === "eleen:run-end") {
				const text = (value: unknown) => (typeof value === "string" ? value : undefined);
				const status = data.status;
				finish({
					status: status === "done" || status === "failed" || status === "timeout" ? status : "unavailable",
					ms: Number(data.ms) || 0,
					line: Number(data.line) || undefined,
					name: text(data.name),
					message: text(data.message),
					missing: text(data.missing),
				});
			}
		};
		window.addEventListener("message", receive);
		signal.addEventListener("abort", stop);
		document.body.append(frame);
	});
}

/** Names only a web page or Node has: what a ReferenceError to one means. */
const PAGE = /^(document|window|localStorage|sessionStorage|alert|React|HTMLElement|requestAnimationFrame) is not defined/;
const NODE = /^(process|Buffer|__dirname|__filename|global) is not defined/;

/** One sentence on how a run ended. */
export function describe(result: RunResult, printed: boolean): string {
	if (result.status === "done") return tc(printed ? "ranOk" : "ranQuiet", { ms: result.ms });
	if (result.status === "timeout") return tc("ranTimeout");
	if (result.status === "frozen") return tc("ranFrozen");
	if (result.status === "stopped") return tc("ranStopped");
	if (result.status === "unavailable") return tc("ranUnavailable");
	if (result.missing) return tc("needsPackage", { name: result.missing });
	if (PAGE.test(result.message ?? "")) return tc("needsPage");
	if (NODE.test(result.message ?? "")) return tc("needsNode");
	return result.line ? tc("ranFailedLine", { line: result.line }) : tc("ranFailed");
}

/** Whether the code failed for want of something the sandbox does not have. */
export function lacking(result: RunResult): boolean {
	return !!result.missing || PAGE.test(result.message ?? "") || NODE.test(result.message ?? "");
}

/** Whether the code itself is at fault, rather than what the sandbox lacks. */
function fixable(result: RunResult): boolean {
	if (result.status === "timeout" || result.status === "frozen") return true;
	return result.status === "failed" && !lacking(result);
}

const running = new WeakMap<HTMLElement, AbortController>();

/** Run a block's code, or stop it if it is running. `busy` follows the run. */
export async function toggleRun(block: HTMLElement, extension: string, busy: (on: boolean) => void): Promise<void> {
	const current = running.get(block);
	if (current) {
		current.abort();
		return;
	}
	const code = block.querySelector<HTMLElement>("pre code");
	const source = code?.textContent ?? "";
	const control = new AbortController();
	running.set(block, control);
	busy(true);

	block.querySelector(".code-run")?.remove();
	const panel = document.createElement("div");
	panel.className = "code-run";
	// The block is left to right for the code; these words follow the page.
	panel.dir = document.documentElement.dir || "ltr";
	const status = document.createElement("p");
	status.className = "code-run-status";
	status.setAttribute("role", "status");
	const output = document.createElement("div");
	output.className = "code-run-output";
	output.dir = "ltr";
	output.tabIndex = 0;
	output.setAttribute("role", "group");
	output.setAttribute("aria-label", tc("output"));
	output.hidden = true;
	panel.append(status, output);
	block.append(panel);
	status.textContent = tc("running");

	const print = (level: string, text: string) => {
		const line = document.createElement("div");
		if (level === "warn" || level === "error") line.className = `is-${level}`;
		line.textContent = text || " ";
		output.append(line);
		output.hidden = false;
	};

	let result: RunResult;
	let printed = false;
	if (source.length > CODE_LIMIT) {
		result = { status: "failed", ms: 0, name: "Error", message: tc("tooLong") };
	} else {
		try {
			const compiled = compile(source, extension);
			result = await runCode(
				compiled,
				(log) => {
					printed = true;
					print(log.level, log.text);
					if (log.cut) print("warn", tc("outputCut"));
				},
				control.signal,
			);
		} catch (error) {
			// sucrase: "Error transforming ...: Unexpected token (3:14)".
			const message = error instanceof Error ? error.message.replace(/^Error transforming [^:]*: /, "") : String(error);
			result = { status: "failed", ms: 0, name: "SyntaxError", message, line: Number(/\((\d+):\d+\)$/.exec(message)?.[1]) || undefined };
		}
	}

	running.delete(block);
	busy(false);
	const problem = result.status === "failed" ? `${result.name ?? "Error"}: ${result.message ?? ""}` : "";
	if (problem) print("error", problem);
	panel.dataset.status = result.status;
	const summary = describe(result, printed);
	status.textContent = summary;
	if (!fixable(result)) return;
	const fix = document.createElement("button");
	fix.type = "button";
	fix.className = "code-tool code-fix";
	fix.textContent = tc("askFix");
	fix.addEventListener("click", () =>
		draftMessage(tc("fixCode", { file: code?.dataset.file ?? tc("theCode"), error: problem ? `${summary}\n${problem}` : summary })),
	);
	panel.append(fix);
}
