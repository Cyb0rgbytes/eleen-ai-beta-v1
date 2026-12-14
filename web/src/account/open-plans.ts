/**
 * Opens the plans dialog from outside the account menu: the model picker's
 * locked rows and the chat's "upgrade" and "out of credits" notices. The
 * dialog lives in the account chunk, loaded on first use.
 */
export async function openPlans(): Promise<void> {
	const [{ openPlansDialog }, { getUsage }] = await Promise.all([import("./dialogs"), import("./api")]);
	openPlansDialog(await getUsage().catch(() => null));
}
