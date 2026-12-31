/**
 * Strings for the plans dialog (web/src/account/plans-dialog.ts), loaded only
 * with the account/dialog chunk so they stay out of the first-load bundle.
 * No emoji (DESIGN.md section 10).
 */
import { currentLang } from ".";

const en = {
	title: "Plans",
	intro: "EleenAI is free to use today. Paid plans are planned for later.",
	current: "Current",
	comingSoon: "Coming soon",
	availableNow: "Free to use today",
	perMonth: "/ month",
	plannedHeading: "Planned tiers",
	freeTagline: "Everything you need to chat, create, and organise your work.",
	proTagline: "More monthly credits, longer context, and Pro-tier models as they become available.",
	maxTagline: "Our largest credit allowance and longest context window, for heavy daily use.",
	creditsPerMonth: "{count} credits / month",
	contextTokens: "{tokens} token context",
	freeChat: "{count} messages an hour",
	freeImages: "{count} images an hour",
	freeModels: "Fast, Smart, and Reasoning chat models",
	freeTools: "Web search, voice, and file uploads",
	freeCompare: "Side-by-side model compare",
	freeWorkspace: "Projects, tasks, artifacts, and library",
	proIncludes: "Everything in Free",
	proModels: "Pro-tier models as they become available",
	maxIncludes: "Everything in Pro",
	maxHeavy: "Built for long sessions and heavy daily workflows",
	balance: "Your balance: {count} credits",
	studioLink: "EleenAI Studio",
	studioNote: "Invite-only",
} as const;

const ar: Record<keyof typeof en, string> = {
	title: "الخطط",
	intro: "استخدام EleenAI مجاني اليوم. الخطط المدفوعة قيد التحضير للمستقبل.",
	current: "خطتك الحالية",
	comingSoon: "قريبًا",
	availableNow: "الاستخدام مجاني اليوم",
	perMonth: "شهريًا",
	plannedHeading: "خطط قيد التحضير",
	freeTagline: "كل ما تحتاجه للمحادثة والإنشاء وتنظيم أعمالك.",
	proTagline: "رصيد شهري أكبر، وسياق أطول، ونماذج الفئة الاحترافية فور توفرها.",
	maxTagline: "أكبر رصيد شهري وأوسع سياق للمحادثات، للاستخدام اليومي المكثّف.",
	creditsPerMonth: "{count} رصيد شهريًا",
	contextTokens: "سياق حتى {tokens} رمز",
	freeChat: "{count} رسالة في الساعة",
	freeImages: "{count} صورة في الساعة",
	freeModels: "نماذج الدردشة السريعة والذكية والاستدلالية",
	freeTools: "البحث على الويب والصوت ورفع الملفات",
	freeCompare: "مقارنة النماذج جنبًا إلى جنب",
	freeWorkspace: "العناصر والمشاريع والمهام المجدولة والمكتبة",
	proIncludes: "كل مزايا الخطة المجانية",
	proModels: "نماذج الفئة الاحترافية فور توفرها",
	maxIncludes: "كل مزايا الخطة الاحترافية",
	maxHeavy: "للجلسات الطويلة وسير العمل المكثّف",
	balance: "رصيدك الحالي: {count}",
	studioLink: "استوديو EleenAI",
	studioNote: "بدعوة فقط",
};

export const PLANS_STRINGS = { en, ar };

export type PlansKey = keyof typeof en;

export function tp(key: PlansKey, values: Record<string, string | number> = {}): string {
	return PLANS_STRINGS[currentLang()][key].replace(/\{(\w+)\}/g, (all, name: string) => String(values[name] ?? all));
}
