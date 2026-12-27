/**
 * GET /code-frame (2026-12): the empty document a reply's JavaScript or
 * TypeScript runs in when the reader presses Run. The chat page frames it
 * with sandbox="allow-scripts" and posts it compiled code, once
 * (web/src/chat/run.ts).
 *
 * The code is model output, so it is treated as hostile:
 *
 *  - It runs in a worker inside this frame, on the reader's own machine.
 *    Nothing runs on our servers, so there is nothing of ours to reach.
 *  - Opaque origin: no cookies, storage or session, and a worker has no page.
 *  - No network: connect-src 'none', and scripts from blob: only. A worker
 *    made from a blob inherits this policy.
 *  - A worker has its own thread, so an endless loop cannot hold this
 *    frame's timer, which ends the worker when the time is up.
 *  - Memory: desktop browsers give a sandboxed frame its own process, so
 *    code that fills the heap takes the frame down and not the chat (Edge
 *    159, 2026-12-26). Phones may not, so the harness also counts the values
 *    put in lists, maps and sets. That catches a runaway loop, not every way
 *    to fill memory: at worst the reader's own tab has to be reloaded.
 */

/** How long code may run before its worker is ended. */
export const RUN_LIMIT_MS = 5_000;
/** How many values one run may put in lists, maps and sets. */
export const RUN_VALUES = 10_000_000;
/** How much output one run may send. */
export const RUN_OUTPUT_CHARS = 16_384;

export const CODE_FRAME_CSP = [
	"default-src 'none'",
	"script-src 'unsafe-inline' blob:",
	"worker-src blob:",
	"connect-src 'none'",
	"form-action 'none'",
	"base-uri 'none'",
	"frame-ancestors 'self'",
	"sandbox allow-scripts",
].join("; ");

/**
 * The worker's first lines: console, timers that are counted so the run
 * ends when nothing is left to do, and a require that names what is missing.
 */
const HARNESS = String.raw`
var __run = (function () {
	var post = self.postMessage.bind(self);
	var later = self.setTimeout.bind(self), drop = self.clearTimeout.bind(self);
	var every = self.setInterval.bind(self), dropEvery = self.clearInterval.bind(self);
	var pending = new Set(), left = ${RUN_OUTPUT_CHARS}, over = false;

	function show(value, depth, seen) {
		try {
			if (typeof value === "string") return depth ? JSON.stringify(value) : value;
			if (typeof value === "bigint") return value + "n";
			if (typeof value === "function") return "[Function " + (value.name || "anonymous") + "]";
			if (Object.is(value, -0)) return "-0";
			if (value === null || typeof value !== "object") return String(value);
			if (value instanceof Error) return value.name + ": " + value.message;
			if (value instanceof Date) return isNaN(value) ? "Invalid Date" : value.toISOString();
			if (value instanceof RegExp) return String(value);
			if (value instanceof Promise) return "Promise {}";
			if (seen.indexOf(value) >= 0) return "[Circular]";
			if (depth > 4) return Array.isArray(value) ? "[Array]" : "[Object]";
			var path = seen.concat([value]);
			var next = function (item) { return show(item, depth + 1, path); };
			var list = function (items, open, close) {
				var shown = items.slice(0, 100);
				if (items.length > 100) shown[100] = "... " + (items.length - 100) + " more";
				if (!shown.length) return open + close;
				var line = shown.join(", ");
				if (line.length <= 72 && line.indexOf("\n") < 0) return open + " " + line + " " + close;
				return open + "\n" + shown.join(",\n").replace(/^/gm, "  ") + "\n" + close;
			};
			if (Array.isArray(value) || ArrayBuffer.isView(value) && !(value instanceof DataView)) {
				var items = Array.from(value.slice(0, 101), next);
				items.length = value.length;
				return list(items, "[", "]");
			}
			if (value instanceof Map) return "Map(" + value.size + ") " + list(Array.from(value, function (e) { return next(e[0]) + " => " + next(e[1]); }), "{", "}");
			if (value instanceof Set) return "Set(" + value.size + ") " + list(Array.from(value, next), "{", "}");
			var kind = value.constructor && value.constructor !== Object && value.constructor.name;
			return (kind ? kind + " " : "") + list(Object.keys(value).map(function (key) {
				return (/^[\w$]+$/.test(key) ? key : JSON.stringify(key)) + ": " + next(value[key]);
			}), "{", "}");
		} catch (error) {
			return "[Unreadable]";
		}
	}
	function print(level, values) {
		if (left <= 0 || over) return;
		var text = Array.from(values, function (value) { return show(value, 0, []); }).join(" ");
		var cut = text.length > left;
		if (cut) text = text.slice(0, left);
		left -= text.length + 1;
		post({ kind: "log", level: level, text: text, cut: cut || left <= 0 });
	}
	function end(error) {
		if (over) return;
		over = true;
		post({ kind: "end", error: error });
	}
	function fail(error, line) {
		var lines = [];
		if (error && typeof error.stack === "string") {
			error.stack.replace(/blob:[^\s)]*?:(\d+):\d+/g, function (all, n) { lines[lines.length] = Number(n); });
		}
		if (line) lines[lines.length] = line;
		end({
			name: String(error && error.name || "Error").slice(0, 60),
			message: String(error instanceof Error ? error.message : show(error, 0, [])).slice(0, 2000),
			missing: error && typeof error.missing === "string" ? error.missing.slice(0, 200) : undefined,
			lines: lines.slice(0, 20),
		});
	}
	function counted(start, stop, once) {
		return [function (run, ms) {
			var args = Array.prototype.slice.call(arguments, 2);
			var id = start(function () {
				if (once) pending.delete(id);
				run.apply(null, args);
			}, ms);
			pending.add(id);
			return id;
		}, function (id) {
			pending.delete(id);
			stop(id);
		}];
	}
	var once = counted(later, drop, true), repeat = counted(every, dropEvery, false);
	self.setTimeout = once[0]; self.clearTimeout = once[1];
	self.setInterval = repeat[0]; self.clearInterval = repeat[1];

	var log = function () { print("log", arguments); };
	var quiet = function () {};
	self.console = {
		log: log, info: log, debug: log, dir: function (value) { print("log", [value]); }, table: log, group: log, groupCollapsed: log,
		warn: function () { print("warn", arguments); },
		error: function () { print("error", arguments); },
		trace: log, groupEnd: quiet, time: quiet, timeEnd: quiet, timeLog: quiet, count: quiet, countReset: quiet, clear: quiet,
		assert: function (ok) { if (!ok) print("error", ["Assertion failed:"].concat(Array.prototype.slice.call(arguments, 1))); },
	};
	self.addEventListener("error", function (event) {
		event.preventDefault();
		fail(event.error || new Error(event.message), event.lineno);
	});
	self.addEventListener("unhandledrejection", function (event) {
		event.preventDefault();
		fail(event.reason);
	});

	var room = ${RUN_VALUES};
	function count(proto, name, size) {
		var real = proto[name], apply = Reflect.apply;
		Object.defineProperty(proto, name, { configurable: true, writable: true, value: function () {
			room -= size ? size(this) : arguments.length;
			if (room < 0) throw new RangeError("Memory limit reached: too many values stored");
			return apply(real, this, arguments);
		} });
	}
	count(Array.prototype, "push");
	count(Array.prototype, "unshift");
	count(Array.prototype, "fill", function (list) { return list.length; });
	count(Map.prototype, "set");
	count(Set.prototype, "add");

	function idle(quietTurns) {
		if (over) return;
		if (pending.size) later(function () { idle(0); }, 10);
		else if (quietTurns < 3) later(function () { idle(quietTurns + 1); }, 10);
		else end();
	}
	return function (main) {
		var module = { exports: {} };
		var require = function (name) {
			var error = new Error("Not available here: " + name);
			error.missing = String(name);
			throw error;
		};
		require.main = module;
		main(require, module, module.exports).then(function () { idle(0); }, fail);
	};
})();
`;
const BEFORE = `${HARNESS}__run(async function (require, module, exports) {`;
/** On a line of its own: the code may end in a // comment. */
const AFTER = "\n});";
/** The code starts on the last line of BEFORE, so its line 1 is this plus 1. */
const LINES_BEFORE = BEFORE.split("\n").length - 1;

