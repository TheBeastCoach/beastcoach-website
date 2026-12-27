-- Free month of Basic, and the fuller Basic plan (Beast AI meal and training plans).
-- Run once in Supabase: Dashboard -> SQL Editor -> New query -> paste this file -> Run.
-- Run AFTER supabase/coaching-portal-4d2.sql and supabase/email-campaigns.sql. Additive and safe to run twice.
-- The live site keeps working as it is after this runs: every changed function still accepts what the live pages send.
--
--  1. Free places: a limited number of free 30-day Basic plans, one per person, no card. The page shows the real count.
--  2. "Last logged" for each free place, so the coach can see who has gone quiet. The coach sees WHEN someone
--     logged and on how many days, never what they logged.
--  3. A waitlist for when every place is taken.
--  4. Plans that end by themselves (free months, and the one-off half price 12 weeks).
--  5. Basic's fuller onboarding (version 2): food, allergies, training and a health check, with safe calorie floors.
--  6. Beast AI limits for free places: per person per day, and a hard spending limit over any 30 days.
--  7. Beast AI plans for Basic, saved by the server only.

-- =====================================================================
-- 1. Columns and tables
-- =====================================================================
alter table public.coaching_clients add column if not exists is_free boolean not null default false;
alter table public.coaching_clients add column if not exists auto_end boolean not null default false;
alter table public.coaching_clients add column if not exists last_log_at timestamptz;
alter table public.coaching_clients add column if not exists last_open_at timestamptz;
grant select (is_free, auto_end, last_log_at, last_open_at) on public.coaching_clients to authenticated;

create table if not exists public.coaching_free_settings (
  id              integer primary key default 1 check (id = 1),
  is_open         boolean not null default false,          -- the dashboard tile and the claim page show only when true
  place_limit     integer not null default 10 check (place_limit between 0 and 1000),
  ai_limit_cents  integer not null default 10000 check (ai_limit_cents between 0 and 100000),   -- AUD cents, any 30 days
  aud_per_usd     numeric(6, 3) not null default 1.6 check (aud_per_usd between 1 and 3),
  updated_at      timestamptz not null default now()
);
insert into public.coaching_free_settings (id) values (1) on conflict (id) do nothing;
alter table public.coaching_free_settings enable row level security;
revoke all on public.coaching_free_settings from anon, authenticated;

-- One free month per email, kept even if the person deletes their coaching data, so a place cannot be taken twice.
create table if not exists public.coaching_free_claims (
  email       text primary key check (email = lower(trim(email))),
  claimed_at  timestamptz not null default now(),
  outcome     text not null default 'claimed' check (outcome in ('claimed', 'finished', 'cancelled')),
  ended_at    timestamptz
);
alter table public.coaching_free_claims enable row level security;
revoke all on public.coaching_free_claims from anon, authenticated;

create table if not exists public.coaching_free_waitlist (
  email        text primary key check (email = lower(trim(email)) and email like '%@%'),
  created_at   timestamptz not null default now(),
  notified_at  timestamptz
);
alter table public.coaching_free_waitlist enable row level security;
revoke all on public.coaching_free_waitlist from anon, authenticated;

-- What each Beast AI call cost, by person and kind. Server only.
create table if not exists public.coach_ai_calls (
  id          bigint generated always as identity primary key,
  client_id   bigint not null,
  kind        text not null,
  is_free     boolean not null default false,
  day         date not null default ((now() at time zone 'Australia/Melbourne')::date),
  micro_usd   bigint not null default 0 check (micro_usd >= 0),
  created_at  timestamptz not null default now()
);
create index if not exists coach_ai_calls_client on public.coach_ai_calls (client_id, kind, created_at);
create index if not exists coach_ai_calls_free on public.coach_ai_calls (created_at) where is_free;
alter table public.coach_ai_calls enable row level security;
revoke all on public.coach_ai_calls from anon, authenticated;

-- =====================================================================
-- 2. When someone last logged (the time only), kept by the database
-- =====================================================================
create or replace function public.coaching_stamp_log()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.coaching_clients set last_log_at = now() where id = new.client_id;
  return new;
end;
$$;
revoke all on function public.coaching_stamp_log() from public, anon, authenticated;

