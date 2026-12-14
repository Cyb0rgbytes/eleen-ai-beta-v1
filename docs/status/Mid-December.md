# Mid-December 2026: Unified Billing, model catalog and credits

Status as of 2026-12-15. Production is on `60b6dbc` (PR #67).

## Shipped

| Stage | What | PR |
|---|---|---|
| 0 | Host split on: landing page on `eleenai.xyz`, the app on `app.eleenai.xyz` | #64 |
| 1 | Credit ledger v2: subscription tiers, a monthly allowance, partial settle (`migrations/0010_billing.sql`) | #65 |
| 2 + 3 | Model catalog, plan gating, per-message credits, AI Gateway text path, provider keys removed | #66 |
| 3 (switch) | `UNIFIED_BILLING: "on"`: third-party models listed and callable | #67 |

### The model catalog (`src/ai/models.config.ts`)
Llama is gone. Every model runs through AI Gateway `eleenai-gateway`. Adding a model takes one entry.

| Group | Models | Plan | Credits / typical message |
|---|---|---|---|
| Economy | Gemma 4 26B (Fast default, guests), GLM 4.7 Flash (guests; also utility calls), gpt-oss 120B (Smart default), Qwen 2.5 Coder 32B (Code mode) | Free | 0 |
| Standard | DeepSeek V4.1 Flash (Reasoning default), Qwen 3.8 27B, Claude Haiku 5.5, GPT-5.4 nano, Gemini 3.8 Flash | Free | 1–3 |
| Frontier | Claude Sonnet 5.5, Claude Opus 5.5, GPT-5.5, Gemini 4 Carbon | Pro / Max | 10–20 |

The utility calls (titles, memory, moderation, prompt enhancement) run on GLM 4.7 Flash with thinking switched off.

### How a chat message is metered (`src/ai/meter.ts`)
1. **Access:** the caller's plan must allow the model.
   - A guest asking for anything but a guest model gets a 403 `sign-in`.
   - A user below the model's plan gets a 403 `upgrade`, with `minTier`.
   - A third-party model while `UNIFIED_BILLING` is off gets a 403 `unavailable`.
2. **Context cap:** the oldest turns are dropped until the conversation fits the plan's cap (8k / 32k / 128k tokens for Free / Pro / Max). `meta.trimmed` says how many.
3. **Hold:** the worst case (every input token plus the full output cap) is set aside in credits. If it can't be covered: 402 `insufficient-credits`, and no model runs.
4. **Charge:** what the provider reports it used, or an estimate when it reports nothing.
   - Formula: `max(minCredits, ceil(cost × 2.5 / $0.01))`.
   - The rest of the hold is returned. A call that produced nothing is free.
   - Every call is logged to `usage_logs`, with the gateway log id.
5. A v2 `credits` event, `{ charged, balance }`, is sent before `done`.

Compare runs this per lane. Guests and the free models hold nothing, but their cost is still logged.

### Other changes
- **Streams:** one parser reads the Workers AI, OpenAI, Anthropic and Gemini stream shapes, including usage. Request bodies are built per wire format (`src/ai/providers/gateway-compat.ts`).
- **Own provider keys (BYOK) removed:** `/api/v1/keys`, `src/lib/keys.ts` and the keys dialog are gone. Migration `0011` dropped `provider_keys`, and has been applied to production.
- **App:**
  - The picker shows each model's provider and cost. Pro/Max models carry lock badges that open the plans dialog.
  - Chat shows upgrade and out-of-credits notices, and "−N credits" under a charged reply.
- **API:** `/api/v1/models` gains `minTier`, `credits` and `defaultFor`. The OpenAPI document and `docs.md` are updated.
- **Tests:** 1,018 vitest tests, including `test/worker/metering.test.ts`. The Playwright suite and `npm run check` pass.

## Open items
- **Fund AI Gateway credits.** The balance is $0, so third-party models (Claude, GPT, Gemini) fail at the gateway with error 7007. Users see "This model is unavailable right now", and their hold is returned. "Unified Billing for Workers AI" is also on. Gemma still answered on 2026-12-15, but watch it once the balance is in use.
- **Stage 4, multi-modal on Unified Billing:**
  - image models with fixed credit weights;
  - speech to text and text to speech, metered per minute and per 1k characters;
  - video (Veo, Seedance, Kling) on Max only, replacing fal.
- **Stage 5, Paddle:**
  - subscriptions and top-ups through the `src/billing/webhook.ts` adapter;
  - checkout and the customer portal;
  - a real plans page and an admin costs view.
- **Stage 6b:** the Chat / Code toggle.
- Not yet metered: scheduled tasks (limited to free models) and utility calls.

## Working notes
- Local tests: `NODE_OPTIONS=--no-experimental-webstorage npx vitest run`, run from `M:\AI_Projects\EleenAI` with an uppercase drive letter. From lowercase `m:` every suite fails.
- The tests read `wrangler.jsonc`, so `UNIFIED_BILLING` is on there too. To test the "off" path, pass `{ UNIFIED_BILLING: undefined }` to the `chat()` helper.
