/**
 * The composer's "making" chip (2026-12): while a chat makes an artifact,
 * a pill beside Compare names the kind, and ✕ goes back to a plain chat.
 * The message box's placeholder says what to describe.
 */
import type { ArtifactKind } from "../../../src/shared/artifacts";
import { KIND_ICON } from "../artifacts/card";
import { KIND_LABEL } from "../artifacts/kinds";
import { ARTIFACT_KIND_EVENT } from "../chat/controller";
import { t, type MessageKey } from "../i18n";
import { icon } from "../ui/icons";

const PLACEHOLDER: Record<ArtifactKind, MessageKey> = {
	doc: "createDescribeDoc",
	slides: "createDescribeSlides",
	sheet: "createDescribeSheet",
	data: "createDescribeData",
	design: "createDescribeDesign",
	website: "createDescribeWebsite",
	app: "createDescribeApp",
	whiteboard: "createDescribeWhiteboard",
};

let installed = false;

/** Mount the chip once; it follows the chat's kind from then on. */
export function installKindChip(clear: () => void): void {
	if (installed) return;
	installed = true;
	const anchor = document.getElementById("compare-btn");
	const input = document.getElementById("user-input") as HTMLTextAreaElement | null;
	if (!anchor || !input) return;

	const chip = document.createElement("span");
	chip.className = "create-chip";
	chip.hidden = true;
	const glyph = document.createElement("span");
	glyph.className = "create-chip-icon";
	const label = document.createElement("span");
	label.className = "create-chip-label";
	const remove = document.createElement("button");
	remove.type = "button";
	remove.className = "create-chip-remove";
	remove.append(icon("x"));
	chip.append(glyph, label, remove);
	anchor.after(chip);

	let placeholder: string | null = null;
	remove.addEventListener("click", () => {
		clear();
		input.focus();
	});

	document.addEventListener(ARTIFACT_KIND_EVENT, (event) => {
		const kind = (event as CustomEvent<{ kind: ArtifactKind | null }>).detail?.kind ?? null;
		chip.hidden = !kind;
		if (kind) {
			const name = t(KIND_LABEL[kind]);
			glyph.replaceChildren(icon(KIND_ICON[kind]));
			label.textContent = name;
			remove.setAttribute("aria-label", t("createChipRemove", { kind: name }));
			remove.title = t("createChipRemove", { kind: name });
			placeholder ??= input.placeholder;
			input.placeholder = t(PLACEHOLDER[kind]);
		} else if (placeholder !== null) {
			input.placeholder = placeholder;
			placeholder = null;
		}
	});
}
