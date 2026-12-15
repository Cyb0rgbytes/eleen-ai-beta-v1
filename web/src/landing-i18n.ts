/**
 * The landing page's words in Arabic, and the demo conversations in both
 * languages (web/landing.html, web/src/landing.ts).
 *
 * English lives in the markup, so the page reads fully without script; at
 * start landing.ts copies each [data-i18n] element's English text, and the
 * toggle swaps between that copy and AR below. The landing keeps its own
 * small dictionary rather than loading the app's (web/src/i18n).
 */
import type { CookieStrings } from "./privacy/cookie-notice";

export type LandingLang = "en" | "ar";

export interface Example {
	q: string;
	a: string;
	/** The language of this exchange, when it differs from the page's. */
	lang?: LandingLang;
	sources?: string[];
	drawn?: boolean;
}

/** Arabic for every [data-i18n] key in landing.html. */
export const AR: Record<string, string> = {
	title: "EleenAI: محادثة وصور وبحث على الويب في مساعد واحد",
	openChat: "افتح المحادثة",
	lead: "اسأل بالعربية أو الإنجليزية، وأرفق صورة أو مستندًا، واحصل على إجابات تُظهر مصادرها. ابدأ كزائر، وسجّل الدخول حين تريد الاحتفاظ بمحادثاتك.",
	start: "ابدأ المحادثة",
	seeIt: "شاهده يجيب",
	modelsTitle: "ثلاثة عشر نموذجًا في مكان واحد",
	demoTitle: "هكذا تبدو المحادثة",
	demoText: "محادثة واحدة تفعل كل شيء. اختر سؤالًا لتشاهده يجيب.",
	tabExplain: "اشرح",
	tabSearch: "ابحث",
	tabLang: "English",
	tabDraw: "ارسم",
	abilitiesTitle: "ما الذي يفعله",
	ab1h: "يحادثك وهو يفكّر",
	ab1p: "تظهر الإجابات أثناء كتابتها. اختر أسلوبًا متوازنًا أو إبداعيًا أو منطقيًا، أو شاهد نموذج تفكير يفكّر أولًا.",
	ab2h: "يقرأ ملفاتك",
	ab2p: "أرفق صورة أو مستندًا واسأل عنه.",
	ab3h: "يبحث ويذكر مصادره",
	ab3p: "يبحث مباشرة ويعرض الصفحات التي استخدمها لتتحقق منها.",
	ab4h: "يرسم ما تصفه",
	ab4p: "صِف صورة بالكلمات وسيصنعها EleenAI.",
	ab5h: "يتحدث لغتيك",
	ab5p: "استخدمه بالعربية أو الإنجليزية، وتنقلب الصفحة كلها من اليمين إلى اليسار عند التبديل.",
	devsTitle: "للمطورين والوكلاء",
	devs1: "يجيب المساعد نفسه عبر واجهة HTTP API وخادم MCP على",
	devs2: "، ولا تحتاج طلبات الزوار إلى مفتاح.",
	devsDocs: "اقرأ وثائق API",
	devsOr: "أو",
	devsAuth: "دليل تسجيل الدخول للوكلاء",
	closerTitle: "اطرح سؤالك الأول",
	footOwner: "EleenAI © 2026، بدعم من CSECNIX Technologies",
	footPrivacy: "سياسة الخصوصية",
	footTerms: "شروط الاستخدام",
	footCookies: "سياسة ملفات تعريف الارتباط",
	footCookieSettings: "إعدادات ملفات تعريف الارتباط",
};

/** Attributes that carry words, translated the same way. */
export const AR_ATTRS: Record<string, string> = {
	examplesLabel: "أمثلة",
	chatLabel: "محادثة نموذجية",
};

export const HEADLINE: Record<LandingLang, string> = {
	en: "An assistant that talks, searches and draws",
	ar: "مساعد يتحدث، ويبحث، ويرسم",
};

/** What the toggle says: the other language, in that language. */
export const TOGGLE: Record<LandingLang, { text: string; label: string }> = {
	en: { text: "العربية", label: "اقرأ هذه الصفحة بالعربية" },
	ar: { text: "English", label: "Read this page in English" },
};

export const DEMO_EXTRAS: Record<LandingLang, { sources: string; drawn: string }> = {
	en: { sources: "Sources", drawn: "A painted harbour at dusk" },
	ar: { sources: "المصادر", drawn: "لوحة لميناء هادئ عند الغسق" },
};

