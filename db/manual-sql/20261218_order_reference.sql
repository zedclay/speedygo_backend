-- Additive: short human order reference (SG-000123) on orders.
--
-- * Allocation: column DEFAULT speedygo_next_order_reference() draws from
--   order_reference_seq inside the order INSERT, so every backend version
--   (including builds that do not know the column) persists a reference.
-- * Backfill: legacy rows are numbered once, oldest first (created_at, id).
--   Rows that already have a reference are never renumbered.
-- * Format: 'SG-' + at least six digits; longer numbers keep every digit.
--   Sequence gaps (rolled-back inserts) are expected and harmless.
-- * Safe to re-run. No existing column, key, FK or row value is changed.

BEGIN;

CREATE SEQUENCE IF NOT EXISTS public.order_reference_seq
  AS bigint START WITH 1 INCREMENT BY 1 MINVALUE 1 NO CYCLE;

CREATE OR REPLACE FUNCTION public.speedygo_format_order_reference(n bigint)
RETURNS character varying
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
AS $$
  SELECT ('SG-' || CASE WHEN n < 1000000 THEN lpad(n::text, 6, '0') ELSE n::text END)::character varying
$$;

CREATE OR REPLACE FUNCTION public.speedygo_next_order_reference()
RETURNS character varying
LANGUAGE sql VOLATILE
AS $$
  SELECT public.speedygo_format_order_reference(nextval('public.order_reference_seq'))
$$;

-- Column DEFAULT runs nextval as the inserting role: grant the sequence to
-- every role that can already insert orders (e.g. speedygo_app).
DO $$
DECLARE
  g record;
BEGIN
  FOR g IN
    SELECT DISTINCT grantee FROM information_schema.role_table_grants
    WHERE table_schema = 'public' AND table_name = 'orders'
      AND privilege_type = 'INSERT' AND grantee <> 'PUBLIC'
  LOOP
    EXECUTE format(
      'GRANT USAGE, SELECT ON SEQUENCE public.order_reference_seq TO %I',
      g.grantee
    );
  END LOOP;
END
$$;

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS order_reference character varying(32);

-- Future inserts (old or new backend) get a reference from here on.
ALTER TABLE public.orders
  ALTER COLUMN order_reference SET DEFAULT public.speedygo_next_order_reference();

-- One-time ordered backfill of legacy rows only.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT id FROM public.orders
    WHERE order_reference IS NULL
    ORDER BY created_at, id
    FOR UPDATE
  LOOP
    UPDATE public.orders
      SET order_reference = public.speedygo_next_order_reference()
      WHERE id = r.id;
  END LOOP;
END
$$;

ALTER TABLE public.orders
  ALTER COLUMN order_reference SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'orders_order_reference_key'
  ) THEN
    ALTER TABLE public.orders
      ADD CONSTRAINT orders_order_reference_key UNIQUE (order_reference);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'orders_order_reference_format_chk'
  ) THEN
    ALTER TABLE public.orders
      ADD CONSTRAINT orders_order_reference_format_chk
      CHECK (order_reference ~ '^SG-[0-9]{6,}$');
  END IF;
END
$$;

COMMIT;
