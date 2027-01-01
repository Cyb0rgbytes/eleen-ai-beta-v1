# EleenAI Studio redesign: design

**Status:** approved by the owner on 2027-01-01. The public page is built first; the studio follows.
**Reference:** `docs/studio-redesign/preview.html`, the approved clickable preview. Where this document and the preview disagree, this document wins.

Items marked **(my call)** were not decided by the owner. They are proposals to accept or change.

## 1. What and why

The owner asked for a Studio front end that is "creative, dynamic and interesting with animations and scroll effects", at the level of Higgsfield and Kling. `/studio` today is a plain "Coming soon" page for the public, and a form beside a grid for invited accounts. Neither shows what Studio does.

The idea: **Studio's camera moves are the show.** A visitor scrolls, and a camera really moves through one shot, naming each move and the words that cause it. An invited person gets an editing suite where the same moves are buttons.

### Goals

- A public page that makes a visitor understand "you move the camera with words" within one scroll.
- A studio where the current creation is the largest thing on screen, not the form.
- Everything Studio does today keeps working: models, server prices, credits, shapes, voices, prompt help, chat, download, reuse, delete.
- Good on phones, in Arabic, by keyboard, with reduced motion, and without WebGL.

### Not in this project

- Opening Studio to the public, payments, or a waiting list.
- New models, new camera moves, editing or joining clips, or any server or price change.
- A redesign of the chat or the landing page.
- AI-made video clips on the public page. They would need a price and the owner's OK first.

### What would make it a failure

- It looks like a copy of Higgsfield or Kling. We take the energy, not their branding, artwork, wording or code.
- A visitor believes the camera demo is a real generation, or that Studio is open to everyone.
- Someone is charged a price they did not see.
- The public page is beautiful and slow.

## 2. Approaches considered

| | Approach | Trade-off |
|---|---|---|
| A | **Camera:** scrolling moves a camera through one cinematic shot | Unique to a video tool. Needs custom 3D work. |
| B | **Wall:** a moving wall of example clips | Closest to Higgsfield and Kling, so least our own. Needs many paid clips. |
| C | **Editing suite:** stage, camera buttons and filmstrip | Best for making things. Says little to a first-time visitor. |

**Chosen by the owner: A for the public page and C for the studio**, joined by the same scene. The owner then approved keeping **the diver** as that scene.

For drawing the scene, the preview's own small WebGL2 renderer is kept. A pre-rendered video scrubbed by scroll would be larger, stutter on phones and not respond to the pointer. A 3D library would add far more code for one scene.

## 3. Who sees what

| Visitor | Page |
|---|---|
| Signed out, or signed in without an invitation | The public film, then the camera demo |
| Invited account | The studio directly, with no film to scroll past |
| Clerk or the network fails | The public film. Never a broken page. |

The server keeps deciding: a 404 from `/api/media/studio` means the public page. The film renders first while that is checked. So invited people do not see it flash by, the browser remembers that the last visit reached the studio and shows an empty studio frame while checking **(my call)**. This is a display hint only; it grants nothing, and is cleared when the server says no.

## 4. The public page

### The film

About 8.6 screens tall, with the picture fixed while the page scrolls. The length stays as in the preview, set by one list of numbers so it is easy to retune.

| Part | Length in screens | On screen |
|---|---|---|
| Opening | 0.8 | "Move the camera with words", one line, a prompt bar |
| Static | 0.7 | Only the water moves |
| Dolly | 1.1 | Push in to the helmet |
| Orbit | 1.3 | Circle the diver |
| Crane | 1.2 | Rise from the waterline |
| Handheld | 1.0 | Follow on foot |
| FPV | 1.5 | Fly past the diver into the light |

```
 EleenAI Studio                               [Back to the chat]

                                                      [Static ]
 Orbit                        ( diver )               [Dolly  ]
 Circle the subject and                               [ORBIT  ]
 let the room turn.                                   [Crane  ]
                                                      [Handh. ]
 [ A diver stands in a flooded library.               [FPV    ]
   Camera: smooth orbit around the subject.  [Try the camera] ]
```

- The words typed in the prompt bar come from `CAMERA_MOVES` in `catalog.ts`, so the page always shows what Studio really sends.
- The thumbnails jump to a move. They are real buttons with the current one marked.
- The light at the end of FPV closes into the dark of the next section. It is a single slow change tied to the scroll, never a repeated flash.
- Normal page scrolling throughout. The page never takes over the wheel.

