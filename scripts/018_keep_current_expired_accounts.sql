-- From now on an account is "expired" only when it is switched to expired by hand (accounts.manually_expired);
-- the expiry date no longer decides that. To keep today's picture exactly as it is, mark the accounts that are
-- currently shown as expired only because their date passed. Nothing else changes; reactivate any of them
-- from the "الحسابات المنتهية" tab with the «تحويل إلى نشط» button.

-- 1) Preview: how many accounts will be marked
SELECT count(*) AS will_be_marked_expired
FROM public.accounts
WHERE COALESCE(manually_expired, false) = false
  AND expiry_date IS NOT NULL
  AND expiry_date < now();

-- 2) Apply
UPDATE public.accounts
SET manually_expired = true
WHERE COALESCE(manually_expired, false) = false
  AND expiry_date IS NOT NULL
  AND expiry_date < now();
