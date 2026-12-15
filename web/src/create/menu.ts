/**
 * "+ Create" in the sidebar (2026-12), after Claude's: a flyout of things to
 * make, each with a preview card shown on hover or focus.
 *
 *   Doc, Slides, Sheet, Data, Design, Website, App   a chat that makes that
 *                                                    artifact (src/artifacts)
 *   Project                                          the new project form
 *   Scheduled task                                   the new task form
 *   More › Whiteboard                                another artifact kind
 *
 * WAI-ARIA menu button: ArrowUp/ArrowDown (wrapping), Home and End move,
 * Enter or Space chooses, Escape or Tab closes, focus returns to the button.
 */
import type { ArtifactKind } from "../../../src/shared/artifacts";
import { KIND_ICON } from "../artifacts/card";
import { t, type MessageKey } from "../i18n";
import { navigate } from "../nav/router";
import { exitMorph } from "../ui/effects";
import { icon } from "../ui/icons";
import type { IconName } from "../ui/icons.data";
import { WORKSPACE_CHANGED_EVENT } from "../workspace/shell";
import { installKindChip } from "./chip";

export interface CreateChat {
	newChat(): void;
	setArtifactKind?(kind: ArtifactKind | null): void;
}

export interface CreateOptions {
	chat: CreateChat;
	/** Close the phone drawer once something is chosen. */
	afterChoose?(): void;
}

type Mock = ArtifactKind | "project" | "task";

interface Item {
	key: string;
	label: MessageKey;
	hint: MessageKey;
	glyph: IconName;
	beta?: boolean;
	mock: Mock;
	run(): void;
}

/** A small drawing of what each item makes, in CSS: it follows the theme. */
export function mockup(kind: Mock): HTMLElement {
	const root = document.createElement("div");
	root.className = `create-mock is-${kind}`;
	root.setAttribute("aria-hidden", "true");
	const add = (className: string, count = 1) => {
		for (let i = 0; i < count; i++) {
			const part = document.createElement("span");
			part.className = className;
			root.append(part);
		}
	};
	switch (kind) {
		case "doc":
			add("m-title");
			add("m-line", 6);
			break;
		case "slides":
			add("m-slide");
			add("m-dot", 3);
			break;
		case "sheet":
			add("m-cell", 20);
			break;
		case "data":
			add("m-bar", 6);
			break;
		case "design":
			add("m-circle");
			add("m-rect");
			add("m-tri");
			break;
		case "website":
			add("m-chrome");
			add("m-hero");
			add("m-card", 3);
			break;
		case "app":
			add("m-screen");
			add("m-key", 6);
			break;
		case "whiteboard":
			add("m-note", 4);
			add("m-stroke");
			break;
		case "project":
			add("m-folder");
			add("m-sheet", 2);
			break;
		case "task":
			add("m-clock");
			add("m-hand", 2);
			break;
	}
	return root;
}

let openMenu: { close(focus: boolean): void } | null = null;

const workspaceChanged = (what: "projects" | "scheduled") =>
	window.dispatchEvent(new CustomEvent(WORKSPACE_CHANGED_EVENT, { detail: { what } }));

