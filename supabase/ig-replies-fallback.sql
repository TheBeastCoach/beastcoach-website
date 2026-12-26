-- Beast Coach Replies: when Instagram won't let us DM someone (their account doesn't accept messages), reply under
-- their comment instead, asking them to DM. Run once in Supabase (SQL Editor). Safe to run again.
alter table public.ig_rules add column if not exists fallback_on boolean not null default true;
alter table public.ig_rules add column if not exists fallback_text text not null default '' check (char_length(fallback_text) <= 300);
alter table public.ig_queue add column if not exists fallback boolean not null default false;