drop trigger if exists coaching_meal_logs_stamp on public.coaching_meal_logs;
create trigger coaching_meal_logs_stamp after insert or update on public.coaching_meal_logs for each row execute function public.coaching_stamp_log();
drop trigger if exists coaching_workout_logs_stamp on public.coaching_workout_logs;
create trigger coaching_workout_logs_stamp after insert or update on public.coaching_workout_logs for each row execute function public.coaching_stamp_log();
drop trigger if exists coaching_step_logs_stamp on public.coaching_step_logs;
create trigger coaching_step_logs_stamp after insert or update on public.coaching_step_logs for each row execute function public.coaching_stamp_log();
drop trigger if exists coaching_weigh_ins_stamp on public.coaching_weigh_ins;
create trigger coaching_weigh_ins_stamp after insert or update on public.coaching_weigh_ins for each row execute function public.coaching_stamp_log();

-- =====================================================================
-- 3. Plans that end by themselves
-- =====================================================================
-- end_date is the first day the plan is over. Only for auto_end plans: a subscription or a coached plan is untouched.
create or replace function public.coaching_finish_due()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare n integer;
begin
  with done as (
    update public.coaching_clients c set status = 'finished'
     where c.auto_end and c.status = 'active' and c.end_date is not null and c.end_date <= public.client_today(c.id)
    returning c.email, c.is_free
  )
  , claims as (
    update public.coaching_free_claims f set outcome = 'finished', ended_at = now()
      from done d where d.is_free and f.email = lower(d.email) and f.outcome = 'claimed'
    returning 1
  )
  select count(*) into n from done;
  return n;
end;
$$;
revoke all on function public.coaching_finish_due() from public, anon, authenticated;
grant execute on function public.coaching_finish_due() to service_role;

-- As before, plus: an auto_end plan cannot be logged to once it is over, even before the row is marked finished.
create or replace function public.can_log_on(p_client_id bigint, p_date date)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.coaching_clients c
     where c.id = p_client_id
       and c.status = 'active'
       and c.activated_at is not null
       and p_date >= (c.activated_at at time zone public.client_zone(p_client_id))::date
       and p_date <= public.client_today(p_client_id)
       and p_date >= public.client_today(p_client_id) - 3
       and (not c.auto_end or c.end_date is null or public.client_today(p_client_id) < c.end_date)
  );
$$;
revoke all on function public.can_log_on(bigint, date) from public, anon;
grant execute on function public.can_log_on(bigint, date) to authenticated;

-- As before, plus: finishes plans that are over, and notes when the person last opened Beast Coach.
create or replace function public.claim_coaching()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_confirmed timestamptz;
  r public.coaching_clients%rowtype;
begin
  if v_uid is null then
    return jsonb_build_object('linked', false, 'reason', 'not_signed_in');
  end if;
  select u.email, u.email_confirmed_at into v_email, v_confirmed from auth.users u where u.id = v_uid;
  if v_email is null or v_confirmed is null then
    return jsonb_build_object('linked', false, 'reason', 'email_not_confirmed');
  end if;
  perform public.coaching_finish_due();

  select * into r
    from public.coaching_clients c
   where lower(c.email) = lower(v_email) and c.user_id is null
   order by (c.status not in ('finished', 'cancelled')) desc, c.created_at desc
   limit 1
   for update;
  if found then
    update public.coaching_clients set user_id = v_uid, last_open_at = now() where id = r.id;
    return jsonb_build_object('linked', true, 'status', r.status, 'tier', r.tier, 'client_id', r.id);
  end if;

  select * into r
    from public.coaching_clients c
   where c.user_id = v_uid
   order by (c.status not in ('finished', 'cancelled')) desc, c.created_at desc
   limit 1;
  if not found then
    return jsonb_build_object('linked', false, 'reason', 'no_plan_for_this_email');
  end if;
  update public.coaching_clients set last_open_at = now() where id = r.id;
  return jsonb_build_object('linked', true, 'status', r.status, 'tier', r.tier, 'client_id', r.id);
end;
$$;
revoke all on function public.claim_coaching() from public, anon;
grant execute on function public.claim_coaching() to authenticated;

-- =====================================================================
-- 4. Free places
-- =====================================================================
-- A place is used once claimed. It opens again only when the coach cancels it. A finished month stays used.
create or replace function public.free_taken()
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::integer from public.coaching_free_claims f where f.outcome <> 'cancelled';
$$;
revoke all on function public.free_taken() from public, anon, authenticated;

