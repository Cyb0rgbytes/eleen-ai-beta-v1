/**
 * End-to-end tests against the real page in a real browser.
 *
 * Default target is a local `wrangler dev`, started here if one is not
 * already listening. Set E2E_BASE_URL=https://eleenai.xyz to run the same
 * suite against production; the server step is then skipped.
 *
 * Nothing in e2e/ sends a real chat message: model calls are intercepted
 * with crafted responses, so a run costs no inference on either target.
 */
import { defineConfig } from "@playwright/test";

const baseURL = process.env.E2E_BASE_URL ?? "http://127.0.0.1:8787";
const isLocal = /127\.0\.0\.1|localhost/.test(baseURL);

export default defineConfig({
	testDir: "./e2e",
	timeout: 60_000,
	expect: { timeout: 15_000 },
	fullyParallel: false,
	retries: process.env.CI ? 1 : 0,
	reporter: [["list"]],
	use: {
		baseURL,
		trace: "retain-on-failure",
		screenshot: "only-on-failure",
		// The cookie notice (web/src/privacy/cookie-notice.ts) is already
		// answered, so its card never sits over the controls under test.
		// e2e/cookies.spec.ts starts from a clean origin to test the card itself.
		storageState: {
			cookies: [],
			origins: [{ origin: baseURL, localStorage: [{ name: "eleen.cookies", value: '{"v":1,"prefs":true}' }] }],
		},
	},
	projects: [
		{
			name: "chromium",
			use: {
				browserName: "chromium",
				// Hardware graphics where the machine has a GPU, as visitors have.
				// Without one, Chromium falls back to software.
				launchOptions: { args: ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"] },
			},
		},
	],
	webServer: isLocal
		? {
				command: "npx wrangler dev --port 8787",
				url: `${baseURL}/api/v1/health`,
				reuseExistingServer: true,
				timeout: 120_000,
			}
		: undefined,
});
