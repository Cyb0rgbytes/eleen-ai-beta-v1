-- Users' own provider keys are retired (2026-12): every model is paid from
-- the owner's Cloudflare credits through AI Gateway Unified Billing, and
-- callers pay in EleenAI credits (src/ai/meter.ts). The stored keys, all of
-- them encrypted, are deleted with the table.

DELETE FROM provider_keys;
DROP TABLE IF EXISTS provider_keys;
