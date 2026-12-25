-- WhatsApp templates chosen and configured by each store instead of fixed names/variables.

-- Copy of the seller's templates from Meta (refreshed on demand; Meta stays the source of truth).
create table public.whatsapp_templates (
  id                uuid primary key default gen_random_uuid(),
  seller_id         uuid not null references public.sellers (id) on delete cascade,
  meta_id           text,
  name              text not null,
  language          text not null,
  status            text not null,             -- APPROVED, PENDING, REJECTED, PAUSED, DISABLED…
  category          text,                      -- MARKETING, UTILITY, AUTHENTICATION
  parameter_format  text not null default 'POSITIONAL',  -- POSITIONAL ({{1}}) or NAMED ({{first_name}})
  components        jsonb not null default '[]',
  rejected_reason   text,
  synced_at         timestamptz not null default now(),
  unique (seller_id, name, language)
);

-- Images, videos and PDFs sellers attach to template headers. Public bucket: WhatsApp fetches them by URL.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('template-media', 'template-media', true, 16777216,
        array['image/jpeg', 'image/png', 'video/mp4', 'video/3gpp', 'application/pdf'])
on conflict (id) do nothing;

create table public.template_media (
  id            uuid primary key default gen_random_uuid(),
  seller_id     uuid not null references public.sellers (id) on delete cascade,
  storage_path  text not null unique,       -- {seller_id}/{uuid}.{ext}
  media_type    text not null check (media_type in ('image', 'video', 'document')),
  mime          text not null,
  filename      text not null,
  size          integer not null,
  created_at    timestamptz not null default now()
);
create index template_media_seller_idx on public.template_media (seller_id, created_at desc);

-- Which template each automatic message uses, what fills each variable, and the header media.
-- variables: { "<slot key>": { "source": "customer_name" | … | "static", "value"?: "…" } }
--   slot keys: "header:1", "body:1", "body:first_name", "button:0:1"…
create table public.template_bindings (
  seller_id          uuid not null references public.sellers (id) on delete cascade,
  purpose            text not null check (purpose in ('order_confirmation', 'lead_followup')),
  template_name      text not null,
  template_language  text not null,
  variables          jsonb not null default '{}',
  header_media_id    uuid references public.template_media (id) on delete set null,
  updated_at         timestamptz not null default now(),
  primary key (seller_id, purpose)
);

create trigger template_bindings_updated_at before update on public.template_bindings
  for each row execute function public.set_updated_at();

-- Keep today's behaviour for every store: same template names, same 4 / 3 variables.
insert into public.template_bindings (seller_id, purpose, template_name, template_language, variables)
select id, 'order_confirmation', wa_order_template_name, wa_order_template_language,
       '{"body:1":{"source":"customer_name"},"body:2":{"source":"store_name"},"body:3":{"source":"order_items"},"body:4":{"source":"order_total"}}'::jsonb
from public.sellers
on conflict do nothing;

insert into public.template_bindings (seller_id, purpose, template_name, template_language, variables)
select id, 'lead_followup', wa_lead_template_name, wa_lead_template_language,
       '{"body:1":{"source":"customer_name"},"body:2":{"source":"store_name"},"body:3":{"source":"product_interest"}}'::jsonb
from public.sellers
on conflict do nothing;

-- RLS: sellers read their own rows; writes go through server code (service role).
alter table public.whatsapp_templates enable row level security;
alter table public.template_media     enable row level security;
alter table public.template_bindings  enable row level security;

create policy "whatsapp_templates: read own" on public.whatsapp_templates
  for select to authenticated using (seller_id = (select private.current_seller_id()));
create policy "template_media: read own" on public.template_media
  for select to authenticated using (seller_id = (select private.current_seller_id()));
create policy "template_bindings: read own" on public.template_bindings
  for select to authenticated using (seller_id = (select private.current_seller_id()));