/** A string as a script literal that cannot close the script element. */
function literal(text: string): string {
	return JSON.stringify(text).replace(/</g, "\\u003c");
}

const FRAME_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="robots" content="noindex">
<title>Code sandbox</title>
</head>
<body>
<script>
(function () {
	var used = false;
	function tell(message) { parent.postMessage(message, "*"); }
	function run(code) {
		var started = performance.now(), count = 0, chars = 0, over = false, timer = 0, worker = null;
		var last = code.split("\\n").length;
		function finish(status, error) {
			if (over) return;
			over = true;
			clearTimeout(timer);
			if (worker) worker.terminate();
			var line = 0;
			((error && error.lines) || []).some(function (n) {
				n -= ${LINES_BEFORE};
				if (n >= 1 && n <= last) line = n;
				return line > 0;
			});
			tell({ type: "eleen:run-end", status: status, ms: Math.round(performance.now() - started), line: line,
				name: error && String(error.name), message: error && String(error.message), missing: error && error.missing });
		}
		try {
			worker = new Worker(URL.createObjectURL(new Blob([${literal(BEFORE)}, code, ${literal(AFTER)}], { type: "text/javascript" })));
		} catch (error) {
			finish("unavailable", error);
			return;
		}
		timer = setTimeout(function () { finish("timeout"); }, ${RUN_LIMIT_MS});
		worker.onmessage = function (event) {
			var data = event.data;
			if (over || !data) return;
			if (data.kind === "end") return finish(data.error ? "failed" : "done", data.error);
			if (data.kind !== "log" || typeof data.text !== "string") return;
			// The code can post here itself, so the limits are kept here too.
			count += 1;
			chars += data.text.length;
			if (count > 2000 || chars > ${RUN_OUTPUT_CHARS}) return;
			tell({ type: "eleen:run-log", level: String(data.level), text: data.text, cut: data.cut === true });
		};
		worker.onerror = function (event) {
			event.preventDefault();
			var text = String(event.message || "Error").replace(/^Uncaught /, "");
			var split = /^(\\w*Error): ([\\s\\S]*)$/.exec(text);
			finish("failed", { name: split ? split[1] : "Error", message: split ? split[2] : text, lines: [event.lineno] });
		};
	}
	addEventListener("message", function (event) {
		var data = event.data;
		if (used || event.source !== parent || !data || data.type !== "eleen:run" || typeof data.code !== "string") return;
		used = true;
		run(data.code);
	});
	tell({ type: "eleen:code-ready" });
})();
</script>
</body>
</html>
`;

export function codeFrameResponse(method: string): Response {
	return new Response(method === "HEAD" ? null : FRAME_HTML, {
		headers: {
			"Content-Type": "text/html; charset=utf-8",
			"Content-Security-Policy": CODE_FRAME_CSP,
			"X-Frame-Options": "SAMEORIGIN",
			"Referrer-Policy": "no-referrer",
			"Cache-Control": "public, max-age=3600",
			"X-Robots-Tag": "noindex",
		},
	});
}
