-- Security advisor fixes: keep SECURITY DEFINER helpers out of the public REST API.

-- 1) RLS helper moves to a schema that PostgREST does not expose.
create schema if not exists private;
grant usage on schema private to authenticated;

create or replace function private.current_seller_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select id from public.sellers where owner_id = auth.uid()
$$;

revoke execute on function private.current_seller_id() from public, anon;
grant execute on function private.current_seller_id() to authenticated;

-- Recreate the policies that used public.current_seller_id()
drop policy "products: read own" on public.products;
drop policy "products: insert own" on public.products;
drop policy "products: update own" on public.products;
drop policy "products: delete own" on public.products;
drop policy "conversations: read own" on public.conversations;
drop policy "leads: read own" on public.leads;
drop policy "orders: read own" on public.orders;
drop policy "order_items: read own" on public.order_items;
drop policy "messages: read own" on public.messages;
drop policy "webhook_deliveries: read own" on public.webhook_deliveries;

create policy "products: read own" on public.products
  for select to authenticated using (seller_id = (select private.current_seller_id()));
create policy "products: insert own" on public.products
  for insert to authenticated with check (seller_id = (select private.current_seller_id()));
create policy "products: update own" on public.products
  for update to authenticated
  using (seller_id = (select private.current_seller_id()))
  with check (seller_id = (select private.current_seller_id()));
create policy "products: delete own" on public.products
  for delete to authenticated using (seller_id = (select private.current_seller_id()));

create policy "conversations: read own" on public.conversations
  for select to authenticated using (seller_id = (select private.current_seller_id()));
create policy "leads: read own" on public.leads
  for select to authenticated using (seller_id = (select private.current_seller_id()));
create policy "orders: read own" on public.orders
  for select to authenticated using (seller_id = (select private.current_seller_id()));
create policy "order_items: read own" on public.order_items
  for select to authenticated using (
    exists (
      select 1 from public.orders o
      where o.id = order_id and o.seller_id = (select private.current_seller_id())
    )
  );
create policy "messages: read own" on public.messages
  for select to authenticated using (seller_id = (select private.current_seller_id()));
create policy "webhook_deliveries: read own" on public.webhook_deliveries
  for select to authenticated using (seller_id = (select private.current_seller_id()));

drop function public.current_seller_id();

-- 2) The signup trigger function must not be callable as an RPC.
revoke execute on function public.handle_new_user() from public, anon, authenticated;
