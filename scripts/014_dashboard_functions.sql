-- Phase 1 of moving heavy work into the database.
-- Read-only functions: they never change or delete data, and they run with the caller's own permissions (RLS applies).

-- Overview numbers + the "expiring soon" list, computed inside the database.
CREATE OR REPLACE FUNCTION public.dashboard_overview()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
AS $$
  WITH me AS (
    SELECT EXISTS (SELECT 1 FROM public.admins WHERE id = auth.uid() AND role = 'super_admin') AS is_super
  ),
  expiring AS (
    SELECT c.* FROM public.customers c
    WHERE c.status = 'active'
      AND c.end_date BETWEEN (now() AT TIME ZONE 'UTC')::date AND (now() AT TIME ZONE 'UTC')::date + 7
  )
  SELECT jsonb_build_object(
    'total_subscribers', (SELECT count(*) FROM public.customers),
    'active_subscriptions', (SELECT count(*) FROM public.customers WHERE status = 'active'),
    'expired_subscriptions', (SELECT count(*) FROM public.customers WHERE status = 'expired'),
    'new_subscriptions_revenue', CASE WHEN (SELECT is_super FROM me) THEN
        COALESCE((SELECT sum(price) FROM public.customers
                  WHERE to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM') = to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM')), 0)
      ELSE 0 END,
    'expiring_total', (SELECT count(*) FROM expiring),
    'expiring', COALESCE((
      SELECT jsonb_agg(to_jsonb(e) - 'updated_at' ORDER BY e.end_date, e.id)
      FROM (SELECT * FROM expiring ORDER BY end_date, id LIMIT 10) e
    ), '[]'::jsonb)
  );
$$;

-- One page of subscribers (not expired) with the same search / filters the Subscribers tab uses.
CREATE OR REPLACE FUNCTION public.customers_page(
  p_search text DEFAULT '',
  p_account uuid DEFAULT NULL,
  p_start date DEFAULT NULL,
  p_end date DEFAULT NULL,
  p_expiring boolean DEFAULT false,
  p_limit int DEFAULT 25,
  p_offset int DEFAULT 0
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
AS $$
  WITH filtered AS (
    SELECT c.* FROM public.customers c
    WHERE c.status <> 'expired'
      AND (COALESCE(p_search, '') = ''
           OR position(lower(p_search) IN lower(c.name)) > 0
           OR position(lower(p_search) IN lower(COALESCE(c.email, ''))) > 0
           OR position(p_search IN COALESCE(c.phone, '')) > 0)
      AND (p_account IS NULL OR c.account_id = p_account)
      AND (p_start IS NULL OR c.start_date >= p_start)
      AND (p_end IS NULL OR c.end_date <= p_end)
      AND (NOT p_expiring OR c.end_date BETWEEN (now() AT TIME ZONE 'UTC')::date AND (now() AT TIME ZONE 'UTC')::date + 7)
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM filtered),
    'rows', COALESCE((
      SELECT jsonb_agg(to_jsonb(p) - 'updated_at' ORDER BY p.created_at DESC, p.id)
      FROM (SELECT * FROM filtered ORDER BY created_at DESC, id LIMIT GREATEST(p_limit, 1) OFFSET GREATEST(p_offset, 0)) p
    ), '[]'::jsonb)
  );
$$;

GRANT EXECUTE ON FUNCTION public.dashboard_overview() TO authenticated;
GRANT EXECUTE ON FUNCTION public.customers_page(text, uuid, date, date, boolean, int, int) TO authenticated;

-- Helpful indexes (no data is changed)
CREATE INDEX IF NOT EXISTS idx_customers_created_at_id ON public.customers (created_at DESC, id);
CREATE INDEX IF NOT EXISTS idx_customers_status_end_date ON public.customers (status, end_date);
ANALYZE public.customers;

NOTIFY pgrst, 'reload schema';
