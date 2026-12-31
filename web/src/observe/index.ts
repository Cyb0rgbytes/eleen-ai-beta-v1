/**
 * Page counts and error reports, loaded after the page is idle and only
 * through our own /relay (src/observe/relay.ts, docs/INTEGRATIONS.md).
 *
 * Counts are PostHog's cookieless mode, in the format its own SDK 1.468.1
 * sends, without its 61 KB: nothing is stored in the browser, there is no
 * user id, addresses lose their query and any secret in the path, and Do Not
 * Track or Global Privacy Control turns it off. Sentry's code is downloaded
 * only when something actually breaks.
 *
 * Each page load also reports its Core Web Vitals (how fast it showed and
 * responded), in PostHog's own $web_vitals format.
 */
import { onCLS, onFCP, onINP, onLCP, type Metric } from "web-vitals";
import { scrubText } from "../../../src/observe/scrub";
import "./idle";

type Props = Record<string, string | number | boolean>;
interface Config {
	events: boolean;
	errors: { dsn: string; environment: string; release?: string } | null;
}

const UTM = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"];
const MAX_REPORTS = 10;

let events = false;
let errors: Config["errors"] = null;
let campaign: Props = {};
let queue: object[] = [];
let timer: ReturnType<typeof setTimeout> | undefined;
let lastPath = "";
let reports = 0;
let failures: Promise<typeof import("./failures")> | undefined;

const cleanPath = () => scrubText(location.pathname, 200);
const optedOut = () =>
	navigator.doNotTrack === "1" || (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true;

function browser(agent: string): string {
	for (const [name, pattern] of [
		["Microsoft Edge", /Edg/],
		["Opera", /OPR|Opera/],
		["Samsung Internet", /SamsungBrowser/],
		["Firefox", /Firefox|FxiOS/],
		["Chrome", /Chrome|CriOS/],
		["Safari", /Safari/],
	] as const)
		if (pattern.test(agent)) return name;
	return "Other";
}

function system(agent: string): string {
	for (const [name, pattern] of [
		["iOS", /iPhone|iPad|iPod/],
		["Android", /Android/],
		["Windows", /Windows/],
		["Mac OS X", /Mac OS X/],
		["Linux", /Linux/],
	] as const)
		if (pattern.test(agent)) return name;
	return "Other";
}

function flush(): void {
	clearTimeout(timer);
	timer = undefined;
	if (!queue.length) return;
	const body = JSON.stringify({ batch: queue.splice(0, 20) });
	// keepalive outlives the page, as sendBeacon does, and sends JSON.
	void fetch("/relay/e", { method: "POST", headers: { "content-type": "application/json" }, body, keepalive: true }).catch(() => {});
}

/** Count something. Never pass content, names or ids. */
export function track(event: string, props: Props = {}, path = cleanPath()): void {
	if (!events) return;
	const agent = navigator.userAgent;
	let referrer = "$direct";
	try {
		if (document.referrer) referrer = new URL(document.referrer).origin;
	} catch {
		// An unreadable referrer counts as direct.
	}
	queue.push({
		uuid: crypto.randomUUID(),
		event,
		timestamp: new Date().toISOString(),
		properties: {
			...props,
			...campaign,
			distinct_id: "$posthog_cookieless",
			$device_id: null,
			$cookieless_mode: true,
			$process_person_profile: false,
			$is_identified: false,
			$raw_user_agent: agent,
			$browser: browser(agent),
			$os: system(agent),
			$device_type: /iPad|Tablet/.test(agent) ? "Tablet" : /Mobi|Android/.test(agent) ? "Mobile" : "Desktop",
			$timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
			$browser_language: navigator.language,
			$host: location.host,
			$pathname: path,
			$current_url: location.origin + path,
			$referrer: referrer,
			$referring_domain: referrer === "$direct" ? referrer : new URL(referrer).host,
			$viewport_width: innerWidth,
			$viewport_height: innerHeight,
			$lib: "web",
			$insert_id: crypto.randomUUID(),
		},
	});
	if (queue.length >= 10) flush();
	else timer ??= setTimeout(flush, 2000);
}

function pageview(): void {
	const path = cleanPath();
	if (path === lastPath) return;
	if (lastPath) track("$pageleave", { $prev_pageview_pathname: lastPath });
	lastPath = path;
	track("$pageview");
}

/** Measures this load; the values are final only when the page is left. */
function measure(): () => void {
	const path = cleanPath();
	let vitals: Props = {};
	const keep = ({ name, value }: Metric) => {
		vitals[`$web_vitals_${name}_value`] = name === "CLS" ? Math.round(value * 1000) / 1000 : Math.round(value);
	};
	for (const watch of [onLCP, onINP, onCLS, onFCP]) watch(keep);
	return () => {
		if (Object.keys(vitals).length) track("$web_vitals", vitals, path);
		vitals = {};
	};
}

/** Report a failure the page handled. */
export function report(error: unknown): void {
	if (!errors || reports >= MAX_REPORTS) return;
	reports++;
	const config = errors;
	failures ??= import("./failures");
	void failures.then(
		({ send }) => send(config, error),
		() => {},
	);
}

/** An error thrown by an extension or another site's script isn't ours. */
const ours = (event: ErrorEvent) => event.error && (!event.filename || event.filename.startsWith(location.origin));

/** Start once per page. */
export async function start(): Promise<void> {
	const early = Array.isArray(window.earlyErrors) ? (window.earlyErrors as (ErrorEvent | PromiseRejectionEvent)[]) : [];
	let config: Config;
	try {
		const response = await fetch("/relay/config");
		if (!response.ok) return;
		config = (await response.json()) as Config;
	} catch {
		return;
	}

	errors = config.errors;
	if (errors) {
		const take = (event: ErrorEvent | PromiseRejectionEvent) => {
			if ("reason" in event) report(event.reason);
			else if (ours(event)) report(event.error);
		};
		early.forEach(take);
		window.earlyErrors = { push: take };
	} else {
		window.earlyErrors = { push: () => {} };
	}

	if (!config.events || optedOut()) return;
	events = true;
	const query = new URLSearchParams(location.search);
	campaign = Object.fromEntries(UTM.flatMap((key) => (query.get(key) ? [[key, scrubText(query.get(key)!, 80)]] : [])));
	// Before our own listeners below, so its values are in when they run.
	const sendVitals = measure();
	pageview();
	// In-page navigation: the Navigation API where it exists, else back/forward.
	const navigation = (window as Window & { navigation?: EventTarget }).navigation;
	if (navigation) navigation.addEventListener("currententrychange", pageview);
	else addEventListener("popstate", pageview);
	// Any element can be counted with data-track="event_name".
	addEventListener("click", (event) => {
		const name = (event.target as Element | null)?.closest?.<HTMLElement>("[data-track]")?.dataset.track;
		if (name) track(name);
	});
	addEventListener("pagehide", () => {
		sendVitals();
		track("$pageleave", { $prev_pageview_pathname: lastPath });
		flush();
	});
	document.addEventListener("visibilitychange", () => {
		if (document.visibilityState !== "hidden") return;
		sendVitals();
		flush();
	});
}
