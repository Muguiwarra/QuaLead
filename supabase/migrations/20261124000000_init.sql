-- ============================================================================
-- ConfirmBot: multi-seller WhatsApp order confirmation + AI lead qualification
-- ============================================================================

-- Random hex token without depending on pgcrypto's schema location.
create or replace function public.random_token()
returns text
language sql
volatile
set search_path = ''
as $$
  select replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '')
$$;

-- ---------------------------------------------------------------------------
-- Types
-- ---------------------------------------------------------------------------
create type public.order_status as enum (
  'pending',                -- saved, confirmation not sent yet
  'awaiting_confirmation',  -- WhatsApp template sent, waiting for the customer
  'confirmed',              -- customer confirmed (AI agent or seller)
  'cancelled',              -- customer cancelled (AI agent or seller)
  'failed'                  -- the confirmation template could not be delivered
);
create type public.order_source as enum ('api', 'whatsapp_agent');

create type public.lead_status as enum (
  'new',              -- received, intro not sent yet
  'contacted',        -- intro template sent, waiting for the prospect
  'in_conversation',  -- prospect is chatting with the AI
  'converted',        -- AI (or seller) created an order
  'lost',             -- not interested / not qualified
  'failed'            -- intro template could not be delivered
);
create type public.lead_source as enum ('api', 'whatsapp_ad', 'whatsapp_inbound');

create type public.message_direction as enum ('inbound', 'outbound');
create type public.message_sender as enum ('customer', 'ai', 'seller', 'system');

