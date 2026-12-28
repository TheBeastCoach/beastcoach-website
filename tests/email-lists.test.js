// The Emails page lists: everyone who signed up for the beta app, and accounts that never got confirmed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { PGlite } = require('@electric-sql/pglite');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const html = read('emails.html'), COACH = '00000000-0000-4000-8000-000000000099';
const FILTERS = new Function(/function has\(r, p\)[^\n]*/.exec(html)[0] + '\nconst isFree=()=>false,isNew=()=>false,isWeek=()=>false;\n' + /const FILTERS = \[[\s\S]*?\n\];/.exec(html)[0] + '\nreturn FILTERS;')();
const pick = k => FILTERS.find(f => f[0] === k);

test('each person lands in the right list, once', async () => {
  const db = new PGlite();
  await db.exec(/const SHIM = `([\s\S]*?)`;/.exec(read('tests/coaching-portal-rls.test.js'))[1].replace('email_confirmed_at timestamptz', 'email_confirmed_at timestamptz, raw_user_meta_data jsonb'));
  for (const f of ['coaching', 'coaching-portal', 'coaching-portal-4b', 'coaching-portal-4b2', 'coaching-portal-4c', 'coaching-portal-4c2', 'coaching-portal-4d', 'coaching-portal-4d2', 'admin-emails', 'email-campaigns', 'free-month', 'free-month-2', 'free-month-3']) await db.exec(f === 'email-campaigns' ? read('supabase/' + f + '.sql').split(/^.*storage\.buckets/m)[0] : read('supabase/' + f + '.sql'));
  await db.exec(`alter table auth.users add column if not exists last_sign_in_at timestamptz; alter table auth.users add column if not exists created_at timestamptz default now();
    create table if not exists public.beast_challenge_profiles (user_id uuid, first_name text, created_at timestamptz default now()); create table if not exists public.purchases (email text, product text, created_at timestamptz default now());
    create table public.early_access (id uuid default gen_random_uuid(), email text, created_at timestamptz default now());
    insert into public.early_access (email) values ('Beta@Only.com '), ('beta@only.com'), ('both@x.com'), ('');
    insert into auth.users (id, email, email_confirmed_at) values (gen_random_uuid(), 'both@x.com', now()), (gen_random_uuid(), 'stuck@x.com', null), ('${COACH}', 'coach@x.com', now());
    insert into public.coaching_admins (user_id) values ('${COACH}');`);
  await db.exec(read('supabase/email-lists.sql')); await db.exec(read('supabase/email-lists.sql'));   // safe to run twice
  const call = async (role, id) => { await db.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({ sub: id, aal: 'aal2' })]); await db.exec('set role ' + role); try { return (await db.query('select * from public.admin_email_list()')).rows; } finally { await db.exec('reset role'); } };
  const rows = await call('authenticated', COACH), list = k => rows.filter(pick(k)[2]).map(r => r.email);
  assert.deepEqual(list('beta').sort(), ['beta@only.com', 'both@x.com']); assert.deepEqual(list('stuck'), ['stuck@x.com']); assert.equal(rows.length, 4, 'nobody twice, no blanks');
  assert.ok(rows.find(r => r.email === 'both@x.com').sources.includes('Beta app sign-up'));
  await assert.rejects(call('authenticated', '00000000-0000-4000-8000-000000000001'), /not allowed/); await assert.rejects(call('anon', COACH), /permission denied/);
  await db.close();
});
test('the lists are named the way Stefan asked', () => { assert.equal(pick('beta')[1], 'Signed up for the beta app'); assert.equal(pick('stuck')[1], 'Account never confirmed'); });
