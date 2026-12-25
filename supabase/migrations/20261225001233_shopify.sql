-- Shopify: each seller can connect one store (OAuth, expiring offline token + refresh token).
-- Shopify orders are imported for WhatsApp confirmation; orders the AI takes on WhatsApp are created on Shopify;
-- confirmation statuses are mirrored as Shopify order tags.

alter type public.order_source add value if not exists 'shopify';

create table public.shopify_connections (
  seller_id                 uuid primary key references public.sellers (id) on delete cascade,
  shop_domain               text not null unique check (shop_domain ~ '^[a-z0-9][a-z0-9-]*\.myshopify\.com$'),
  shop_name                 text,
  shop_currency             text,
  access_token_enc          text not null,     -- AES-256-GCM, see src/lib/crypto.ts
  access_token_expires_at   timestamptz,
  refresh_token_enc         text,
  refresh_token_expires_at  timestamptz,
  scopes                    text,
  import_orders             boolean not null default true,  -- Shopify orders → WhatsApp confirmation
  export_orders             boolean not null default true,  -- AI WhatsApp orders → Shopify
  last_error                text,
  last_error_at             timestamptz,
  connected_at              timestamptz not null default now(),
  updated_at                timestamptz not null default now()
);

create trigger shopify_connections_updated_at before update on public.shopify_connections
  for each row execute function public.set_updated_at();

-- Tokens: server code only (service role). No policies = no access for anon/authenticated.
alter table public.shopify_connections enable row level security;

alter table public.orders
  add column shopify_order_id    text,   -- numeric Shopify id
  add column shopify_order_name  text,   -- "#1001"
  add column shopify_sync_error  text,
  add column shopify_synced_at   timestamptz;

create unique index orders_seller_shopify_id_key on public.orders (seller_id, shopify_order_id)
  where shopify_order_id is not null;
