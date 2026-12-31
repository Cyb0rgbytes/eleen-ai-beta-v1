/**
 * Entry point. Boot order matters:
 *
 *   1. Scene first. A 3D backdrop has nothing to do with auth, and it used
 *      to be stranded whenever Clerk failed. Every feature starts inside
 *      safely(), so one that throws cannot stop the composer.
 *   2. Chat, composer, voice, WebMCP: all usable as a guest.
 *   3. Auth last and best-effort. The composer is enabled after it on every
 *      path, success, absence or failure; that is the one guarantee the page
 *      must never lose (regression 6778bb2).
 *
 * Any uncaught failure during boot still ends with an enabled composer.
 */
import "./styles/index.css";
import { authState, initAuth, openSignIn, type AuthState } from "./auth/clerk";
import { initAuthControls, renderAuth } from "./auth/controls";
import { initComposer, type Composer } from "./chat/composer";
import { initCompareToggle, type CompareToggle } from "./chat/compare-toggle";
import { initSearchToggle } from "./chat/search-toggle";
import { createChat, type ChatApi } from "./chat/controller";
import { createEmptyState, setGreetingName } from "./chat/empty";
import { initJumpPill } from "./chat/jump";
import { initPicker, type Picker } from "./chat/picker";
import { watchReader } from "./chat/scroll";
import { initVoiceOutToggle } from "./chat/speak";
import { initVoice } from "./chat/voice";
import { initExportControl } from "./export/control";
import { t } from "./i18n";
import { openPlans } from "./account/open-plans";
import { initPrivacy } from "./privacy/init";
import { initPrefs } from "./prefs/controls";
import { initServiceWorker, reloadFresh } from "./pwa/register";
import { initScene } from "./scene/spline";
import { initSidebar } from "./sidebar";
import { revealIn } from "./ui/motion";
import { celebrate } from "./ui/effects";
import { icon } from "./ui/icons";
import { planRose } from "./account/plan-change";
import { showToast } from "./ui/toast";
import { initCookieNotice } from "./privacy/cookie-notice";
import { count, startWhenIdle } from "./observe/idle";
import { initWorkspace, type WorkspaceShell } from "./workspace/shell";

declare global {
	interface Window {
		/** The page's chat API, used by WebMCP and kept stable for agents. */
		chat?: ChatApi;
	}
}

// The module ran: prefs.js's boot watchdog stands down (web/public/prefs.js).
document.documentElement.dataset.booted = "";
// A lazy chunk from a build that has since been replaced: reload once, fresh.
window.addEventListener("vite:preloadError", (event) => {
	event.preventDefault();
	reloadFresh();
});

/**
 * One feature failing to start must not take the rest of the page with it:
 * above all, the composer must always get its icons and its Send.
 */
function safely<T>(name: string, start: () => T): T | undefined {
	try {
		return start();
	} catch (error) {
		console.error(`${name} failed to start:`, error);
		window.earlyErrors?.push(new ErrorEvent("error", { error }));
		return undefined;
	}
}

function enableComposerFallback(): void {
	const input = document.getElementById("user-input") as HTMLTextAreaElement | null;
	const send = document.getElementById("send-button") as HTMLButtonElement | null;
	if (input) input.disabled = false;
	if (send) send.disabled = false;
}

let picker: Picker | null = null;
let compareToggle: CompareToggle | null = null;
let workspace: WorkspaceShell | null = null;

/** The picker's locks follow the auth state and, once signed in, the plan. */
let applied: AuthState["status"] | null = null;
function applyAuth(state: AuthState): void {
	if (state.status === "loading" || state.status === applied) return;
	applied = state.status;
	const signedIn = state.status === "signed-in";
	picker?.setSignedIn(signedIn);
	compareToggle?.setSignedIn(signedIn);
	// A workspace view drawn before sign-in was known shows it now.
	workspace?.refresh();
	if (signedIn) void refreshPlan();
}

/** The signed-in caller's plan, for the picker's Pro and Max locks. */
async function refreshPlan(): Promise<void> {
	try {
		const { getUsage } = await import("./account/api");
		const { plan } = await getUsage();
		picker?.setPlan(plan);
		if (planRose(plan)) {
			celebrate();
			const name = { free: t("planFree"), pro: t("planPro"), max: t("planMax") }[plan];
			showToast(t("planUpgraded", { plan: name }), "success", 6000);
		}
	} catch {
		// The picker stays on Free's locks; the server enforces the plan anyway.
	}
}

function onAuthChange(state: AuthState, previous: AuthState): void {
	renderAuth(state);
	applyAuth(state);
	setGreetingName(document, state.status === "signed-in" ? state.name : null);
	if (state.status === "signed-in" && previous.status !== "signed-in") {
		showToast(t("welcomeBack", { name: state.name }), "success");
		if (previous.status === "guest") count("signed_in");
	} else if (state.status === "guest" && previous.status === "signed-in") {
		showToast(t("signedOut"));
	}
}

/**
 * prefs.js has applied ?lang= from the main domain's toggle, and ?fresh= is
 * a stale-build reload (pwa/register.ts reloadFresh): drop both from the URL.
 */
