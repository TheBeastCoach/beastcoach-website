-- Emails page, part 2: writing and sending emails, opt-outs and sent history. Coach only.
-- Run once in Supabase (SQL Editor). Safe to run again.
-- Needs supabase/admin-emails.sql (run before).

-- People who replied "no thanks". They are skipped in every send and shown as Opted out.
create table if not exists public.email_optouts (
  email      text primary key check (email = lower(trim(email)) and email like '%@%'),
  created_at timestamptz not null default now()
);

-- One row per email written and sent.
create table if not exists public.email_campaigns (
  id          bigint generated always as identity primary key,
  subject     text not null check (char_length(subject) between 1 and 200),
  blocks      jsonb not null,
  total       int not null default 0,
  created_at  timestamptz not null default now()
);

-- One row per person per email. The unique pair means nobody gets the same email twice.
create table if not exists public.email_outbox (
  id          bigint generated always as identity primary key,
  campaign_id bigint not null references public.email_campaigns(id) on delete cascade,
  email       text not null,
  first_name  text,
  status      text not null default 'queued' check (status in ('queued', 'sending', 'sent', 'failed', 'skipped')),
  claimed_at  timestamptz,
  sent_at     timestamptz,
  error       text,
  created_at  timestamptz not null default now(),
  unique (campaign_id, email)
);
alter table public.email_outbox add column if not exists claimed_at timestamptz;
create index if not exists email_outbox_queued on public.email_outbox (created_at) where status = 'queued';
create index if not exists email_outbox_sent_at on public.email_outbox (sent_at) where status = 'sent';

-- Only the server (service role) reads and writes these. Nothing is open to the browser.
alter table public.email_optouts enable row level security;
alter table public.email_campaigns enable row level security;
alter table public.email_outbox enable row level security;
revoke all on public.email_optouts from anon, authenticated;
revoke all on public.email_campaigns from anon, authenticated;
revoke all on public.email_outbox from anon, authenticated;

-- The coach marks someone opted out (or back in) from the Emails page.
create or replace function public.admin_set_optout(p_email text, p_out boolean)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare e text := lower(trim(p_email));
begin
  if not public.is_coach() then raise exception 'not allowed' using errcode = '42501'; end if;
  if e is null or e not like '%@%' then raise exception 'not an email'; end if;
  if p_out then
    insert into public.email_optouts (email) values (e) on conflict (email) do nothing;
    update public.email_outbox set status = 'skipped', error = 'Opted out' where email = e and status = 'queued';
  else
    delete from public.email_optouts where email = e;
  end if;
end;
$$;
revoke all on function public.admin_set_optout(text, boolean) from public, anon;
grant execute on function public.admin_set_optout(text, boolean) to authenticated;

-- The email list now also counts someone as opted out when they are in email_optouts.
create or replace function public.admin_email_list()
returns table (email text, name text, first_seen timestamptz, sources text[], confirmed boolean,
               last_sign_in timestamptz, unsubscribed boolean, marketing_consent boolean)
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
      from public.coaching_clients c where c.email is not null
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
         bool_or(s.consent)
    from s
   where s.e like '%@%'
   group by s.e
   order by min(s.t) desc;
end;
$$;

-- Pictures for emails, uploaded from the Emails page. Public to read (email apps must load them), only the coach uploads.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('email-images', 'email-images', true, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = true, file_size_limit = 5242880, allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];

drop policy if exists "email images: coach uploads" on storage.objects;
create policy "email images: coach uploads" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'email-images' and public.is_coach());
