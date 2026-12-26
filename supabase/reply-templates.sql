-- Beast Coach Replies (/replies): saved templates (keywords, DM and comment replies) to fill a new auto reply in one tap.
-- Coach only. The page adds the starter templates the first time it opens. Run once in Supabase (SQL Editor). Safe to run again.
create table if not exists public.ig_reply_templates (
  id         bigint generated always as identity primary key,
  name       text not null unique check (char_length(name) between 1 and 40),
  keywords   text[] not null default '{}',
  dm_text    text not null default '' check (char_length(dm_text) <= 1000),
  replies    text[] not null default '{}',
  sort       int not null default 0,
  updated_at timestamptz not null default now()
);
alter table public.ig_reply_templates enable row level security;
revoke all on public.ig_reply_templates from anon;
grant select, insert, update, delete on public.ig_reply_templates to authenticated;
drop policy if exists "reply templates: coach full access" on public.ig_reply_templates;
create policy "reply templates: coach full access" on public.ig_reply_templates for all to authenticated
  using (public.is_coach()) with check (public.is_coach());
