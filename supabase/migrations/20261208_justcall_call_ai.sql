-- JustCall AI data per call (transcript + summary), fetched by
-- sync-justcall?only=ai from GET /v2.1/calls_ai/{id}. One row per call id.
CREATE TABLE IF NOT EXISTS public.justcall_call_ai (
  call_id            text PRIMARY KEY REFERENCES public.justcall_calls(id) ON DELETE CASCADE,
  status             text NOT NULL,            -- ready | empty | error
  transcript         jsonb,                    -- [{speaker_name, speaker_id, sentence, timestamp:{starttime,endtime}}]
  summary            text,
  customer_sentiment text,
  attempts           int NOT NULL DEFAULT 0,
  last_error         text,
  fetched_at         timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.justcall_call_ai ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS authenticated_read ON public.justcall_call_ai;
CREATE POLICY authenticated_read ON public.justcall_call_ai FOR SELECT TO authenticated USING (true);

-- Calls that still need AI data: answered/voicemail inbound calls (and their
-- callbacks) from the last 45 days with a recording, not yet ready, retried
-- with backoff while JustCall is still generating.
CREATE OR REPLACE VIEW public.justcall_call_ai_todo WITH (security_invoker = true) AS
SELECT c.id, c.call_at
FROM public.justcall_calls c
LEFT JOIN public.justcall_call_ai a ON a.call_id = c.id
WHERE c.call_at > now() - interval '45 days'
  AND c.call_at < now() - interval '3 minutes'
  AND c.call_type IN ('answered', 'voicemail')
  AND c.recording IS NOT NULL
  AND (a.call_id IS NULL
       OR (a.status <> 'ready' AND a.attempts < 6
           AND a.fetched_at < now() - (interval '20 minutes' * power(2, a.attempts))));

SELECT cron.unschedule('justcall-ai-5min') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'justcall-ai-5min');
SELECT cron.schedule('justcall-ai-5min', '3-59/5 * * * *', $$
  SELECT net.http_post(
    url := (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'project_url') || '/functions/v1/sync-justcall?only=ai',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'anon_key')),
    body := '{}'::jsonb, timeout_milliseconds := 150000) $$);

-- Near-live call data for Lead Lifecycle's open-items timers: a light sync of
-- the last day every 2 minutes (the 15-minute job still covers the full week).
SELECT cron.unschedule('sync-justcall-recent-2min') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'sync-justcall-recent-2min');
SELECT cron.schedule('sync-justcall-recent-2min', '*/2 * * * *', $$
  SELECT net.http_post(
    url := (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'project_url') || '/functions/v1/sync-justcall?days=1',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'anon_key')),
    body := '{}'::jsonb, timeout_milliseconds := 60000) $$);
