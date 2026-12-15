/**
 * Service worker registration and the update prompt (M5.5). The worker is
 * web/sw.js; what it caches, and what it never touches, is described there.
 *
 * Registered after the load event, so it never competes with the first
 * paint, and only on production-like origins: not on localhost or
 * 127.0.0.1, where a cached build would hide the change under test, unless
 * localStorage "eleen.sw" is "1" (the e2e suite sets it).
 *
 * Updates never interrupt a chat. A new worker waits (it does not skip
 * waiting on its own); this page offers a toast, and only when the reader
 * presses Reload does it tell the worker to take over and reload this tab.
 * Otherwise the new build arrives on the next load after the old tabs close.
 */
import { t } from "../i18n";
import { showToast } from "../ui/toast";

const SW_URL = "/sw.js";
const UPDATE_TOAST_MS = 30_000;

interface TrustedTypesLike {
	createPolicy(name: string, rules: { createScriptURL(url: string): string }): { createScriptURL(url: string): unknown };
}

export function swAllowed(location: Pick<Location, "hostname" | "protocol">, storage: Pick<Storage, "getItem"> | null): boolean {
	let forced = false;
	try {
		forced = storage?.getItem("eleen.sw") === "1";
	} catch {
		// Storage blocked: fall back to the origin rule.
	}
	if (forced) return true;
	if (location.protocol !== "https:") return false;
	return !["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
}

function storage(): Storage | null {
	try {
		return window.localStorage;
	} catch {
		return null;
	}
}

/** The worker's URL as a TrustedScriptURL where Trusted Types exist (the page's CSP reports on it). */
function scriptUrl(): string {
	const policy = (window as Window & { trustedTypes?: TrustedTypesLike }).trustedTypes?.createPolicy("eleenai-sw", {
		createScriptURL(url) {
			if (url !== SW_URL) throw new TypeError("Only the app's own service worker may be registered.");
			return url;
		},
	});
	return (policy?.createScriptURL(SW_URL) ?? SW_URL) as string;
}

function offerUpdate(worker: ServiceWorker): void {
	showToast(t("pwaUpdateReady"), "info", UPDATE_TOAST_MS, {
		action: {
			label: t("pwaUpdateReload"),
			onClick: () => {
				navigator.serviceWorker.addEventListener("controllerchange", () => window.location.reload(), { once: true });
				worker.postMessage({ type: "SKIP_WAITING" });
			},
		},
	});
}

async function register(): Promise<void> {
	const registration = await navigator.serviceWorker.register(scriptUrl(), { scope: "/" });
	// A worker already waiting from an earlier visit.
	if (registration.waiting && navigator.serviceWorker.controller) offerUpdate(registration.waiting);
	registration.addEventListener("updatefound", () => {
		const installing = registration.installing;
		installing?.addEventListener("statechange", () => {
			// "installed" with a controller present means an update, not the first install.
			if (installing.state === "installed" && navigator.serviceWorker.controller) offerUpdate(installing);
		});
	});
}

interface InstallPromptEvent extends Event {
	prompt(): Promise<void>;
	userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

let installEvent: InstallPromptEvent | null = null;

/**
 * The browser's install prompt, kept for the account menu's "Get the app"
 * (web/src/account). It fires once, early, before the menu exists, so it is
 * caught here at boot. Null when the browser offers no prompt (Safari,
 * Firefox, or the app is already installed).
 */
export function installPrompt(): (() => Promise<boolean>) | null {
	const event = installEvent;
	if (!event) return null;
	return async () => {
		installEvent = null;
		await event.prompt();
		return (await event.userChoice).outcome === "accepted";
	};
}

/** True when this page is running as the installed app. */
export function isInstalled(): boolean {
	return window.matchMedia?.("(display-mode: standalone)").matches === true;
}

export function initServiceWorker(): void {
	window.addEventListener("beforeinstallprompt", (event) => {
		// Keep it for "Get the app" rather than show Chrome's mini-infobar.
		event.preventDefault();
		installEvent = event as InstallPromptEvent;
	});
	window.addEventListener("appinstalled", () => {
		installEvent = null;
	});
	if (!("serviceWorker" in navigator) || !swAllowed(window.location, storage())) return;
	const start = () => {
		register().catch((error: unknown) => console.warn("Service worker registration failed:", error));
	};
	if (document.readyState === "complete") start();
	else window.addEventListener("load", start, { once: true });
}

const RELOADED_KEY = "eleen.reloaded";
const RELOAD_GUARD_MS = 60_000;

/**
 * A page from a build that has since been replaced asks for script files
 * the deploy removed, and stops half-started. Reload once, past every cache:
 * ask the service worker to update, then navigate with ?fresh= (main.ts
 * drops it again). At most once a minute per tab, so a real outage cannot
 * become a reload loop. web/public/prefs.js keeps its own copy, because it
 * runs before this bundle exists. Returns whether it reloaded.
 */
export function reloadFresh(
	win: Pick<Window, "location" | "sessionStorage" | "navigator"> = window,
	now = Date.now(),
): boolean {
	let session: Storage | null = null;
	try {
		session = win.sessionStorage;
		const raw = session.getItem(RELOADED_KEY);
		const last = raw === null ? Number.NaN : Number(raw);
		if (Number.isFinite(last) && now - last < RELOAD_GUARD_MS) return false;
		session.setItem(RELOADED_KEY, String(now));
	} catch {
		// No storage, no guard: do not risk a loop.
		return false;
	}
	const go = () => win.location.replace(`${win.location.pathname}?fresh=${now}${win.location.hash}`);
	const sw = win.navigator.serviceWorker as ServiceWorkerContainer | undefined;
	if (sw?.getRegistration) {
		void sw
			.getRegistration()
			.then((registration) => registration?.update())
			.catch(() => undefined)
			.finally(go);
	} else {
		go();
	}
	return true;
}
