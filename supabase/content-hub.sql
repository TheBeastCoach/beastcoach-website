-- Content hub (/content): ideas, scripts, release dates and how each video did. Coach only.
-- Run once in Supabase (SQL Editor). Safe to run again.

create table if not exists public.content_items (
  id              bigint generated always as identity primary key,
  title           text not null default '' check (char_length(title) <= 200),
  status          text not null default 'idea' check (status in ('idea', 'rough', 'draft', 'complete', 'launched')),
  type            text check (type is null or char_length(type) <= 40),
  planned_date    date,
  posted_on       date,
  hook            text not null default '' check (char_length(hook) <= 1000),
  note            text not null default '' check (char_length(note) <= 4000),
  script          text not null default '' check (char_length(script) <= 20000),
  effects         jsonb not null default '[]'::jsonb,
  caption         text not null default '' check (char_length(caption) <= 2200),
  keyword         text not null default '' check (char_length(keyword) <= 120),
  media_id        text,
  media_permalink text,
  media_thumb     text,
  rating          int check (rating is null or rating between 0 and 5),
  how_it_went     text not null default '' check (char_length(how_it_went) <= 4000),
  next_time       text not null default '' check (char_length(next_time) <= 4000),
  my_numbers      jsonb not null default '{}'::jsonb,
  shots           text[] not null default '{}',
  insights        jsonb,
  insights_at     timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
-- Added later: the open loop (curiosity loop) box. Safe to run again.
alter table public.content_items add column if not exists open_loop text not null default '' check (char_length(open_loop) <= 1000);

create index if not exists content_items_planned on public.content_items (planned_date);
create index if not exists content_items_media on public.content_items (media_id) where media_id is not null;

-- One snapshot of a linked reel's numbers per day, for the views-over-time chart.
create table if not exists public.content_insights (
  item_id    bigint not null references public.content_items(id) on delete cascade,
  day        date not null,
  data       jsonb not null,
  created_at timestamptz not null default now(),
  primary key (item_id, day)
);

create or replace function public.content_touch() returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end; $$;
drop trigger if exists content_items_touch on public.content_items;
create trigger content_items_touch before update on public.content_items for each row execute function public.content_touch();

-- The coach (admin with an authenticator code) reads and writes from the Content page. Nobody else sees anything.
alter table public.content_items enable row level security;
alter table public.content_insights enable row level security;
revoke all on public.content_items from anon;
revoke all on public.content_insights from anon;
grant select, insert, update, delete on public.content_items to authenticated;
grant select on public.content_insights to authenticated;
drop policy if exists "content: coach full access" on public.content_items;
create policy "content: coach full access" on public.content_items for all to authenticated
  using (public.is_coach()) with check (public.is_coach());
drop policy if exists "content insights: coach reads" on public.content_insights;
create policy "content insights: coach reads" on public.content_insights for select to authenticated
  using (public.is_coach());

-- Screenshots (insights, retention). Private: only the coach can upload, see or remove them.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('content-images', 'content-images', false, 8388608, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = false, file_size_limit = 8388608, allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];
drop policy if exists "content images: coach reads" on storage.objects;
create policy "content images: coach reads" on storage.objects for select to authenticated
  using (bucket_id = 'content-images' and public.is_coach());
drop policy if exists "content images: coach uploads" on storage.objects;
create policy "content images: coach uploads" on storage.objects for insert to authenticated
  with check (bucket_id = 'content-images' and public.is_coach());
drop policy if exists "content images: coach removes" on storage.objects;
create policy "content images: coach removes" on storage.objects for delete to authenticated
  using (bucket_id = 'content-images' and public.is_coach());

-- Added later: Claude chat per idea, and "My playbook" (what works for Stefan), read by Claude on every request.
alter table public.content_items add column if not exists ai_chat jsonb not null default '[]'::jsonb;
create table if not exists public.content_settings (
  id         boolean primary key default true check (id),
  playbook   text not null default '' check (char_length(playbook) <= 8000),
  updated_at timestamptz not null default now()
);
alter table public.content_settings enable row level security;
revoke all on public.content_settings from anon;
grant select, insert, update on public.content_settings to authenticated;
drop policy if exists "content settings: coach full access" on public.content_settings;
create policy "content settings: coach full access" on public.content_settings for all to authenticated
  using (public.is_coach()) with check (public.is_coach());
