-- Additive: Admin-only password credentials (Argon2id hash stored server-side).
-- Safe to re-run: IF NOT EXISTS.

CREATE TABLE IF NOT EXISTS public.admin_password_credentials (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  password_hash character varying(255) NOT NULL,
  created_at timestamp(6) with time zone NOT NULL DEFAULT now(),
  updated_at timestamp(6) with time zone NOT NULL DEFAULT now(),
  CONSTRAINT admin_password_credentials_account_id_fkey
    FOREIGN KEY (account_id) REFERENCES public.accounts(id) ON DELETE RESTRICT,
  CONSTRAINT admin_password_credentials_account_id_key UNIQUE (account_id)
);

CREATE INDEX IF NOT EXISTS admin_password_credentials_account_id_idx
  ON public.admin_password_credentials (account_id);
