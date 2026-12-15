/**
 * Toasts (DESIGN.md section 7): bottom inline-end, one line, auto-dismiss
 * at 4 s, with a visible dismiss control. role="status" so screen readers
 * announce them without stealing focus.
 *
 * Motion (effects.css): a spring in; several toasts stack, the newest at
 * the bottom; a swipe toward the inline-end dismisses; a success toast
 * draws its own check.
 */
import { icon } from "./icons";
import { t } from "../i18n";

export type ToastKind = "info" | "success" | "error";

const ICON = { info: "sparkle", success: "check-circle", error: "warning-circle" } as const;
const DEFAULT_MS = 4000;

const SVG_NS = "http://www.w3.org/2000/svg";
const GAP = 8;

/** A check in a circle, as strokes, so it can draw itself. */
function drawnCheck(): SVGSVGElement {
	const svg = document.createElementNS(SVG_NS, "svg");
	svg.setAttribute("viewBox", "0 0 24 24");
	svg.setAttribute("aria-hidden", "true");
	svg.setAttribute("focusable", "false");
	svg.classList.add("toast-check");
	const circle = document.createElementNS(SVG_NS, "circle");
	circle.setAttribute("cx", "12");
	circle.setAttribute("cy", "12");
	circle.setAttribute("r", "10");
	circle.setAttribute("pathLength", "1");
	const tick = document.createElementNS(SVG_NS, "path");
	tick.setAttribute("d", "M7.5 12.5l3 3 6-6.5");
	tick.setAttribute("pathLength", "1");
	svg.append(circle, tick);
	return svg;
}

/** Lift each older toast above the newer ones, a little smaller each step. */
function restack(): void {
	const live = [...document.querySelectorAll<HTMLElement>(".toast:not(.fade-out)")].reverse();
	let offset = 0;
	live.forEach((toast, index) => {
		toast.style.setProperty("--stack-offset", `${offset}px`);
		toast.style.setProperty("--stack-scale", String(Math.max(0.9, 1 - index * 0.03)));
		offset += toast.offsetHeight + GAP;
	});
}

/** Drag toward the inline-end; past a third of its width, it goes. */
function swipeToDismiss(toast: HTMLElement): void {
	let startX = 0;
	let dx = 0;
	let dragging = false;
	const sign = () => (document.documentElement.dir === "rtl" ? -1 : 1);
	toast.addEventListener("pointerdown", (event) => {
		if ((event.target as Element).closest("button")) return;
		dragging = true;
		startX = event.clientX;
		dx = 0;
		toast.classList.add("is-dragging");
		toast.setPointerCapture?.(event.pointerId);
	});
	toast.addEventListener("pointermove", (event) => {
		if (!dragging) return;
		// Only toward the inline-end; the other way resists.
		const raw = event.clientX - startX;
		dx = raw * sign() > 0 ? raw : raw * 0.15;
		toast.style.transform = `translateX(${dx}px)`;
		toast.style.opacity = String(Math.max(0.2, 1 - Math.abs(dx) / (toast.offsetWidth || 1)));
	});
	const end = () => {
		if (!dragging) return;
		dragging = false;
		toast.classList.remove("is-dragging");
		if (dx * sign() > toast.offsetWidth / 3) {
			toast.style.setProperty("--swipe", `${dx + sign() * 40}px`);
			toast.style.removeProperty("transform");
			dismiss(toast);
			return;
		}
		toast.style.removeProperty("transform");
		toast.style.removeProperty("opacity");
	};
	toast.addEventListener("pointerup", end);
	toast.addEventListener("pointercancel", end);
}

function dismiss(toast: HTMLElement): void {
	if (toast.classList.contains("fade-out")) return;
	toast.classList.add("fade-out");
	restack();
	// The exit animation is 240 ms; under reduced motion it is 0 and
	// animationend may not fire, so a timer is the backstop.
	const remove = () => toast.remove();
	toast.addEventListener("animationend", remove, { once: true });
	setTimeout(remove, 300);
}

export interface ToastAction {
	label: string;
	onClick(): void;
}

/**
 * `action` adds one text button before the dismiss control (the sidebar's
 * Undo). Pressing it runs onClick and dismisses the toast.
 */
export function showToast(
	message: string,
	kind: ToastKind = "info",
	durationMs = DEFAULT_MS,
	options: { action?: ToastAction } = {},
): HTMLElement {
	const toast = document.createElement("div");
	toast.className = `toast ${kind}`;
	toast.setAttribute("role", kind === "error" ? "alert" : "status");

	const text = document.createElement("span");
	text.className = "toast-text";
	text.textContent = message;

	const close = document.createElement("button");
	close.type = "button";
	close.className = "toast-close";
	close.append(icon("x"));
	const label = document.createElement("span");
	label.className = "sr-only";
	label.textContent = t("dismiss");
	close.append(label);
	close.addEventListener("click", () => dismiss(toast));

	toast.append(kind === "success" ? drawnCheck() : icon(ICON[kind]), text);
	if (options.action) {
		const { label: actionLabel, onClick } = options.action;
		const action = document.createElement("button");
		action.type = "button";
		action.className = "toast-action";
		action.textContent = actionLabel;
		action.addEventListener("click", () => {
			dismiss(toast);
			onClick();
		});
		toast.append(action);
	}
	toast.append(close);
	document.body.append(toast);
	swipeToDismiss(toast);
	restack();
	setTimeout(() => dismiss(toast), durationMs);
	return toast;
}
