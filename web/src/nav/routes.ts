/**
 * The page's views and their paths (workspace, 2026-12). The Worker serves
 * index.html for each (src/lib/app-paths.ts); keep the two in step.
 */
export type View =
	| { name: "chat" }
	| { name: "library" }
	| { name: "images" }
	| { name: "scheduled" }
	| { name: "projects" }
	| { name: "project"; id: string };

export type ViewName = View["name"];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The view a path names; anything unknown is the chat. */
export function parseView(pathname: string): View {
	const parts = pathname.replace(/\/+$/, "").split("/").filter(Boolean);
	const [first, second] = parts;
	if (parts.length === 1 && (first === "library" || first === "images" || first === "scheduled" || first === "projects")) {
		return { name: first };
	}
	if (parts.length === 2 && first === "projects" && second && UUID.test(second)) {
		return { name: "project", id: second.toLowerCase() };
	}
	return { name: "chat" };
}

export function viewPath(view: View): string {
	switch (view.name) {
		case "chat":
			return "/";
		case "project":
			return `/projects/${view.id}`;
		default:
			return `/${view.name}`;
	}
}

export function sameView(a: View, b: View): boolean {
	return viewPath(a) === viewPath(b);
}
