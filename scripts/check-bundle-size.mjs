#!/usr/bin/env node
/**
 * Fail the build if the page's initial JavaScript is over budget.
 *
 * Budget: 80 KB gzipped, counting every same-origin script and
 * modulepreload that dist/index.html loads before interaction. External
 * scripts (Clerk, the Spline viewer) are excluded: they are not ours to
 * size, and DESIGN.md tracks them separately.
 *
 * Studio's public page has its own limits: 60 KB of our JavaScript with the
 * film's scene, and 400 KB for the film's pictures.
 *
 *   node scripts/check-bundle-size.mjs [budgetKB]
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { join } from "node:path";

const budgetKB = Number(process.argv[2] ?? 80);
const dist = "dist";
const indexPath = join(dist, "index.html");

if (!existsSync(indexPath)) {
	console.error("dist/index.html not found. Run `npm run build` first.");
	process.exit(2);
}

const html = readFileSync(indexPath, "utf8");
const refs = new Set();
for (const m of html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)) refs.add(m[1]);
for (const m of html.matchAll(/<link\b[^>]*rel="modulepreload"[^>]*href="([^"]+)"/g)) refs.add(m[1]);

let total = 0;
const rows = [];
for (const ref of refs) {
	if (/^https?:\/\//.test(ref)) continue;
	const file = join(dist, ref.replace(/^\//, ""));
	if (!existsSync(file)) {
		console.error(`Referenced script missing from dist: ${ref}`);
		process.exit(2);
	}
	const gz = gzipSync(readFileSync(file)).length;
	total += gz;
	rows.push([ref, gz]);
}

for (const [ref, gz] of rows) console.log(`${(gz / 1024).toFixed(1).padStart(7)} KB  ${ref}`);
console.log(`${(total / 1024).toFixed(1).padStart(7)} KB  total initial JS (gzip), budget ${budgetKB} KB`);

if (total > budgetKB * 1024) {
	console.error("Over budget.");
	process.exit(1);
}

// ── Studio's public page ────────────────────────────────────────────────
const SCRIPT_KB = 60;
const PICTURES_KB = 400;
const studio = readFileSync(join(dist, "studio.html"), "utf8");
const assets = readdirSync(join(dist, "assets"));
const scripts = [...studio.matchAll(/<(?:script|link)\b[^>]*(?:src|href)="\/(assets\/[^"]+\.js)"/g)].map((m) => m[1]);
const scene = assets.find((name) => /^scene-[\w-]+\.js$/.test(name));
const pictures = assets.filter((name) => /^(plate|diver|depth|poster|static|dolly|orbit|crane|handheld|fpv)-[\w-]+\.(webp|png)$/.test(name));
if (!scene || pictures.length !== 10) {
	console.error("Studio's film is not in the build as expected: a scene chunk and ten pictures.");
	process.exit(2);
}
const scriptKB = [...scripts, `assets/${scene}`].reduce((sum, file) => sum + gzipSync(readFileSync(join(dist, file))).length, 0) / 1024;
const picturesKB = pictures.reduce((sum, name) => sum + statSync(join(dist, "assets", name)).size, 0) / 1024;
console.log(`${scriptKB.toFixed(1).padStart(7)} KB  Studio's public page JS (gzip), budget ${SCRIPT_KB} KB`);
console.log(`${picturesKB.toFixed(1).padStart(7)} KB  Studio's film pictures, budget ${PICTURES_KB} KB`);
const EXAMPLES_KB = 400;
const examples = assets.filter((name) => /^(horse|falcon|jellyfish|bottle|village)-[\w-]+\.webp$/.test(name));
const examplesKB = examples.reduce((sum, name) => sum + statSync(join(dist, "assets", name)).size, 0) / 1024;
console.log(`${examplesKB.toFixed(1).padStart(7)} KB  Studio's examples, budget ${EXAMPLES_KB} KB`);
if (examples.length !== 5) {
	console.error("Studio's five examples are not in the build as expected.");
	process.exit(2);
}
if (scriptKB > SCRIPT_KB || picturesKB > PICTURES_KB || examplesKB > EXAMPLES_KB) {
	console.error("Over budget.");
	process.exit(1);
}
