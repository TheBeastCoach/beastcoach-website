// 12 weeks of Basic Beast with the Discipline Path (supabase/path-basic.sql), in real Postgres: who can start it, that it
// is once only, runs 84 days and ends by itself, and that it never touches the free places or the paying clients.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { PGlite } = require('@electric-sql/pglite');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const uid = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const SHIM = /const SHIM = `([\s\S]*?)`;/.exec(read('tests/coaching-portal-rls.test.js'))[1].replace('email_confirmed_at timestamptz', 'email_confirmed_at timestamptz, raw_user_meta_data jsonb');
const ANSWERS = eval('(' + /const ANSWERS = (\{[\s\S]*?\});/.exec(read('tests/free-month.test.js'))[1] + ')');
let db;
async function as(id, sql, p) { await db.exec('reset role'); await db.query("select set_config('request.jwt.claims', $1, false)", [id ? JSON.stringify({ sub: id, aal: 'aal1' }) : '']); await db.exec('set role ' + (id ? 'authenticated' : 'anon')); try { return (await db.query(sql, p)).rows; } finally { await db.exec('reset role'); } }
const root = async (sql, p) => { await db.exec('reset role'); return (await db.query(sql, p)).rows; };
const one = async p => Object.values((await p)[0])[0];
const claim = n => one(as(uid(n), 'select public.claim_path_basic(true)')), status = n => one(as(uid(n), 'select public.path_basic_status()'));
const onboard = n => one(as(uid(n), 'select public.submit_onboarding($1)', [ANSWERS]));
const row = async n => (await root('select * from public.coaching_clients where lower(email) = $1 order by id desc limit 1', [`p${n}@example.com`]))[0];
const buy = (n, sid) => root("insert into public.purchases (email, stripe_session_id, product) values ($1, $2, 'discipline-path')", [`p${n}@example.com`, sid || 'cs_' + n]);
const gate = (id, k) => one(root('select public.coach_ai_gate($1, $2)', [id, k || 'log']));
const pay = (n, tier, sid) => one(root("select public.coaching_create_from_purchase($1, $2, 'P', $3, 100, 'AUD', false, '', 'pi', null, null, current_date)", [sid, `p${n}@example.com`, tier]));

test.before(async () => {
  db = new PGlite(); await db.exec(SHIM);
  for (const f of ['coaching', 'coaching-portal', 'coaching-portal-4b', 'coaching-portal-4b2', 'coaching-portal-4c', 'coaching-portal-4c2', 'coaching-portal-4d', 'coaching-portal-4d2', 'free-month']) await db.exec(read('supabase/' + f + '.sql'));
  await db.exec(read('supabase/admin-emails.sql')); await db.exec(read('supabase/email-campaigns.sql').split(/^.*storage\.buckets/m)[0]);
  for (const f of ['free-month-2', 'free-month-3']) await db.exec(read('supabase/' + f + '.sql'));
  if (!(await root("select to_regclass('public.purchases') t"))[0].t) await db.exec('create table public.purchases (id uuid primary key default gen_random_uuid(), email text, stripe_session_id text, product text, created_at timestamptz default now())');
  await db.exec('alter table public.purchases add column if not exists stripe_session_id text; alter table public.purchases add column if not exists created_at timestamptz default now()');
  await db.exec(read('supabase/path-basic.sql')); await db.exec(read('supabase/path-basic.sql'));   // safe to run twice
  for (let n = 1; n <= 20; n++) await db.query('insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values ($1, $2, now(), $3)', [uid(n), `P${n}@Example.com`, { full_name: 'P ' + n }]);
});
test.after(async () => { if (db) await db.close(); });

