/**
 * The Library (/library): everything the user has made, in one place.
 *
 * Tabs for Recents (all of it, newest first), Projects, Artifacts, Scheduled
 * and Images;
 * a search box (Ctrl+F while the page is open); a Type filter on Recents; a
 * sort menu; a grid or list layout, remembered on this device; and a New menu
 * for a chat, a project or a scheduled task. The tab is kept in the URL
 * (?tab=images) so a reload or a shared link opens the same one.
 *
 * Everything comes from the routes the other views use; nothing here writes
 * except through their dialogs.
 */
import type { ArtifactSummary } from "../../../src/shared/artifacts";
import type { ConversationSummary } from "../../../src/shared/history";
import { KIND_ICON as ARTIFACT_ICON } from "../artifacts/card";
import { KIND_LABEL as ARTIFACT_LABEL } from "../artifacts/kinds";
import type { MediaItem, Project, ScheduledTask } from "../../../src/shared/workspace";
import { listConversations } from "../history/api";
import { t, type MessageKey } from "../i18n";
import { toggleMenu, type MenuItem } from "../sidebar/menu";
import { icon } from "../ui/icons";
import type { IconName } from "../ui/icons.data";
import { listArtifacts, listMedia, listProjects, listTasks } from "./api";
import { openProjectForm } from "./projects";
import { openTaskForm, scheduleLabel } from "./scheduled";
import type { MountView, WorkspaceContext } from "./shell";
import { button, el, emptyState, errorState, iconButton, loadingState, relativeTime, signInState } from "./ui";

export type ItemKind = "chat" | "project" | "artifact" | "task" | "image" | "video";

export interface LibraryItem {
	key: string;
	kind: ItemKind;
	title: string;
	/** A second line: a project's description, a task's schedule. */
	detail: string;
	createdAt: number;
	updatedAt: number;
	/** A signed image URL for the card's picture. */
	thumb?: string;
	/** The glyph, where it differs from the kind's (an artifact's own kind). */
	glyph?: IconName;
	/** A short flag such as "New answer". */
	badge?: string;
	open(): void;
}

export const TABS = ["recents", "projects", "artifacts", "scheduled", "images"] as const;
export type Tab = (typeof TABS)[number];
export type Sort = "recent" | "name" | "created";
export type Layout = "grid" | "list";
export type TypeFilter = "all" | "chat" | "project" | "artifact" | "task" | "media";

const TAB_LABEL: Record<Tab, MessageKey> = {
	recents: "libraryRecents",
	projects: "navProjects",
	artifacts: "libraryTabArtifacts",
	scheduled: "navScheduled",
	images: "navImages",
};

const KIND_LABEL: Record<ItemKind, MessageKey> = {
	chat: "libraryKindChat",
	project: "libraryKindProject",
	artifact: "libraryKindArtifact",
	task: "libraryKindTask",
	image: "libraryKindImage",
	video: "libraryKindVideo",
};

const KIND_ICON: Record<ItemKind, IconName> = {
	chat: "chat-circle",
	project: "archive",
	artifact: "sparkle",
	task: "clock",
	image: "image",
	video: "play",
};

const SORT_LABEL: Record<Sort, MessageKey> = {
	recent: "librarySortRecent",
	name: "librarySortName",
	created: "librarySortCreated",
};

const TYPE_LABEL: Record<TypeFilter, MessageKey> = {
	all: "libraryTypeAll",
	chat: "libraryKindChat",
	project: "libraryKindProject",
	artifact: "libraryKindArtifact",
	task: "libraryKindTask",
	media: "navImages",
};

const PREFS_KEY = "eleen:library";

interface Prefs {
	layout: Layout;
	sort: Sort;
}

function readPrefs(): Prefs {
	const fallback: Prefs = { layout: "grid", sort: "recent" };
	try {
		const raw = JSON.parse(localStorage.getItem(PREFS_KEY) ?? "null") as Partial<Prefs> | null;
		return {
			layout: raw?.layout === "list" ? "list" : "grid",
			sort: raw?.sort === "name" || raw?.sort === "created" ? raw.sort : "recent",
		};
	} catch {
		return fallback;
	}
}