-- ---------------------------------------------------------------------------
-- Sellers (one per auth user)
-- ---------------------------------------------------------------------------
create table public.sellers (
  id                          uuid primary key default gen_random_uuid(),
  owner_id                    uuid not null unique references auth.users (id) on delete cascade,
  store_name                  text not null default 'My store',
  store_description           text not null default '',   -- products, delivery, payment, returns… (AI knowledge)
  agent_instructions          text not null default '',   -- tone, language, rules for the AI
  currency                    text not null default 'USD',
  default_country_code        text,                       -- turns 06… into 2126…
  ai_handle_inbound           boolean not null default true, -- AI answers new chats (e.g. click-to-WhatsApp ads)

  -- Seller's own WhatsApp Cloud API account (Meta bills the seller directly)
  wa_phone_number_id          text unique,
  wa_business_account_id      text,
  wa_access_token_enc         text,      -- AES-256-GCM, see src/lib/crypto.ts
  wa_app_secret_enc           text,      -- verifies webhook signatures from the seller's Meta app
  wa_verify_token             text not null default public.random_token(),
  wa_display_phone_number     text,
  wa_verified_name            text,
  wa_connected_at             timestamptz,
  wa_order_template_name      text not null default 'order_confirmation',
  wa_order_template_language  text not null default 'en',
  wa_lead_template_name       text not null default 'lead_followup',
  wa_lead_template_language   text not null default 'en',

  -- Order status notifications to the seller's shop
  status_webhook_url          text,
  status_webhook_secret       text not null default ('whsec_' || public.random_token()),

  -- Shop API key (only the SHA-256 hash is stored)
  api_key_hash                text unique,
  api_key_prefix              text,
  api_key_created_at          timestamptz,

  suspended                   boolean not null default false,  -- set by platform admins
  created_at                  timestamptz not null default now(),
  updated_at                  timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Products
-- ---------------------------------------------------------------------------
create table public.products (
  id           uuid primary key default gen_random_uuid(),
  seller_id    uuid not null references public.sellers (id) on delete cascade,
  name         text not null,
  sku          text,
  price        numeric(12, 2),
  description  text not null default '',
  active       boolean not null default true,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create unique index products_seller_name_key on public.products (seller_id, lower(name));
create unique index products_seller_sku_key on public.products (seller_id, lower(sku)) where sku is not null;

-- ---------------------------------------------------------------------------
-- Conversations: one WhatsApp thread per (seller number, customer)
-- ---------------------------------------------------------------------------
create table public.conversations (
  id                        uuid primary key default gen_random_uuid(),
  seller_id                 uuid not null references public.sellers (id) on delete cascade,
  customer_phone            text not null,  -- digits only, international
  customer_name             text,
  ai_paused                 boolean not null default false,
  needs_attention           boolean not null default false,
  attention_reason          text,
  last_customer_message_at  timestamptz,
  last_message_at           timestamptz,
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now(),
  unique (seller_id, customer_phone)
);

create index conversations_seller_last_idx on public.conversations (seller_id, last_message_at desc nulls last);

-- ---------------------------------------------------------------------------
-- Leads (prospects pushed by the seller or coming from WhatsApp ads)
-- ---------------------------------------------------------------------------
create table public.leads (
  id               uuid primary key default gen_random_uuid(),
  seller_id        uuid not null references public.sellers (id) on delete cascade,
  conversation_id  uuid not null references public.conversations (id) on delete cascade,
  external_id      text,
  customer_name    text,
  customer_phone   text not null,
  product_interest text,             -- what the prospect asked about (free text)
  product_id       uuid references public.products (id) on delete set null,
  source           public.lead_source not null,
  ad_referral      jsonb,            -- click-to-WhatsApp ad info (headline, source_url, ctwa_clid…)
  extra            jsonb,            -- any extra fields the seller sent (campaign, notes…)
  notes            text,             -- qualification notes written by the AI
  status           public.lead_status not null default 'new',
  status_reason    text,
  order_id         uuid,             -- set when converted (fk added below)
  contacted_at     timestamptz,
  converted_at     timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create unique index leads_seller_external_id_key on public.leads (seller_id, external_id) where external_id is not null;
create index leads_seller_created_idx on public.leads (seller_id, created_at desc);
create index leads_conversation_idx on public.leads (conversation_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Orders
-- ---------------------------------------------------------------------------
create table public.orders (
  id                    uuid primary key default gen_random_uuid(),
  seller_id             uuid not null references public.sellers (id) on delete cascade,
  conversation_id       uuid not null references public.conversations (id) on delete restrict,
  lead_id               uuid references public.leads (id) on delete set null,
  source                public.order_source not null default 'api',
  external_id           text,       -- shop's order id; makes POST /api/v1/orders idempotent
  customer_name         text not null,
  customer_address      text not null,
  customer_phone        text not null,
  customer_phone_raw    text not null,
  note                  text,
  currency              text not null,
  total                 numeric(12, 2),
  status                public.order_status not null default 'pending',
  status_reason         text,
  confirmation_sent_at  timestamptz,
  confirmed_at          timestamptz,
  cancelled_at          timestamptz,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);

create unique index orders_seller_external_id_key on public.orders (seller_id, external_id) where external_id is not null;
create index orders_seller_created_idx on public.orders (seller_id, created_at desc);
create index orders_seller_updated_idx on public.orders (seller_id, updated_at);
create index orders_conversation_idx on public.orders (conversation_id, created_at desc);

alter table public.leads
  add constraint leads_order_id_fkey foreign key (order_id) references public.orders (id) on delete set null;

create table public.order_items (
  id            uuid primary key default gen_random_uuid(),
  order_id      uuid not null references public.orders (id) on delete cascade,
  product_id    uuid references public.products (id) on delete set null,
  product_name  text not null,
  quantity      integer not null check (quantity > 0),
  unit_price    numeric(12, 2),
  created_at    timestamptz not null default now()
);

create index order_items_order_idx on public.order_items (order_id);

-- ---------------------------------------------------------------------------
-- WhatsApp messages
-- ---------------------------------------------------------------------------
create table public.messages (
  id               uuid primary key default gen_random_uuid(),
  conversation_id  uuid not null references public.conversations (id) on delete cascade,
  seller_id        uuid not null references public.sellers (id) on delete cascade,
  order_id         uuid references public.orders (id) on delete set null,  -- e.g. the confirmation template
  lead_id          uuid references public.leads (id) on delete set null,   -- e.g. the lead intro template
  direction        public.message_direction not null,
  sender           public.message_sender not null,
  body             text not null,
  wa_message_id    text unique,
  wa_status        text,
  error            text,
  created_at       timestamptz not null default now()
);

create index messages_conversation_created_idx on public.messages (conversation_id, created_at);

-- ---------------------------------------------------------------------------
-- Outgoing webhooks to sellers' shops (delivery log)
-- ---------------------------------------------------------------------------
create table public.webhook_deliveries (
  id             uuid primary key default gen_random_uuid(),
  seller_id      uuid not null references public.sellers (id) on delete cascade,
  order_id       uuid references public.orders (id) on delete set null,
  event          text not null,
  url            text not null,
  payload        jsonb not null,
  attempts       integer not null default 0,
  status_code    integer,
  response_body  text,
  error          text,
  delivered_at   timestamptz,
  created_at     timestamptz not null default now()
);

create index webhook_deliveries_seller_idx on public.webhook_deliveries (seller_id, created_at desc);

-- ---------------------------------------------------------------------------
-- updated_at triggers
-- ---------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger sellers_updated_at before update on public.sellers
  for each row execute function public.set_updated_at();
create trigger products_updated_at before update on public.products
  for each row execute function public.set_updated_at();
create trigger conversations_updated_at before update on public.conversations
  for each row execute function public.set_updated_at();
create trigger leads_updated_at before update on public.leads
  for each row execute function public.set_updated_at();
create trigger orders_updated_at before update on public.orders
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- New auth user → seller row
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.sellers (owner_id, store_name)
  values (
    new.id,
    coalesce(nullif(trim(new.raw_user_meta_data ->> 'store_name'), ''), 'My store')
  );
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Row Level Security
-- Server code (API, webhooks, AI agent, dashboard actions) writes with the service role
-- after checking ownership. Logged-in sellers can READ their own data and manage products.
-- ---------------------------------------------------------------------------
create or replace function public.current_seller_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select id from public.sellers where owner_id = auth.uid()
$$;

alter table public.sellers            enable row level security;
alter table public.products           enable row level security;
alter table public.conversations      enable row level security;
alter table public.leads              enable row level security;
alter table public.orders             enable row level security;
alter table public.order_items        enable row level security;
alter table public.messages           enable row level security;
alter table public.webhook_deliveries enable row level security;

-- Sellers can't write their own row directly (protects suspended, api_key_hash, credentials…).
revoke insert, update, delete on public.sellers from anon, authenticated;

create policy "sellers: read own" on public.sellers
  for select to authenticated using (owner_id = (select auth.uid()));

create policy "products: read own" on public.products
  for select to authenticated using (seller_id = (select public.current_seller_id()));
create policy "products: insert own" on public.products
  for insert to authenticated with check (seller_id = (select public.current_seller_id()));
create policy "products: update own" on public.products
  for update to authenticated
  using (seller_id = (select public.current_seller_id()))
  with check (seller_id = (select public.current_seller_id()));
create policy "products: delete own" on public.products
  for delete to authenticated using (seller_id = (select public.current_seller_id()));

create policy "conversations: read own" on public.conversations
  for select to authenticated using (seller_id = (select public.current_seller_id()));
create policy "leads: read own" on public.leads
  for select to authenticated using (seller_id = (select public.current_seller_id()));
create policy "orders: read own" on public.orders
  for select to authenticated using (seller_id = (select public.current_seller_id()));
create policy "order_items: read own" on public.order_items
  for select to authenticated using (
    exists (
      select 1 from public.orders o
      where o.id = order_id and o.seller_id = (select public.current_seller_id())
    )
  );
create policy "messages: read own" on public.messages
  for select to authenticated using (seller_id = (select public.current_seller_id()));
create policy "webhook_deliveries: read own" on public.webhook_deliveries
  for select to authenticated using (seller_id = (select public.current_seller_id()));

-- ---------------------------------------------------------------------------
-- Platform admin: per-seller stats (service role only)
-- ---------------------------------------------------------------------------
create or replace function public.admin_seller_stats(since timestamptz)
returns table (
  seller_id          uuid,
  orders_total       bigint,
  orders_confirmed   bigint,
  orders_cancelled   bigint,
  orders_awaiting    bigint,
  orders_failed      bigint,
  revenue_confirmed  numeric,
  leads_total        bigint,
  leads_converted    bigint,
  last_order_at      timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    s.id,
    count(o.id),
    count(o.id) filter (where o.status = 'confirmed'),
    count(o.id) filter (where o.status = 'cancelled'),
    count(o.id) filter (where o.status in ('pending', 'awaiting_confirmation')),
    count(o.id) filter (where o.status = 'failed'),
    coalesce(sum(o.total) filter (where o.status = 'confirmed'), 0),
    (select count(*) from public.leads l where l.seller_id = s.id and l.created_at >= since),
    (select count(*) from public.leads l where l.seller_id = s.id and l.created_at >= since and l.status = 'converted'),
    (select max(o2.created_at) from public.orders o2 where o2.seller_id = s.id)
  from public.sellers s
  left join public.orders o on o.seller_id = s.id and o.created_at >= since
  group by s.id
$$;

revoke execute on function public.admin_seller_stats(timestamptz) from public, anon, authenticated;
grant execute on function public.admin_seller_stats(timestamptz) to service_role;
