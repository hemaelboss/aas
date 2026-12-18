-- Phase 2 (customer profile tab): find a person inside the database instead of in the browser.
-- Read-only; runs with the caller's own permissions (RLS applies). Safe to run more than once.

-- Same normalisation the dashboard used: last 10 digits of the phone, only when at least 9 digits.
CREATE OR REPLACE FUNCTION public.phone_key(p text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE WHEN length(regexp_replace(COALESCE(p, ''), '\D', '', 'g')) >= 9
              THEN right(regexp_replace(p, '\D', '', 'g'), 10) END;
$$;

-- Subscriptions matching the search text (name, email or phone) plus every subscription of the same
-- people (rows sharing a phone or an email, followed two steps), so the page can group them into profiles.
CREATE OR REPLACE FUNCTION public.customer_search(p_query text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
AS $$
  WITH q AS (
    SELECT lower(trim(COALESCE(p_query, ''))) AS t,
           regexp_replace(COALESCE(p_query, ''), '\D', '', 'g') AS d
  ),
  matched AS (
    SELECT c.id FROM public.customers c, q
    WHERE length(q.t) >= 2
      AND (position(q.t IN lower(c.name)) > 0
           OR position(q.t IN lower(COALESCE(c.email, ''))) > 0
           OR (length(q.d) >= 3 AND position(q.d IN regexp_replace(COALESCE(c.phone, ''), '\D', '', 'g')) > 0))
    ORDER BY c.start_date DESC
    LIMIT 100
  ),
  keys1 AS (
    SELECT DISTINCT public.phone_key(c.phone) AS pk,
           CASE WHEN position('@' IN COALESCE(c.email, '')) > 0 THEN lower(trim(c.email)) END AS ek
    FROM public.customers c WHERE c.id IN (SELECT id FROM matched)
  ),
  hop1 AS (
    SELECT c.id FROM public.customers c
    WHERE c.id IN (SELECT id FROM matched)
       OR public.phone_key(c.phone) IN (SELECT pk FROM keys1 WHERE pk IS NOT NULL)
       OR lower(trim(COALESCE(c.email, ''))) IN (SELECT ek FROM keys1 WHERE ek IS NOT NULL)
  ),
  keys2 AS (
    SELECT DISTINCT public.phone_key(c.phone) AS pk,
           CASE WHEN position('@' IN COALESCE(c.email, '')) > 0 THEN lower(trim(c.email)) END AS ek
    FROM public.customers c WHERE c.id IN (SELECT id FROM hop1)
  ),
  everyone AS (
    SELECT c.* FROM public.customers c
    WHERE c.id IN (SELECT id FROM hop1)
       OR public.phone_key(c.phone) IN (SELECT pk FROM keys2 WHERE pk IS NOT NULL)
       OR lower(trim(COALESCE(c.email, ''))) IN (SELECT ek FROM keys2 WHERE ek IS NOT NULL)
    LIMIT 600
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', e.id, 'name', e.name, 'email', e.email, 'phone', e.phone, 'account_id', e.account_id,
    'start_date', e.start_date, 'end_date', e.end_date, 'price', e.price, 'status', e.status
  ) ORDER BY e.start_date DESC), '[]'::jsonb)
  FROM everyone e;
$$;

GRANT EXECUTE ON FUNCTION public.phone_key(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.customer_search(text) TO authenticated;

NOTIFY pgrst, 'reload schema';