function writePrefs(prefs: Prefs): void {
	try {
		localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
	} catch {
		// Storage blocked: the choice lasts for this visit.
	}
}

function tabFromUrl(): Tab {
	const tab = new URLSearchParams(location.search).get("tab");
	return (TABS as readonly string[]).includes(tab ?? "") ? (tab as Tab) : "recents";
}

function writeTabToUrl(tab: Tab): void {
	const url = new URL(location.href);
	if (tab === "recents") url.searchParams.delete("tab");
	else url.searchParams.set("tab", tab);
	history.replaceState(history.state, "", url);
}

// ─── Pure parts, tested in library.test.ts ───────────────────────────────────

export function inTab(item: LibraryItem, tab: Tab, type: TypeFilter): boolean {
	switch (tab) {
		case "projects":
			return item.kind === "project";
		case "artifacts":
			return item.kind === "artifact";
		case "scheduled":
			return item.kind === "task";
		case "images":
			return item.kind === "image" || item.kind === "video";
		case "recents":
			if (type === "all") return true;
			if (type === "media") return item.kind === "image" || item.kind === "video";
			return item.kind === type;
	}
}

export function matches(item: LibraryItem, query: string): boolean {
	const q = query.trim().toLocaleLowerCase();
	if (!q) return true;
	return `${item.title}\n${item.detail}`.toLocaleLowerCase().includes(q);
}

export function sortItems(items: LibraryItem[], sort: Sort): LibraryItem[] {
	const copy = [...items];
	if (sort === "name") return copy.sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: "base" }));
	if (sort === "created") return copy.sort((a, b) => b.createdAt - a.createdAt);
	return copy.sort((a, b) => b.updatedAt - a.updatedAt);
}

// ─── Gathering ───────────────────────────────────────────────────────────────

function chatItem(chat: ConversationSummary, context: WorkspaceContext): LibraryItem {
	return {
		key: `chat:${chat.id}`,
		kind: "chat",
		title: chat.title.trim() || t("untitledChat"),
		detail: "",
		createdAt: chat.createdAt,
		updatedAt: chat.updatedAt,
		open: () => void context.openChat(chat.id),
	};
}

function projectItem(project: Project, context: WorkspaceContext): LibraryItem {
	return {
		key: `project:${project.id}`,
		kind: "project",
		title: project.name,
		detail: project.description || t("projectChatCount", { count: project.chatCount }),
		createdAt: project.createdAt,
		updatedAt: project.updatedAt,
		open: () => context.navigate({ name: "project", id: project.id }),
	};
}

/** Open the chat the artifact is in, then the artifact itself. */
async function openArtifactIn(artifact: ArtifactSummary, context: WorkspaceContext): Promise<void> {
	await context.openChat(artifact.conversationId);
	const turn = document.querySelector(`[data-message-id="${CSS.escape(artifact.messageId)}"]`);
	const cards = turn ? [...turn.querySelectorAll<HTMLButtonElement>(".artifact-card:not(:disabled)")] : [];
	const card = cards[artifact.position];
	if (!card) return;
	card.scrollIntoView({ block: "center" });
	card.click();
}

function artifactItem(artifact: ArtifactSummary, context: WorkspaceContext): LibraryItem {
	return {
		key: `artifact:${artifact.id}`,
		kind: "artifact",
		glyph: ARTIFACT_ICON[artifact.kind],
		title: artifact.title,
		detail: t(ARTIFACT_LABEL[artifact.kind]),
		createdAt: artifact.createdAt,
		updatedAt: artifact.createdAt,
		open: () => void openArtifactIn(artifact, context),
	};
}

function taskItem(task: ScheduledTask, context: WorkspaceContext): LibraryItem {
	return {
		key: `task:${task.id}`,
		kind: "task",
		title: task.title,
		detail: task.enabled ? scheduleLabel(task) : t("taskPaused"),
		createdAt: task.createdAt,
		updatedAt: Math.max(task.createdAt, task.lastRunAt ?? 0),
		badge: task.unread ? t("taskNewAnswer") : undefined,
		open: () => context.navigate({ name: "scheduled" }),
	};
}

