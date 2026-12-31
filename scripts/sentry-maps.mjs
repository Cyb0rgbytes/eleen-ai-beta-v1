#!/usr/bin/env node
/**
 * Uploads the deployed Worker's source map to Sentry, so server errors show
 * our own file and line (docs/INTEGRATIONS.md). Run it after a deploy, from
 * the same commit. Does nothing unless SENTRY_AUTH_TOKEN, SENTRY_ORG and
 * SENTRY_PROJECT are set in the environment.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CLI = "@sentry/cli@4.9.0";
const { SENTRY_AUTH_TOKEN, SENTRY_ORG, SENTRY_PROJECT } = process.env;
if (!SENTRY_AUTH_TOKEN || !SENTRY_ORG || !SENTRY_PROJECT) {
	console.log("Sentry source maps: skipped (SENTRY_AUTH_TOKEN, SENTRY_ORG and SENTRY_PROJECT are not all set).");
	process.exit(0);
}

const shell = process.platform === "win32";
function npx(args, options) {
	const result = spawnSync(shell ? "npx.cmd" : "npx", args, { shell, encoding: "utf8", ...options });
	if (result.status !== 0) throw new Error(`npx ${args[0]} ${args[1] ?? ""} failed\n${result.stderr ?? ""}`);
	return result.stdout;
}

const release = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();

const out = mkdtempSync(join(tmpdir(), "worker-map-"));
try {
	// The same bundle the deploy made. Nothing is published by a dry run.
	npx(["wrangler", "deploy", "--dry-run", "--outdir", shell ? `"${out}"` : out], { stdio: ["ignore", "ignore", "inherit"] });
	// --no-rewrite: the deployed file is already live, so match it by release and name.
	npx(["-y", CLI, "sourcemaps", "upload", `${SENTRY_ORG}/${SENTRY_PROJECT}`, shell ? `"${out}"` : out, "--release", release, "--no-rewrite"], { stdio: "inherit" });
	console.log(`Sentry source maps: uploaded for release ${release}`);
} finally {
	rmSync(out, { recursive: true, force: true });
}
