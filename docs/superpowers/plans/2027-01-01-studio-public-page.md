# Studio public page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the "Coming soon" page at `/studio` with the scroll film and camera demo (pull request 1 of 2).

**Architecture:** `web/studio.html` holds the whole page as real, readable content: still, headline, six moves, closing section. That is also the fallback. When WebGL is available, script adds `is-live`, which pins the picture and turns the same six items into film captions. One WebGL scene moves between the film and the demo stage.

**Tech Stack:** Vite, TypeScript, raw WebGL2, Vitest with happy-dom, Playwright. No new dependencies.

**Spec:** `docs/superpowers/specs/2027-01-01-studio-redesign-design.md`

## Global Constraints

- No server change, no CSP change, no new dependency.
- Our JavaScript on the public page: 60 KB gzipped at most, without Clerk. Film pictures: 400 KB at most.
- Colours only in `tokens.css`. Logical CSS properties only, except for the picture and its shading.
- Text from script goes in with `textContent`. No HTML sinks.
- Every string exists in English and Arabic in `web/src/i18n/studio.ts`.
- `/studio` is dark only and never changes the saved theme.
- The public page has no Generate button, prompt field, price or model list, and shows "Coming soon".
- Commits end with `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`. Nothing is deployed.

## Decisions that refine the spec

- **Member hint:** no new storage. An invited browser already has `eleenai.studio.history`; `prefs.js` reads it before first paint and hides the film.
- **Pause:** the water and dust move by themselves, so WCAG 2.2.2 needs a pause control. The film gets one.
- **Thumbnails** are six baked pictures, so they also work without WebGL, here and in the studio later.

## Review Focus

1. Invited account with a saved history: the film must never flash up first (Task 4).
2. Graphics context lost mid-scroll: the readable page takes over with the same move in view (Task 3).
3. Light system theme: `/studio` stays dark and the saved theme is untouched (Task 4).
4. Signing out in the studio: the full public page returns, not an empty one (Task 4).
5. Hidden tab, or paused film: nothing is drawn (Task 3).

---

### Task 1: Camera poses

**Files:** Create `web/src/studio/film/moves.ts`, `web/src/studio/film/moves.test.ts`

**Produces:**
- `interface Pose { x; y; z; yaw; pitch; roll; zoom }` (all `number`)
- `MOVES: Record<string, { still: number; pose(q: number, t: number): Pose }>` keyed by `CAMERA_MOVES` id
- `SEGMENTS: readonly { id: string | null; length: number }[]`, `FILM_LENGTH = 7.6`
- `filmAt(screens: number, t: number, still: boolean): { index: number; q: number; pose: Pose }`
- `segmentStart(index: number): number`, and `clamp`, `lerp`, `smooth`

- [x] Write failing tests: every `CAMERA_MOVES` id has a move and one segment, in catalog order; lengths are `[0.8, 0.7, 1.1, 1.3, 1.2, 1, 1.5]`; poses are finite for q 0 to 1; position jumps by less than 0.12 between steps of 0.01 screens; `still` gives the same pose for any `t`; out-of-range input clamps.
- [x] Run `npx vitest run web/src/studio/film` and see it fail; implement from the preview's `MOVES`, `HERO`, `filmPose`; see it pass; commit.

### Task 2: Pictures and scene

**Files:** Create `web/src/studio/film/assets/{plate,diver,poster}.webp`, `depth.png`, `thumbs/<id>.webp`, `web/src/studio/film/scene.ts`

**Consumes:** `Pose`, `MOVES`
**Produces:** `createScene(canvas: HTMLCanvasElement, small: boolean): Promise<Scene>`; `Scene { draw(pose: Pose, t: number, shift?: number, fade?: number): void; resize(scale: number): void; dispose(): void }`. Rejects when WebGL2 or a picture is unavailable.

- [x] Encode the pictures, 400 KB in total with thumbnails. Bake thumbnails at 480 by 270 from the preview's own renderer.
- [x] Port the shaders and draw calls. Leave out the "developing" effect, which belongs to the studio's pull request. `dispose` frees the context.
- [x] Check in a browser (Task 5's screenshots); commit.

### Task 3: Public page

**Files:** Modify `web/studio.html`, `web/src/i18n/studio.ts`, `web/src/styles/tokens.css`; create `web/src/styles/film.css`, `web/src/studio/public.ts`, `web/src/studio/film/film.ts`, `web/src/studio/film/demo.ts`, `web/src/studio/public.test.ts`

**Consumes:** Tasks 1 and 2
**Produces:** `openPublic(root: HTMLElement): () => void`. It puts the page in `root`, translates it and starts the film; the returned function stops everything.

- [x] Write failing tests against the real `studio.html`: English text in the HTML equals the `en` strings; Arabic replaces every `data-ts` element; the six camera directions equal `CAMERA_MOVES`; "Coming soon" is present; no form, textarea, Generate, credit or price; without WebGL the page has no `is-live` and the demo is hidden; the stop function leaves no `is-live`.
- [x] Implement. Below 860px the scene uses the coarse mesh. Data saver, no WebGL, a lost context, or under 20 frames a second at the lowest sharpness all lead to the readable page, keeping the current move in view. Hidden tabs and paused states draw nothing. Reduced motion draws only when the pose changes.
- [x] See the tests pass; commit.

### Task 4: Who sees what

**Files:** Create `web/src/studio/access.ts`; modify `web/src/studio/main.ts`, `web/src/studio/view.ts` (drop `renderTeaser`, move `loadStudio`), `web/src/studio/view.test.ts`, `web/src/styles/studio.css` (drop teaser rules), `web/public/prefs.js`

**Produces:** `loadStudio(): Promise<StudioState | null>`, `StudioModel` and `StudioState` in `access.ts`, re-exported by `view.ts`.

- [x] `main.ts` loads `view.ts` only for an allowed account, and `public.ts` only when the page is public.
- [x] `prefs.js`: `data-theme-lock` on `<html>` wins over the saved theme; with that lock, a non-empty `eleenai.studio.history` sets `data-member`.
- [x] Move the teaser tests to `public.test.ts`; unit tests pass; commit.

### Task 5: Browser checks, rules and limits

**Files:** Modify `e2e/studio.spec.ts`, `DESIGN.md`, `scripts/check-bundle-size.mjs`; create `web/public/studio-og.jpg`

- [x] Playwright: public page shows "Coming soon" with no tabs or Generate; the move buttons scroll to their move; the demo plays, scrubs and pauses; no WebGL gives the readable list; member hint hides the film before the server answers; light theme stays dark; Arabic mirrors and fits 390px; no page errors.
- [x] `check-bundle-size.mjs` also checks the public page's own JavaScript (60 KB) and the film pictures (400 KB).
- [x] Add the Studio section and its four exceptions to `DESIGN.md`.
- [x] Screenshots: desktop and 390px, English and Arabic, normal and reduced motion, no WebGL. Look at each. Fix the bent column edges by trimming Orbit, Crane and FPV if they still show.
- [x] Lighthouse mobile on a production build: main content within 2.5 s, layout shift within 0.05.
- [x] Run `npm run check`, all unit tests and `npx playwright test e2e/studio.spec.ts`; then `graphify update .`; commit.

**Still needed before merging:** the owner opens the page on a real phone.

**Next plan:** the studio itself (stage, panel, filmstrip) is planned once this page is merged, because it reuses `scene.ts` and `demo.ts` as they end up here.
