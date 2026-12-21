-- Re-schedule the two existing Ground Truth Dividend pipeline jobs onto
-- Jerry's new explicit times (2am/3am UTC, replacing the old 6:00/6:15
-- placeholder spacing from when they were first set up), and add the 3
-- new jobs this prompt asks for: automated payout processing, failed
-- payout retry, and a weekly health check.
--
-- cron.schedule(...) upserts by job name, so calling it again on an
-- existing name just updates its schedule in place.
--
-- NOTE: this file documents the migration that was already applied
-- directly to the live project (via the Supabase migration tool, not
-- the local CLI -- this repo has no local migrations directory/history
-- yet). Running it again against the same project is a safe no-op.

select cron.schedule(
  'package-data-products-daily',
  '0 2 * * *',
  $$
  select net.http_post(
    url := 'https://mfanqkbhegxppyitxtye.supabase.co/functions/v1/package-data-products',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body := '{}'::jsonb
  );
  $$
);

select cron.schedule(
  'list-data-products-daily',
  '0 3 * * *',
  $$
  select net.http_post(
    url := 'https://mfanqkbhegxppyitxtye.supabase.co/functions/v1/list-data-products',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body := '{}'::jsonb
  );
  $$
);

select cron.schedule(
  'process-dividend-payouts-daily',
  '0 6 * * *',
  $$
  select net.http_post(
    url := 'https://mfanqkbhegxppyitxtye.supabase.co/functions/v1/process-dividend-payouts',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body := '{}'::jsonb
  );
  $$
);

select cron.schedule(
  'retry-failed-payouts-daily',
  '0 7 * * *',
  $$
  select net.http_post(
    url := 'https://mfanqkbhegxppyitxtye.supabase.co/functions/v1/retry-failed-payouts',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body := '{}'::jsonb
  );
  $$
);

select cron.schedule(
  'pipeline-health-check-weekly',
  '0 4 * * 0',
  $$
  select net.http_post(
    url := 'https://mfanqkbhegxppyitxtye.supabase.co/functions/v1/pipeline-health-check',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body := '{}'::jsonb
  );
  $$
);
