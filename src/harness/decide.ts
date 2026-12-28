/** When a draft is worth correcting, and when the correction is really better. */
import type { TestResult } from "../shared/check";
import type { Verdict } from "./judge";

/** Numbers only, as kept between the steps (code_checks.before). */
export interface Standing {
	score: number;
	serious: number;
	/** Of the tests that count; null when none ran. */
	passed: number | null;
	counted: number;
	setAside: number[];
}

export function standing(verdict: Verdict, results: readonly TestResult[] | null, setAside: readonly number[]): Standing {
	const counted = results?.filter((_, i) => !setAside.includes(i)) ?? [];
	return {
		score: verdict.score,
		serious: verdict.issues.filter((issue) => issue.severity === "serious").length,
		passed: counted.length ? counted.filter((result) => result.ok).length : null,
		counted: counted.length,
		setAside: [...setAside],
	};
}

export function needsFix(now: Standing, correctness: number, cut: boolean): boolean {
	return cut || now.serious > 0 || correctness <= 3 || (now.passed !== null && now.passed < now.counted);
}

/** Replace only what is shown to be better; a tie keeps the draft. */
export function isBetter(before: Standing, after: Standing): boolean {
	if (after.serious > before.serious) return false;
	if (before.passed !== null) {
		// What could be tested before must still be.
		if (after.passed === null || after.passed < before.passed) return false;
		if (after.passed > before.passed) return true;
		return after.score > before.score && after.serious < before.serious;
	}
	// Nothing ran, so there is only opinion to go on: ask for more of it.
	return before.serious > 0 && after.serious === 0 && after.score > before.score;
}
