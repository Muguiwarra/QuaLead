-- Product photos: stored in a public Storage bucket (WhatsApp fetches images by URL).
-- Uploads/deletes go through server code with the service role; sellers can only read their own rows.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('product-images', 'product-images', true, 5242880, array['image/jpeg', 'image/png'])
on conflict (id) do nothing;

create table public.product_images (
  id            uuid primary key default gen_random_uuid(),
  product_id    uuid not null references public.products (id) on delete cascade,
  seller_id     uuid not null references public.sellers (id) on delete cascade,
  storage_path  text not null unique,   -- {seller_id}/{product_id}/{uuid}.jpg inside the bucket
  position      integer not null default 0,  -- lowest = main photo
  created_at    timestamptz not null default now()
);

create index product_images_product_idx on public.product_images (product_id, position);
create index product_images_seller_idx on public.product_images (seller_id);

alter table public.product_images enable row level security;

create policy "product_images: read own" on public.product_images
  for select to authenticated using (seller_id = (select private.current_seller_id()));

-- Photos the AI sends in WhatsApp show up in the dashboard conversation.
alter table public.messages add column media_url text;
