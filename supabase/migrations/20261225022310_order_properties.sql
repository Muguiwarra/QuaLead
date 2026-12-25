-- Order personalization (Shopify line item properties / order attributes) flows into Qualead and back.

-- Raw properties as received: [{ "name": "Prénom de l'enfant", "value": "Rayan" }, …]
alter table public.order_items add column properties jsonb not null default '[]';
alter table public.orders      add column attributes jsonb not null default '[]';

-- Which Shopify property (or order detail: $customer_name, $city, $address, $items) fills an info field,
-- and the property name used when Qualead writes the value back to Shopify.
alter table public.collection_fields
  add column shopify_key text check (char_length(shopify_key) between 1 and 100);

-- Photos can also come as a link (e.g. a Shopify upload), and values can come from Shopify orders.
alter table public.conversation_attributes
  add column image_url text check (char_length(image_url) <= 2000),
  drop constraint conversation_attributes_check,
  add constraint conversation_attributes_has_value check (value is not null or message_id is not null or image_url is not null),
  drop constraint conversation_attributes_source_check,
  add constraint conversation_attributes_source_check check (source in ('ai', 'seller', 'shopify'));

-- A template's media header can be the customer's photo from an info field.
alter table public.template_bindings
  add column header_field_id uuid references public.collection_fields (id) on delete set null;
