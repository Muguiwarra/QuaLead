-- Every attachment customers send (voice notes, audio, photos, videos, documents, stickers)
-- + AI voice notes, stored privately (personal data).
-- Only server code (service role) reads/writes this bucket; the dashboard streams files
-- through an authenticated route after checking the message belongs to the seller.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
-- 50 MB per file (WhatsApp documents can be up to 100 MB; larger ones are kept as a note only).
-- Any type is allowed: only server code writes here, and files are served as downloads unless safe to display.
values ('conversation-media', 'conversation-media', false, 52428800, null)
on conflict (id) do nothing;

alter table public.messages
  add column media_type text check (media_type in ('audio', 'image', 'video', 'document', 'sticker')),
  add column media_path text,        -- path in the conversation-media bucket
  add column media_mime text,
  add column media_filename text,    -- original name of documents
  add column media_size integer,     -- bytes
  add column transcript text;        -- transcript / description / document summary (for history & dashboard)

-- AI voice replies (text-to-speech)
alter table public.sellers
  add column ai_voice_replies text not null default 'auto' check (ai_voice_replies in ('off', 'auto')),
  add column ai_voice_name text not null default 'Sulafat';

-- Scheduled retries of failed status webhooks
alter table public.webhook_deliveries
  add column next_retry_at timestamptz;

create index webhook_deliveries_retry_idx on public.webhook_deliveries (next_retry_at)
  where delivered_at is null and next_retry_at is not null;
