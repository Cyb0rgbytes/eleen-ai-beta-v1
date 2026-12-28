/** Bundles run.ts (it shares the Worker's TypeScript) and runs it. */
import { build } from "esbuild";
await build({ entryPoints: ["evals/code/run.ts"], bundle: true, platform: "node", format: "esm", target: "node22", outfile: "evals/code/results/run.bundle.mjs", packages: "external", logLevel: "error" });
await import("./results/run.bundle.mjs");
