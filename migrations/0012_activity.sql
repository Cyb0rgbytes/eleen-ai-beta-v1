-- Live activity (2026-12, src/shared/activity.ts). Additive only.
--
-- A JSON { plan?, steps } on an assistant reply: what the server did for the
-- turn, so a reopened chat shows the same list. NULL on every earlier reply
-- and on turns nobody asked to watch.
ALTER TABLE messages ADD COLUMN activity TEXT;
