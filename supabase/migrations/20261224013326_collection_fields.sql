-- Information the AI collects from customers, configured per store.
-- A conversation is "hot" once every active required field has a value.

create table public.collection_fields (
  id           uuid primary key default gen_random_uuid(),
  seller_id    uuid not null references public.sellers (id) on delete cascade,
  label        text not null check (char_length(label) between 1 and 100),
  description  text not null default '' check (char_length(description) <= 1000),  -- guidance for the AI
  type         text not null default 'text' check (type in ('text', 'number', 'date', 'choice', 'image')),
  options      text[] not null default '{}',   -- allowed answers when type = 'choice'
  required     boolean not null default true,  -- counts toward the hot ratio
  active       boolean not null default true,  -- inactive fields are neither asked nor counted
  position     integer not null default 0,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  check (type <> 'choice' or cardinality(options) > 0)
);

create unique index collection_fields_seller_label_key on public.collection_fields (seller_id, lower(label));
create index collection_fields_seller_position_idx on public.collection_fields (seller_id, position);

create trigger collection_fields_updated_at before update on public.collection_fields
  for each row execute function public.set_updated_at();

-- One value per (conversation, field). Images point to the customer's photo message
-- (already stored in the private conversation-media bucket); `value` then holds a short description.
create table public.conversation_attributes (
  id               uuid primary key default gen_random_uuid(),
  conversation_id  uuid not null references public.conversations (id) on delete cascade,
  seller_id        uuid not null references public.sellers (id) on delete cascade,
  field_id         uuid not null references public.collection_fields (id) on delete cascade,
  value            text check (char_length(value) <= 2000),
  message_id       uuid references public.messages (id) on delete cascade,
  source           text not null default 'ai' check (source in ('ai', 'seller')),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (conversation_id, field_id),
  check (value is not null or message_id is not null)
);

create index conversation_attributes_field_idx on public.conversation_attributes (field_id);
create index conversation_attributes_seller_idx on public.conversation_attributes (seller_id);

create trigger conversation_attributes_updated_at before update on public.conversation_attributes
  for each row execute function public.set_updated_at();

-- Denormalized progress, so the inbox can show the ratio and filter hot conversations.
alter table public.conversations
  add column info_collected integer not null default 0,
  add column info_required  integer not null default 0,
  add column is_hot         boolean not null default false,
  add column hot_at         timestamptz;

create index conversations_seller_hot_idx on public.conversations (seller_id, hot_at desc) where is_hot;

-- ---------------------------------------------------------------------------
-- Progress recomputation
-- ---------------------------------------------------------------------------
create or replace function private.refresh_info_progress(p_seller uuid, p_conversation uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  with req as (
    select id from public.collection_fields
    where seller_id = p_seller and active and required
  ),
  totals as (
    select
      c.id,
      c.is_hot as was_hot,
      (select count(*) from req)::integer as total,
      (select count(*) from public.conversation_attributes a join req on req.id = a.field_id
        where a.conversation_id = c.id)::integer as got
    from public.conversations c
    where c.seller_id = p_seller and (p_conversation is null or c.id = p_conversation)
  ),
  changed as (
    update public.conversations c
    set info_required  = t.total,
        info_collected = t.got,
        is_hot         = t.total > 0 and t.got >= t.total,
        hot_at         = case when t.total > 0 and t.got >= t.total then coalesce(c.hot_at, now()) end
    from totals t
    where c.id = t.id
      and (c.info_required <> t.total or c.info_collected <> t.got
           or c.is_hot <> (t.total > 0 and t.got >= t.total))
    returning c.id, c.seller_id, c.is_hot, t.was_hot
  )
  -- Note in the thread when one conversation turns hot (not for bulk recomputes after field edits).
  insert into public.messages (conversation_id, seller_id, direction, sender, body)
  select id, seller_id, 'outbound', 'system', '🔥 All required information collected: this conversation is now hot.'
  from changed
  where p_conversation is not null and is_hot and not was_hot;
end;
$$;

create or replace function private.on_attribute_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    -- Cascade from a deleted field: on_field_change recomputes the whole store.
    if not exists (select 1 from public.collection_fields where id = old.field_id) then
      return null;
    end if;
    perform private.refresh_info_progress(old.seller_id, old.conversation_id);
  else
    perform private.refresh_info_progress(new.seller_id, new.conversation_id);
    if tg_op = 'UPDATE' and old.conversation_id <> new.conversation_id then
      perform private.refresh_info_progress(old.seller_id, old.conversation_id);
    end if;
  end if;
  return null;
end;
$$;

create or replace function private.on_field_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.refresh_info_progress(case when tg_op = 'DELETE' then old.seller_id else new.seller_id end, null);
  return null;
end;
$$;

revoke execute on function private.refresh_info_progress(uuid, uuid) from public, anon, authenticated;
revoke execute on function private.on_attribute_change() from public, anon, authenticated;
revoke execute on function private.on_field_change() from public, anon, authenticated;

create trigger conversation_attributes_progress
  after insert or delete or update of field_id, conversation_id on public.conversation_attributes
  for each row execute function private.on_attribute_change();

create trigger collection_fields_progress_insert_delete
  after insert or delete on public.collection_fields
  for each row execute function private.on_field_change();

create trigger collection_fields_progress_update
  after update of active, required on public.collection_fields
  for each row
  when (old.active is distinct from new.active or old.required is distinct from new.required)
  execute function private.on_field_change();

-- ---------------------------------------------------------------------------
-- RLS: sellers manage their own fields; values are written by server code (service role).
-- ---------------------------------------------------------------------------
alter table public.collection_fields       enable row level security;
alter table public.conversation_attributes enable row level security;

create policy "collection_fields: read own" on public.collection_fields
  for select to authenticated using (seller_id = (select private.current_seller_id()));
create policy "collection_fields: insert own" on public.collection_fields
  for insert to authenticated with check (seller_id = (select private.current_seller_id()));
create policy "collection_fields: update own" on public.collection_fields
  for update to authenticated
  using (seller_id = (select private.current_seller_id()))
  with check (seller_id = (select private.current_seller_id()));
create policy "collection_fields: delete own" on public.collection_fields
  for delete to authenticated using (seller_id = (select private.current_seller_id()));

create policy "conversation_attributes: read own" on public.conversation_attributes
  for select to authenticated using (seller_id = (select private.current_seller_id()));
