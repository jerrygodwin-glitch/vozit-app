-- Applied directly to the live Supabase project on 2026-12-13.
-- Record of what changed; running this again is harmless (idempotent).

-- Bug fix: payout_provider check constraint still only allowed 'worldremit',
-- never updated when the code was renamed to 'remitly'. Keeps 'worldremit'
-- too (harmless, avoids breaking any row that might already have it).
ALTER TABLE public.users DROP CONSTRAINT IF EXISTS users_payout_provider_check;
ALTER TABLE public.users ADD CONSTRAINT users_payout_provider_check
  CHECK (payout_provider = ANY (ARRAY['stripe'::text, 'payoneer'::text, 'flutterwave'::text, 'wise'::text, 'paypal'::text, 'crypto'::text, 'chipper'::text, 'worldremit'::text, 'remitly'::text]));

-- New: atomic view-count increment for reports.view_count (the column
-- already existed but nothing ever incremented it), same pattern as the
-- existing increment_share_count function.
CREATE OR REPLACE FUNCTION public.increment_report_views(rid uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  UPDATE public.reports SET view_count = view_count + 1 WHERE id = rid;
END;
$function$;
