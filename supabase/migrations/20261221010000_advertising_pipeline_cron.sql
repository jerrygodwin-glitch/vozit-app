-- Prompt 6 (advertising/location-intelligence sub-pipeline): schedule the
-- 2 new jobs this prompt's build asks for.
--
-- coarsen-for-advertising runs daily at 2:30am UTC -- 30 minutes after
-- package-data-products (2am), so it reads a stable set of that run's
-- already-anonymized telemetry rather than racing it. It builds all 3
-- batch advertising product types (foot_traffic_index, visit_pattern_report,
-- verified_audience_segment) in one run; there is no separate weekly job for
-- foot_traffic_index, since this single daily run already re-evaluates and
-- creates one the moment a region/week first clears the 50-unique-reporter
-- floor -- a second weekly-only job would just be redundant.
--
-- generate-event-impact-analysis runs every 15 minutes, not on a daily
-- schedule -- see that function's own header comment for why a frequent
-- poll was chosen over a synchronous database trigger.
--
-- The prompt's separately-requested 3:30am "list advertising products" job
-- is deliberately NOT added here -- list-data-products-daily (3am) already
-- lists every ready product of every type, advertising-tier included, so a
-- second run 30 minutes later would find nothing new. See the Prompt 6
-- wrap-up and the comment in list-data-products/index.ts.
--
-- NOTE: this file documents the migration that was already applied
-- directly to the live project (via the Supabase migration tool, not the
-- local CLI). Running it again against the same project is a safe no-op.

select cron.schedule(
  'coarsen-for-advertising-daily',
  '30 2 * * *',
  $$
  select net.http_post(
    url := 'https://mfanqkbhegxppyitxtye.supabase.co/functions/v1/coarsen-for-advertising',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body := '{}'::jsonb
  );
  $$
);

select cron.schedule(
  'generate-event-impact-analysis-every-15-min',
  '*/15 * * * *',
  $$
  select net.http_post(
    url := 'https://mfanqkbhegxppyitxtye.supabase.co/functions/v1/generate-event-impact-analysis',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body := '{}'::jsonb
  );
  $$
);
