-- Phase 2 (accounts tab): per-account numbers computed inside the database.
-- Read-only; runs with the caller's own permissions (RLS applies). Safe to run more than once.

-- For the given accounts: active / expired counts, every subscriber (name, end date, status)
-- and, for the super admin only, everything ever paid (all subscribers + all renewals).
CREATE OR REPLACE FUNCTION public.account_details(p_ids uuid[])
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
AS $$
  WITH me AS (
    SELECT EXISTS (SELECT 1 FROM public.admins WHERE id = auth.uid() AND role = 'super_admin') AS is_super
  ),
  subs AS (
    SELECT c.account_id,
           count(*) FILTER (WHERE c.status = 'active') AS active_count,
           count(*) FILTER (WHERE c.status <> 'active') AS expired_count,
           COALESCE(sum(c.price), 0) AS subs_total,
           jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'end_date', c.end_date, 'status', c.status)
                     ORDER BY c.end_date, c.id) AS people
    FROM public.customers c
    WHERE c.account_id = ANY (p_ids)
    GROUP BY c.account_id
  ),
  ren AS (
    SELECT r.account_id, COALESCE(sum(r.price), 0) AS ren_total, count(*) AS ren_count
    FROM public.renewals r
    WHERE r.account_id = ANY (p_ids)
    GROUP BY r.account_id
  )
  SELECT COALESCE(jsonb_object_agg(a.id::text, jsonb_build_object(
      'active_count', COALESCE(s.active_count, 0),
      'expired_count', COALESCE(s.expired_count, 0),
      'subscribers', COALESCE(s.people, '[]'::jsonb),
      'renewals_count', CASE WHEN (SELECT is_super FROM me) THEN COALESCE(r.ren_count, 0) ELSE NULL END,
      'total_paid', CASE WHEN (SELECT is_super FROM me) THEN COALESCE(s.subs_total, 0) + COALESCE(r.ren_total, 0) ELSE NULL END
    )), '{}'::jsonb)
  FROM public.accounts a
  LEFT JOIN subs s ON s.account_id = a.id
  LEFT JOIN ren r ON r.account_id = a.id
  WHERE a.id = ANY (p_ids);
$$;

GRANT EXECUTE ON FUNCTION public.account_details(uuid[]) TO authenticated;

CREATE INDEX IF NOT EXISTS idx_customers_account_id ON public.customers (account_id);
CREATE INDEX IF NOT EXISTS idx_renewals_account_id ON public.renewals (account_id);

NOTIFY pgrst, 'reload schema';
