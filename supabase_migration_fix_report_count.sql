-- Fix: users.report_count was never actually incremented anywhere.
--
-- The application code (src/app/api/reports/route.ts) has a comment
-- claiming a DB trigger called trg_increment_report_count handles this
-- automatically on INSERT. That trigger does not exist -- confirmed
-- directly against the live database. The only similarly-named trigger,
-- trg_assignment_report_count, tracks reports per-ASSIGNMENT, not
-- per-reporter, and is unrelated.
--
-- Net effect: every reporter's report_count has been stuck at 0 regardless
-- of real activity, which also means tier promotion (starter -> silver ->
-- gold -> platinum, see src/lib/revenue.ts's calculateTier()) has never
-- fired for anyone on the platform. Confirmed directly: Jerry's own
-- account has 29 published reports and 93% credibility (well past
-- Silver's 26-report/80%-credibility bar) but was still shown as
-- "starter."
--
-- This migration (1) creates the real trigger so future reports increment
-- the count correctly, (2) backfills every existing user's report_count
-- to its true value, and (3) re-runs tier promotion for every user now
-- that the counts are correct.
--
-- Run this once, in the Supabase dashboard's SQL editor (or via `supabase
-- db` / `psql` against the project), against the vozit-app production
-- project. Safe to run more than once -- every step only touches rows
-- that are actually wrong, and running it again with nothing to fix is a
-- no-op.

-- ── 1. The real trigger, going forward ──────────────────────────────
CREATE OR REPLACE FUNCTION trg_increment_report_count_fn() RETURNS trigger AS $$
BEGIN
  -- Increments exactly once, the moment a report first becomes 'published'
  -- -- whether that happens immediately on INSERT (the common case, text
  -- moderation clears most reports right away) or later via UPDATE (e.g.
  -- the Mux webhook finalizing status once video moderation runs). Never
  -- decrements on a later removal -- this is a lifetime count of reports
  -- that were ever published, same framing as the "Reports" stat already
  -- shown on profile pages, not a count of currently-live reports.
  IF (TG_OP = 'INSERT' AND NEW.status = 'published')
     OR (TG_OP = 'UPDATE' AND NEW.status = 'published' AND OLD.status IS DISTINCT FROM 'published') THEN
    UPDATE users SET report_count = report_count + 1 WHERE id = NEW.user_id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_increment_report_count ON reports;
CREATE TRIGGER trg_increment_report_count
  AFTER INSERT OR UPDATE OF status ON reports
  FOR EACH ROW EXECUTE FUNCTION trg_increment_report_count_fn();

-- ── 2. One-time backfill for existing users ─────────────────────────
-- The trigger above only covers inserts/updates from this point forward,
-- so every existing user's already-drifted count needs correcting now.
UPDATE users u
SET report_count = sub.actual_count
FROM (
  SELECT user_id, COUNT(*) AS actual_count
  FROM reports
  WHERE status = 'published'
  GROUP BY user_id
) sub
WHERE u.id = sub.user_id AND u.report_count IS DISTINCT FROM sub.actual_count;

-- ── 3. Re-run tier promotion now that counts are correct ────────────
-- Mirrors the exact thresholds in src/lib/revenue.ts's calculateTier() --
-- keep these two in sync if the tier thresholds ever change there.
UPDATE users
SET tier = CASE
  WHEN report_count >= 500 AND credibility_score >= 95 THEN 'platinum'
  WHEN report_count >= 101 AND credibility_score >= 90 THEN 'gold'
  WHEN report_count >= 26  AND credibility_score >= 80 THEN 'silver'
  ELSE 'starter'
END
WHERE tier IS DISTINCT FROM (CASE
  WHEN report_count >= 500 AND credibility_score >= 95 THEN 'platinum'
  WHEN report_count >= 101 AND credibility_score >= 90 THEN 'gold'
  WHEN report_count >= 26  AND credibility_score >= 80 THEN 'silver'
  ELSE 'starter'
END);

-- ── Verify ───────────────────────────────────────────────────────────
-- Run this separately afterward to confirm it worked:
-- SELECT username, tier, report_count, credibility_score FROM users ORDER BY report_count DESC;
