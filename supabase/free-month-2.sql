-- Beast Coach: log your weight on any day, and plan builds limited to 3 in any 30 days.
-- Run after free-month.sql. Safe to run more than once, and safe for the live site.

-- 1. Weight: one entry a day, on any day that can be logged (it was one a week, on the weigh-in day only).
alter table public.coaching_weigh_ins drop constraint if exists coaching_weigh_ins_client_id_week_start_key;
create unique index if not exists coaching_weigh_ins_one_a_day on public.coaching_weigh_ins (client_id, weigh_date);

drop policy if exists "weighins: client adds own on weigh day" on public.coaching_weigh_ins;
drop policy if exists "weighins: client adds own in window" on public.coaching_weigh_ins;
create policy "weighins: client adds own in window" on public.coaching_weigh_ins for insert to authenticated
  with check (client_id = public.my_client_id() and public.can_log_on(client_id, weigh_date));
drop policy if exists "weighins: client changes own on weigh day" on public.coaching_weigh_ins;
drop policy if exists "weighins: client changes own in window" on public.coaching_weigh_ins;
create policy "weighins: client changes own in window" on public.coaching_weigh_ins for update to authenticated
  using (client_id = public.my_client_id() and public.can_log_on(client_id, weigh_date))
  with check (client_id = public.my_client_id() and public.can_log_on(client_id, weigh_date));
drop policy if exists "weighins: client deletes own on weigh day" on public.coaching_weigh_ins;
drop policy if exists "weighins: client deletes own in window" on public.coaching_weigh_ins;
create policy "weighins: client deletes own in window" on public.coaching_weigh_ins for delete to authenticated
  using (client_id = public.my_client_id() and public.can_log_on(client_id, weigh_date));

-- 2. Plan builds: the window goes from 28 days to 30. Nothing else in the function changes.
do $$
begin
  execute replace(pg_get_functiondef('public.coach_ai_gate(bigint, text)'::regprocedure), '28 days', '30 days');
end $$;

-- 3. How many builds the signed-in person has left, so the page can show it. Counts as coach_ai_gate does.
create or replace function public.my_plan_builds()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_object_agg(k.kind, jsonb_build_object('left', greatest(0, 3 - c.n), 'next_at', case when c.n >= 3 then c.oldest + interval '30 days' end))
    from (values ('mealplan'), ('training')) k(kind)
    cross join lateral (
      select count(*)::integer as n, min(x.created_at) as oldest from (
        select a.created_at from public.coach_ai_calls a
         where a.client_id = public.my_client_id() and a.kind = k.kind and a.created_at > now() - interval '30 days'
           and (a.micro_usd > 0 or a.created_at > now() - interval '2 minutes')
         order by a.created_at desc limit 3) x) c;
$$;
revoke all on function public.my_plan_builds() from public, anon;
grant execute on function public.my_plan_builds() to authenticated;

select 'Done: weight on any day, and 3 plan builds every 30 days' as result;
