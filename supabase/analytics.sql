-- Analytics hub (/analytics): Instagram account numbers saved every day, followers' age, gender and places, and
-- each story's numbers while it is up (stories disappear after 24 hours). Coach only.
-- The timer (api/instagram?action=run) fills these in; the page only reads them.
-- Run once in Supabase (SQL Editor). Safe to run again.

-- One row per Melbourne day: views, reach, profile visits, link taps, saves, shares, follows and unfollows...
create table if not exists public.ig_daily (
  day        date primary key,
  data       jsonb not null default '{}'::jsonb,
  followers  int,
  fetched_at timestamptz not null default now()
);

-- Followers by age, gender, country and city. One snapshot a week.
create table if not exists public.ig_audience (
  day       date not null,
  breakdown text not null check (breakdown in ('age', 'gender', 'country', 'city')),
  data      jsonb not null default '[]'::jsonb,
  primary key (day, breakdown)
);

-- Each story, saved every hour while it is up. thumb_path is a copy of its picture in the private content-images bucket.
create table if not exists public.ig_stories (
  media_id    text primary key,
  posted_at   timestamptz,
  media_type  text,
  caption     text,
  permalink   text,
  thumb_path  text,
  insights    jsonb not null default '{}'::jsonb,
  captured_at timestamptz not null default now()
);
create index if not exists ig_stories_posted on public.ig_stories (posted_at desc);

-- Bookkeeping for the timer: when it last ran each job, the latest follower count, 7 and 30 day totals.
create table if not exists public.ig_analytics_state (
  key        text primary key,
  value      jsonb,
  updated_at timestamptz not null default now()
);

-- Auto replies: a DM that Meta refuses because of its rate limit waits and tries again, up to 6 times.
alter table public.ig_queue add column if not exists attempts int not null default 0;

alter table public.ig_daily enable row level security;
alter table public.ig_audience enable row level security;
alter table public.ig_stories enable row level security;
alter table public.ig_analytics_state enable row level security;
revoke all on public.ig_daily, public.ig_audience, public.ig_stories, public.ig_analytics_state from anon;
grant select on public.ig_daily, public.ig_audience, public.ig_stories, public.ig_analytics_state to authenticated;

drop policy if exists "ig daily: coach reads" on public.ig_daily;
create policy "ig daily: coach reads" on public.ig_daily for select to authenticated using (public.is_coach());
drop policy if exists "ig audience: coach reads" on public.ig_audience;
create policy "ig audience: coach reads" on public.ig_audience for select to authenticated using (public.is_coach());
drop policy if exists "ig stories: coach reads" on public.ig_stories;
create policy "ig stories: coach reads" on public.ig_stories for select to authenticated using (public.is_coach());
drop policy if exists "ig analytics state: coach reads" on public.ig_analytics_state;
create policy "ig analytics state: coach reads" on public.ig_analytics_state for select to authenticated using (public.is_coach());
