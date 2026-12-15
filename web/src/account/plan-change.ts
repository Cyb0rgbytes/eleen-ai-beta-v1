/**
 * Did the plan just go up? The last plan this tab saw is kept in
 * sessionStorage (it survives the round trip to checkout), so a rise is
 * reported once: a reload sees the same plan, and a new tab has nothing to
 * compare with. A downgrade is never a celebration.
 */
import { isTierName, tierRank, type Tier } from "../../../src/shared/tiers";

const KEY = "eleen.plan-seen";

export function planRose(next: Tier, storage: Pick<Storage, "getItem" | "setItem"> | null = safeSession()): boolean {
	if (!storage) return false;
	try {
		const previous = storage.getItem(KEY);
		storage.setItem(KEY, next);
		return isTierName(previous) && tierRank(next) > tierRank(previous);
	} catch {
		return false;
	}
}

function safeSession(): Storage | null {
	try {
		return window.sessionStorage;
	} catch {
		return null;
	}
}
