/**
 * The empty state (DESIGN.md section 7): a greeting with the brand
 * gradient on its first line, one subtitle, and exactly as many prompt
 * cards as there are prompts. It replaces the welcome bubble until the
 * first message is sent, and comes back on a new chat.
 *
 * A card sends its prompt straight away, as a suggestion chip does.
 */
import { t, type MessageKey } from "../i18n";
import { revealWords, tilt } from "../ui/effects";
import { icon, type IconName } from "../ui/icons";

interface PromptCard {
	icon: IconName;
	title: MessageKey;
	prompt: MessageKey;
	/** Send it with web search on. */
	search?: true;
}

const CARDS: readonly PromptCard[] = [
	{ icon: "lightbulb", title: "cardExplainTitle", prompt: "cardExplainPrompt" },
	{ icon: "globe", title: "cardNewsTitle", prompt: "cardNewsPrompt", search: true },
	{ icon: "image", title: "cardImageTitle", prompt: "cardImagePrompt" },
	{ icon: "code", title: "cardCodeTitle", prompt: "cardCodePrompt" },
];

export function createEmptyState(name: string | null): HTMLElement {
	const root = document.createElement("section");
	root.className = "empty-state";
	root.setAttribute("aria-labelledby", "empty-greeting");

	const heading = document.createElement("h1");
	heading.id = "empty-greeting";
	heading.className = "empty-greeting";
	// Each line is its own paragraph with its own direction: a name typed in
	// another script must not flip the question below it.
	const hello = document.createElement("span");
	hello.className = "empty-hello";
	hello.dir = "auto";
	revealWords(hello, name ? t("helloName", { name }) : t("hello"), 120);
	const ask = document.createElement("span");
	ask.className = "empty-ask";
	ask.dir = "auto";
	ask.textContent = t("howCanIHelp");
	heading.append(hello, ask);

	const cards = document.createElement("div");
	cards.className = "prompt-cards";
	cards.setAttribute("role", "list");
	CARDS.forEach((card, index) => {
		const button = document.createElement("button");
		button.type = "button";
		button.className = "prompt-card";
		button.setAttribute("role", "listitem");
		button.style.setProperty("--i", String(index + 2));
		button.dataset.prompt = t(card.prompt);
		if (card.search) button.dataset.search = "true";

		const glyph = icon(card.icon);
		const title = document.createElement("span");
		title.className = "prompt-card-title";
		title.textContent = t(card.title);
		const body = document.createElement("span");
		body.className = "prompt-card-body";
		body.dir = "auto";
		// The /imagine prefix is a command, not something to show.
		body.textContent = t(card.prompt).replace(/^\/imagine\s+/, "");
		button.append(glyph, title, body);
		tilt(button);
		cards.append(button);
	});

	root.append(heading, cards);
	return root;
}

/** Update the greeting in place when the user signs in or out. */
export function setGreetingName(root: ParentNode, name: string | null): void {
	const hello = root.querySelector<HTMLElement>(".empty-hello");
	const text = name ? t("helloName", { name }) : t("hello");
	if (hello && hello.textContent !== text) revealWords(hello, text);
}