-- Public: the real count, for the dashboard tile and the claim page.
create or replace function public.free_places()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('open', s.is_open, 'limit', s.place_limit,
                            'left', greatest(0, s.place_limit - public.free_taken()))
    from public.coaching_free_settings s where s.id = 1;
$$;
revoke all on function public.free_places() from public;
grant execute on function public.free_places() to anon, authenticated, service_role;

-- Claims a place for the signed-in person. The settings row is locked, so the last place cannot be given out twice.
create or replace function public.claim_free_month(p_agree boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_name text;
  s public.coaching_free_settings%rowtype;
  v_claim public.coaching_free_claims%rowtype;
begin
  if v_uid is null then return jsonb_build_object('ok', false, 'reason', 'sign_in', 'error', 'Please sign in first.'); end if;
  select lower(trim(u.email)), nullif(trim(coalesce(u.raw_user_meta_data ->> 'full_name', u.raw_user_meta_data ->> 'name', '')), '')
    into v_email, v_name from auth.users u where u.id = v_uid and u.email_confirmed_at is not null;
  if v_email is null then
    return jsonb_build_object('ok', false, 'reason', 'confirm', 'error', 'Confirm your email first. Check your inbox for the link.');
  end if;
  if p_agree is not true then
    return jsonb_build_object('ok', false, 'reason', 'agree', 'error', 'Tick the box to agree to the terms and the health information first.');
  end if;
  select * into s from public.coaching_free_settings where id = 1 for update;
  if exists (select 1 from public.coaching_clients c
              where (c.user_id = v_uid or lower(c.email) = v_email) and c.status not in ('finished', 'cancelled')) then
    return jsonb_build_object('ok', false, 'reason', 'has_plan', 'error', 'You already have a plan. Open My Coach to use it.');
  end if;
  select * into v_claim from public.coaching_free_claims f where f.email = v_email;
  if found then
    return jsonb_build_object('ok', false, 'reason', 'used', 'error', 'You have already had a free month with this email.');
  end if;
  if not s.is_open then
    return jsonb_build_object('ok', false, 'reason', 'closed', 'error', 'Free spots are not open right now.');
  end if;
  if public.free_taken() >= s.place_limit then
    return jsonb_build_object('ok', false, 'reason', 'full', 'error', 'The last spot has just gone.');
  end if;
  insert into public.coaching_free_claims (email) values (v_email);
  insert into public.coaching_clients (email, name, tier, status, user_id, is_free, auto_end, last_open_at)
  values (v_email, left(v_name, 80), 'basic', 'awaiting_onboarding', v_uid, true, true, now());
  delete from public.coaching_free_waitlist w where w.email = v_email;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.claim_free_month(boolean) from public, anon;
grant execute on function public.claim_free_month(boolean) to authenticated;

-- As before, plus: deleting your data gives up a free place, so someone else can have it. The email stays on the
-- claims list, so the same person cannot claim twice.
create or replace function public.delete_my_coaching_data()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  n integer;
begin
  update public.coaching_free_claims f set outcome = 'cancelled', ended_at = now()
    from public.coaching_clients c
   where c.user_id = auth.uid() and c.is_free and c.status in ('awaiting_onboarding', 'active')
     and f.email = lower(c.email) and f.outcome = 'claimed';
  delete from public.coaching_clients where user_id = auth.uid();
  get diagnostics n = row_count;
  return jsonb_build_object(
    'deleted', n > 0,
    'client_rows_removed', n,
    'customer_record_kept', true
  );
end;
$$;
revoke all on function public.delete_my_coaching_data() from public, anon;
grant execute on function public.delete_my_coaching_data() to authenticated;

-- ---------- for the coach only
create or replace function public.coach_free_list()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.coaching_free_settings%rowtype;
  v_people jsonb;
  v_cost numeric;
begin
  if not public.is_coach() then raise exception 'Only the coach can see free places.' using errcode = '42501'; end if;
  perform public.coaching_finish_due();
  select * into s from public.coaching_free_settings where id = 1;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', c.id, 'name', c.name, 'email', c.email, 'status', c.status,
           'claimed_at', c.created_at, 'start_date', c.start_date, 'end_date', c.end_date,
           'today', public.client_today(c.id), 'last_log_at', c.last_log_at, 'last_open_at', c.last_open_at,
           -- Quiet: 48 hours since they last logged, or since they claimed if they never have.
           'quiet', c.status in ('awaiting_onboarding', 'active') and coalesce(c.last_log_at, c.created_at) < now() - interval '48 hours',
           'health_flag', c.health_flag and c.health_cleared_at is null,
           -- Only the health answers, and only while they need clearing. Nothing else from onboarding.
           'health', case when c.health_flag and c.health_cleared_at is null then jsonb_build_object(
              'heart', c.onboarding -> 'health' ->> 'heart', 'chest', c.onboarding -> 'health' ->> 'chest', 'other', c.onboarding -> 'health' ->> 'other',
              'note', c.onboarding ->> 'healthNote', 'injuries', c.onboarding ->> 'injuries', 'doctor', c.onboarding ->> 'healthClearance') end,
           'days_logged', (select count(distinct x.d) from (
              select m.log_date as d from public.coaching_meal_logs m where m.client_id = c.id
              union all select w.log_date from public.coaching_workout_logs w where w.client_id = c.id
              union all select t.log_date from public.coaching_step_logs t where t.client_id = c.id
              union all select g.weigh_date from public.coaching_weigh_ins g where g.client_id = c.id) x)
         ) order by coalesce(c.last_log_at, c.created_at)), '[]'::jsonb)
    into v_people from public.coaching_clients c where c.is_free;
  select coalesce(sum(a.micro_usd), 0) / 10000.0 * s.aud_per_usd into v_cost
    from public.coach_ai_calls a where a.is_free and a.created_at > now() - interval '30 days';
  return jsonb_build_object('open', s.is_open, 'limit', s.place_limit, 'taken', public.free_taken(),
    'waiting', (select count(*) from public.coaching_free_waitlist),
    'ai_cents', round(v_cost), 'ai_limit_cents', s.ai_limit_cents, 'people', v_people);
