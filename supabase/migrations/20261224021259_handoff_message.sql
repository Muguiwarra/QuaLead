-- Handoff: once every required field is collected, or the customer asks for a human,
-- the AI stops and sends the store's fixed handoff message instead of a generated reply.

alter table public.sellers
  add column handoff_message text not null
    default 'شكرا بزاف 🙏 واحد من الفريق ديالنا غادي يتواصل معاك قريب باش يكمل معاك.'
    check (char_length(handoff_message) between 1 and 1000);

-- When the handoff message was sent for the current "hot" state (reset if it stops being hot),
-- so a seller who resumes the AI isn't handed off again.
alter table public.conversations add column hot_handoff_at timestamptz;

-- Phone fields are filled with the customer's WhatsApp number unless a value is saved.
alter table public.collection_fields drop constraint collection_fields_type_check;
alter table public.collection_fields
  add constraint collection_fields_type_check check (type in ('text', 'number', 'date', 'choice', 'image', 'phone'));

create or replace function private.refresh_info_progress(p_seller uuid, p_conversation uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  with req as (
    select id, type from public.collection_fields
    where seller_id = p_seller and active and required
  ),
  totals as (
    select
      c.id,
      c.is_hot as was_hot,
      (select count(*) from req)::integer as total,
      (select count(*) from req
        where req.type = 'phone'
           or exists (select 1 from public.conversation_attributes a where a.conversation_id = c.id and a.field_id = req.id)
      )::integer as got
    from public.conversations c
    where c.seller_id = p_seller and (p_conversation is null or c.id = p_conversation)
  ),
  changed as (
    update public.conversations c
    set info_required  = t.total,
        info_collected = t.got,
        is_hot         = t.total > 0 and t.got >= t.total,
        hot_at         = case when t.total > 0 and t.got >= t.total then coalesce(c.hot_at, now()) end,
        hot_handoff_at = case when t.total > 0 and t.got >= t.total then c.hot_handoff_at end
    from totals t
    where c.id = t.id
      and (c.info_required <> t.total or c.info_collected <> t.got
           or c.is_hot <> (t.total > 0 and t.got >= t.total))
    returning c.id, c.seller_id, c.is_hot, t.was_hot
  )
  insert into public.messages (conversation_id, seller_id, direction, sender, body)
  select id, seller_id, 'outbound', 'system', '🔥 All required information collected: this conversation is now hot.'
  from changed
  where p_conversation is not null and is_hot and not was_hot;
end;
$$;

revoke execute on function private.refresh_info_progress(uuid, uuid) from public, anon, authenticated;

-- New conversations start with the store's current totals (phone fields count as collected).
create or replace function private.on_conversation_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  select count(*)::integer, (count(*) filter (where type = 'phone'))::integer
    into new.info_required, new.info_collected
  from public.collection_fields
  where seller_id = new.seller_id and active and required;
  new.is_hot := new.info_required > 0 and new.info_collected >= new.info_required;
  new.hot_at := case when new.is_hot then now() end;
  return new;
end;
$$;

revoke execute on function private.on_conversation_insert() from public, anon, authenticated;

create trigger conversations_info_progress
  before insert on public.conversations
  for each row execute function private.on_conversation_insert();

-- Bring existing conversations up to date.
select private.refresh_info_progress(id, null) from public.sellers;
