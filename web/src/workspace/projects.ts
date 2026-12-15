/**
 * Projects: the list (/projects) and one project (/projects/:id).
 *
 * A project groups chats under shared instructions and files; every chat in
 * it gets both (src/chat/saved.ts, src/db/projects.ts). The project page
 * edits the instructions in place, adds and removes files through the same
 * upload route the composer uses, and starts new chats inside the project.
 */
import type { FileRef } from "../../../src/shared/files";
import {
	MAX_PROJECT_DESCRIPTION_CHARS,
	MAX_PROJECT_FILES,
	MAX_PROJECT_INSTRUCTIONS_CHARS,
	MAX_PROJECT_NAME_CHARS,
	type Project,
	type ProjectDetail,
} from "../../../src/shared/workspace";
import { ApiError } from "../api/client";
import { uploadFile, UploadError } from "../files/upload";
import { t, type MessageKey } from "../i18n";
import { icon } from "../ui/icons";
import { shake, swapText } from "../ui/effects";
import { showToast } from "../ui/toast";
import {
	addProjectFile,
	createProject,
	createProjectChat,
	deleteProject,
	getProject,
	listProjects,
	patchProject,
	removeProjectFile,
} from "./api";
import type { MountView, WorkspaceContext } from "./shell";
import {
	button,
	el,
	emptyState,
	errorState,
	field,
	iconButton,
	input,
	loadingState,
	pageHead,
	relativeTime,
	signInState,
	textarea,
} from "./ui";

const ACCEPT = ".pdf,.docx,.png,.jpg,.jpeg,.webp,.gif,.txt,.md,.markdown,.csv";

const UPLOAD_MESSAGES: Record<string, MessageKey> = {
	"too-large": "uploadTooLarge",
	"unsupported-type": "uploadUnsupported",
	unreadable: "uploadUnreadable",
	"rate-limited": "uploadRateLimited",
};

function errorMessage(error: unknown): string {
	if (error instanceof UploadError) return t(UPLOAD_MESSAGES[error.reason] ?? "workspaceSaveFailed");
	return error instanceof ApiError && error.kind === "validation" && error.message ? error.message : t("workspaceSaveFailed");
}

/** The create form, in a modal dialog. Resolves with the new project, or null. */
export function openProjectForm(context: Pick<WorkspaceContext, "changed">): Promise<Project | null> {
	return new Promise((resolve) => {
		const dialog = el("dialog", "ws-dialog");
		const form = el("form", "ws-form");
		const heading = el("h2", "ws-dialog-title", t("projectsNew"));
		heading.id = "ws-project-heading";
		dialog.setAttribute("aria-labelledby", heading.id);
		const name = input("name", "", MAX_PROJECT_NAME_CHARS);
		name.required = true;
		const description = input("description", "", MAX_PROJECT_DESCRIPTION_CHARS);
		const instructions = textarea("instructions", "", MAX_PROJECT_INSTRUCTIONS_CHARS, 5);
		const status = el("p", "ws-form-error");
		status.setAttribute("role", "alert");
		const cancel = button("ws-button", t("workspaceCancel"));
		const save = el("button", "ws-button primary", t("projectCreate"));
		save.type = "submit";
		const actions = el("div", "ws-form-actions");
		actions.append(cancel, save);
		form.append(
			heading,
			field(t("projectNameLabel"), name),
			field(t("projectDescriptionLabel"), description),
			field(t("projectInstructionsLabel"), instructions, t("projectInstructionsHint")),
			status,
			actions,
		);
		dialog.append(form);

		let result: Project | null = null;
		cancel.addEventListener("click", () => dialog.close());
		dialog.addEventListener("close", () => {
			dialog.remove();
			resolve(result);
		});
		form.addEventListener("submit", async (event) => {
			event.preventDefault();
			save.disabled = true;
			status.textContent = "";
			const idle = save.textContent ?? "";
			const label = el("span", "swap-text", idle);
			save.replaceChildren(label);
			swapText(label, t("consentSaving"));
			try {
				result = await createProject({ name: name.value, description: description.value, instructions: instructions.value });
				context.changed("projects");
				dialog.close();
			} catch (error) {
				save.disabled = false;
				swapText(label, idle);
				status.textContent = errorMessage(error);
				shake(status);
			}
		});
		document.body.append(dialog);
		dialog.showModal();
		name.focus();
	});
}

// ─── The list ────────────────────────────────────────────────────────────────

