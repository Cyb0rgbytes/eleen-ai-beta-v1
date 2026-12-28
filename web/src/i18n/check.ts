/** Strings of the code checker (web/src/chat/check.ts), loaded with it. */
import { currentLang } from ".";

const en = {
	writing: "Checking the code: writing tests",
	testing: "Checking the code: running {count} tests",
	reviewing: "Checking the code: a second model is reviewing it",
	fixing: "Checking the code: correcting what was found",
	skip: "Skip",
	tested: "Tested: {passed} of {total} tests passed",
	reviewed: "Reviewed by a second model. No test was run.",
	corrected: "Corrected after checking: {passed} of {total} tests pass",
	correctedReview: "Corrected after a second model's review. No test was run.",
	problems: "Checking found possible problems",
	problemsTests: "Checking found possible problems: {passed} of {total} tests passed",
	unchecked: "The code was not checked",
	tests: "Tests",
	passed: "Passed: ",
	failed: "Failed: ",
	found: "What was found in the first draft",
	draft: "First draft",
};
const ar: Record<keyof typeof en, string> = {
	writing: "فحص الكود: كتابة الاختبارات",
	testing: "فحص الكود: تشغيل الاختبارات ({count})",
	reviewing: "فحص الكود: يراجعه نموذج ثانٍ",
	fixing: "فحص الكود: تصحيح ما وُجد",
	skip: "تخطٍّ",
	tested: "تم الاختبار: نجح {passed} من {total}",
	reviewed: "راجعه نموذج ثانٍ. لم يُشغَّل أي اختبار.",
	corrected: "صُحّح بعد الفحص: ينجح {passed} من {total}",
	correctedReview: "صُحّح بعد مراجعة نموذج ثانٍ. لم يُشغَّل أي اختبار.",
	problems: "وجد الفحص مشكلات محتملة",
	problemsTests: "وجد الفحص مشكلات محتملة: نجح {passed} من {total}",
	unchecked: "لم يُفحص الكود",
	tests: "الاختبارات",
	passed: "نجح: ",
	failed: "فشل: ",
	found: "ما وُجد في المسودة الأولى",
	draft: "المسودة الأولى",
};

export const CHECK_STRINGS = { en, ar };

export function tk(key: keyof typeof en, values: Record<string, string | number> = {}): string {
	return CHECK_STRINGS[currentLang()][key].replace(/\{(\w+)\}/g, (all, name: string) => String(values[name] ?? all));
}
