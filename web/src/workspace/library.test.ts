import { describe, expect, it } from "vitest";
import { inTab, matches, sortItems, type ItemKind, type LibraryItem } from "./library";

const item = (kind: ItemKind, title: string, updatedAt: number, createdAt = updatedAt, detail = ""): LibraryItem => ({
	key: `${kind}:${title}`,
	kind,
	title,
	detail,
	createdAt,
	updatedAt,
	open: () => {},
});

const all = [
	item("chat", "tea notes", 5, 1),
	item("project", "Launch", 9, 3, "Q1 launch"),
	item("task", "morning brief", 7, 4, "Every day · 08:00"),
	item("image", "a red fox", 3, 3),
	item("video", "waves", 2, 2),
];

const kinds = (list: LibraryItem[]) => list.map((i) => i.kind);

describe("inTab", () => {
	it("Recents shows everything, narrowed by the type filter", () => {
		expect(kinds(all.filter((i) => inTab(i, "recents", "all")))).toEqual(["chat", "project", "task", "image", "video"]);
		expect(kinds(all.filter((i) => inTab(i, "recents", "chat")))).toEqual(["chat"]);
		expect(kinds(all.filter((i) => inTab(i, "recents", "media")))).toEqual(["image", "video"]);
	});

	it("each other tab shows its own kind, whatever the type filter says", () => {
		expect(kinds(all.filter((i) => inTab(i, "projects", "chat")))).toEqual(["project"]);
		expect(kinds(all.filter((i) => inTab(i, "scheduled", "all")))).toEqual(["task"]);
		expect(kinds(all.filter((i) => inTab(i, "images", "all")))).toEqual(["image", "video"]);
	});

	it("Artifacts shows artifacts, which Recents can narrow to", () => {
		const withArtifact = [...all, item("artifact", "Launch deck", 6)];
		expect(kinds(withArtifact.filter((i) => inTab(i, "artifacts", "all")))).toEqual(["artifact"]);
		expect(kinds(withArtifact.filter((i) => inTab(i, "recents", "artifact")))).toEqual(["artifact"]);
	});
});

describe("matches", () => {
	it("finds the query in the title or the detail, ignoring case and spaces", () => {
		expect(matches(all[1]!, "  LAUNCH ")).toBe(true);
		expect(matches(all[2]!, "every day")).toBe(true);
		expect(matches(all[0]!, "fox")).toBe(false);
		expect(matches(all[0]!, "")).toBe(true);
	});
});

describe("sortItems", () => {
	it("sorts by recent activity, name or creation, without changing its input", () => {
		const before = [...all];
		expect(sortItems(all, "recent").map((i) => i.title)).toEqual(["Launch", "morning brief", "tea notes", "a red fox", "waves"]);
		expect(sortItems(all, "name").map((i) => i.title)).toEqual(["a red fox", "Launch", "morning brief", "tea notes", "waves"]);
		expect(sortItems(all, "created").map((i) => i.title)).toEqual(["morning brief", "Launch", "a red fox", "waves", "tea notes"]);
		expect(all).toEqual(before);
	});
});
