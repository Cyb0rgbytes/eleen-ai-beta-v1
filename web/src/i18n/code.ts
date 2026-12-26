/** Strings of the code block tools (web/src/chat/code-tools.ts), loaded with them. */
import { currentLang } from ".";

const en = {
	download: "Download",
	wrap: "Wrap long lines",
	showAll: "Show all {count} lines",
	showLess: "Show less",
};
const ar: Record<keyof typeof en, string> = {
	download: "تنزيل",
	wrap: "التفاف الأسطر الطويلة",
	showAll: "عرض كل الأسطر ({count})",
	showLess: "عرض أقل",
};

export const CODE_STRINGS = { en, ar };

export function tc(key: keyof typeof en, count = 0): string {
	return CODE_STRINGS[currentLang()][key].replace("{count}", String(count));
}