function mountList(root: HTMLElement, context: WorkspaceContext): void {
	const newButton = button("ws-button primary", t("projectsNew"), "plus");
	const body = el("div", "ws-body");
	root.append(pageHead(t("navProjects"), t("projectsIntro"), newButton), body);

	if (!context.signedIn()) {
		newButton.hidden = true;
		body.append(signInState("navProjects", context.openSignIn));
		return;
	}

	newButton.addEventListener("click", async () => {
		const project = await openProjectForm(context);
		if (project) context.navigate({ name: "project", id: project.id });
	});

	function draw(projects: Project[]) {
		if (!projects.length) {
			body.replaceChildren(emptyState(t("projectsEmpty")));
			return;
		}
		const grid = el("ul", "ws-card-grid");
		for (const project of projects) {
			const item = el("li");
			const card = button("ws-card");
			const glyph = el("span", "ws-card-icon");
			glyph.append(icon("archive"));
			const title = el("span", "ws-card-title", project.name);
			const text = el("span", "ws-card-text", project.description || project.instructions || t("projectInstructionsEmpty"));
			const meta = el(
				"span",
				"ws-meta",
				`${t("projectChatCount", { count: project.chatCount })} · ${relativeTime(project.updatedAt)}`,
			);
			card.append(glyph, title, text, meta);
			card.addEventListener("click", () => context.navigate({ name: "project", id: project.id }));
			item.append(card);
			grid.append(item);
		}
		body.replaceChildren(grid);
	}

	async function load() {
		body.replaceChildren(loadingState());
		try {
			draw(await listProjects(context.signal));
		} catch (error) {
			if (context.signal.aborted) return;
			console.error("Projects failed to load:", error);
			body.replaceChildren(errorState(() => void load()));
		}
	}
	void load();
}

// ─── One project ─────────────────────────────────────────────────────────────

