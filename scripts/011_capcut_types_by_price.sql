-- Sets the account type of CapCut accounts from what their subscribers pay:
--   120        -> capcut pro جهاز واحد
--   170 / 180  -> capcut pro 500k
--   240 / 250  -> capcut pro 1600k
-- When an account has mixed prices, the most common one among its active subscribers wins.
-- Run STEP 1 first to review the result, then STEP 2 to apply it.

-- STEP 1: preview (changes nothing)
WITH capcut AS (
  SELECT id, name, account_type FROM public.accounts
  WHERE platform ILIKE '%capcut%' OR platform ILIKE '%cap cut%' OR platform ILIKE '%كاب كات%' OR name ILIKE '%capcut%'
),
bucketed AS (
  SELECT c.account_id,
         CASE WHEN c.price = 120 THEN 'capcut pro جهاز واحد'
              WHEN c.price IN (170, 180) THEN 'capcut pro 500k'
              WHEN c.price IN (240, 250) THEN 'capcut pro 1600k' END AS new_type,
         (c.status = 'active') AS is_active
  FROM public.customers c JOIN capcut a ON a.id = c.account_id
),
ranked AS (
  SELECT account_id, new_type,
         count(*) FILTER (WHERE is_active) AS active_subs, count(*) AS all_subs,
         row_number() OVER (PARTITION BY account_id ORDER BY count(*) FILTER (WHERE is_active) DESC, count(*) DESC) AS rn
  FROM bucketed WHERE new_type IS NOT NULL GROUP BY account_id, new_type
)
SELECT a.name, a.account_type AS current_type, r.new_type, r.active_subs, r.all_subs
FROM ranked r JOIN capcut a ON a.id = r.account_id WHERE r.rn = 1 ORDER BY r.new_type, a.name;

-- STEP 2: apply
WITH capcut AS (
  SELECT id FROM public.accounts
  WHERE platform ILIKE '%capcut%' OR platform ILIKE '%cap cut%' OR platform ILIKE '%كاب كات%' OR name ILIKE '%capcut%'
),
bucketed AS (
  SELECT c.account_id,
         CASE WHEN c.price = 120 THEN 'capcut pro جهاز واحد'
              WHEN c.price IN (170, 180) THEN 'capcut pro 500k'
              WHEN c.price IN (240, 250) THEN 'capcut pro 1600k' END AS new_type,
         (c.status = 'active') AS is_active
  FROM public.customers c JOIN capcut a ON a.id = c.account_id
),
ranked AS (
  SELECT account_id, new_type,
         row_number() OVER (PARTITION BY account_id ORDER BY count(*) FILTER (WHERE is_active) DESC, count(*) DESC) AS rn
  FROM bucketed WHERE new_type IS NOT NULL GROUP BY account_id, new_type
)
UPDATE public.accounts a SET account_type = r.new_type
FROM ranked r WHERE r.rn = 1 AND a.id = r.account_id;