### The camera demo **(my call)**

The preview ends in a studio with a Generate button, which the public cannot use. So the public page ends with the honest part of it: the stage, six camera buttons, and play and scrub controls, all on the diver.

- Heading: "Pick a camera move". The stage carries a "Demo" label.
- There is **no Generate button, prompt box, price or model list**.
- Below it: the three kinds (Image, Video, Audio) with their existing lines, "Studio is opening by invitation first.", and one main button to the chat, which is open to everyone.
- "Coming soon" stays visible in the opening, so nobody scrolls the film believing Studio is open.

## 5. The studio

```
 EleenAI Studio     [Image|Video|Audio|Chat]     (945 credits)
 +------------------+  +-----------------------------------+
 | Describe shot    |  |                                   |
 | [            ]   |  |              STAGE                |
 | Improve  Ideas   |  |                                   |
 | Camera  [][][]   |  |                                   |
 |         [][][]   |  +-----------------------------------+
 | Model   [][]     |   play --------o-------   Camera sample
 | Shape   []       |   Download  Use prompt again  Delete
 | [Generate  210]  |
 +------------------+
 [clip][clip][clip][clip][clip][clip]           Load older >
```

On desktop the whole suite fits one screen. The left panel scrolls inside itself if a model has many options; Generate stays visible.

### The stage

It always shows one thing, and always says what it is.

| State | Stage shows |
|---|---|
| Video tab, nothing open | The diver performing the chosen move, labelled **Camera sample** |
| Image or Audio tab, nothing open | A still example, labelled **Example** |
| Creation running | The "developing" violet blocks, the prompt and the real elapsed time. No invented percentage. |
| Creation done | The blocks clear to show the finished image, clip or audio player |
| Creation failed | The existing failure message, and that credits were returned |
| Filmstrip item opened | That creation, with its model, credits, prompt and actions |

- A finished creation takes the stage only if the person is still watching it run. If they have opened something else, it just joins the filmstrip and is announced **(my call)**.
- The camera sample never appears to be the person's own shot. It does not change with their prompt.
- Tall and square creations are shown whole, on the dark stage, never cropped.
- The stage replaces today's Details dialog **(my call)**. Delete keeps its confirmation in the same place, focused on Cancel.

### The panel

- Opens on **Video**, because the camera is the point of the page **(my call; today it opens on Image)**. Opening costs nothing.
- Every model the server offers is listed with its server price, including H3 Max Turbo and H3 Max, which the preview left out. The first stays chosen, as today.
- Generate always shows its price. The price sent is the price shown.
- Camera buttons are drawn from the diver scene, and remain a radio group for keyboards and screen readers. Under the prompt, "Added for you:" shows the exact camera words.
- Image, Audio and Chat keep today's fields and rules in the new look. Chat fills the panel, and its proposals still start nothing until Generate is pressed.

### The filmstrip

- Newest first, from the server's list, as today. Running items show their timer.
- **Load older** uses the existing `?before=` paging, which today's page never calls **(my call)**.
- With no creations yet, the five stills already made (horse, falcon, jellyfish, bottle, village) appear, labelled **Examples**. Choosing one puts its text in the prompt box. They disappear after the first creation.
- It scrolls sideways with visible overflow, by touch, wheel, scrollbar and keyboard.

## 6. Look

- EleenAI's own violet, cyan and dark navy, from the existing tokens. New colours are added as tokens, never written into components.
- Bricolage Grotesque for display text, as on the landing page. Inter for everything else. Noto Sans Arabic for Arabic.
- `/studio` is **dark only**, like a cinema. It ignores the light setting without changing it.

`DESIGN.md` gets a Studio section recording these exceptions, which apply to `/studio` only:

1. Dark only.
2. Display headings may be larger and up to weight 700.
3. The film, the camera sample and a running creation may animate continuously. The sample can be paused, and stops when off screen or in a hidden tab.
4. The film's own layer order: scene, shade, text, controls, light.

## 7. Phones, Arabic and accessibility

**Phones (860px and below).** Same film with a coarser scene, text at the top and a sideways row of moves. In the studio the order is tabs, stage, filmstrip, panel, with Generate fixed to the bottom. Pressing Generate brings the stage into view.

