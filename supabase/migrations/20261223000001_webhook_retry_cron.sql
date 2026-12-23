-- Every 5 minutes, ask the app to retry failed status webhooks.
-- The app URL and shared secret live in Supabase Vault (set once after deploying):
--   select vault.create_secret('https://your-domain.com', 'qualead_app_url');
--   select vault.create_secret('<same value as CRON_SECRET>', 'qualead_cron_secret');
-- Until both secrets exist, the job does nothing.

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

create or replace function private.trigger_webhook_retries()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  app_url text;
  cron_secret text;
begin
  select decrypted_secret into app_url from vault.decrypted_secrets where name = 'qualead_app_url';
  select decrypted_secret into cron_secret from vault.decrypted_secrets where name = 'qualead_cron_secret';
  if app_url is null or cron_secret is null then
    return;
  end if;
  perform net.http_post(
    url := rtrim(app_url, '/') || '/api/cron/retry-webhooks',
    headers := jsonb_build_object('Authorization', 'Bearer ' || cron_secret, 'Content-Type', 'application/json'),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  );
end;
$$;

revoke execute on function private.trigger_webhook_retries() from public, anon, authenticated;

select cron.schedule('qualead-retry-webhooks', '*/5 * * * *', 'select private.trigger_webhook_retries()');
