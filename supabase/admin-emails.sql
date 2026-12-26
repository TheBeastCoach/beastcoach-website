-- Emails page (/emails): one list of every email we have, for the coach only.
-- Reads accounts, Beast Challenge profiles, coaching customers and clients, and purchases.
-- Every function checks is_coach() (coaching admin + authenticator code). Safe to run more than once.

alter table public.coaching_settings add column if not exists emails_seen_at timestamptz;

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
         bool_or(s.unsub),
         bool_or(s.consent)
    from s
   where s.e like '%@%'
   group by s.e
   order by min(s.t) desc;
end;
$$;

-- When the coach last opened the Emails page (for "new since you last looked").
create or replace function public.admin_emails_seen()
returns timestamptz
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_coach() then raise exception 'not allowed' using errcode = '42501'; end if;
  return (select s.emails_seen_at from public.coaching_settings s where s.id);
end;
$$;

create or replace function public.admin_mark_emails_seen()
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if not public.is_coach() then raise exception 'not allowed' using errcode = '42501'; end if;
  insert into public.coaching_settings (id, emails_seen_at) values (true, now())
  on conflict (id) do update set emails_seen_at = now();
end;
$$;

revoke all on function public.admin_email_list() from public, anon;
revoke all on function public.admin_emails_seen() from public, anon;
revoke all on function public.admin_mark_emails_seen() from public, anon;
grant execute on function public.admin_email_list() to authenticated;
grant execute on function public.admin_emails_seen() to authenticated;
grant execute on function public.admin_mark_emails_seen() to authenticated;
