/** What each kind of artifact is called. Apart from the card, so the public share page can name one without the app's icons. */
import type { ArtifactKind } from "../../../src/shared/artifacts";
import type { MessageKey } from "../i18n";

export const KIND_LABEL: Record<ArtifactKind, MessageKey> = {
	doc: "artifactDoc",
	slides: "artifactSlides",
	sheet: "artifactSheet",
	data: "artifactData",
	design: "artifactDesign",
	website: "artifactWebsite",
	app: "artifactApp",
	whiteboard: "artifactWhiteboard",
};
