/**
 * The violet blocks over the stage while a creation is made. They show that
 * work is going on, not how much of it is done, and clear away to uncover the
 * result.
 */
import { clamp, smooth } from "./film/moves";
import { el, prefersReducedMotion } from "./creation";

const ROWS = 54;
/** How often the blocks change. Slow enough to read as blocks, not noise. */
const FRAME_MS = 90;
const CLEAR_MS = 900;

export interface Blocks {
	element: HTMLCanvasElement;
	run(): void;
	/** Resolves once nothing covers the stage. */
	clear(): Promise<void>;
	stop(): void;
}

/** A steady number from 0 to 1 for each place. */
const noise = (x: number, y: number): number => {
	const n = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
	return n - Math.floor(n);
};

export function createBlocks(): Blocks {
	const element = el("canvas", "stage-blocks");
	element.setAttribute("aria-hidden", "true");
	const context = element.getContext("2d");
	let timer: ReturnType<typeof setInterval> | undefined;
	let request = 0;

	/** The two ends of the blocks' colour and their bright edge, from the tokens. */
	function colours(): number[][] {
		const style = getComputedStyle(element);
		return ["--bg", "--accent", "--accent-2"].map((name) => {
			context!.fillStyle = style.getPropertyValue(name).trim();
			context!.fillRect(0, 0, 1, 1);
			return [...context!.getImageData(0, 0, 1, 1).data.slice(0, 3)];
		});
	}

	/** `cleared` goes from 0, all covered, to 1. */
	function draw(beat: number, cleared: number) {
		if (!context || !element.clientHeight) return;
		const columns = Math.max(1, Math.round((ROWS * element.clientWidth) / element.clientHeight));
		if (element.width !== columns || element.height !== ROWS) {
			element.width = columns;
			element.height = ROWS;
		}
		const [dark, violet, edge] = colours() as [number[], number[], number[]];
		const picture = context.createImageData(columns, ROWS);
		const front = cleared * 1.3 - 0.12;
		for (let y = 0; y < ROWS; y++) {
			for (let x = 0; x < columns; x++) {
				const when = noise(x, y) * 0.55 + 0.45 * (0.5 + 0.5 * Math.sin(x * 0.21 + Math.sin(y * 0.17) * 2 + 3));
				const open = smooth(when - 0.12, when + 0.12, front);
				const flicker = noise(x + beat, y + beat);
				// Slow swells, so it reads as something forming rather than as static.
				const swell = 0.5 + 0.5 * Math.sin(x * 0.09 + Math.sin(y * 0.11 + beat * 0.05) * 1.8 + beat * 0.07);
				const light = flicker * flicker * (0.12 + 0.88 * swell * swell);
				const rim = open * (1 - open) * 1.6;
				const i = (y * columns + x) * 4;
				for (let c = 0; c < 3; c++) picture.data[i + c] = dark[c]! + (violet[c]! - dark[c]!) * light + edge[c]! * rim;
				picture.data[i + 3] = 255 * (1 - open);
			}
		}
		context.putImageData(picture, 0, 0);
	}

	function stop() {
		clearInterval(timer);
		cancelAnimationFrame(request);
	}

	return {
		element,
		run() {
			stop();
			let beat = 0;
			// The canvas has no size until it is on the page.
			request = requestAnimationFrame(() => draw(beat, 0));
			if (!prefersReducedMotion()) timer = setInterval(() => document.hidden || draw(++beat, 0), FRAME_MS);
		},
		clear() {
			stop();
			if (!context || prefersReducedMotion()) return Promise.resolve();
			return new Promise((resolve) => {
				const began = performance.now();
				const step = (now: number) => {
					const cleared = clamp((now - began) / CLEAR_MS, 0, 1);
					draw(Math.floor(now / FRAME_MS), cleared);
					if (cleared === 1) resolve();
					else request = requestAnimationFrame(step);
				};
				request = requestAnimationFrame(step);
			});
		},
		stop,
	};
}
