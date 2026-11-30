-- READ-ONLY. Lists Discipline Path unlocks that came from a Basic or Essential coaching checkout, because the
-- Discipline Path webhook used to record every checkout as a Discipline Path purchase. Deletes nothing.
--
-- Match 1: the purchase carries the Stripe session id of a coaching checkout (coaching_customers.stripe_session_id).
--   A real Discipline Path checkout has its own session id, which never appears in coaching_customers.
-- Match 2 (only where the purchase has no session id): same email as a Basic or Essential coaching customer,
--   bought within 10 minutes of that coaching purchase.
--
-- Assumes purchases has columns id, email, amount_cents, product, stripe_session_id and created_at. Check the
-- column names in the Supabase table editor if the query reports one missing.
--
-- Review every row before running supabase/remove-wrong-dp-unlocks.sql.
with coaching_session_match as (
  select p.id as purchase_id, p.email, p.amount_cents, p.created_at as created, p.stripe_session_id,
         cu.tier as coaching_plan, cu.purchased_at as coaching_purchased_at, 'session id' as matched_on
  from public.purchases p
  join public.coaching_customers cu on cu.stripe_session_id = p.stripe_session_id
  where p.product = 'discipline-path' and cu.tier in ('basic', 'essential')
),
coaching_time_match as (
  select p.id as purchase_id, p.email, p.amount_cents, p.created_at as created, p.stripe_session_id,
         cu.tier as coaching_plan, cu.purchased_at as coaching_purchased_at, 'email and time' as matched_on
  from public.purchases p
  join public.coaching_customers cu
    on lower(cu.email) = lower(p.email)
   and cu.tier in ('basic', 'essential')
   and abs(extract(epoch from (p.created_at - cu.purchased_at))) <= 600
  where p.product = 'discipline-path' and p.stripe_session_id is null
)
select * from coaching_session_match
union all
select * from coaching_time_match
order by created desc;