**Arabic.**
- Layout, text, shading and the thumbnail row all mirror. The picture itself does not, but the diver shifts to the other side so text never covers them.
- Camera words stay English and left-to-right, because that is what the model receives, with an Arabic label explaining that they were added.
- All new text goes in `web/src/i18n/studio.ts` in both languages.

**Reduced motion.** Each move is one still pose. No typing effect, no light burst, no moving blocks; clips do not play by themselves.

**No WebGL, data saver on, or the scene fails to load.** The film becomes a normal, shorter page: the still picture and the six moves as a readable list. The studio uses still thumbnails and works fully.

**Accessibility floor.** WCAG 2.2 AA. Real headings, 4.5:1 text contrast over the brightest frame, visible focus, 44px touch targets, live announcements for started, finished and failed. The canvas has a text alternative.

## 8. Speed limits

Measured on a production build.

| Measure | Limit |
|---|---|
| Our JavaScript for the public page, compressed (without Clerk) | 60 KB |
| Pictures for the film | 400 KB (the preview uses about 285 KB) |
| Main content visible, Lighthouse mobile | 2.5 s |
| Layout shift | 0.05 |
| Film on a mid-range phone | 30 frames a second or better |

- The opening still and the headline are in the HTML, so they show before any script runs. They also give search engines and people without JavaScript a real page.
- The scene loads after first paint. Studio code loads only for invited accounts.
- If frames are slow, sharpness drops automatically. If it is still slow at the lowest setting, the film falls back to stills **(my call)**.
- The preview reached 60 frames a second only on a powerful PC. A real phone and a weak laptop are still untested, so this is the project's main risk, and is tested before the public page merges.

## 9. How it is built

No new dependencies, no server changes, no change to the site's content security policy.

| File | Job |
|---|---|
| `web/src/studio/film/moves.ts` | Camera poses for each move id, and blending. No page code, so easy to test. |
| `web/src/studio/film/scene.ts` | The WebGL scene: load, draw a pose, take a thumbnail, dispose |
| `web/src/studio/film/film.ts` | Scroll position to pose, text and prompt bar |
| `web/src/studio/public.ts` | The public page; replaces `renderTeaser` |
| `web/src/studio/stage.ts` | The studio's stage and its states |
| `web/src/studio/strip.ts` | The filmstrip; replaces the grid in `gallery.ts` |
| `web/src/studio/view.ts` | Keeps the form, jobs, prices and credits; loses layout code |

- The preview is a throwaway. Its shader maths, poses and pictures are carried over; the rest is written properly in TypeScript.
- Kept exactly: `safeClipUrl` (only our signed media address can be shown), text inserted as text and never as markup, the quoted price, one id per click, polling, and browser history as the fallback.
- One scene exists at a time. It handles a lost graphics context and frees its memory when removed.
- The slight bending of column edges at the ends of Orbit, Crane and FPV is fixed by cleaning the depth picture, or by shortening those moves slightly if cleaning is not enough.
- Preview source and original pictures are saved in `docs/studio-redesign/source/` (11 MB). The originals stay out of the commits; only the finished web-sized pictures go in the repo **(my call)**.

**Artwork.** No more is needed to launch: the diver and five stills exist. A new sharing picture for social media can be captured from the scene for free.

## 10. Delivery and checks

Two pull requests, each useful alone.

1. **Public page:** film, demo, fallbacks, the `DESIGN.md` section. Invited accounts keep today's studio, unchanged.
2. **Studio:** stage, panel, filmstrip.

Merging deploys nothing. Each goes live only when the owner says so and `npm run deploy` is run.

Before each merge:

- Existing unit and browser tests pass. Tests tied to the old grid or dialog are rewritten to check the same promises, not deleted.
- New tests: poses for every camera move, camera words matching `CAMERA_MOVES`, every stage state, labels on samples and examples, paging, and no Generate control on the public page.
- Screenshots at desktop and 390px, in English and Arabic, with normal and reduced motion, plus no WebGL.
- Keyboard-only and automated accessibility checks; no sideways overflow.
- The speed limits above, including a real phone. **The owner's phone is needed for this**, on a preview link or local address.
- Chrome, Firefox and Safari's engine.

**Success after launch:** the existing cookieless analytics compares visits to `/studio` and moves from there to the chat before and after. No new tracking is added.

## 11. Left to the builder

Exact spacing and timing, shader details, how the panel scrolls, final wording within the meaning above, and test layout.
