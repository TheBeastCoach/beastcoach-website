-- Instagram auto reply, stage 1: a table that keeps every comment and DM event Meta sends to /api/ig-webhook.
-- Only the server (service role) reads or writes it. Safe to run more than once.
create table if not exists public.ig_events (
  id bigserial primary key,
  received_at timestamptz not null default now(),
  field text,
  payload jsonb not null
);

alter table public.ig_events enable row level security;
revoke all on public.ig_events from anon, authenticated;

create index if not exists ig_events_received_at on public.ig_events (received_at desc);
