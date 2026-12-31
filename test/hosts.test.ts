import { describe, expect, it } from "vitest";
import { hostRoute, isProductionHost, publicOrigin } from "../src/lib/hosts";

const APEX = "https://eleenai.xyz";
const APP = "https://app.eleenai.xyz";
const route = (url: string, method = "GET", enabled = true) => hostRoute(new URL(url), method, enabled);

describe("hostRoute: main domain", () => {
	it("renders the landing page for /", () => {
		expect(route(`${APEX}/`)).toEqual({ rewrite: "/landing" });
		expect(route(`${APEX}/`, "HEAD")).toEqual({ rewrite: "/landing" });
	});

	it("leaves a non-read request to / alone", () => {
		expect(route(`${APEX}/`, "POST")).toBeNull();
	});

	it.each(["/privacy", "/privacy.html", "/terms", "/terms.html", "/cookies", "/cookies.html", "/landing", "/sw.js", "/manifest.webmanifest", "/offline"])("serves %s", (path) => {
		expect(route(`${APEX}${path}`)).toBeNull();
	});

	it.each(["/studio", "/studio.html", "/index.html", "/unknown"])("308s %s to the app", (path) => {
		expect(route(`${APEX}${path}`)).toEqual({ redirect: `${APP}${path}` });
	});

	it("keeps the query string", () => {
		expect(route(`${APEX}/studio?job=1`)).toEqual({ redirect: `${APP}/studio?job=1` });
	});
});

describe("hostRoute: served on both hosts, never redirected", () => {
	const paths = [
		"/api/chat",
		"/api/chat/guest",
		"/api/v1/health",
		"/api/hooks/payments/fake",
		"/mcp",
		"/.well-known/oauth-protected-resource/mcp",
		"/.well-known/mcp.json",
		"/docs",
		"/docs.md",
		"/auth.md",
		"/index.md",
		"/sitemap.xml",
		"/robots.txt",
	];
	for (const host of [APEX, APP]) {
		it.each(paths)(`${host} %s`, (path) => {
			expect(route(`${host}${path}`, "POST")).toBeNull();
			expect(route(`${host}${path}`)).toBeNull();
		});
	}
});

describe("hostRoute: app host", () => {
	it.each(["/", "/studio", "/index.html"])("serves %s", (path) => {
		expect(route(`${APP}${path}`)).toBeNull();
	});

	it("sends the policy and the landing page back to the main domain", () => {
		expect(route(`${APP}/privacy`)).toEqual({ redirect: `${APEX}/privacy` });
		expect(route(`${APP}/privacy.html`)).toEqual({ redirect: `${APEX}/privacy` });
		expect(route(`${APP}/landing`)).toEqual({ redirect: `${APEX}/` });
		expect(route(`${APP}/terms`)).toEqual({ redirect: `${APEX}/terms` });
		expect(route(`${APP}/cookies.html`)).toEqual({ redirect: `${APEX}/cookies` });
	});
});

describe("hostRoute: shared chats", () => {
	it("serves them on the main domain and sends the app host there", () => {
		expect(route(`${APEX}/s/abc-_1`)).toBeNull();
		expect(route(`${APP}/s/abc-_1?lang=ar`)).toEqual({ redirect: `${APEX}/s/abc-_1?lang=ar` });
	});
});

describe("hostRoute: other hosts and the switch", () => {
	it("sends www to the main domain", () => {
		expect(route("https://www.eleenai.xyz/studio?x=1")).toEqual({ redirect: `${APEX}/studio?x=1` });
	});

	it.each(["http://localhost:8787/", "https://assets.eleenai.xyz/r_4_x_bot.splinecode", "https://eleen-ai-beta-v1.example.workers.dev/studio"])(
		"leaves %s alone",
		(url) => {
			expect(route(url)).toBeNull();
		},
	);

	it("does nothing while HOST_SPLIT is off", () => {
		expect(route(`${APEX}/`, "GET", false)).toBeNull();
		expect(route(`${APEX}/studio`, "GET", false)).toBeNull();
		expect(route(`${APP}/privacy`, "GET", false)).toBeNull();
	});
});

describe("hostRoute never loops", () => {
	const paths = ["/", "/studio", "/privacy", "/privacy.html", "/terms", "/cookies", "/landing", "/index.html", "/x?y=1", "/s/abc"];
	for (const host of [APEX, APP, "https://www.eleenai.xyz"]) {
		for (const path of paths) {
			it(`${host}${path} settles within two hops`, () => {
				let url = `${host}${path}`;
				for (let hop = 0; hop < 2; hop++) {
					const next = route(url);
					if (!next || "rewrite" in next) return;
					url = next.redirect;
				}
				const last = route(url);
				expect(last === null || "rewrite" in last).toBe(true);
			});
		}
	}
});

describe("host helpers", () => {
	it("names the host the request came in on", () => {
		expect(publicOrigin(new URL(`${APP}/mcp`))).toBe(APP);
		expect(publicOrigin(new URL(`${APEX}/mcp`))).toBe(APEX);
		expect(publicOrigin(new URL("http://localhost:8787/mcp"))).toBe(APEX);
	});

	it("knows the production hosts", () => {
		expect(isProductionHost(new URL(APEX))).toBe(true);
		expect(isProductionHost(new URL(APP))).toBe(true);
		expect(isProductionHost(new URL("https://assets.eleenai.xyz"))).toBe(true);
		expect(isProductionHost(new URL("http://localhost:8787"))).toBe(false);
		expect(isProductionHost(new URL("https://noteleenai.xyz"))).toBe(false);
	});
});
