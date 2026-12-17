-- Lets an admin convert an account to "expired" with a button, independent of its expiry date.
ALTER TABLE public.accounts
  ADD COLUMN IF NOT EXISTS manually_expired boolean NOT NULL DEFAULT false;
