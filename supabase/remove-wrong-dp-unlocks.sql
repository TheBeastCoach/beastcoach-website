-- DESTRUCTIVE. Deletes the wrong Discipline Path unlocks listed by supabase/check-wrong-dp-unlocks.sql.
-- Do NOT run this until you have reviewed that list. Run the check first, then this, in the Supabase SQL editor.
-- It deletes only the rows the check matches (the same two rules, the same conditions). Nothing else.
begin;

with coaching_session_match as (
  select p.id as purchase_id
  from public.purchases p
  join public.coaching_customers cu on cu.stripe_session_id = p.stripe_session_id
  where p.product = 'discipline-path' and cu.tier in ('basic', 'essential')
),
coaching_time_match as (
  select p.id as purchase_id
  from public.purchases p
  join public.coaching_customers cu
    on lower(cu.email) = lower(p.email)
   and cu.tier in ('basic', 'essential')
   and abs(extract(epoch from (p.created_at - cu.purchased_at))) <= 600
  where p.product = 'discipline-path' and p.stripe_session_id is null
),
to_delete as (
  select purchase_id from coaching_session_match
  union
  select purchase_id from coaching_time_match
)
delete from public.purchases
where id in (select purchase_id from to_delete)
returning id, email, amount_cents, created_at, stripe_session_id;

-- The transaction is still open. Check the rows returned above against your review:
--   if they are the rows you expect, run:  commit;
--   if not, run:                           rollback;
-- Nothing is deleted for good until you run commit.
