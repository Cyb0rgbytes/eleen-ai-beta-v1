import { describe, expect, it } from "vitest";
import { CAMERA_MOVES } from "../catalog";
import { FILM_LENGTH, filmAt, MOVES, SEGMENTS, segmentStart } from "./moves";

const ids = CAMERA_MOVES.map((m) => m.id);

describe("the film's camera", () => {
	it("has one move and one part for each camera move Studio offers, in order", () => {
		expect(Object.keys(MOVES)).toEqual(ids);
		expect(SEGMENTS.map((s) => s.id)).toEqual([null, ...ids]);
		expect(SEGMENTS.map((s) => s.length)).toEqual([0.8, 0.7, 1.1, 1.3, 1.2, 1, 1.5]);
		expect(FILM_LENGTH).toBeCloseTo(7.6);
	});

	it.each(ids)("gives a usable camera all the way through %s", (id) => {
		for (let q = 0; q <= 1; q += 0.05) {
			for (const value of Object.values(MOVES[id]!.pose(q, 3))) expect(Number.isFinite(value)).toBe(true);
		}
	});

	it("never jumps between two parts", () => {
		let last = filmAt(0, 2, false).pose;
		for (let s = 0.01; s <= FILM_LENGTH; s += 0.01) {
			const { pose } = filmAt(s, 2, false);
			expect(Math.hypot(pose.x - last.x, pose.y - last.y, pose.z - last.z)).toBeLessThan(0.12);
			last = pose;
		}
	});

	it("holds one pose for each part when still, whatever the time", () => {
		SEGMENTS.forEach((_, index) => {
			const start = segmentStart(index);
			expect(filmAt(start + 0.1, 1, true).pose).toEqual(filmAt(start + 0.6, 9, true).pose);
		});
	});

	it("stays at the ends when asked for more", () => {
		expect(filmAt(-3, 0, false).index).toBe(0);
		expect(filmAt(99, 0, false)).toMatchObject({ index: 6, q: 1 });
	});
});