function mountProject(root: HTMLElement, id: string, context: WorkspaceContext): void {
	const body = el("div", "ws-body");
	const back = button("ws-link", t("projectBack"), "caret-left");
	back.addEventListener("click", () => context.navigate({ name: "projects" }));
	root.append(back, body);

	if (!context.signedIn()) {
		body.append(signInState("navProjects", context.openSignIn));
		return;
	}

	let project: ProjectDetail | null = null;

	async function newChat() {
		if (!project) return;
		try {
			const conversation = await createProjectChat(project.id);
			context.changed("projects");
			await context.openChat(conversation.id);
			showToast(t("projectChatStarted", { name: project.name }), "success");
		} catch (error) {
			showToast(errorMessage(error), "error");
		}
	}

	function instructionsSection(p: ProjectDetail): HTMLElement {
		const section = el("section", "ws-section");
		const head = el("div", "ws-section-head");
		const heading = el("h2", "ws-section-title", t("projectInstructionsLabel"));
		const edit = button("ws-button", t("workspaceEdit"), "pencil-simple");
		head.append(heading, edit);
		const text = el("p", "ws-instructions", p.instructions || t("projectInstructionsEmpty"));
		if (!p.instructions) text.classList.add("is-empty");
		section.append(head, el("p", "ws-hint", t("projectInstructionsHint")), text);

		edit.addEventListener("click", () => {
			const area = textarea("instructions", p.instructions, MAX_PROJECT_INSTRUCTIONS_CHARS, 8);
			area.setAttribute("aria-label", t("projectInstructionsLabel"));
			const save = button("ws-button primary", t("workspaceSave"));
			const cancel = button("ws-button", t("workspaceCancel"));
			const row = el("div", "ws-form-actions");
			row.append(cancel, save);
			text.replaceWith(area);
			edit.hidden = true;
			section.append(row);
			area.focus();
			const done = () => {
				area.replaceWith(text);
				row.remove();
				edit.hidden = false;
				edit.focus();
			};
			cancel.addEventListener("click", done);
			save.addEventListener("click", async () => {
				save.disabled = true;
				try {
					const updated = await patchProject(p.id, { instructions: area.value });
					p.instructions = updated.instructions;
					text.textContent = updated.instructions || t("projectInstructionsEmpty");
					text.classList.toggle("is-empty", !updated.instructions);
					done();
					showToast(t("projectSaved"), "success");
				} catch (error) {
					save.disabled = false;
					showToast(errorMessage(error), "error");
				}
			});
		});
		return section;
	}

	function filesSection(p: ProjectDetail): HTMLElement {
		const section = el("section", "ws-section");
		const head = el("div", "ws-section-head");
		const add = button("ws-button", t("projectAddFile"), "upload-simple");
		const picker = el("input");
		picker.type = "file";
		picker.accept = ACCEPT;
		picker.hidden = true;
		head.append(el("h2", "ws-section-title", t("projectFilesHeading")), add, picker);
		const list = el("ul", "ws-file-list");
		section.append(head, el("p", "ws-hint", t("projectFilesHint", { count: MAX_PROJECT_FILES })), list);

		const drawFiles = () => {
			add.disabled = p.files.length >= MAX_PROJECT_FILES;
			list.replaceChildren(
				...p.files.map((file: FileRef) => {
					const item = el("li", "ws-file");
					item.append(icon(file.kind === "image" ? "image" : "file-text"), el("span", "ws-file-name", file.name));
					const remove = iconButton("ws-file-remove", t("projectRemoveFile", { name: file.name }), "x");
					remove.addEventListener("click", async () => {
						remove.disabled = true;
						try {
							await removeProjectFile(p.id, file.id);
							p.files = p.files.filter((f) => f.id !== file.id);
							drawFiles();
						} catch (error) {
							remove.disabled = false;
							showToast(errorMessage(error), "error");
						}
					});
					item.append(remove);
					return item;
				}),
			);
		};
		drawFiles();

		add.addEventListener("click", () => picker.click());
		picker.addEventListener("change", async () => {
			const file = picker.files?.[0];
			picker.value = "";
			if (!file) return;
			add.disabled = true;
			try {
				const uploaded = await uploadFile(file, () => {}).done;
				const ref = await addProjectFile(p.id, uploaded.id);
				p.files = [...p.files.filter((f) => f.id !== ref.id), ref];
				showToast(t("projectFileAdded"), "success");
			} catch (error) {
				showToast(errorMessage(error), "error");
			} finally {
				drawFiles();
			}
		});
		return section;
	}

	function chatsSection(p: ProjectDetail): HTMLElement {
		const section = el("section", "ws-section");
		const head = el("div", "ws-section-head");
		head.append(el("h2", "ws-section-title", t("projectChatsHeading")));
		section.append(head);
		if (!p.chats.length) {
			section.append(el("p", "ws-hint", t("projectNoChats")));
			return section;
		}
		const list = el("ul", "ws-chat-list");
		for (const chat of p.chats) {
			const item = el("li");
			const open = button("ws-chat-row");
			open.append(
				el("span", "ws-chat-title", chat.title.trim() || t("untitledChat")),
				el("span", "ws-meta", relativeTime(chat.updatedAt)),
			);
			open.addEventListener("click", () => void context.openChat(chat.id));
			item.append(open);
			list.append(item);
		}
		section.append(list);
		return section;
	}

	function draw(p: ProjectDetail) {
		const start = button("ws-button primary", t("projectNewChat"), "plus");
		start.addEventListener("click", () => void newChat());
		const remove = button("ws-button danger", t("projectDelete"), "trash");
		remove.addEventListener("click", async () => {
			if (!window.confirm(t("projectDeleteConfirm", { name: p.name }))) return;
			try {
				await deleteProject(p.id);
				context.changed("projects");
				showToast(t("projectDeleted"), "success");
				context.navigate({ name: "projects" });
			} catch (error) {
				showToast(errorMessage(error), "error");
			}
		});
		const head = pageHead(p.name, p.description || undefined, start);
		const columns = el("div", "ws-project");
		const main = el("div", "ws-project-main");
		main.append(chatsSection(p));
		const side = el("aside", "ws-project-side");
		side.append(instructionsSection(p), filesSection(p), remove);
		columns.append(main, side);
		body.replaceChildren(head, columns);
		document.title = `${p.name} · EleenAI`;
		head.querySelector<HTMLElement>(".ws-title")?.focus({ preventScroll: true });
	}

	async function load() {
		body.replaceChildren(loadingState());
		try {
			project = await getProject(id, context.signal);
			draw(project);
		} catch (error) {
			if (context.signal.aborted) return;
			if (error instanceof ApiError && error.status === 404) {
				context.navigate({ name: "projects" });
				return;
			}
			console.error("Project failed to load:", error);
			body.replaceChildren(errorState(() => void load()));
		}
	}
	void load();
}

export const mount: MountView = (root, view, context) => {
	if (view.name === "project") mountProject(root, view.id, context);
	else mountList(root, context);
};
