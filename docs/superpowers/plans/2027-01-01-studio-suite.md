# Studio suite Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the invited accounts' form and grid with a stage, a panel and a filmstrip (pull request 2 of 2).

**Architecture:** `view.ts` keeps the form, jobs, prices and credits. Two new units draw the results: `stage.ts` shows one thing at a time, `strip.ts` lists creations. The camera sample reuses the public page's scene, with its picker and player split out of `demo.ts`.

**Tech Stack:** Vite, TypeScript, the existing WebGL2 scene, Vitest with happy-dom, Playwright. No new dependencies.

**Spec:** `docs/superpowers/specs/2027-01-01-studio-redesign-design.md`, sections 5 to 11

## Global Constraints

- No server change, no CSP change, no new dependency.
- Public page: 60 KB of our JavaScript (gzip), 400 KB of film pictures. Chat's initial JavaScript: 80 KB, already at 79.7, so nothing here may reach it.
- Colours only in `tokens.css`. Logical CSS properties. Studio is dark only.
- Server and user text goes in with `textContent`. Media addresses only through `safeClipUrl`.
- The price sent is the price shown. One new id per click. Polling, balance refresh and history fallback stay as they are.
- Every string exists in English and Arabic in `web/src/i18n/studio.ts`.
- Touch targets 44px, text contrast 4.5:1, visible focus.
- Commits end with `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`. Nothing is deployed.

## Decisions that refine the spec

- **Violet blocks are a small 2D canvas over the stage**, not part of the WebGL scene. The scene cannot uncover a finished video or picture, and would show the diver behind an unrelated creation. This also works without WebGL.
- **An opened creation has a Close button** that returns to the camera sample or example.
- **Running creations have no Delete**, because the server refuses it (409).
- **Examples load only for accounts with no creations.** They are about 350 KB, and are lazy-loaded.

## Review Focus

1. Another creation is opened while one runs: the finished one must not take the stage (Task 4).
2. The list is re-rendered by polling while a clip plays on the stage: playback, focus and strip scroll position survive (Tasks 2 and 3).
3. Load older fails, or is pressed twice: no duplicates, and the button can be tried again (Task 3).
4. The server list fails: no Examples are shown, because the person may have creations (Task 4).
5. Graphics lost, data saver, or reduced motion: the stage shows a still of the chosen move and everything else works (Task 1).

---

### Task 1: Camera picker and sample

**Files:** Modify `web/src/studio/film/demo.ts`, `film.ts`; create `web/src/studio/film/camera.ts`, `web/src/studio/film/sample.ts`, `web/src/studio/film/camera.test.ts`

**Produces:**
- `camera.ts`: `createPicker(name: string, chosen: string): { element: HTMLFieldSetElement; added: HTMLElement; value(): string; onChange(fn: (id: string) => void): void }`
- `camera.ts`: `createPlayer(move: string): { controls: HTMLElement; setMove(id: string): void; step(seconds: number, t: number): { pose: Pose; fade: number }; playing(): boolean; setStill(still: boolean): void }`
- `sample.ts`: `createSample(): { element: HTMLElement; controls: HTMLElement; setMove(id: string): void; setOn(on: boolean): void; dispose(): void }`
- `canFilm(): boolean`, moved from `film.ts` to `camera.ts`

- [ ] Write failing tests: the picker has the six `CAMERA_MOVES` ids as radios in one named group; `added` holds the exact `direction` of the chosen move in an English left-to-right `bdi`, and the "adds nothing" line for Static; `setStill(true)` puts the player on `MOVES[id].still`, not playing; with `canFilm()` false the sample shows `thumbOf(move)` and changes it with `setMove`.
- [ ] Run `npx vitest run web/src/studio/film` and see them fail. Move the code out of `demo.ts`, which then composes the picker and player. `createDemo` keeps its interface.
- [ ] Write the sample loop: `import("./scene")` only on the first `setOn(true)`; draw only when on, visible in the viewport and in a visible tab; drop sharpness when slow, then fall back to the thumbnail using the same thresholds as `film.ts`; do the same on `webglcontextlost`.
- [ ] Run the tests, then the existing demo browser tests (`npx playwright test e2e/studio.spec.ts`): all pass unchanged. Commit.

### Task 2: Stage

**Files:** Create `web/src/studio/stage.ts`, `web/src/studio/blocks.ts`, `web/src/studio/stage.test.ts`; modify `web/src/i18n/studio.ts`, `web/src/styles/tokens.css`, `web/src/styles/studio.css`

**Consumes:** `createSample`; `Creation`, `CreationKind`, `safeClipUrl`, moved from `gallery.ts` to `web/src/studio/creation.ts`
**Produces:**
- `createStage(options: { onReuse(prompt: string, kind: CreationKind): void; onRemove(id: string): Promise<void>; onClose(): void }): Stage`
- `Stage { element: HTMLElement; showIdle(kind: CreationKind, move: string): void; show(item: Creation): void; shown(): string | null; focus(): void; destroy(): void }`. `shown()` is the creation's id, or null when idle.
- `blocks.ts`: `createBlocks(): { element: HTMLCanvasElement; run(): void; clear(): Promise<void>; stop(): void }`

- [ ] Write failing tests, one per state:
  - idle video: label "Camera sample"; idle image and audio: a picture labelled "Example"
  - running: the prompt, `role="progressbar"` with no `aria-valuenow`, elapsed time that advances each second, and no Delete
  - succeeded: `img`, `video[controls]` or `audio[controls]`, with model, credits, prompt, Download, "Use prompt again", Delete and the "Made with AI" line
  - failed, or an address `safeClipUrl` rejects: the `studioCardFailed` text, no media element, Delete offered
