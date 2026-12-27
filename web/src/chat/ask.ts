/**
 * "Ask EleenAI to fix this": puts a message in the composer for the reader
 * to look over and send. Never sent on its own, as an error's text comes
 * from code a model wrote.
 */
export function draftMessage(text: string): void {
	const input = document.getElementById("user-input") as HTMLTextAreaElement | null;
	if (!input) return;
	const written = input.value.trim();
	input.value = written ? `${written}\n\n${text}` : text;
	input.dispatchEvent(new Event("input", { bubbles: true }));
	input.focus();
}
