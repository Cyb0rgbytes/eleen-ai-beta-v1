#!/usr/bin/env node
/**
 * Refuse to deploy a Workers AI model id the catalog no longer lists.
 *
 * In December 2026 Llama 3.1 8B (the default chat model) and the DeepSeek R1
 * distill were retired from the catalog. Every chat on them failed with
 * "Something went wrong", and nothing in CI could have noticed, because the
 * tests never call the real catalog. scripts/deploy.mjs runs this first.
 *
 * Reads every `@cf/...` id quoted in src/ and checks it against
 * `wrangler ai models list`. Needs the same Cloudflare login as a deploy.
 */
import { execSync } from "node:child_process";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

function sources(dir) {
	return readdirSync(dir).flatMap((name) => {
		const path = join(dir, name);
		if (statSync(path).isDirectory()) return sources(path);
		return /\.ts$/.test(name) && !/\.test\.ts$/.test(name) ? [path] : [];
	});
}

const used = new Map();
for (const file of sources("src")) {
	for (const match of readFileSync(file, "utf8").matchAll(/"(@cf\/[a-z0-9][a-z0-9._\-/]*)"/gi)) {
		if (!used.has(match[1])) used.set(match[1], file);
	}
}

let listing;
try {
	listing = execSync("npx wrangler ai models list", { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
} catch (error) {
	console.error("check-models: could not list the Workers AI catalog. Is wrangler logged in?");
	console.error(error.stderr || error.message);
	process.exit(1);
}
const catalog = new Set(listing.match(/@cf\/[a-z0-9][a-z0-9._\-/]*/gi) ?? []);

const missing = [...used].filter(([id]) => !catalog.has(id));
if (missing.length) {
	console.error("check-models: these Workers AI models are not in the catalog any more:");
	for (const [id, file] of missing) console.error(`  ${id}  (${file})`);
	console.error("Replace them in src/ai/registry.ts (or the file named) before deploying.");
	process.exit(1);
}
console.log(`check-models: all ${used.size} Workers AI models are in the catalog.`);
