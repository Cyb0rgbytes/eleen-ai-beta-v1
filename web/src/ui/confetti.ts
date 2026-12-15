/**
 * One confetti burst on a full-screen canvas, in the brand colours. Lazy:
 * effects.ts imports this only when there is something to celebrate (a
 * plan upgrade), so it is never in the initial bundle. The canvas is
 * decoration (aria-hidden, no pointer events) and removes itself.
 */
const COLOURS = ["#635bf6", "#00e5ff", "#a78bfa", "#ecebff", "#7dd3fc", "#2b1f8f"];
const LIFETIME_MS = 2200;

interface Piece {
	x: number;
	y: number;
	vx: number;
	vy: number;
	spin: number;
	angle: number;
	size: number;
	colour: string;
	round: boolean;
}

export function confetti(count = 140): void {
	const canvas = document.createElement("canvas");
	canvas.className = "confetti-canvas";
	canvas.setAttribute("aria-hidden", "true");
	const ctx = canvas.getContext("2d");
	if (!ctx) return;
	const dpr = Math.min(window.devicePixelRatio || 1, 2);
	const w = window.innerWidth;
	const h = window.innerHeight;
	canvas.width = w * dpr;
	canvas.height = h * dpr;
	ctx.scale(dpr, dpr);
	document.body.append(canvas);

	// Two cannons at the bottom corners, aimed up and inward.
	const pieces: Piece[] = Array.from({ length: count }, (_, i) => {
		const left = i % 2 === 0;
		const angle = (left ? -60 : -120) * (Math.PI / 180) + (Math.random() - 0.5) * 0.7;
		const speed = 9 + Math.random() * 9;
		return {
			x: left ? 0 : w,
			y: h,
			vx: Math.cos(angle) * speed,
			vy: Math.sin(angle) * speed,
			spin: (Math.random() - 0.5) * 0.3,
			angle: Math.random() * Math.PI,
			size: 5 + Math.random() * 6,
			colour: COLOURS[i % COLOURS.length] ?? "#635bf6",
			round: Math.random() < 0.3,
		};
	});

	const start = performance.now();
	const frame = (now: number) => {
		const elapsed = now - start;
		ctx.clearRect(0, 0, w, h);
		ctx.globalAlpha = Math.max(0, 1 - Math.max(0, elapsed - LIFETIME_MS * 0.6) / (LIFETIME_MS * 0.4));
		for (const p of pieces) {
			p.vy += 0.28;
			p.vx *= 0.985;
			p.vy *= 0.985;
			p.x += p.vx;
			p.y += p.vy;
			p.angle += p.spin;
			ctx.save();
			ctx.translate(p.x, p.y);
			ctx.rotate(p.angle);
			ctx.fillStyle = p.colour;
			if (p.round) {
				ctx.beginPath();
				ctx.arc(0, 0, p.size / 2, 0, Math.PI * 2);
				ctx.fill();
			} else {
				ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
			}
			ctx.restore();
		}
		if (elapsed < LIFETIME_MS) requestAnimationFrame(frame);
		else canvas.remove();
	};
	requestAnimationFrame(frame);
}
