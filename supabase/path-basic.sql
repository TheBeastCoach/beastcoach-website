-- 12 weeks of Basic Beast, included with the Discipline Path.
-- Run AFTER supabase/free-month-3.sql. Additive and safe to run twice. Nothing changes for anyone who has a plan today.
--
--  1. coaching_clients.from_path marks a Basic plan that came with the Discipline Path. It isn't a free spot (is_free stays
--     false), so it runs the normal 84 days, never counts towards the free places, and has no 48 hour rule. auto_end is on,
--     so it finishes by itself and nothing is ever charged.
--  2. One per email, for people who bought the Discipline Path itself (not as part of Core or The Beast).
--  3. Their Beast AI uses have their own daily limit, so they can never use up what the paying Basic clients share.
--  4. Moving up to a coached plan part way through ends the included one first, the same as for a free month.

alter table public.coaching_clients add column if not exists from_path boolean not null default false;
grant select (from_path) on public.coaching_clients to authenticated;

-- ends_at closes the offer to NEW purchases. Anyone who bought before then can still start theirs whenever they like.
create table if not exists public.coaching_path_offer (
  id       integer primary key default 1 check (id = 1),
  ends_at  timestamptz
);
insert into public.coaching_path_offer (id) values (1) on conflict (id) do nothing;
alter table public.coaching_path_offer enable row level security;
revoke all on public.coaching_path_offer from anon, authenticated;

-- Kept even if they delete their coaching data, so it cannot be started twice.
create table if not exists public.coaching_path_claims (
  email       text primary key check (email = lower(trim(email))),
  claimed_at  timestamptz not null default now()
);
alter table public.coaching_path_claims enable row level security;
revoke all on public.coaching_path_claims from anon, authenticated;

create or replace function public.path_basic_bought(p_email text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.purchases p, public.coaching_path_offer o
     where lower(trim(p.email)) = lower(trim(p_email)) and p.product = 'discipline-path' and o.id = 1
       and (o.ends_at is null or p.created_at < o.ends_at)
       and not exists (select 1 from public.coaching_customers cu where cu.stripe_session_id = p.stripe_session_id));
$$;
revoke all on function public.path_basic_bought(text) from public, anon, authenticated;

-- For the signed-in person: 'ready' (not started), 'open', 'finished', 'other_plan' (already on something else), or 'none'.
create or replace function public.path_basic_status()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  r record;
begin
  select lower(trim(u.email)) into v_email from auth.users u where u.id = v_uid and u.email_confirmed_at is not null;
  if v_email is null then return jsonb_build_object('state', 'none'); end if;
  perform public.coaching_finish_due();
  select c.status, c.end_date into r from public.coaching_clients c
   where c.from_path and (c.user_id = v_uid or lower(c.email) = v_email) order by c.created_at desc limit 1;
  if found then
    return jsonb_build_object('state', case when r.status in ('finished', 'cancelled') then 'finished' else 'open' end, 'end_date', r.end_date);
  end if;
  if exists (select 1 from public.coaching_path_claims k where k.email = v_email) then return jsonb_build_object('state', 'finished'); end if;
  if not public.path_basic_bought(v_email) then return jsonb_build_object('state', 'none'); end if;
  if exists (select 1 from public.coaching_clients c where (c.user_id = v_uid or lower(c.email) = v_email) and c.status not in ('finished', 'cancelled')) then
    return jsonb_build_object('state', 'other_plan');
  end if;
  return jsonb_build_object('state', 'ready');
end;
$$;
revoke all on function public.path_basic_status() from public, anon;
grant execute on function public.path_basic_status() to authenticated;