end;
$$;

create or replace function public.coach_free_settings(p_open boolean, p_limit integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_coach() then raise exception 'Only the coach can change this.' using errcode = '42501'; end if;
  if p_limit is null or p_limit not between 0 and 1000 then
    return jsonb_build_object('ok', false, 'error', 'Enter a number of places from 0 to 1,000.');
  end if;
  update public.coaching_free_settings set is_open = coalesce(p_open, is_open), place_limit = p_limit, updated_at = now() where id = 1;
  return jsonb_build_object('ok', true);
end;
$$;

-- Cancels a free place, so it opens up for someone else. Their history is kept.
create or replace function public.coach_free_cancel(p_client_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_email text;
begin
  if not public.is_coach() then raise exception 'Only the coach can cancel a place.' using errcode = '42501'; end if;
  perform 1 from public.coaching_free_settings where id = 1 for update;
  update public.coaching_clients c set status = 'cancelled', end_date = public.client_today(c.id)
   where c.id = p_client_id and c.is_free and c.status in ('awaiting_onboarding', 'active')
  returning lower(c.email) into v_email;
  if v_email is null then return jsonb_build_object('ok', false, 'error', 'That place is not open any more. Refresh the list.'); end if;
  update public.coaching_free_claims set outcome = 'cancelled', ended_at = now() where email = v_email;
  return jsonb_build_object('ok', true);
end;
$$;

-- Lets someone whose place was cancelled claim again (they were sick, or it was a mistake or a test).
create or replace function public.coach_free_allow_again(p_client_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_n integer;
begin
  if not public.is_coach() then raise exception 'Only the coach can do this.' using errcode = '42501'; end if;
  delete from public.coaching_free_claims f using public.coaching_clients c
   where c.id = p_client_id and c.is_free and f.email = lower(c.email) and f.outcome = 'cancelled';
  get diagnostics v_n = row_count;
  return case when v_n > 0 then jsonb_build_object('ok', true) else jsonb_build_object('ok', false, 'error', 'They can already claim.') end;
end;
$$;

-- Clears the health check of a Basic client, so Beast AI may build their training plan.
create or replace function public.coach_basic_clear_health(p_client_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_coach() then raise exception 'Only the coach can do this.' using errcode = '42501'; end if;
  update public.coaching_clients set health_cleared_at = now() where id = p_client_id and tier = 'basic' and health_flag;
  if not found then return jsonb_build_object('ok', false, 'error', 'There is no health check to clear.'); end if;
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.coach_free_list() from public, anon;
revoke all on function public.coach_free_settings(boolean, integer) from public, anon;
revoke all on function public.coach_free_cancel(bigint) from public, anon;
revoke all on function public.coach_free_allow_again(bigint) from public, anon;
revoke all on function public.coach_basic_clear_health(bigint) from public, anon;
grant execute on function public.coach_free_list() to authenticated;
grant execute on function public.coach_free_settings(boolean, integer) to authenticated;
grant execute on function public.coach_free_cancel(bigint) to authenticated;
grant execute on function public.coach_free_allow_again(bigint) to authenticated;
grant execute on function public.coach_basic_clear_health(bigint) to authenticated;

-- =====================================================================
-- 5. Basic onboarding, version 2
-- =====================================================================
-- Targets with a safe floor: never under 1,500 kcal a day for men or 1,200 for women. Same formula otherwise.
create or replace function public.basic_targets_safe(p_answers jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  t jsonb := public.basic_targets(p_answers);
  v_floor numeric := case when p_answers ->> 'sex' = 'Male' then 1500 else 1200 end;
  v_fat_pct numeric := case when p_answers ->> 'goalKind' = 'maintain' then 0.27 else 0.25 end;
begin
  if (t ->> 'calories')::numeric >= v_floor then return t; end if;
  return t || jsonb_build_object(
    'calories', v_floor,
    'fat', floor(v_floor * v_fat_pct / 9 + 0.5),
    'carbs', floor(greatest(0, v_floor * (1 - v_fat_pct) - (t ->> 'protein')::numeric * 4) / 4 + 0.5),
    'fibre', floor(v_floor / 1000 * 14 + 0.5));
end;
$$;

-- The extra questions of version 2. Null when they are fine, else a message.
create or replace function public.basic_v2_problem(p jsonb)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare v_bmi numeric := (p ->> 'weightKg')::numeric / (((p ->> 'heightCm')::numeric / 100) ^ 2);
begin
  if p ->> 'goalKind' = 'fatloss' and v_bmi < 20 then
    return 'At your height and weight, losing fat is not a goal we can support. Choose Maintain or Build muscle.';
  end if;
  if jsonb_typeof(p -> 'trainingDays') is distinct from 'array' or jsonb_array_length(p -> 'trainingDays') not between 1 and 7 then
    return 'Tick at least one training day.';
  end if;
  if coalesce(p ->> 'diet', '') = '' then return 'Choose how you eat.'; end if;
  if coalesce(p ->> 'mealsPerDay', '') = '' then return 'Choose how many meals you eat.'; end if;
  if coalesce(p ->> 'place', '') not in ('Home', 'Gym', 'Both') then return 'Choose where you train.'; end if;
  if coalesce(p ->> 'experience', '') not in ('Beginner', 'Some', 'Experienced') then return 'Choose your experience.'; end if;
  if coalesce(p ->> 'weighInDay', '') not in ('Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun') then return 'Choose your weigh-in day.'; end if;
  if coalesce(p -> 'health' ->> 'heart', '') not in ('yes', 'no') or coalesce(p -> 'health' ->> 'chest', '') not in ('yes', 'no')
     or coalesce(p -> 'health' ->> 'other', '') not in ('yes', 'no') then
    return 'Answer all three health questions.';
  end if;
  if length(p::text) > 20000 then return 'Your answers are too long. Please shorten them.'; end if;
  return null;
end;
$$;

-- As before. New: version 2 answers for Basic are checked and get the safe targets, and a free month runs 30 days.
create or replace function public.submit_onboarding(p_answers jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.coaching_clients%rowtype;
  v_problem text;
  v_targets jsonb;
  v_zone text;
  v_today date;
  v_v2 boolean := coalesce(p_answers ->> 'version', '') = '2';
begin
  select * into r
    from public.coaching_clients c
   where c.user_id = auth.uid() and c.status = 'awaiting_onboarding'
   for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'There is no plan waiting for onboarding.');
  end if;

  v_problem := public.onboarding_problem(p_answers, r.tier);
  if v_problem is null and r.tier = 'basic' and v_v2 then v_problem := public.basic_v2_problem(p_answers); end if;
  if v_problem is not null then
    return jsonb_build_object('ok', false, 'error', v_problem);
  end if;

  v_zone := coalesce(public.valid_time_zone(p_answers ->> 'timeZoneIana'), public.resolve_time_zone(p_answers ->> 'timezone'));
  v_today := (now() at time zone v_zone)::date;

  if r.tier = 'basic' then
    v_targets := case when v_v2 then public.basic_targets_safe(p_answers) else public.basic_targets(p_answers) end;
    update public.coaching_clients
       set onboarding = p_answers,
           time_zone = v_zone,
           whatsapp = nullif(trim(p_answers ->> 'whatsapp'), ''),
           targets = v_targets,
           status = 'active',
           activated_at = now(),
           start_date = v_today,
           end_date = v_today + case when r.is_free then 30 else 84 end
     where id = r.id;
    return jsonb_build_object('ok', true, 'status', 'active', 'targets', v_targets);
  end if;

  update public.coaching_clients
     set onboarding = p_answers,
         time_zone = v_zone,
         whatsapp = nullif(trim(p_answers ->> 'whatsapp'), ''),
         status = 'awaiting_activation'
   where id = r.id;
  return jsonb_build_object('ok', true, 'status', 'awaiting_activation');
end;
$$;

-- An active Basic client answers the full questions (someone who joined before them, or whose answers changed).
-- New answers mean the health check starts again.
create or replace function public.update_basic_answers(p_answers jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.coaching_clients%rowtype;
  v_problem text;
  v_targets jsonb;
begin
  select * into r from public.coaching_clients c
   where c.user_id = auth.uid() and c.status = 'active' and c.tier = 'basic'
   order by c.created_at desc limit 1 for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'You do not have an active Basic plan.'); end if;
  v_problem := coalesce(public.onboarding_problem(p_answers, 'basic'), public.basic_v2_problem(p_answers));
  if v_problem is not null then return jsonb_build_object('ok', false, 'error', v_problem); end if;
  v_targets := public.basic_targets_safe(p_answers);
  update public.coaching_clients
     set onboarding = p_answers || jsonb_build_object('version', '2'), targets = v_targets, health_cleared_at = null,
         time_zone = coalesce(public.valid_time_zone(p_answers ->> 'timeZoneIana'), time_zone)
   where id = r.id;
  return jsonb_build_object('ok', true, 'targets', v_targets);
end;
$$;

revoke all on function public.basic_targets_safe(jsonb) from public, anon, authenticated;
revoke all on function public.basic_v2_problem(jsonb) from public, anon, authenticated;
revoke all on function public.submit_onboarding(jsonb) from public, anon;
grant execute on function public.submit_onboarding(jsonb) to authenticated;
revoke all on function public.update_basic_answers(jsonb) from public, anon;
grant execute on function public.update_basic_answers(jsonb) to authenticated;

-- =====================================================================
-- 6. Beast AI: limits and cost (server only)
-- =====================================================================
-- Says whether this call may go ahead, and records it. Free places have their own limits and never use the
-- shared total that paying clients share. Paying clients keep the limits they have (40 each, 300 shared, a day).
-- reasons: ok, client, shared, budget, plan (plan builds used up), swap
create or replace function public.coach_ai_gate(p_client_id bigint, p_kind text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c record;
  s public.coaching_free_settings%rowtype;
  v_day date := (now() at time zone 'Australia/Melbourne')::date;
  v_n integer;
  v_limit integer;
  v_cents numeric;
  v_id bigint;
  u record;
begin
  -- One call at a time per person, so the counts below cannot be raced.
  select cc.id, cc.is_free into c from public.coaching_clients cc where cc.id = p_client_id and cc.status = 'active' for update;
  if not found then return jsonb_build_object('allowed', false, 'reason', 'client'); end if;

  if p_kind in ('mealplan', 'training') then
    select count(*) into v_n from public.coach_ai_calls a
     where a.client_id = p_client_id and a.kind = p_kind and a.created_at > now() - interval '30 days'
       -- A build that Beast AI never answered cost nothing, so it is not counted (after 2 minutes, when it cannot still be running).
       and (a.micro_usd > 0 or a.created_at > now() - interval '2 minutes');
    if v_n >= 3 then return jsonb_build_object('allowed', false, 'reason', 'plan'); end if;
  elsif p_kind = 'swap' then
    select count(*) into v_n from public.coach_ai_calls a where a.client_id = p_client_id and a.kind = 'swap' and a.day = v_day
       and (a.micro_usd > 0 or a.created_at > now() - interval '2 minutes');
    if v_n >= 5 then return jsonb_build_object('allowed', false, 'reason', 'swap'); end if;
  end if;

  if c.is_free then
    select * into s from public.coaching_free_settings where id = 1;
    select coalesce(sum(a.micro_usd), 0) / 10000.0 * s.aud_per_usd into v_cents
      from public.coach_ai_calls a where a.is_free and a.created_at > now() - interval '30 days';
    -- Stops a dollar early, so calls already under way cannot take it past the limit.
    if v_cents >= s.ai_limit_cents - 100 then return jsonb_build_object('allowed', false, 'reason', 'budget'); end if;
    v_limit := case p_kind when 'log' then 10 when 'fridge' then 3 when 'create' then 3 when 'exercise' then 10 else 5 end;
    select count(*) into v_n from public.coach_ai_calls a where a.client_id = p_client_id and a.kind = p_kind and a.day = v_day;
    if v_n >= v_limit then return jsonb_build_object('allowed', false, 'reason', 'client'); end if;
  else
    select * into u from public.coach_ai_use(p_client_id, 40, 300);
    if not u.allowed then return jsonb_build_object('allowed', false, 'reason', u.reason); end if;
  end if;

  insert into public.coach_ai_calls (client_id, kind, is_free) values (p_client_id, p_kind, c.is_free) returning id into v_id;
  return jsonb_build_object('allowed', true, 'reason', 'ok', 'call_id', v_id);
end;
$$;

create or replace function public.coach_ai_cost(p_call_id bigint, p_micro_usd bigint)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.coach_ai_calls set micro_usd = micro_usd + greatest(0, p_micro_usd) where id = p_call_id;
$$;

revoke all on function public.coach_ai_gate(bigint, text) from public, anon, authenticated;
revoke all on function public.coach_ai_cost(bigint, bigint) from public, anon, authenticated;
grant execute on function public.coach_ai_gate(bigint, text) to service_role;
grant execute on function public.coach_ai_cost(bigint, bigint) to service_role;

-- =====================================================================
-- 7. Beast AI plans for Basic (server only). p_part holds "meals", "training" or both. The rest of the plan is kept.
-- =====================================================================
create or replace function public.basic_save_plan(p_client_id bigint, p_part jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old jsonb;
  v_version integer;
  v_plan jsonb;
begin
  perform 1 from public.coaching_clients c where c.id = p_client_id and c.tier = 'basic' and c.status = 'active' for update;
  if not found then return jsonb_build_object('ok', false); end if;
  if jsonb_typeof(p_part) <> 'object' then return jsonb_build_object('ok', false); end if;
  select p.plan into v_old from public.coaching_plans p where p.client_id = p_client_id and p.is_current;
  v_plan := coalesce(v_old, '{"meals":{},"training":""}'::jsonb) || p_part || '{"builtBy":"ai"}'::jsonb;
  select coalesce(max(p.version), 0) + 1 into v_version from public.coaching_plans p where p.client_id = p_client_id;
  update public.coaching_plans p set is_current = false, updated_at = now() where p.client_id = p_client_id and p.is_current;
  insert into public.coaching_plans (client_id, version, is_current, plan) values (p_client_id, v_version, true, v_plan);
  return jsonb_build_object('ok', true, 'version', v_version, 'plan', v_plan);
end;
$$;
revoke all on function public.basic_save_plan(bigint, jsonb) from public, anon, authenticated;
grant execute on function public.basic_save_plan(bigint, jsonb) to service_role;

-- =====================================================================
-- 8. Buying after, or during, a free month (server only)
-- =====================================================================
-- True if this person's newest plan is a free month that ran to its end: they may buy 12 weeks at half price, once.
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
  return found and r.is_free and r.status = 'finished';
end;
$$;
revoke all on function public.free_offer_for(uuid) from public, anon, authenticated;
grant execute on function public.free_offer_for(uuid) to service_role;

-- As before, plus: someone on a free month can buy a plan. The free month ends and the bought plan takes over.
create or replace function public.coaching_create_from_purchase(
  p_session_id text, p_email text, p_name text, p_tier text, p_amount_cents integer, p_currency text,
  p_marketing_consent boolean, p_consent_wording text, p_payment_intent text, p_stripe_customer_id text,
  p_subscription_id text, p_paid_on date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(trim(p_email));
  v_existing uuid;
  v_limit integer;
  v_taken integer;
  v_id bigint;
  v_open_tier text;
begin
  select cu.id into v_existing from public.coaching_customers cu where cu.stripe_session_id = p_session_id;
  if v_existing is not null then
    select c.id into v_id from public.coaching_clients c where c.stripe_session_id = p_session_id;
    return jsonb_build_object('ok', true, 'client_id', v_id, 'repeat', true);
  end if;

  if p_tier <> 'basic' then
    select cap.place_limit into v_limit from public.coaching_capacity cap where cap.tier = p_tier for update;
    select count(*) into v_taken from public.coaching_clients c
     where c.tier = p_tier and c.status in ('awaiting_onboarding', 'awaiting_activation', 'active', 'paused');
    if v_taken >= coalesce(v_limit, 0) then
      return jsonb_build_object('ok', false, 'reason', 'full');
    end if;
  end if;

  select c.tier into v_open_tier from public.coaching_clients c
   where lower(c.email) = v_email and c.status not in ('finished', 'cancelled') and not c.is_free
   order by c.created_at desc limit 1;
  if v_open_tier is not null then
    return jsonb_build_object('ok', false, 'reason', 'already_open', 'existing_tier', v_open_tier);
  end if;
  update public.coaching_clients c set status = 'finished', end_date = public.client_today(c.id)
   where lower(c.email) = v_email and c.is_free and c.status not in ('finished', 'cancelled');
  update public.coaching_free_claims f set outcome = 'finished', ended_at = now() where f.email = v_email and f.outcome = 'claimed';

  insert into public.coaching_clients (email, name, tier, status, start_date, stripe_customer_id, stripe_subscription_id, stripe_session_id)
  values (v_email, nullif(trim(p_name), ''), p_tier, 'awaiting_onboarding', public.melbourne_today(),
          p_stripe_customer_id, p_subscription_id, p_session_id)
  returning id into v_id;

  insert into public.coaching_customers (email, name, tier, amount_cents, currency, purchased_at, marketing_consent, consent_at,
                                         consent_wording, stripe_session_id, stripe_payment_intent, stripe_customer_id, stripe_subscription_id)
  values (v_email, nullif(trim(p_name), ''), p_tier, p_amount_cents, coalesce(p_currency, 'AUD'),
          coalesce(p_paid_on::timestamptz, now()), p_marketing_consent, now(), p_consent_wording,
          p_session_id, p_payment_intent, p_stripe_customer_id, p_subscription_id);

  return jsonb_build_object('ok', true, 'client_id', v_id, 'repeat', false);
end;
$$;
revoke all on function public.coaching_create_from_purchase(text, text, text, text, integer, text, boolean, text, text, text, text, date) from public, anon, authenticated;
grant execute on function public.coaching_create_from_purchase(text, text, text, text, integer, text, boolean, text, text, text, text, date) to service_role;

-- A new Basic plan bought straight after a free month carries on: same answers, targets and plan, active at once.
-- p_one_off: paid once, so it ends by itself after 12 weeks. Safe to run twice.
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
begin
  select * into n from public.coaching_clients c where c.stripe_session_id = p_session_id and c.tier = 'basic' for update;
  if not found then return jsonb_build_object('continued', false); end if;
  if p_one_off and not n.auto_end then update public.coaching_clients set auto_end = true where id = n.id; end if;
  if n.status <> 'awaiting_onboarding' then return jsonb_build_object('continued', n.status = 'active'); end if;
  select * into f from public.coaching_clients c
   where lower(c.email) = lower(n.email) and c.is_free and c.status = 'finished' and c.id <> n.id and c.targets is not null
     and c.onboarding ->> 'version' = '2'
   order by c.created_at desc limit 1;
  if not found then return jsonb_build_object('continued', false); end if;
  v_today := public.client_today(f.id);
  update public.coaching_clients
     set user_id = f.user_id, onboarding = f.onboarding, targets = f.targets, time_zone = f.time_zone, whatsapp = f.whatsapp,
         status = 'active', activated_at = now(), start_date = v_today, end_date = v_today + 84,
         health_cleared_at = f.health_cleared_at
   where id = n.id;
  insert into public.coaching_plans (client_id, version, is_current, plan)
  select n.id, 1, true, p.plan from public.coaching_plans p where p.client_id = f.id and p.is_current
  on conflict do nothing;
  return jsonb_build_object('continued', true);
end;
$$;
revoke all on function public.coaching_continue_basic(text, boolean) from public, anon, authenticated;
grant execute on function public.coaching_continue_basic(text, boolean) to service_role;

select 'Done: free month is set up. ' || (public.free_places())::text as result;
