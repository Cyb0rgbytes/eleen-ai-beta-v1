/**
 * The camera moves on the diver scene: where the camera is at each point of
 * a move, and of the whole scroll film. Numbers only, no page code.
 *
 * Distances are in the scene's own units (the diver stands at z 1.43).
 * Yaw looks right, pitch looks up, and a larger zoom is a longer lens.
 */
import { CAMERA_MOVES } from "../catalog";

export interface Pose {
	x: number;
	y: number;
	z: number;
	yaw: number;
	pitch: number;
	roll: number;
	zoom: number;
}

export interface Move {
	/** The point of the move that says the most as a still picture. */
	still: number;
	/** The camera at `q` (0 to 1) of the move, `t` seconds into the page. */
	pose(q: number, t: number): Pose;
}

export const clamp = (x: number, low = 0, high = 1): number => Math.min(high, Math.max(low, x));
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
/** 0 below `from`, 1 above `to`, and an S-curve between. */
export const smooth = (from: number, to: number, x: number): number => {
	const k = clamp((x - from) / (to - from));
	return k * k * (3 - 2 * k);
};

/** Where the diver stands. */
export const DIVER_X = 0.003;
export const DIVER_Z = 1.43;

const at = (pose: Partial<Pose> = {}): Pose => ({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, zoom: 1.2, ...pose });
const sway = (t: number, a: number, b: number, c: number): number => Math.sin(t * a) * 0.5 + Math.sin(t * b + 1.7) * 0.3 + Math.sin(t * c + 4) * 0.2;

/** One entry for each id in CAMERA_MOVES. */
export const MOVES: Record<string, Move> = {
	static: { still: 0.5, pose: () => at() },
	dolly: {
		still: 0.85,
		pose: (q) => at({ y: 0.05 * smooth(0, 1, q), z: 0.78 * smooth(0, 1, q) }),
	},
	orbit: {
		still: 0.9,
		pose(q) {
			const angle = lerp(-0.24, 0.27, smooth(0, 1, q));
			const radius = 1.08;
			return at({ x: DIVER_X + Math.sin(angle) * radius, y: 0.04, z: DIVER_Z - Math.cos(angle) * radius, yaw: -angle });
		},
	},
	crane: {
		still: 0.95,
		pose(q) {
			const y = lerp(-0.2, 0.38, smooth(0, 1, q));
			const z = lerp(0.35, 0, smooth(0, 1, q));
			return at({ y, z, pitch: -Math.atan2(y + 0.02, DIVER_Z - z) * 0.82 + 0.02 });
		},
	},
	handheld: {
		still: 0.6,
		pose: (q, t) =>
			at({
				x: -0.12 + 0.2 * q + sway(t, 1.7, 3.1, 6.3) * 0.022,
				y: 0.02 + sway(t, 2.1, 4.3, 7.7) * 0.016,
				z: 0.3 + 0.22 * q,
				yaw: 0.05 - 0.13 * q + sway(t, 1.3, 2.9, 5.9) * 0.02,
				pitch: sway(t, 1.9, 3.7, 8.1) * 0.016,
				roll: -0.02 + sway(t, 1.1, 2.3, 5.3) * 0.018,
			}),
	},
	fpv: {
		still: 0.3,
		pose(q) {
			const go = q * q * (1.6 - 0.6 * q);
			const bank = Math.sin(clamp(go * 2.3) * Math.PI);
			return at({
				x: 0.34 * bank,
				y: 0.03 + 0.42 * smooth(0.35, 1, go),
				z: lerp(-0.2, 4.7, go),
				yaw: -0.208 * Math.sin(clamp(go * 2.3) * Math.PI * 2),
				pitch: 0.16 * smooth(0.4, 1, go),
				roll: -0.42 * Math.sin(clamp(go * 2) * Math.PI * 2),
				zoom: lerp(1.2, 1.02, bank),
			});
		},
	},
};

const opening = (q: number, t: number): Pose =>
	at({ x: 0.05 * Math.sin(t * 0.22) * (1 - q), y: 0.015 * Math.sin(t * 0.3) * (1 - q), z: -0.2 * (1 - smooth(0, 1, q)) });

/** How long each part of the film lasts, in screens of scrolling. The opening, then the moves in order. */
const LENGTHS = [0.8, 0.7, 1.1, 1.3, 1.2, 1, 1.5];

export const SEGMENTS: readonly { id: string | null; length: number }[] = [null, ...CAMERA_MOVES.map((m) => m.id)].map((id, index) => ({
	id,
	length: LENGTHS[index] ?? 1,
}));

/** Where a part starts, in screens from the top of the film. */
export const segmentStart = (index: number): number => SEGMENTS.slice(0, index).reduce((sum, s) => sum + s.length, 0);

export const FILM_LENGTH = segmentStart(SEGMENTS.length);

const poseIn = (index: number, q: number, t: number): Pose => {
	const id = SEGMENTS[index]!.id;
	return id === null ? opening(q, t) : MOVES[id]!.pose(q, t);
};

/**
 * The film after scrolling `screens`: which part it is in, how far through
 * that part, and the camera. Each move blends in from the end of the last.
 * `still` holds one pose for each part, for reduced motion.
 */
export function filmAt(screens: number, t: number, still: boolean): { index: number; q: number; pose: Pose } {
	const s = clamp(screens, 0, FILM_LENGTH);
	let index = SEGMENTS.length - 1;
	while (index > 0 && s < segmentStart(index)) index--;
	const q = clamp((s - segmentStart(index)) / SEGMENTS[index]!.length);
	if (still) return { index, q, pose: index ? poseIn(index, MOVES[SEGMENTS[index]!.id!]!.still, 0) : at() };
	let pose = poseIn(index, clamp(index ? (q - 0.14) / 0.8 : q), t);
	if (index && q < 0.3) {
		const from = poseIn(index - 1, 1, t);
		const k = smooth(0, 0.3, q);
		const mixed = { ...pose };
		for (const key of Object.keys(pose) as (keyof Pose)[]) mixed[key] = lerp(from[key], pose[key], k);
		pose = mixed;
	}
	return { index, q, pose };
}