export function createCreateButton(options: CreateOptions): HTMLElement {
	const wrap = document.createElement("div");
	wrap.className = "create";
	const trigger = document.createElement("button");
	trigger.type = "button";
	trigger.className = "sidebar-create";
	trigger.id = "create-button";
	trigger.setAttribute("aria-haspopup", "menu");
	trigger.setAttribute("aria-expanded", "false");
	const label = document.createElement("span");
	label.textContent = t("createButton");
	// The plus sits on drops of the accent that melt together through the
	// #goo filter (index.html); opening turns it into a cross (effects.css).
	const goo = document.createElement("span");
	goo.className = "goo-plus";
	const blobs = document.createElement("span");
	blobs.className = "goo-blobs";
	blobs.setAttribute("aria-hidden", "true");
	blobs.append(document.createElement("i"), document.createElement("i"), document.createElement("i"));
	goo.append(blobs, icon("plus"));
	trigger.append(goo, label, icon("caret-right"));
	wrap.append(trigger);

	const startArtifact = (kind: ArtifactKind) => {
		navigate({ name: "chat" });
		options.chat.newChat();
		installKindChip(() => options.chat.setArtifactKind?.(null));
		options.chat.setArtifactKind?.(kind);
		document.getElementById("user-input")?.focus();
	};

	const artifact = (kind: ArtifactKind, labelKey: MessageKey, hint: MessageKey, beta = false): Item => ({
		key: kind,
		label: labelKey,
		hint,
		glyph: KIND_ICON[kind],
		beta,
		mock: kind,
		run: () => startArtifact(kind),
	});

	const MAIN: Item[] = [
		artifact("doc", "artifactDoc", "createHintDoc"),
		artifact("slides", "artifactSlides", "createHintSlides"),
		artifact("sheet", "artifactSheet", "createHintSheet", true),
		artifact("data", "artifactData", "createHintData"),
		artifact("design", "artifactDesign", "createHintDesign"),
		artifact("website", "artifactWebsite", "createHintWebsite"),
		artifact("app", "artifactApp", "createHintApp"),
		{
			key: "project",
			label: "libraryKindProject",
			hint: "createHintProject",
			glyph: "archive",
			mock: "project",
			run: () => {
				navigate({ name: "projects" });
				void import("../workspace/projects").then(async ({ openProjectForm }) => {
					const project = await openProjectForm({ changed: workspaceChanged });
					if (project) navigate({ name: "project", id: project.id });
				});
			},
		},
		{
			key: "task",
			label: "libraryKindTask",
			hint: "createHintTask",
			glyph: "clock",
			mock: "task",
			run: () => {
				// The Scheduled view opens its own form, so its list shows the new task.
				navigate({ name: "scheduled" });
				void import("../workspace/scheduled").then(({ requestNewTask }) => requestNewTask());
			},
		},
	];
	const MORE: Item[] = [artifact("whiteboard", "artifactWhiteboard", "createHintWhiteboard", true)];

	function open() {
		openMenu?.close(false);
		const flyout = document.createElement("div");
		flyout.className = "create-flyout";
		const list = document.createElement("ul");
		list.className = "create-list";
		list.setAttribute("role", "menu");
		list.setAttribute("aria-labelledby", trigger.id);
		const preview = document.createElement("div");
		preview.className = "create-preview";
		preview.setAttribute("aria-hidden", "true");
		flyout.append(list, preview);

		const showPreview = (item: Item) => {
			const name = document.createElement("p");
			name.className = "create-preview-name";
			name.textContent = t(item.label);
			const hint = document.createElement("p");
			hint.className = "create-preview-hint";
			hint.textContent = t(item.hint);
			preview.replaceChildren(mockup(item.mock), name, hint);
		};

		const row = (item: Item, onChoose: () => void, extra?: (button: HTMLButtonElement) => void) => {
			const li = document.createElement("li");
			li.setAttribute("role", "none");
			const button = document.createElement("button");
			button.type = "button";
			button.className = "create-item";
			button.setAttribute("role", "menuitem");
			button.tabIndex = -1;
			const text = document.createElement("span");
			text.className = "create-item-text";
			const name = document.createElement("span");
			name.className = "create-item-name";
			name.textContent = t(item.label);
			text.append(name);
			if (item.beta) {
				const beta = document.createElement("span");
				beta.className = "create-beta";
				beta.textContent = t("createBeta");
				text.append(beta);
			}
			button.append(icon(item.glyph), text);
			extra?.(button);
			button.addEventListener("click", onChoose);
			button.addEventListener("pointerenter", () => {
				button.focus({ preventScroll: true });
			});
			button.addEventListener("focus", () => showPreview(item));
			li.append(button);
			return li;
		};

		const choose = (item: Item) => () => {
			close(false);
			options.afterChoose?.();
			item.run();
		};

		const fill = (items: Item[], withMore: boolean) => {
			list.replaceChildren(...items.map((item) => row(item, choose(item))));
			if (withMore) {
				const more: Item = { key: "more", label: "createMore", hint: "createHintMore", glyph: "dots-three", mock: "whiteboard", run: () => {} };
				list.append(
					row(
						more,
						() => {
							fill(MORE, false);
							buttons()[0]?.focus();
						},
						(button) => {
							button.setAttribute("aria-haspopup", "menu");
							button.append(icon("caret-right"));
						},
					),
				);
			}
		};

		const buttons = () => [...list.querySelectorAll<HTMLButtonElement>("[role='menuitem']")];
		const move = (to: number | "first" | "last") => {
			const all = buttons();
			if (!all.length) return;
			const at = all.indexOf(document.activeElement as HTMLButtonElement);
			const next = to === "first" ? 0 : to === "last" ? all.length - 1 : (at + to + all.length) % all.length;
			all[next]?.focus();
		};

		list.addEventListener("keydown", (event) => {
			switch (event.key) {
				case "ArrowDown":
					move(1);
					break;
				case "ArrowUp":
					move(-1);
					break;
				case "Home":
					move("first");
					break;
				case "End":
					move("last");
					break;
				case "Escape":
					event.stopPropagation();
					close(true);
					break;
				case "Tab":
					close(false);
					return;
				default:
					return;
			}
			event.preventDefault();
		});

		const outside = (event: PointerEvent) => {
			const target = event.target as Node | null;
			if (target && (flyout.contains(target) || trigger.contains(target))) return;
			close(false);
		};

		let closed = false;
		function close(focus: boolean) {
			if (closed) return;
			closed = true;
			document.removeEventListener("pointerdown", outside, true);
			trigger.setAttribute("aria-expanded", "false");
			const hadFocus = flyout.contains(document.activeElement);
			exitMorph(flyout);
			flyout.remove();
			if (openMenu?.close === close) openMenu = null;
			if (focus || hadFocus) trigger.focus();
		}

		fill(MAIN, true);
		// On a wide screen it opens beside the sidebar, level with the button.
		const box = trigger.getBoundingClientRect();
		flyout.style.setProperty("--create-top", `${Math.round(box.top)}px`);
		wrap.append(flyout);
		trigger.setAttribute("aria-expanded", "true");
		document.addEventListener("pointerdown", outside, true);
		openMenu = { close };
		buttons()[0]?.focus();
	}

	trigger.addEventListener("click", () => {
		if (trigger.getAttribute("aria-expanded") === "true") openMenu?.close(true);
		else open();
	});
	trigger.addEventListener("keydown", (event) => {
		if (event.key === "ArrowDown" || event.key === "ArrowRight") {
			event.preventDefault();
			open();
		}
	});

	return wrap;
}