- [ ] Add: `show()` with the same id, status and a new signed address keeps the same `video` node. A change from running to succeeded calls `clear()`.
- [ ] Add the delete promises from `view.test.ts`: confirmation focuses Cancel; Cancel returns focus to Delete; an error is announced and can be retried; two clicks send one request.
- [ ] See them fail, implement, see them pass. Blocks use the preview's pattern (`DEV` in `docs/studio-redesign/source/tpl.html`) at 54 rows, scaled up without smoothing, in token colours. Clearing takes 900 ms. Reduced motion: one still frame, and `clear()` resolves at once.
- [ ] Style: media uses `object-fit: contain` on the dark stage; a clip starts by itself only without reduced motion. Commit.

### Task 3: Filmstrip

**Files:** Create `web/src/studio/strip.ts`, `web/src/studio/strip.test.ts`, `web/src/studio/examples.ts`, `web/src/studio/examples/{horse,falcon,jellyfish,bottle,village}.webp`; modify `web/src/i18n/studio.ts`, `web/src/styles/studio.css`

**Consumes:** `Creation`, `safeClipUrl` from `creation.ts`
**Produces:**
- `EXAMPLES: readonly { id: string; image: string; label: StudioKey; text: StudioKey }[]`
- `createStrip(options: { onOpen(item: Creation): void; onExample(text: string): void; onOlder(): Promise<void> }): Strip`
- `Strip { element: HTMLElement; render(items: readonly Creation[], view: { open: string | null; more: boolean; examples: boolean }): void; focusTitle(): void; destroy(): void }`

- [ ] Write failing tests: order follows the list; the open item has `aria-current="true"`; running items show elapsed time; failed items can be opened; rendering again keeps the node of every unchanged id, its focus and `scrollLeft`.
- [ ] Add: `examples: true` with no items shows five buttons under an "Examples" label, and pressing one calls `onExample` with its text; any item removes them.
- [ ] Add: Load older appears only when `more`; it is disabled while pending, so two presses call `onOlder` once; a rejection shows "Couldn't load older creations. Try again." and enables it again.
- [ ] See them fail, implement, see them pass. Copy the five pictures from `docs/studio-redesign/source/out/`, renaming `jelly` to `jellyfish`. Write each example's text in both languages from what the picture shows.
- [ ] The strip is a list in a `tabindex="0"` scroller with a visible scrollbar. A vertical wheel scrolls it sideways only while it can still move, so the page is never trapped. Commit.

### Task 4: Put the suite together

**Files:** Modify `web/src/studio/view.ts`, `view.test.ts`, `chat.ts` (only if its layout hooks change), `web/src/styles/studio.css`, `web/src/i18n/studio.ts`; delete `web/src/studio/gallery.ts`

**Consumes:** Tasks 1 to 3. `renderStudio(root, state): () => void` keeps its signature.

- [ ] Rewrite the grid and dialog tests in `view.test.ts` against the stage and strip, keeping every promise they check. Change "opens on images" to "opens on Video, with H3 Max Turbo chosen". Price, id, polling, history and chat tests keep their assertions; only tab selection is added where they relied on Image.
- [ ] Add failing tests:
  - starting a creation puts it on the stage; finishing updates it there
  - opening another creation first: on finish the stage still shows the other one, the strip has the finished one, and the status line says it is ready
  - Load older requests `/api/media/jobs?before=<next>` with the server's `next`, appends, drops duplicate ids, and hides when `next` is null
  - examples appear when the server's list is empty, and never when it fails
  - deleting the open creation returns to idle and focuses the strip's title
  - changing tab or camera move while a creation is open leaves it open
  - a 404 for the creation on the stage returns the stage to idle
- [ ] See them fail. Replace the gallery calls, pass the picker's `value()` to `withCamera`, and set the opening tab to Video. `start()`, `check()` and `schedule()` change only where they called the gallery.
- [ ] Desktop layout: the suite fills `100dvh` under the top bar; the panel scrolls inside and its Generate stays at the bottom. Below 600px of height the page scrolls normally.
- [ ] At 860px and below: tabs, stage, strip, panel, with Generate fixed to the bottom above the safe area. Generate brings the stage into view, without animation under reduced motion. Chat hides the fixed Generate.
- [ ] Delete the unused grid, card and dialog styles and strings. Run `NODE_OPTIONS=--no-experimental-webstorage npx vitest run web/src/studio` from `M:`; all pass. Commit.

### Task 5: Check it in real browsers

**Files:** Modify `e2e/studio.spec.ts`, `DESIGN.md`, `scripts/check-bundle-size.mjs`

- [ ] Rewrite the Details browser test for the stage: start, finish, delete with confirmation, focus on `#studio-creations-title`, empty history. Keep the failed image, chat and Arabic tests, selecting Image where needed.
- [ ] Add browser tests: 390px in English and Arabic has no sideways overflow and Generate is visible; WebGL off still generates; keyboard only can choose a move, generate, open from the strip and close; 48 creations plus Load older works.
- [ ] Confirm the public page's budgets are unchanged and no example picture is requested there. Add a 400 KB limit for the five examples.
- [ ] Add the studio's layout and states to the Studio section of `DESIGN.md`.
- [ ] Take screenshots at 1440 by 900 and 390 by 844, English and Arabic, normal and reduced motion, for idle, running, done, failed and empty. Look at each one and fix what is wrong.
- [ ] Run an automated accessibility check, then Firefox. WebKit on Windows cannot draw a resized WebGL canvas, so use it with the still fallback only.
- [ ] Run `npm run check`, all unit and worker tests, `npx playwright test e2e/studio.spec.ts`, and `graphify update .`. Commit, then open the pull request.
- [ ] The owner tries it signed in after deployment. Only an invited account can check the real thing.
