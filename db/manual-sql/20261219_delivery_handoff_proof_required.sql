-- Additive: per-delivery flag that makes pickup and delivery codes mandatory.
--
-- * Every delivery that exists when this runs keeps handoff_proof_required =
--   false (legacy policy: codes enforced only when one was issued, as before).
-- * The column DEFAULT stays false, so a backend that predates the rule (old
--   release during rollout or after rollback) keeps writing legacy deliveries.
--   The new backend sets true explicitly on every delivery it creates.
-- * Constant default on PostgreSQL 11+: no table rewrite.
-- * Safe to re-run. No existing column, key, FK or row value is changed.

BEGIN;

ALTER TABLE public.deliveries
  ADD COLUMN IF NOT EXISTS handoff_proof_required boolean NOT NULL DEFAULT false;

COMMIT;