function mediaItem(item: MediaItem, context: WorkspaceContext): LibraryItem {
	return {
		key: `${item.kind}:${item.id}`,
		kind: item.kind,
		title: item.prompt || t(item.kind === "video" ? "libraryKindVideo" : "libraryKindImage"),
		detail: "",
		createdAt: item.createdAt,
		updatedAt: item.createdAt,
		thumb: item.kind === "image" ? item.url : undefined,
		open: () => context.navigate({ name: "images" }),
	};
}

interface Gathered {
	items: LibraryItem[];
	/** True when some sources failed and the list is partial. */
	partial: boolean;
}

async function gather(context: WorkspaceContext): Promise<Gathered> {
	const { signal } = context;
	const results = await Promise.allSettled([
		listConversations({ signal }).then((r) => r.conversations.map((c) => chatItem(c, context))),
		listProjects(signal).then((list) => list.map((p) => projectItem(p, context))),
		listArtifacts(signal).then((list) => list.map((a) => artifactItem(a, context))),
		listTasks(signal).then((list) => list.map((task) => taskItem(task, context))),
		listMedia(signal).then((list) => list.map((m) => mediaItem(m, context))),
	]);
	const items: LibraryItem[] = [];
	let failed = 0;
	for (const result of results) {
		if (result.status === "fulfilled") items.push(...result.value);
		else failed++;
	}
	if (failed === results.length) throw (results[0] as PromiseRejectedResult).reason;
	return { items, partial: failed > 0 };
}

// ─── Drawing ─────────────────────────────────────────────────────────────────

function kindMeta(item: LibraryItem): string {
	return `${t(KIND_LABEL[item.kind])} · ${t("libraryUpdated", { when: relativeTime(item.updatedAt) })}`;
}

function picture(item: LibraryItem): HTMLElement {
	const frame = el("span", `lib-thumb is-${item.kind}`);
	if (item.thumb) {
		const img = el("img");
		img.src = item.thumb;
		img.alt = "";
		img.loading = "lazy";
		img.decoding = "async";
		frame.append(img);
	} else {
		frame.append(icon(item.glyph ?? KIND_ICON[item.kind]));
	}
	return frame;
}

function card(item: LibraryItem): HTMLElement {
	const li = el("li");
	const open = button("lib-card");
	const text = el("span", "lib-card-text");
	const title = el("span", "lib-card-title", item.title);
	text.append(title);
	if (item.detail) text.append(el("span", "lib-card-detail", item.detail));
	text.append(el("span", "ws-meta", kindMeta(item)));
	open.append(picture(item), text);
	if (item.badge) open.append(el("span", "ws-badge is-new lib-badge", item.badge));
	open.addEventListener("click", item.open);
	li.append(open);
	return li;
}

function row(item: LibraryItem): HTMLElement {
	const li = el("li");
	const open = button("lib-row");
	const glyph = el("span", `lib-row-icon is-${item.kind}`);
	glyph.append(icon(item.glyph ?? KIND_ICON[item.kind]));
	const text = el("span", "lib-row-text");
	text.append(el("span", "lib-row-title", item.title));
	if (item.detail) text.append(el("span", "lib-row-detail", item.detail));
	open.append(glyph, text);
	if (item.badge) open.append(el("span", "ws-badge is-new", item.badge));
	open.append(el("span", "lib-row-kind", t(KIND_LABEL[item.kind])), el("span", "ws-meta lib-row-when", relativeTime(item.updatedAt)));
	open.addEventListener("click", item.open);
	li.append(open);
	return li;
}

/** A labelled menu button with a caret, its menu drawn under it. */
function menuButton(label: string, glyph: IconName | undefined, items: () => MenuItem[], className = "ws-button"): HTMLElement {
	const anchor = el("div", "ws-menu-anchor");
	const trigger = button(`${className} lib-menu-button`, label, glyph);
	trigger.append(icon("caret-down"));
	trigger.setAttribute("aria-haspopup", "menu");
	trigger.setAttribute("aria-expanded", "false");
	trigger.addEventListener("click", () => toggleMenu(trigger, trigger, items));
	anchor.append(trigger);
	return anchor;
}