/** Four exchanges per language. The third shows the other language. */
export const EXAMPLES: Record<LandingLang, Example[]> = {
	en: [
		{
			q: "Why does bread go stale faster in the fridge?",
			a: "Because staling is mostly starch crystallising, not drying out, and it happens fastest just above freezing. A fridge sits right in that range. Keep bread at room temperature for a day or two, or freeze it.",
		},
		{
			q: "When is the next total solar eclipse in Europe?",
			a: "On 2 August 2027. The path of totality crosses the far south of Spain, then North Africa and Egypt, where Luxor gets more than six minutes of darkness.",
			sources: ["nasa.gov", "timeanddate.com"],
		},
		{
			q: "ما أفضل وقت لزيارة البتراء؟",
			a: "الربيع من مارس إلى مايو، والخريف من سبتمبر إلى نوفمبر، حين يكون الجو معتدلاً. ابدأ مبكراً في الصباح لتتجنب الحر والزحام.",
			lang: "ar",
		},
		{ q: "Draw a quiet harbour at dusk", a: "Here is a quiet harbour at dusk.", drawn: true },
	],
	ar: [
		{
			q: "لماذا يتيبّس الخبز أسرع في الثلاجة؟",
			a: "لأن التيبّس سببه في الغالب تبلور النشا لا فقدان الماء، وهو أسرع ما يكون فوق درجة التجمد بقليل، والثلاجة تقع في هذا النطاق تمامًا. احفظ الخبز في حرارة الغرفة ليوم أو يومين، أو جمّده.",
		},
		{
			q: "متى الكسوف الكلي القادم للشمس في أوروبا؟",
			a: "في 2 أغسطس 2027. يعبر مسار الكسوف الكلي أقصى جنوب إسبانيا، ثم شمال أفريقيا ومصر، حيث تشهد الأقصر أكثر من ست دقائق من الظلام.",
			sources: ["nasa.gov", "timeanddate.com"],
		},
		{
			q: "What's the best time to visit Petra?",
			a: "Spring, from March to May, and autumn, from September to November, when the weather is mild. Start early in the morning to avoid the heat and the crowds.",
			lang: "en",
		},
		{ q: "ارسم ميناءً هادئًا عند الغسق", a: "إليك ميناءً هادئًا عند الغسق.", drawn: true },
	],
};

export const COOKIES: Record<LandingLang, CookieStrings> = {
	en: {
		notice: "EleenAI uses essential cookies to keep you signed in, and remembers your theme and language on this device.",
		accept: "Accept",
		settings: "Cookie settings",
		policy: "Cookie policy",
		policyHref: "/cookies",
		dialogTitle: "Cookie settings",
		dialogIntro: "EleenAI sets no analytics or advertising cookies. You choose whether this device remembers your preferences.",
		essential: "Essential",
		essentialHint: "Keeps you signed in and the site secure. Always on.",
		prefs: "Remember my theme and language",
		prefsHint: "Stored only in this browser. Off means the site follows your system each visit.",
		save: "Save choices",
		close: "Close",
	},
	ar: {
		notice: "يستخدم EleenAI ملفات تعريف الارتباط الضرورية لإبقائك مسجّل الدخول، ويتذكّر المظهر واللغة على هذا الجهاز.",
		accept: "موافق",
		settings: "إعدادات ملفات تعريف الارتباط",
		policy: "سياسة ملفات تعريف الارتباط",
		policyHref: "/cookies#ar",
		dialogTitle: "إعدادات ملفات تعريف الارتباط",
		dialogIntro: "لا يضع EleenAI أي ملفات تعريف ارتباط للتحليلات أو الإعلانات. أنت تختار ما إذا كان هذا الجهاز يتذكّر تفضيلاتك.",
		essential: "ضرورية",
		essentialHint: "تُبقيك مسجّل الدخول وتحمي الموقع. مفعّلة دائمًا.",
		prefs: "تذكّر المظهر واللغة",
		prefsHint: "تُحفظ في هذا المتصفح فقط. عند الإيقاف يتبع الموقع إعدادات نظامك في كل زيارة.",
		save: "حفظ الاختيارات",
		close: "إغلاق",
	},
};
