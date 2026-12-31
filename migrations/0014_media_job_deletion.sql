-- Keep the billing record and idempotency key after removing a creation.
ALTER TABLE media_jobs ADD COLUMN deleted_at INTEGER;