function dropBootParams(): void {
	const url = new URL(window.location.href);
	if (!url.searchParams.has("lang") && !url.searchParams.has("fresh")) return;
	url.searchParams.delete("lang");
	url.searchParams.delete("fresh");
	history.replaceState(history.state, "", `${url.pathname}${url.search}${url.hash}`);
}

function cookieNotice(): void {
	initCookieNotice(
		() => ({
			notice: t("cookieNotice"),
			accept: t("cookieAccept"),
			settings: t("cookieSettings"),
			policy: t("cookiePolicy"),
			policyHref: "/cookies",
			dialogTitle: t("cookieDialogTitle"),
			dialogIntro: t("cookieDialogIntro"),
			essential: t("cookieEssential"),
			essentialHint: t("cookieEssentialHint"),
			prefs: t("cookiePrefs"),
			prefsHint: t("cookiePrefsHint"),
			save: t("cookieSave"),
			close: t("close"),
		}),
		{ onSaved: () => showToast(t("cookieSaved"), "success") },
	);
}

async function boot(): Promise<void> {
	safely("URL cleanup", dropBootParams);
	safely("Scene", initScene);
	safely("Preferences", () => initPrefs({ hasConversation: () => (window.chat?.history().length ?? 0) > 1 }));
	safely("Cookie notice", cookieNotice);
	safely("Service worker", initServiceWorker);

	const messages = document.getElementById("chat-messages");
	if (!messages) throw new Error("#chat-messages is missing");
	watchReader(messages);

	let composer: Composer | null = null;
	const jump = safely("Jump pill", () => initJumpPill(messages, messages.parentElement ?? document.body));
	const emptyState = () => {
		const state = authState();
		return createEmptyState(state.status === "signed-in" ? state.name : null);
	};
	const chat = createChat({
		messages,
		onBusyChange: (busy) => {
			composer?.setBusy(busy);
			jump?.setBusy(busy);
		},
		onSendFailed: () => composer?.shake(),
		emptyState,
		labelFor: (modelId) => picker?.labelFor(modelId) ?? null,
	});
	// The static welcome in the HTML is the no-JavaScript fallback.
	messages.replaceChildren(emptyState());
	composer = initComposer(chat);
	const pickerRoot = document.getElementById("model-picker");
	if (pickerRoot) {
		picker =
			safely("Model picker", () =>
				initPicker(pickerRoot, {
					onModelChange: (model, label) => chat.setModel(model, label),
					onModeChange: (mode) => chat.setMode(mode),
					openSignIn: () => void openSignIn(),
					openPlans: () => void openPlans(),
				}),
			) ?? null;
	}
	const searchButton = document.getElementById("search-btn");
	if (searchButton instanceof HTMLButtonElement) safely("Search", () => initSearchToggle(searchButton, chat));
	const compareButton = document.getElementById("compare-btn");
	if (compareButton instanceof HTMLButtonElement) {
		compareToggle =
			safely("Compare", () =>
				initCompareToggle(compareButton, {
					chat,
					choices: () => picker?.choices() ?? [],
					openSignIn: () => void openSignIn(),
				}),
			) ?? null;
	}
	const privacy = safely("Privacy", () =>
		initPrivacy({ closePicker: () => picker?.close({ restoreFocus: false }), focusPicker: () => picker?.focusTrigger() }),
	);
	safely("Voice input", () => initVoice(chat));
	safely("Spoken replies", () => initVoiceOutToggle(chat.speaker));
	window.chat = chat;
	safely("Export", () => initExportControl(chat));
	// Its own chunk, off the initial bundle: it is for agents, not first paint,
	// and still registers as the page loads.
	void import("./webmcp")
		.then(({ registerWebMcp }) => registerWebMcp(chat))
		.catch((error: unknown) => console.error("WebMCP failed to start:", error));
	// After the chat and privacy: the sidebar drives one and opens the other.
	safely("Sidebar", () =>
		initSidebar({
			chat,
			openPrivacy: () => void privacy?.openPanel(),
			account: {
				openSettings: () => void privacy?.openPanel(),
			},
		}),
	);
	// Library, Images, Scheduled and Projects (workspace, 2026-12).
	workspace =
		safely("Workspace", () =>
			initWorkspace({
				chat,
				isSignedIn: () => authState().status === "signed-in",
				openSignIn: () => void openSignIn(),
			}),
		) ?? null;

	const header = document.querySelector(".gateway-container > header");
	if (header) revealIn(header);
	const studioLink = document.getElementById("studio-link");
	if (studioLink) studioLink.replaceChildren(t("studioLink"), icon("caret-right"));

	initAuthControls();
	renderAuth(authState());
	try {
		const state = await initAuth(onAuthChange);
		renderAuth(state);
		applyAuth(state);
		setGreetingName(document, state.status === "signed-in" ? state.name : null);
		if (state.status === "unavailable") showToast(t("authUnavailable"), "error", 5000);
	} finally {
		composer.enable();
	}
}

startWhenIdle();
boot().catch((error: unknown) => {
	window.earlyErrors?.push(new ErrorEvent("error", { error }));
	console.error("Boot failed:", error);
	enableComposerFallback();
});
