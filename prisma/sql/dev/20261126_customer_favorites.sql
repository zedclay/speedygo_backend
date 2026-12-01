-- PRODUCTION_CLOSURE 2026-11-26
-- Additive customer_favorites for local speedygo_dev acceptance.
-- Matches approved Prisma 8 graph 20261030T1421 semantics (unique owner+target,
-- BRANCH/PRODUCT check, FKs RESTRICT to customer_profiles / merchant_branches).
-- Idempotent: safe to re-run. Does not mutate existing financial/order tables.

CREATE TABLE IF NOT EXISTS customer_favorites (
  id UUID PRIMARY KEY,
  customer_id UUID NOT NULL REFERENCES customer_profiles (id) ON DELETE RESTRICT,
  target_kind VARCHAR(16) NOT NULL,
  target_id UUID NOT NULL,
  branch_id UUID NOT NULL REFERENCES merchant_branches (id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
  CONSTRAINT customer_favorites_kind CHECK (target_kind IN ('BRANCH', 'PRODUCT')),
  CONSTRAINT customer_favorites_owner_target UNIQUE (customer_id, target_kind, target_id)
);

CREATE INDEX IF NOT EXISTS customer_favorites_customer_created
  ON customer_favorites (customer_id, created_at);

CREATE INDEX IF NOT EXISTS customer_favorites_branch_id_idx
  ON customer_favorites (branch_id);
