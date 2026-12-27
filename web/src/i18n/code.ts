/**
 * Strings of the code block tools (web/src/chat/code-tools.ts, run.ts) and of
 * the errors a preview reports (web/src/artifacts/preview.ts), loaded with them.
 */
import { currentLang } from ".";

const en = {
	download: "Download",
	wrap: "Wrap long lines",
	showAll: "Show all {count} lines",
	showLess: "Show less",
	run: "Run",
	runTitle: "Run in a sandbox in your browser, with no internet access",
	stop: "Stop",
	running: "Running",
	output: "Output",
	ranOk: "Finished in {ms} ms",
	ranQuiet: "Finished in {ms} ms and printed nothing",
	ranFailed: "The code failed",
	ranFailedLine: "The code failed at line {line}",
	ranTimeout: "Stopped after 5 seconds. It may be an endless loop.",
	ranFrozen: "Stopped. The code froze or used too much memory.",
	ranStopped: "Stopped",
	ranUnavailable: "The sandbox did not start. Try again.",
	needsPackage: "This code needs “{name}”, which the sandbox does not have. Run it on your computer.",
	needsPage: "This code needs a web page, so it cannot run here.",
	needsNode: "This code needs Node.js. Run it on your computer.",
	tooLong: "The code is too long to run here.",
	outputCut: "The rest of the output is not shown.",
	askFix: "Ask EleenAI to fix this",
	theCode: "the code",
	fixCode: "I ran {file} and it did not work:\n\n{error}\n\nFix it and give me the complete corrected code.",
	previewError: "The preview has an error: {error}",
	fixPreview: "The preview of “{title}” has this error:\n\n{error}\n\nFix it and give me the complete corrected version.",
};
const ar: Record<keyof typeof en, string> = {
	download: "تنزيل",
	wrap: "التفاف الأسطر الطويلة",
	showAll: "عرض كل الأسطر ({count})",
	showLess: "عرض أقل",
	run: "تشغيل",
	runTitle: "تشغيل في بيئة معزولة داخل متصفحك، بدون اتصال بالإنترنت",
	stop: "إيقاف",
	running: "جارٍ التشغيل",
	output: "المخرجات",
	ranOk: "انتهى خلال {ms} مللي ثانية",
	ranQuiet: "انتهى خلال {ms} مللي ثانية ولم يطبع شيئًا",
	ranFailed: "فشل تشغيل الكود",
	ranFailedLine: "فشل الكود عند السطر {line}",
	ranTimeout: "توقف بعد 5 ثوانٍ. قد تكون هناك حلقة لا تنتهي.",
	ranFrozen: "توقف. تجمّد الكود أو استهلك ذاكرة أكثر من اللازم.",
	ranStopped: "تم الإيقاف",
	ranUnavailable: "لم تبدأ البيئة المعزولة. حاول مرة أخرى.",
	needsPackage: "يحتاج هذا الكود إلى «{name}»، وهو غير متوفر هنا. شغّله على جهازك.",
	needsPage: "يحتاج هذا الكود إلى صفحة ويب، لذلك لا يمكن تشغيله هنا.",
	needsNode: "يحتاج هذا الكود إلى Node.js. شغّله على جهازك.",
	tooLong: "الكود أطول من أن يُشغَّل هنا.",
	outputCut: "لا يتم عرض بقية المخرجات.",
	askFix: "اطلب من EleenAI إصلاح هذا",
	theCode: "الكود",
	fixCode: "شغّلت {file} ولم يعمل:\n\n{error}\n\nأصلحه وأعطني الكود الكامل بعد التصحيح.",
	previewError: "في المعاينة خطأ: {error}",
	fixPreview: "في معاينة «{title}» هذا الخطأ:\n\n{error}\n\nأصلحه وأعطني النسخة الكاملة بعد التصحيح.",
};

export const CODE_STRINGS = { en, ar };

export function tc(key: keyof typeof en, values: Record<string, string | number> = {}): string {
	return CODE_STRINGS[currentLang()][key].replace(/\{(\w+)\}/g, (all, name: string) => String(values[name] ?? all));
}
