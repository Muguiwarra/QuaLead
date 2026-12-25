-- Once everything is collected but an order still awaits confirmation, the AI asks the customer to confirm
-- up to `confirmation_attempts` times before handing the conversation to the team.
alter table public.sellers
  add column confirmation_attempts integer not null default 3 check (confirmation_attempts between 1 and 5);

-- How many times the AI asked in this conversation (reset when a new order arrives).
alter table public.conversations
  add column confirmation_asks integer not null default 0;