export const mount: MountView = (root, _view, context) => {
	const head = el("header", "ws-head lib-head");
	const h1 = el("h1", "ws-title", t("libraryTitle"));
	h1.tabIndex = -1;
	const searchWrap = el("div", "lib-search");
	searchWrap.append(icon("magnifying-glass"));
	const search = el("input", "lib-search-input");
	search.type = "search";
	search.placeholder = t("librarySearch");
	search.setAttribute("aria-label", t("librarySearch"));
	search.setAttribute("aria-keyshortcuts", "Control+F");
	search.autocomplete = "off";
	searchWrap.append(search);
	head.append(h1, searchWrap);
	const body = el("div", "ws-body");
	root.append(head, body);

	if (!context.signedIn()) {
		searchWrap.hidden = true;
		body.append(signInState("navLibrary", context.openSignIn));
		return;
	}

	const prefs = readPrefs();
	let tab: Tab = tabFromUrl();
	let type: TypeFilter = "all";
	let all: LibraryItem[] = [];
	let partial = false;

	// Tabs, WAI-ARIA style: arrows move and select, one tab in the Tab order.
	const tablist = el("div", "lib-tabs");
	tablist.setAttribute("role", "tablist");
	tablist.setAttribute("aria-label", t("libraryTitle"));
	const panel = el("div", "lib-panel");
	panel.id = "lib-panel";
	panel.setAttribute("role", "tabpanel");
	const tabButtons = new Map<Tab, HTMLButtonElement>();
	for (const name of TABS) {
		const b = button("lib-tab", t(TAB_LABEL[name]));
		b.id = `lib-tab-${name}`;
		b.setAttribute("role", "tab");
		b.setAttribute("aria-controls", panel.id);
		b.addEventListener("click", () => selectTab(name));
		tabButtons.set(name, b);
		tablist.append(b);
	}
	tablist.addEventListener("keydown", (event) => {
		const order = [...TABS];
		const at = order.indexOf(tab);
		const rtl = document.documentElement.dir === "rtl";
		let next: number | null = null;
		if (event.key === "ArrowRight") next = at + (rtl ? -1 : 1);
		else if (event.key === "ArrowLeft") next = at + (rtl ? 1 : -1);
		else if (event.key === "Home") next = 0;
		else if (event.key === "End") next = order.length - 1;
		if (next === null) return;
		event.preventDefault();
		const name = order[(next + order.length) % order.length] as Tab;
		selectTab(name);
		tabButtons.get(name)?.focus();
	});

	// The toolbar: Type (Recents only), Sort, then the layout toggle.
	const toolbar = el("div", "lib-toolbar");
	const filters = el("div", "lib-filters");
	const typeMenu = () =>
		(Object.keys(TYPE_LABEL) as TypeFilter[]).map((value) => ({
			label: t(TYPE_LABEL[value]),
			checked: value === type,
			onSelect: () => {
				type = value;
				drawToolbar();
				draw();
			},
		}));
	const sortMenu = () =>
		(Object.keys(SORT_LABEL) as Sort[]).map((value) => ({
			label: t(SORT_LABEL[value]),
			checked: value === prefs.sort,
			onSelect: () => {
				prefs.sort = value;
				writePrefs(prefs);
				drawToolbar();
				draw();
			},
		}));
	const layoutGroup = el("div", "lib-layout");
	layoutGroup.setAttribute("role", "group");
	layoutGroup.setAttribute("aria-label", t("libraryLayout"));
	const gridButton = iconButton("lib-layout-button", t("libraryGrid"), "squares-four");
	const listButton = iconButton("lib-layout-button", t("libraryList"), "list");
	const setLayout = (layout: Layout) => {
		prefs.layout = layout;
		writePrefs(prefs);
		drawToolbar();
		draw();
	};
	gridButton.addEventListener("click", () => setLayout("grid"));
	listButton.addEventListener("click", () => setLayout("list"));
	layoutGroup.append(gridButton, listButton);

	const newMenu = menuButton(
		t("libraryNew"),
		"plus",
		() => [
			{ label: t("libraryNewChat"), onSelect: () => context.newChat() },
			{
				label: t("libraryKindProject"),
				onSelect: () =>
					void openProjectForm(context).then((project) => {
						if (project) context.navigate({ name: "project", id: project.id });
					}),
			},
			{
				label: t("libraryKindTask"),
				onSelect: () =>
					void openTaskForm(context).then((task) => {
						if (task && !context.signal.aborted) void load();
					}),
			},
		],
		"ws-button primary",
	);

	function drawToolbar() {
		const parts: HTMLElement[] = [];
		if (tab === "recents") {
			parts.push(menuButton(type === "all" ? t("libraryType") : t(TYPE_LABEL[type]), "list-checks", typeMenu));
		}
		parts.push(menuButton(t(SORT_LABEL[prefs.sort]), "sort-ascending", sortMenu));
		filters.replaceChildren(...parts);
		gridButton.setAttribute("aria-pressed", String(prefs.layout === "grid"));
		listButton.setAttribute("aria-pressed", String(prefs.layout === "list"));
	}

	const status = el("p", "sr-only");
	status.setAttribute("role", "status");
	toolbar.append(filters, el("span", "lib-spacer"), layoutGroup, newMenu);
	body.append(tablist, toolbar, status, panel);

	function selectTab(name: Tab) {
		tab = name;
		writeTabToUrl(name);
		for (const [key, b] of tabButtons) {
			const on = key === name;
			b.setAttribute("aria-selected", String(on));
			b.tabIndex = on ? 0 : -1;
		}
		panel.setAttribute("aria-labelledby", `lib-tab-${name}`);
		drawToolbar();
		draw();
	}

	function draw() {
		const query = search.value;
		const shown = sortItems(
			all.filter((item) => inTab(item, tab, type) && matches(item, query)),
			prefs.sort,
		);
		const parts: HTMLElement[] = [];
		if (partial) {
			const note = el("p", "lib-partial", t("libraryPartial"));
			const again = button("ws-link", t("workspaceRetry"));
			again.addEventListener("click", () => void load());
			note.append(" ", again);
			parts.push(note);
		}
		if (!shown.length) {
			parts.push(emptyState(query.trim() ? t("libraryNoMatch", { query: query.trim() }) : t(tab === "artifacts" ? "libraryArtifactsEmpty" : "libraryEmpty")));
		} else {
			const list = el("ul", prefs.layout === "grid" ? "lib-grid" : "lib-list");
			list.append(...shown.map((item) => (prefs.layout === "grid" ? card(item) : row(item))));
			parts.push(list);
		}
		panel.replaceChildren(...parts);
		status.textContent = t("libraryCount", { count: shown.length });
	}

	async function load() {
		panel.replaceChildren(loadingState());
		try {
			const result = await gather(context);
			if (context.signal.aborted) return;
			all = result.items;
			partial = result.partial;
			draw();
		} catch (error) {
			if (context.signal.aborted) return;
			console.error("Library failed to load:", error);
			panel.replaceChildren(errorState(() => void load()));
		}
	}

	let typing = 0;
	search.addEventListener("input", () => {
		window.clearTimeout(typing);
		typing = window.setTimeout(draw, 120);
	});
	search.addEventListener("keydown", (event) => {
		if (event.key === "Escape" && search.value) {
			event.stopPropagation();
			search.value = "";
			draw();
		}
	});

	// Ctrl+F (Cmd+F) searches the library while it is open, as in Claude.
	const findShortcut = (event: KeyboardEvent) => {
		if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "f") {
			event.preventDefault();
			search.focus();
			search.select();
		}
	};
	document.addEventListener("keydown", findShortcut);

	selectTab(tab);
	void load();

	return () => {
		window.clearTimeout(typing);
		document.removeEventListener("keydown", findShortcut);
	};
};
