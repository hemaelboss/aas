-- Phase 2 (expired tab): one page of expired subscriptions, searched and filtered inside the database.
-- Read-only; runs with the caller's own permissions (RLS applies). Safe to run more than once.

CREATE OR REPLACE FUNCTION public.expired_page(
  p_search text DEFAULT '',
  p_start date DEFAULT NULL,
  p_end date DEFAULT NULL,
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
    WHERE c.status = 'expired'
      AND (COALESCE(p_search, '') = ''
           OR position(lower(p_search) IN lower(c.name)) > 0
           OR position(lower(p_search) IN lower(COALESCE(c.email, ''))) > 0
           OR position(lower(p_search) IN lower(COALESCE(c.phone, ''))) > 0)
      AND (p_start IS NULL OR c.end_date >= p_start)
      AND (p_end IS NULL OR c.end_date <= p_end)
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM filtered),
    'rows', COALESCE((
      SELECT jsonb_agg(to_jsonb(p) - 'updated_at' ORDER BY p.created_at DESC, p.id)
      FROM (SELECT * FROM filtered ORDER BY created_at DESC, id LIMIT GREATEST(p_limit, 1) OFFSET GREATEST(p_offset, 0)) p
    ), '[]'::jsonb)
  );
$$;

GRANT EXECUTE ON FUNCTION public.expired_page(text, date, date, int, int) TO authenticated;

NOTIFY pgrst, 'reload schema';

-- Expired accounts tab: active subscriber count per account (lighter than account_details).
CREATE OR REPLACE FUNCTION public.account_active_counts(p_ids uuid[])
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
AS $$
  SELECT COALESCE(jsonb_object_agg(account_id::text, n), '{}'::jsonb)
  FROM (
    SELECT account_id, count(*) AS n
    FROM public.customers
    WHERE status = 'active' AND account_id = ANY (p_ids)
    GROUP BY account_id
  ) t;
$$;

GRANT EXECUTE ON FUNCTION public.account_active_counts(uuid[]) TO authenticated;

NOTIFY pgrst, 'reload schema';
