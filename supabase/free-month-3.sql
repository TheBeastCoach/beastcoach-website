-- Beast Coach: buy the next 12 weeks at half price during the free month, not only after it.
-- Run after free-month.sql and free-month-2.sql. Safe to run more than once, and safe for the live site.

-- 1. The offer: on a free month that is running, or that ran to its end. Still once per person.
create or replace function public.free_offer_for(p_user_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare r record;
begin
  perform public.coaching_finish_due();
  select c.is_free, c.status into r from public.coaching_clients c where c.user_id = p_user_id order by c.created_at desc limit 1;
  return found and r.is_free and r.status in ('active', 'finished');
end;
$$;

-- 2. Carrying on. Bought part way through: the free days left are added on top, and everything logged comes along,
--    so the person sees no change except the new end date. Also works if the place was cancelled while they were paying.
create or replace function public.coaching_continue_basic(p_session_id text, p_one_off boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  n public.coaching_clients%rowtype;
  f public.coaching_clients%rowtype;
  v_today date;
  v_extra integer;
begin
  select * into n from public.coaching_clients c where c.stripe_session_id = p_session_id and c.tier = 'basic' for update;
  if not found then return jsonb_build_object('continued', false); end if;
  if p_one_off and not n.auto_end then update public.coaching_clients set auto_end = true where id = n.id; end if;
  if n.status <> 'awaiting_onboarding' then return jsonb_build_object('continued', n.status = 'active'); end if;
  select * into f from public.coaching_clients c
   where lower(c.email) = lower(n.email) and c.is_free and c.status in ('finished', 'cancelled') and c.id <> n.id and c.targets is not null
     and c.onboarding ->> 'version' = '2'
   order by c.created_at desc limit 1;
  if not found then return jsonb_build_object('continued', false); end if;
  v_today := public.client_today(f.id);
  v_extra := greatest(0, least(30, f.start_date + 30 - v_today));
  update public.coaching_clients
     set user_id = f.user_id, onboarding = f.onboarding, targets = f.targets, time_zone = f.time_zone, whatsapp = f.whatsapp,
         status = 'active',
         activated_at = case when v_extra > 0 then f.activated_at else now() end,
         start_date = case when v_extra > 0 then f.start_date else v_today end,
         end_date = v_today + 84 + case when p_one_off then v_extra else 0 end,
         health_cleared_at = f.health_cleared_at, last_log_at = f.last_log_at, last_open_at = f.last_open_at
   where id = n.id;
  insert into public.coaching_plans (client_id, version, is_current, plan)
  select n.id, 1, true, p.plan from public.coaching_plans p where p.client_id = f.id and p.is_current
  on conflict do nothing;
  if v_extra > 0 then
    update public.coaching_meal_logs set client_id = n.id where client_id = f.id;
    update public.coaching_workout_logs set client_id = n.id where client_id = f.id;
    update public.coaching_step_logs set client_id = n.id where client_id = f.id;
    update public.coaching_weigh_ins set client_id = n.id where client_id = f.id;
  end if;
  return jsonb_build_object('continued', true);
end;
$$;

-- 3. The Free places screen says who went on to buy.
do $$
declare d text := pg_get_functiondef('public.coach_free_list()'::regprocedure);
begin
  if position('''bought''' in d) = 0 then
    execute replace(d, '''days_logged'', (select', '''bought'', exists (select 1 from public.coaching_clients b where lower(b.email) = lower(c.email) and not b.is_free and b.created_at > c.created_at), ''days_logged'', (select');
  end if;
end $$;

-- 4. The plan's new name in the one message that mentions it.
do $$ begin
  execute replace(replace(pg_get_functiondef('public.update_basic_answers(jsonb)'::regprocedure), 'active Basic Beast plan', 'active Basic plan'), 'active Basic plan', 'active Basic Beast plan');
end $$;

-- 5. The Free places screen says when each person was last emailed from the Emails page.
do $$
declare d text := pg_get_functiondef('public.coach_free_list()'::regprocedure);
begin
  if position('''emailed''' in d) = 0 then
    execute replace(d, '''bought'', exists', '''emailed'', (select jsonb_build_object(''at'', coalesce(o.sent_at, o.created_at), ''subject'', k.subject, ''status'', o.status) from public.email_outbox o join public.email_campaigns k on k.id = o.campaign_id where o.email = lower(c.email) and o.created_at >= c.created_at order by o.created_at desc limit 1), ''bought'', exists');
  end if;
end $$;

-- 6. The Emails page: free month people and the waitlist are on the list, each with their own flag, and free members no
--    longer count as paying. free_at is when they last claimed or joined the waitlist, so new ones stand out.
drop function if exists public.admin_email_list();
create function public.admin_email_list()
returns table (email text, name text, first_seen timestamptz, sources text[], confirmed boolean,
               last_sign_in timestamptz, unsubscribed boolean, marketing_consent boolean, free_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_coach() then raise exception 'not allowed' using errcode = '42501'; end if;
  return query
  with s as (
    select lower(trim(u.email)) as e,
           nullif(coalesce(u.raw_user_meta_data->>'first_name', u.raw_user_meta_data->>'name', u.raw_user_meta_data->>'full_name'), '') as n,
           u.created_at as t, 'Account'::text as src, (u.email_confirmed_at is not null) as conf,
           u.last_sign_in_at as last_in, false as unsub, false as consent
      from auth.users u where u.email is not null and u.email <> ''
    union all
    select lower(trim(u.email)), p.first_name, p.created_at, 'Challenge', null, null, false, false
      from public.beast_challenge_profiles p join auth.users u on u.id = p.user_id where u.email is not null
    union all
    select lower(trim(c.email)), c.name, c.created_at, 'Customer', null, null,
           (c.unsubscribed_at is not null), coalesce(c.marketing_consent, false)
      from public.coaching_customers c where c.email is not null
    union all
    select lower(trim(c.email)), c.name, c.created_at, 'Coaching client', null, null, false, false
      from public.coaching_clients c where c.email is not null and not c.is_free
    union all
    -- Their latest free month, and where it is up to.
    select f.* from (
      select distinct on (lower(trim(c.email))) lower(trim(c.email)), c.name, c.created_at,
             'Free month: ' || case
               when exists (select 1 from public.coaching_clients b where lower(b.email) = lower(c.email) and not b.is_free and b.created_at > c.created_at) then 'bought'
               when c.status = 'cancelled' then 'removed'
               when c.status not in ('awaiting_onboarding', 'active') or c.end_date < public.client_today(c.id) then 'finished'
               when coalesce(c.last_log_at, c.created_at) < now() - interval '48 hours' then 'quiet 48 hours'
               else 'on it now' end,
             null::boolean, null::timestamptz, false, false
        from public.coaching_clients c where c.email is not null and c.is_free
       order by lower(trim(c.email)), c.created_at desc) f
    union all
    select w.email, null, w.created_at, 'Free month: waitlist', null, null, false, false
      from public.coaching_free_waitlist w
    union all
    select lower(trim(p.email)), null, p.created_at, 'Bought ' || coalesce(p.product, 'something'), null, null, false, false
      from public.purchases p where p.email is not null and p.email <> ''
  )
  select s.e,
         (array_remove(array_agg(s.n order by s.t), null))[1],
         min(s.t),
         array_agg(distinct s.src),
         coalesce(bool_or(s.conf), false),
         max(s.last_in),
         bool_or(s.unsub) or exists (select 1 from public.email_optouts o where o.email = s.e),
         bool_or(s.consent),
         max(s.t) filter (where s.src like 'Free month:%')
    from s
   where s.e like '%@%'
   group by s.e
   order by min(s.t) desc;
end;
$$;
revoke all on function public.admin_email_list() from public, anon;
grant execute on function public.admin_email_list() to authenticated;
notify pgrst, 'reload schema';

select case when to_regprocedure('public.my_plan_builds()') is null
            then 'STOP: the paste before this one (weight on any day) has not been run yet. Tell Claude.'
            else 'Done: everything is ready to go live' end as result;
