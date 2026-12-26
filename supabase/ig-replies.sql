-- Beast Coach Replies (Instagram auto reply), stage 2: the rules and the send queue.
-- Only the server (service role) reads or writes these tables; the admin page goes through /api/instagram,
-- which checks is_coach() (coaching admin + authenticator code) first. Safe to run more than once.
-- The every-minute timer is set up separately (its SQL holds a key, so it is not kept in this public repo).

create table if not exists public.ig_rules (
  id bigserial primary key,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  media_id text not null unique,          -- the reel
  media_caption text,
  media_thumb text,
  media_permalink text,
  keywords text[] not null default '{}',  -- empty = any comment on the reel
  dm_text text not null,                  -- the one DM, link pasted in
  reply_on boolean not null default false,
  replies text[] not null default '{}',   -- up to 3 comment replies, one picked at random
  delay_min integer not null default 2,   -- minutes
  delay_max integer not null default 6,
  active boolean not null default true
);

create table if not exists public.ig_queue (
  id bigserial primary key,
  created_at timestamptz not null default now(),
  rule_id bigint references public.ig_rules(id) on delete cascade,
  media_id text,
  comment_id text not null unique,        -- one DM per comment
  ig_user_id text,
  username text,
  comment_text text,
  send_at timestamptz not null,
  status text not null default 'queued' check (status in ('queued','sending','sent','failed','skipped')),
  sent_at timestamptz,
  reply_text text,
  error text,
  unique (rule_id, ig_user_id)            -- one DM per person per reel
);

create index if not exists ig_queue_due on public.ig_queue (status, send_at);
create index if not exists ig_queue_created on public.ig_queue (created_at desc);

alter table public.ig_rules enable row level security;
alter table public.ig_queue enable row level security;
revoke all on public.ig_rules from anon, authenticated;
revoke all on public.ig_queue from anon, authenticated;