test('only for people who bought the path itself, with the tick, once', async () => {
  assert.deepEqual(await status(1), { state: 'none' }); assert.equal((await claim(1)).reason, 'not_bought');
  await assert.rejects(as(null, 'select public.claim_path_basic(true)'), /permission denied/);
  await assert.rejects(as(uid(1), 'select * from public.coaching_path_claims'), /permission denied/); await assert.rejects(as(uid(1), "select public.path_basic_bought('p1@example.com')"), /permission denied/);
  await buy(1); assert.deepEqual(await status(1), { state: 'ready' });
  assert.equal((await one(as(uid(1), 'select public.claim_path_basic(false)'))).reason, 'agree');
  assert.equal((await claim(1)).ok, true); assert.equal((await claim(1)).reason, 'has_plan');
  const r = await row(1); assert.deepEqual([r.tier, r.is_free, r.auto_end, r.from_path, r.status, r.name], ['basic', false, true, true, 'awaiting_onboarding', 'P 1']);
  assert.equal((await status(1)).state, 'open');
  await as(uid(1), 'update public.coaching_clients set from_path = false, end_date = current_date + 999').catch(() => 0); assert.deepEqual([(await row(1)).from_path, (await row(1)).end_date], [true, null], 'they cannot change it themselves');
});
test('it runs 84 days from the day they answer the questions, then ends by itself and cannot be started again', async () => {
  assert.equal((await onboard(1)).ok, true); let r = await row(1); assert.equal(Math.round((r.end_date - r.start_date) / 864e5), 84);
  await root("update public.coaching_clients set start_date = start_date - 84, end_date = end_date - 84, activated_at = activated_at - interval '84 days' where id = $1", [r.id]);
  assert.equal(await one(as(uid(1), 'select public.can_log_on($1, current_date)', [r.id])), false);
  assert.equal((await status(1)).state, 'finished'); assert.equal((await row(1)).status, 'finished'); assert.equal((await claim(1)).reason, 'used');
  await as(uid(1), 'select public.delete_my_coaching_data()'); assert.equal((await claim(1)).reason, 'used', 'not even after deleting everything'); assert.equal((await status(1)).state, 'finished');
});
test('it never touches the free places, and they never touch it', async () => {
  await buy(2); await claim(2); assert.equal(await one(root('select public.free_taken()')), 0);
  assert.equal(await one(root('select public.free_offer_for($1)', [uid(2)])), false);
});
test('people on Core or The Beast get the path but not this, and someone on another plan waits for it to finish', async () => {
  assert.equal((await pay(3, 'core', 'cs_core')).ok, true); await buy(3, 'cs_core'); assert.equal((await status(3)).state, 'none');
  await pay(4, 'basic', 'cs_b4'); await root("update public.coaching_clients set user_id = $1 where lower(email) = 'p4@example.com'", [uid(4)]); await buy(4); assert.equal((await status(4)).state, 'other_plan'); assert.equal((await claim(4)).reason, 'has_plan');
  await root("update public.coaching_clients set status = 'finished' where lower(email) = 'p4@example.com'"); assert.equal((await claim(4)).ok, true);
});
test('Beast AI: 20 a day each, outside what paying clients share', async () => {
  await onboard(2); const r = await row(2); for (let i = 0; i < 20; i++) assert.equal((await gate(r.id)).allowed, true);
  assert.deepEqual(await gate(r.id), { allowed: false, reason: 'client' }); assert.equal((await root('select count(*)::int n from public.coach_ai_usage'))[0].n, 0, 'nothing taken from the shared limit');
  await pay(5, 'basic', 'cs_b5'); await root("update public.coaching_clients set user_id = $1 where lower(email) = 'p5@example.com'", [uid(5)]); await onboard(5); const p = await row(5);
  assert.equal(p.from_path, false); assert.equal((await gate(p.id)).allowed, true); assert.equal((await root('select n_used from public.coach_ai_usage where client_id = 0'))[0].n_used, 1, 'paying clients work as before');
});
test('moving up ends it, paying for Basic twice is refused, and keeping Basic afterwards carries the answers on', async () => {
  assert.deepEqual(await pay(2, 'basic', 'cs_x'), { ok: false, reason: 'already_open', existing_tier: 'basic' });
  assert.equal((await pay(2, 'core', 'cs_up')).ok, true); assert.equal((await root("select status from public.coaching_clients where lower(email) = 'p2@example.com' and from_path"))[0].status, 'finished');
  await onboard(4); await root("update public.coaching_clients set status = 'finished' where lower(email) = 'p4@example.com' and from_path");
  assert.equal((await pay(4, 'basic', 'cs_keep')).ok, true); assert.equal((await one(root("select public.coaching_continue_basic('cs_keep', false)"))).continued, true);
  const r = await row(4); assert.deepEqual([r.status, r.from_path, r.auto_end], ['active', false, false]); assert.ok(r.onboarding.age); assert.equal(Math.round((r.end_date - r.start_date) / 864e5), 84);
});
test('ending the offer closes it to new purchases only', async () => {
  await buy(6); await root("update public.coaching_path_offer set ends_at = now() + interval '1 second'"); await root("insert into public.purchases (email, stripe_session_id, product, created_at) values ('p7@example.com', 'cs_7', 'discipline-path', now() + interval '1 day')");
  assert.equal((await claim(6)).ok, true, 'they were promised it'); assert.equal((await claim(7)).reason, 'not_bought');
});
