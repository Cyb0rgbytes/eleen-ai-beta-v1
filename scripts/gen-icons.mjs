#!/usr/bin/env node
/**
 * Generate web/src/ui/icons.data.ts from Phosphor's regular-weight SVGs.
 *
 * Only the glyphs listed here ship, as path data. web/src/ui/icons.ts turns
 * them into <svg> elements with createElementNS, so no icon ever goes
 * through an HTML parser and the bundle carries exactly what the page uses.
 *
 * `mirror` marks glyphs that imply a direction; DESIGN.md section 6 says
 * those flip in RTL and the rest do not.
 *
 *   node scripts/gen-icons.mjs           write the file
 *   node scripts/gen-icons.mjs --check   fail if it is out of date
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const ICONS = {
	"arrow-up": { mirror: false }, // send
	stop: { mirror: false }, // stop generating
	microphone: { mirror: false },
	"sign-in": { mirror: true },
	"sign-out": { mirror: true },
	"check-circle": { mirror: false },
	"circle-notch": { mirror: false }, // spinner glyph for a busy button
	"thumbs-up": { mirror: false },
	"thumbs-down": { mirror: false },
	sparkle: { mirror: false }, // enhance prompt
	copy: { mirror: false },
	check: { mirror: false },
	"arrow-down": { mirror: false }, // jump to latest
	"arrow-clockwise": { mirror: false }, // regenerate
	"caret-down": { mirror: false }, // picker trigger
	"lock-simple": { mirror: false }, // locked model
	x: { mirror: false }, // dismiss
	"warning-circle": { mirror: false }, // error state
	key: { mirror: false }, // keys form
	lightbulb: { mirror: false }, // prompt card: explain
	"shield-check": { mirror: false }, // prompt card: security
	image: { mirror: false }, // prompt card: image
	code: { mirror: false }, // prompt card: code
	"speaker-high": { mirror: false }, // speak a reply; voice out: always
	"speaker-slash": { mirror: false }, // voice out: off
	waveform: { mirror: false }, // voice out: when you speak
	"arrow-right": { mirror: true }, // follow-up suggestion chips
	monitor: { mirror: false }, // theme: follow the system
	sun: { mirror: false }, // theme: light
	moon: { mirror: false }, // theme: dark
	translate: { mirror: false }, // language toggle
	"sidebar-simple": { mirror: true }, // sidebar toggle (M4.4)
	plus: { mirror: false }, // sidebar: new chat, new folder
	"magnifying-glass": { mirror: false }, // sidebar: search
	"dots-three": { mirror: false }, // sidebar: chat options
	"push-pin": { mirror: false }, // sidebar: pinned chat
	"folder-simple": { mirror: false }, // sidebar: folder
	"pencil-simple": { mirror: false }, // edit a sent message
	"caret-left": { mirror: true }, // branch navigator: previous version
	"caret-right": { mirror: true }, // branch navigator: next version
	export: { mirror: false }, // export a chat (M5.3)
	columns: { mirror: false }, // compare models side by side (M5.4)
	paperclip: { mirror: false }, // composer: attach files (M5.2)
	"file-text": { mirror: false }, // attachment chip: a document; Create: Doc
	// Workspace (2026-12): navigation, Library, Images, Scheduled, Projects.
	"squares-four": { mirror: false }, // Library; grid view
	images: { mirror: false }, // Images library
	clock: { mirror: false }, // Scheduled; Create: Scheduled task
	archive: { mirror: false }, // Projects; Create: Project
	list: { mirror: false }, // list view
	"sort-ascending": { mirror: false }, // sort menu
	trash: { mirror: false }, // delete
	play: { mirror: false }, // run now; resume
	pause: { mirror: false }, // pause a task
	"download-simple": { mirror: false }, // download; Get apps
	"upload-simple": { mirror: false }, // add files to a project
	"arrow-square-out": { mirror: true }, // open elsewhere
	// Account menu.
	gear: { mirror: false }, // Settings
	gauge: { mirror: false }, // Usage
	globe: { mirror: false }, // Language; Create: Website
	question: { mirror: false }, // Help
	"list-checks": { mirror: false }, // View all plans
	// Chat/Code toggle and the Create menu.
	"chat-circle": { mirror: false }, // Chat mode
	presentation: { mirror: false }, // Create: Slides
	table: { mirror: false }, // Create: Sheet
	"chart-bar": { mirror: false }, // Create: Data
	palette: { mirror: false }, // Create: Design
	"app-window": { mirror: false }, // Create: App
	"chalkboard-simple": { mirror: false }, // Create: Whiteboard
	"arrows-out": { mirror: false }, // artifact: full screen
	eye: { mirror: false }, // artifact: preview
	"arrow-elbow-down-left": { mirror: false }, // code block: wrap long lines
	"video-camera": { mirror: false }, // Studio: video tab
	"music-notes": { mirror: false }, // Studio: audio tab
	"film-strip": { mirror: false }, // Studio: the chat sidebar entry
};

const SOURCE = "node_modules/@phosphor-icons/core/assets/regular";
const OUT = "web/src/ui/icons.data.ts";

const entries = Object.entries(ICONS).map(([name, { mirror }]) => {
	const file = join(SOURCE, `${name}.svg`);
	if (!existsSync(file)) throw new Error(`Phosphor has no regular glyph named ${name}`);
	const svg = readFileSync(file, "utf8");
	const viewBox = svg.match(/viewBox="([^"]+)"/)?.[1];
	if (viewBox !== "0 0 256 256") throw new Error(`${name}: unexpected viewBox ${viewBox}`);
	const others = [...svg.matchAll(/<(\w+)/g)].map((m) => m[1]).filter((t) => t !== "svg" && t !== "path");
	if (others.length) throw new Error(`${name}: uses <${others[0]}>, only <path> is supported`);
	const paths = [...svg.matchAll(/<path\b[^>]*\bd="([^"]+)"/g)].map((m) => m[1]);
	if (!paths.length) throw new Error(`${name}: no paths`);
	return [name, { paths, mirror }];
});

const body =
	"// Generated by scripts/gen-icons.mjs from @phosphor-icons/core (MIT). Do not edit.\n" +
	"// Regular weight, viewBox 0 0 256 256.\n\n" +
	"export const ICON_DATA = {\n" +
	entries
		.map(
			([name, { paths, mirror }]) =>
				`\t${JSON.stringify(name)}: { mirror: ${mirror}, paths: [${paths.map((p) => JSON.stringify(p)).join(", ")}] },`,
		)
		.join("\n") +
	"\n} as const;\n\n" +
	"export type IconName = keyof typeof ICON_DATA;\n";

if (process.argv.includes("--check")) {
	const current = existsSync(OUT) ? readFileSync(OUT, "utf8") : "";
	if (current !== body) {
		console.error(`${OUT} is out of date. Run node scripts/gen-icons.mjs.`);
		process.exit(1);
	}
	console.log(`${entries.length} icons current.`);
} else {
	writeFileSync(OUT, body);
	console.log(`Wrote ${entries.length} icons to ${OUT}.`);
}
