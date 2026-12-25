/**
 * Strings of the live activity list. Apart from en.ts and ar.ts so they load
 * with the list (web/src/chat/activity.ts) instead of with the page.
 */
import { currentLang } from ".";

const en = {
	working: "Working on it",
	task: "Task {n} of {total}: {task}",
	done: "Done, {count} steps in {seconds}s",
	doneOne: "Done, 1 step in {seconds}s",
	stopped: "Stopped after {seconds}s",
	failed: "Could not finish",
	tasks: "Tasks",
	steps: "Activity",
	planRunning: "Planning the reply",
	planDone: "Planned the reply",
	searchRunning: "Searching the web",
	searchDone: "Searched the web",
	searchFailed: "Web search failed",
	readRunning: "Reading linked pages",
	readDone: "Read linked pages",
	readFailed: "Could not read the linked pages",
	filesRunning: "Reading your files",
	filesDone: "Read your files",
	filesFailed: "Could not read your files",
	writeRunning: "Writing the answer",
	writeDone: "Wrote the answer",
	writeFailed: "The answer was cut off",
	stateDone: "done",
	stateRunning: "in progress",
	stateWaiting: "not started",
	stateFailed: "failed",
	seconds: "{seconds}s",
};

export type ActivityKey = keyof typeof en;

const ar: Record<ActivityKey, string> = {
	working: "جارٍ العمل على طلبك",
	task: "المهمة {n} من {total}: {task}",
	done: "تم، {count} خطوات في {seconds} ث",
	doneOne: "تم، خطوة واحدة في {seconds} ث",
	stopped: "توقف بعد {seconds} ث",
	failed: "تعذّر الإكمال",
	tasks: "المهام",
	steps: "النشاط",
	planRunning: "جارٍ تخطيط الرد",
	planDone: "تم تخطيط الرد",
	searchRunning: "جارٍ البحث في الويب",
	searchDone: "تم البحث في الويب",
	searchFailed: "تعذّر البحث في الويب",
	readRunning: "جارٍ قراءة الصفحات المرتبطة",
	readDone: "تمت قراءة الصفحات المرتبطة",
	readFailed: "تعذّرت قراءة الصفحات المرتبطة",
	filesRunning: "جارٍ قراءة ملفاتك",
	filesDone: "تمت قراءة ملفاتك",
	filesFailed: "تعذّرت قراءة ملفاتك",
	writeRunning: "جارٍ كتابة الإجابة",
	writeDone: "تمت كتابة الإجابة",
	writeFailed: "انقطعت الإجابة",
	stateDone: "مكتملة",
	stateRunning: "قيد التنفيذ",
	stateWaiting: "لم تبدأ",
	stateFailed: "فشلت",
	seconds: "{seconds} ث",
};

export const ACTIVITY_STRINGS = { en, ar };

export function ta(key: ActivityKey, vars: Record<string, string | number> = {}): string {
	return ACTIVITY_STRINGS[currentLang()][key].replace(/\{(\w+)\}/g, (match, name: string) => (name in vars ? String(vars[name]) : match));
}