create or replace function public.claim_path_basic(p_agree boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_name text;
begin
  if v_uid is null then return jsonb_build_object('ok', false, 'reason', 'sign_in', 'error', 'Please sign in first.'); end if;
  select lower(trim(u.email)), nullif(trim(coalesce(u.raw_user_meta_data ->> 'full_name', u.raw_user_meta_data ->> 'name', '')), '')
    into v_email, v_name from auth.users u where u.id = v_uid and u.email_confirmed_at is not null;
  if v_email is null then return jsonb_build_object('ok', false, 'reason', 'confirm', 'error', 'Confirm your email first. Check your inbox for the link.'); end if;
  if p_agree is not true then return jsonb_build_object('ok', false, 'reason', 'agree', 'error', 'Tick the box to agree to the terms and the health information first.'); end if;
  if not public.path_basic_bought(v_email) then
    return jsonb_build_object('ok', false, 'reason', 'not_bought', 'error', 'We could not find a Discipline Path purchase for this email.');
  end if;
  if exists (select 1 from public.coaching_clients c where (c.user_id = v_uid or lower(c.email) = v_email) and c.status not in ('finished', 'cancelled')) then
    return jsonb_build_object('ok', false, 'reason', 'has_plan', 'error', 'You already have a plan. You can start this one when it finishes.');
  end if;
  -- The insert is the lock: two taps at once can only start it once.
  insert into public.coaching_path_claims (email) values (v_email) on conflict do nothing;
  if not found then return jsonb_build_object('ok', false, 'reason', 'used', 'error', 'You have already used your 12 weeks with this email.'); end if;
  insert into public.coaching_clients (email, name, tier, status, user_id, is_free, auto_end, from_path, last_open_at)
  values (v_email, left(v_name, 80), 'basic', 'awaiting_onboarding', v_uid, false, true, true, now());
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.claim_path_basic(boolean) from public, anon;
grant execute on function public.claim_path_basic(boolean) to authenticated;

-- Small changes to three functions that already exist. Each one stops with an error if the function isn't what this expects.
do $do$
declare
  d text;
  procedure_missing constant text := 'path-basic.sql: this function is not what was expected: ';
begin
  -- Their own daily limit for Beast AI: 20 uses each, outside the 300 a day the paying clients share.
  d := pg_get_functiondef('public.coach_ai_gate(bigint, text)'::regprocedure);
  if position('from_path' in d) = 0 then
    if position('select cc.id, cc.is_free into c' in d) = 0 or position(E'  else\n    select * into u from public.coach_ai_use(' in d) = 0 then raise exception '%coach_ai_gate', procedure_missing; end if;
    d := replace(d, 'select cc.id, cc.is_free into c', 'select cc.id, cc.is_free, cc.from_path into c');
    d := replace(d, E'  else\n    select * into u from public.coach_ai_use(', E'  elsif c.from_path then\n    select count(*) into v_n from public.coach_ai_calls a where a.client_id = p_client_id and a.day = v_day;\n    if v_n >= 20 then return jsonb_build_object(''allowed'', false, ''reason'', ''client''); end if;\n  else\n    select * into u from public.coach_ai_use(');
    execute d;
  end if;

  -- Buying Essential, Core or The Beast ends the included plan first. Buying Basic while it's still running is refused
  -- (and refunded by the webhook, as it is for any plan already open), because they already have it.
  d := pg_get_functiondef('public.coaching_create_from_purchase(text, text, text, text, integer, text, boolean, text, text, text, text, date)'::regprocedure);
  if position('from_path' in d) = 0 then
    if position('and c.status not in (''finished'', ''cancelled'') and not c.is_free' in d) = 0 or position('where lower(c.email) = v_email and c.is_free and c.status not in' in d) = 0 then raise exception '%coaching_create_from_purchase', procedure_missing; end if;
    d := replace(d, 'and c.status not in (''finished'', ''cancelled'') and not c.is_free', 'and c.status not in (''finished'', ''cancelled'') and not c.is_free and not (c.from_path and p_tier <> ''basic'')');
    d := replace(d, 'where lower(c.email) = v_email and c.is_free and c.status not in', 'where lower(c.email) = v_email and (c.is_free or c.from_path) and c.status not in');
    execute d;
  end if;

  -- Keeping Basic after the 12 weeks carries on with the same answers and the same plan.
  d := pg_get_functiondef('public.coaching_continue_basic(text, boolean)'::regprocedure);
  if position('from_path' in d) = 0 then
    if position('and c.is_free and c.status in' in d) = 0 or position('v_extra := greatest(0, least(30, f.start_date + 30 - v_today));' in d) = 0 then raise exception '%coaching_continue_basic', procedure_missing; end if;
    d := replace(d, 'and c.is_free and c.status in', 'and (c.is_free or c.from_path) and c.status in');
    d := replace(d, 'v_extra := greatest(0, least(30, f.start_date + 30 - v_today));', 'v_extra := case when f.is_free then greatest(0, least(30, f.start_date + 30 - v_today)) else 0 end;');
    execute d;
  end if;
end;
$do$;
