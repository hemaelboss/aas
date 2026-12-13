ALTER TABLE public.accounts
  ADD COLUMN IF NOT EXISTS account_type TEXT,
  ADD COLUMN IF NOT EXISTS actual_subscription_cost NUMERIC(10, 2);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'accounts_actual_subscription_cost_nonnegative_check'
      AND conrelid = 'public.accounts'::regclass
  ) THEN
    ALTER TABLE public.accounts
      ADD CONSTRAINT accounts_actual_subscription_cost_nonnegative_check
      CHECK (actual_subscription_cost IS NULL OR actual_subscription_cost >= 0);
  END IF;
END $$;

COMMENT ON COLUMN public.accounts.account_type IS 'Account type or sharing plan classification';
COMMENT ON COLUMN public.accounts.actual_subscription_cost IS 'Actual total subscription cost for the account plan';
