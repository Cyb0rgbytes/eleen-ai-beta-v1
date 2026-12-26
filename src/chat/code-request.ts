/**
 * Whether a turn asks for code (2026-12). Such a reply gets room for a whole
 * file: the free models' 1,024 token cap cut code off in the middle.
 */
import { outputCap, type ModelSpec } from "../ai/registry";
import type { ChatMessage } from "../shared/chat";

/** A signed-in code turn may run this long, as an artifact turn may. */
export const CODE_MAX_TOKENS = 4096;

const LANGUAGE =
	/\b(javascript|typescript|python|java|kotlin|swift|golang|rust|php|ruby|c\+\+|c#|sql|html|css|bash|powershell|react|vue|svelte|node(?:\.?js)?|django|flask|express|dockerfile|regex)(?![\w+#])/i;
const CODE_WORD = /\b(code|coding|function|script|program|algorithm|component|class|api|endpoint|query|unit tests?|website|web ?page|web ?app|app|cli|bug|stack trace|snippet)\b/i;
const DO = /\b(write|build|create|make|implement|develop|generate|fix|debug|refactor|optimi[sz]e|convert|port|add|show me|give me)\b/i;
const ARABIC = /(كود|برمج|سكربت|سكريبت|دالة|خوارزمية|تطبيق|موقع إلكتروني|صفحة ويب|جافا|بايثون|استعلام)/;
const FENCE = "```";

export function wantsCode(messages: readonly Pick<ChatMessage, "role" | "content">[]): boolean {
	const latest = (role: string) => [...messages].reverse().find((m) => m.role === role)?.content ?? "";
	const user = latest("user");
	if (user.includes(FENCE) || ARABIC.test(user)) return true;
	if (DO.test(user) && (LANGUAGE.test(user) || CODE_WORD.test(user))) return true;
	// "Now add a delete button": the thread is already about code.
	return DO.test(user) && latest("assistant").includes(FENCE);
}

/** The output cap for a code turn; `ceiling` (the MCP tool's) still lowers it. */
export function codeCap(spec: ModelSpec, userId: string, ceiling?: number): number {
	const own = outputCap(spec, userId);
	const raised = userId === "guest" ? own : Math.max(own, CODE_MAX_TOKENS);
	return ceiling === undefined ? raised : Math.min(raised, ceiling);
}
