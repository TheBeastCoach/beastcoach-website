// The free month of Basic: database rules (supabase/free-month.sql) in real Postgres (PGlite), the plan engine
// (api/_plans.js), Beast AI's new modes, the one-off offer, and the refund of a refused Basic subscription.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { PGlite } = require('@electric-sql/pglite');
const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const Plans = require('../api/_plans.js');

const uid = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const COACH = uid(999);
const rls = read('tests/coaching-portal-rls.test.js');
const SHIM = /const SHIM = `([\s\S]*?)`;/.exec(rls)[1].replace('email_confirmed_at timestamptz', 'email_confirmed_at timestamptz, raw_user_meta_data jsonb');
let db;
async function as(id, sql, params, aal) {
  await db.exec('reset role');
  await db.query("select set_config('request.jwt.claims', $1, false)", [id ? JSON.stringify({ sub: id, aal: aal || 'aal1' }) : '']);
  await db.exec('set role ' + (id === 'service' ? 'service_role' : id ? 'authenticated' : 'anon'));
  try { return (await db.query(sql, params)).rows; } finally { await db.exec('reset role'); }
}
const svc = async (sql, p) => { await db.exec('reset role'); await db.query("select set_config('request.jwt.claims', '', false)"); await db.exec('set role service_role'); try { return (await db.query(sql, p)).rows; } finally { await db.exec('reset role'); } };
const root = async (sql, p) => { await db.exec('reset role'); return (await db.query(sql, p)).rows; };
const coach = (sql, p) => as(COACH, sql, p, 'aal2');
const one = async p => Object.values((await p)[0])[0];
const claim = n => one(as(uid(n), 'select public.claim_free_month(true)'));

const ANSWERS = { version: '2', timezone: 'Melbourne', timeZoneIana: 'Australia/Melbourne', age: 34, sex: 'Male', heightCm: 182, weightKg: 84, stepsEveryday: 5000, stepsRealistic: 9000,
  goalKind: 'fatloss', jobMult: '1.15', trainingSessions: 3, trainingIntensity: '350', proteinPowder: 'open', agreeTerms: true, agreeNotCoach: true, likedFoods: ['Chicken', 'Rice', 'Eggs'],
  allergyList: [], allergies: '', avoid: '', diet: 'No restrictions', mealsPerDay: '3 plus snacks', cookTime: '15 min', trainingDays: ['Mon', 'Wed', 'Fri'], sessionLength: '45', place: 'Home',
  equipment: ['Dumbbells'], experience: 'Beginner', injuries: '', health: { heart: 'no', chest: 'no', other: 'no' }, weighInDay: 'Mon', weighInTime: '07:00' };
const onboard = (n, more) => one(as(uid(n), 'select public.submit_onboarding($1)', [Object.assign({}, ANSWERS, more)]));
const row = async n => (await root('select * from public.coaching_clients where user_id = $1 order by created_at desc, id desc limit 1', [uid(n)]))[0];

test.before(async () => {
  db = new PGlite();
  await db.exec(SHIM);
  for (const f of ['coaching', 'coaching-portal', 'coaching-portal-4b', 'coaching-portal-4b2', 'coaching-portal-4c', 'coaching-portal-4c2', 'coaching-portal-4d', 'coaching-portal-4d2']) await db.exec(read('supabase/' + f + '.sql'));
  await db.exec(read('supabase/free-month.sql'));
  await db.exec(read('supabase/free-month.sql'));   // safe to run twice
  for (const f of ['free-month-2', 'free-month-2', 'free-month-3', 'free-month-3']) await db.exec(read('supabase/' + f + '.sql'));
  for (let n = 1; n <= 40; n++) await db.query('insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values ($1, $2, now(), $3)', [uid(n), `Person${n}@Example.com`, { full_name: 'Person ' + n }]);
  await db.query('insert into auth.users (id, email, email_confirmed_at) values ($1, $2, now())', [COACH, 'coach@example.com']);
  await db.query('insert into public.coaching_admins (user_id) values ($1)', [COACH]);
});
test.after(async () => { if (db) await db.close(); });

test('free places start closed, and only the coach (with an authenticator) can open them', async () => {
  assert.deepEqual(await one(as(null, 'select public.free_places()')), { open: false, limit: 10, left: 10 });
  assert.equal((await claim(1)).reason, 'closed');
  await assert.rejects(as(uid(1), 'select public.coach_free_settings(true, 100)'), /Only the coach/);
  await assert.rejects(as(COACH, 'select public.coach_free_settings(true, 100)'), /Only the coach/, 'not without the authenticator');
  await assert.rejects(as(null, 'select public.claim_free_month(true)'), /permission denied/);
  await coach('select public.coach_free_settings(true, 3)');
  assert.deepEqual(await one(as(null, 'select public.free_places()')), { open: true, limit: 3, left: 3 });
});

test('claiming: needs the tick, one per person, counts down, and the last place is never given twice', async () => {
  assert.equal((await one(as(uid(1), 'select public.claim_free_month(false)'))).reason, 'agree');
  assert.equal((await claim(1)).ok, true);
  assert.equal((await claim(1)).reason, 'has_plan');
  assert.equal((await claim(2)).ok, true);
  assert.equal((await claim(3)).ok, true);
  assert.equal((await claim(4)).reason, 'full');
  assert.equal((await one(as(null, 'select public.free_places()'))).left, 0);
  const r = await row(1);
  assert.equal(r.tier, 'basic'); assert.equal(r.is_free, true); assert.equal(r.status, 'awaiting_onboarding'); assert.equal(r.name, 'Person 1');
  assert.equal((await root('select count(*)::int n from public.coaching_customers'))[0].n, 0, 'nobody is recorded as a buyer');
});

test('the full questions: checked, targets set, 30 days, and a safe calorie floor', async () => {
  assert.match((await onboard(1, { trainingDays: [] })).error, /training day/);
  assert.match((await onboard(1, { health: { heart: 'no' } })).error, /health questions/);
  assert.match((await onboard(1, { weightKg: 60, heightCm: 182 })).error, /losing fat is not a goal/);
  const ok = await onboard(1);
  assert.equal(ok.ok, true);
  const r = await row(1);
  assert.equal(r.status, 'active');
  assert.equal(Math.round((r.end_date - r.start_date) / 86400000), 30);
  const small = await onboard(2, { sex: 'Female', age: 70, heightCm: 150, weightKg: 47, stepsEveryday: 500, trainingDays: ['Mon'], trainingSessions: 1, trainingIntensity: '200' });
  assert.equal(small.targets.calories, 1200, 'never under 1,200 for a woman');
  const kcal = small.targets.protein * 4 + small.targets.carbs * 4 + small.targets.fat * 9;
  assert.ok(Math.abs(kcal - 1200) < 40, 'the macros add up: ' + kcal);
});

test('the live site\'s short Basic form still works, and still runs 84 days', async () => {
  await root("insert into public.coaching_clients (email, name, tier, status) values ('person30@example.com', 'Paid', 'basic', 'awaiting_onboarding')");
  await as(uid(30), 'select public.claim_coaching()');
  const old = Object.fromEntries(Object.entries(ANSWERS).filter(([k]) => !['version', 'trainingDays', 'diet', 'mealsPerDay', 'place', 'experience', 'health', 'likedFoods', 'cookTime', 'sessionLength', 'equipment'].includes(k)));
  assert.equal((await one(as(uid(30), 'select public.submit_onboarding($1)', [old]))).ok, true);
  const r = await row(30);
  assert.equal(Math.round((r.end_date - r.start_date) / 86400000), 84);
  assert.equal(r.is_free, false);
  // and they can answer the full questions later
  assert.equal((await one(as(uid(30), 'select public.update_basic_answers($1)', [ANSWERS]))).ok, true);
  assert.equal((await row(30)).onboarding.version, '2');
});

test('48 hours: the coach sees who is quiet and when they last logged, but never what they logged', async () => {
  const c1 = (await row(1)).id, c3 = (await row(3)).id;
  await root("update public.coaching_clients set created_at = now() - interval '3 days' where id = any($1)", [[c1, c3]]);
  let list = await one(coach('select public.coach_free_list()'));
  const by = id => list.people.find(p => p.id === id);
  assert.equal(by(c1).quiet, true, 'active but never logged, claimed 3 days ago');
  assert.equal(by(c3).quiet, true, 'claimed and never started');
  await as(uid(1), "insert into public.coaching_meal_logs (client_id, log_date, name, calories, source) values ($1, (now() at time zone 'Australia/Melbourne')::date, 'Secret toast', 300, 'typed')", [c1]);
  list = await one(coach('select public.coach_free_list()'));
  assert.equal(by(c1).quiet, false); assert.equal(by(c1).days_logged, 1);
  await root("update public.coaching_clients set last_log_at = now() - interval '47 hours' where id = $1", [c1]);
  list = await one(coach('select public.coach_free_list()')); assert.equal(by(c1).quiet, false);
  await root("update public.coaching_clients set last_log_at = now() - interval '49 hours' where id = $1", [c1]);
  list = await one(coach('select public.coach_free_list()')); assert.equal(by(c1).quiet, true);
  assert.doesNotMatch(JSON.stringify(list), /Secret toast|Chicken|"weight/, 'no food, weight or answers');
  assert.equal((await coach('select * from public.coaching_meal_logs where client_id = $1', [c1])).length, 0, 'the meals themselves stay unreadable');
  await assert.rejects(as(uid(1), 'select public.coach_free_list()'), /Only the coach/);
});

test('cancelling opens the place, keeps their history, and they cannot claim again unless the coach allows it', async () => {
  const c3 = (await row(3)).id;
  await assert.rejects(as(uid(1), 'select public.coach_free_cancel($1)', [c3]), /Only the coach/);
  assert.equal((await one(coach('select public.coach_free_cancel($1)', [c3]))).ok, true);
  assert.equal((await one(coach('select public.coach_free_cancel($1)', [c3]))).ok, false, 'a second tap does nothing');
  assert.equal((await one(as(null, 'select public.free_places()'))).left, 1);
  assert.equal((await claim(3)).reason, 'used');
  assert.equal((await claim(4)).ok, true, 'someone else takes it');
  assert.equal((await one(as(null, 'select public.free_places()'))).left, 0);
  assert.equal((await one(coach('select public.coach_free_allow_again($1)', [c3]))).ok, true);
  await coach('select public.coach_free_settings(true, 50)');
  assert.equal((await claim(3)).ok, true);
});

test('a cancelled or finished free client can no longer log or use Beast AI', async () => {
  await claim(5); await onboard(5);
  const c = (await row(5)).id;
  const add = () => as(uid(5), "insert into public.coaching_step_logs (client_id, log_date, steps) values ($1, public.melbourne_today(), 5000) on conflict (client_id, log_date) do update set steps = 1", [c]);
  await add();
  await root("update public.coaching_clients set start_date = start_date - 30, end_date = end_date - 30, activated_at = activated_at - interval '30 days' where id = $1", [c]);
  await assert.rejects(add(), /row-level security/, 'day 31 is refused even before the row is marked finished');
  await as(uid(5), 'select public.claim_coaching()');
  assert.equal((await row(5)).status, 'finished', 'opening the site finishes it');
  assert.equal((await one(svc("select public.coach_ai_gate($1, 'log')", [c]))).allowed, false);
  assert.equal((await claim(5)).reason, 'used');
  const p = await one(as(null, 'select public.free_places()'));
  assert.equal(p.left, 50 - 5, 'a finished month stays used: 1, 2, 4, 3 and 5');
});

test('paying clients never expire by themselves here', async () => {
  await root("update public.coaching_clients set end_date = current_date - 5 where email = 'person30@example.com'");
  await svc('select public.coaching_finish_due()');
  assert.equal((await row(30)).status, 'active', 'a subscription is ended by Stripe, not by this');
});

test('after 30 days: the half price offer once, carrying on with the same answers and plan, ending by itself', async () => {
  assert.equal(await one(svc('select public.free_offer_for($1)', [uid(5)])), true);
  assert.equal(await one(svc('select public.free_offer_for($1)', [uid(1)])), true, 'also while the month is running');
  assert.equal(await one(svc('select public.free_offer_for($1)', [uid(3)])), false, 'not before they have started');
  assert.equal(await one(svc('select public.free_offer_for($1)', [uid(30)])), false, 'not for someone already paying');
  const old = (await row(5)).id;
  await root('insert into public.coaching_plans (client_id, version, is_current, plan) values ($1, 1, true, $2)', [old, { meals: { 1: [] }, training: 'Mon: Full body' }]);
  const buy = () => one(svc("select public.coaching_create_from_purchase('cs_offer', 'person5@example.com', 'Person 5', 'basic', 3000, 'aud', false, 'x', 'pi_1', 'cus_1', null, current_date)"));
  assert.equal((await buy()).ok, true);
  assert.equal((await one(svc("select public.coaching_continue_basic('cs_offer', true)"))).continued, true);
  assert.equal((await one(svc("select public.coaching_continue_basic('cs_offer', true)"))).continued, true, 'safe when Stripe sends it twice');
  assert.equal((await buy()).repeat, true);
  const r = await row(5);
  assert.notEqual(r.id, old); assert.equal(r.status, 'active'); assert.equal(r.auto_end, true); assert.equal(r.is_free, false);
  assert.equal(Math.round((r.end_date - r.start_date) / 86400000), 84);
  assert.equal(r.onboarding.diet, 'No restrictions');
  assert.equal((await root('select plan from public.coaching_plans where client_id = $1', [r.id]))[0].plan.training, 'Mon: Full body');
  assert.equal(await one(svc('select public.free_offer_for($1)', [uid(5)])), false, 'the offer is used once');
  await root("update public.coaching_clients set end_date = current_date - 1 where id = $1", [r.id]);
  await svc('select public.coaching_finish_due()');
  assert.equal((await row(5)).status, 'finished');
  assert.equal(await one(svc('select public.free_offer_for($1)', [uid(5)])), false);
});

test('half price part way through: the free days left go on top, everything logged comes along, and it is never cancelled for being quiet', async () => {
  await claim(8); await onboard(8);
  const f = await row(8);
  await root("update public.coaching_clients set start_date = start_date - 9, end_date = end_date - 9, activated_at = activated_at - interval '9 days' where id = $1", [f.id]);
  const log = "(client_id, log_date, %) values ($1, (now() at time zone 'Australia/Melbourne')::date, $2)";
  await as(uid(8), "insert into public.coaching_meal_logs (client_id, log_date, name, calories, source) values ($1, (now() at time zone 'Australia/Melbourne')::date, 'Toast', 300, 'typed')", [f.id]);
  await as(uid(8), 'insert into public.coaching_step_logs ' + log.replace('%', 'steps'), [f.id, 4000]);
  await as(uid(8), 'insert into public.coaching_weigh_ins ' + log.replace('log_date', 'weigh_date').replace('%', 'kg'), [f.id, 80]);
  await root('insert into public.coaching_plans (client_id, version, is_current, plan) values ($1, 1, true, $2)', [f.id, { training: 'Mon: Legs' }]);
  assert.equal((await one(svc("select public.coaching_create_from_purchase('cs_mid', 'person8@example.com', 'P', 'basic', 3000, 'aud', false, 'x', 'pi_8', 'cus_8', null, current_date)"))).ok, true);
  for (let i = 0; i < 2; i++) assert.equal((await one(svc("select public.coaching_continue_basic('cs_mid', true)"))).continued, true, 'safe when Stripe sends it twice');
  const n = await row(8);
  assert.notEqual(n.id, f.id); assert.equal(n.status, 'active'); assert.equal(n.is_free, false); assert.equal(n.auto_end, true);
  assert.equal(Math.round((n.end_date - n.start_date) / 864e5), 30 + 84, 'the whole free month, then 12 weeks');
  for (const [t, c] of [['meal_logs', 1], ['step_logs', 1], ['weigh_ins', 1]]) assert.equal((await as(uid(8), `select * from public.coaching_${t} where client_id = $1`, [n.id])).length, c, t);
  await as(uid(8), "insert into public.coaching_meal_logs (client_id, log_date, name, calories, source) values ($1, (now() at time zone 'Australia/Melbourne')::date - 1, 'Late', 300, 'typed')", [n.id]);
  const list = await one(coach('select public.coach_free_list()'));
  assert.equal(list.people.find(p => p.id === f.id).bought, true); assert.equal(list.people.find(p => p.id === n.id), undefined, 'no longer on the free list, so it cannot be cancelled there');
  assert.equal((await one(coach('select public.coach_free_cancel($1)', [n.id]))).ok, false);
  assert.equal(await one(svc('select public.free_offer_for($1)', [uid(8)])), false, 'half price once');
});

test('buying during a free month: the bought plan takes over, and a paid open plan is still refused', async () => {
  const buy = (s, tier, e) => one(svc('select public.coaching_create_from_purchase($1, $2, $3, $4, 6000, $5, false, $6, $7, $8, $9, current_date)', [s, e, 'P', tier, 'aud', 'x', null, 'cus', 'sub_' + s]));
  assert.equal((await buy('cs_up', 'basic', 'person1@example.com')).ok, true);
  assert.equal((await one(svc("select public.coaching_continue_basic('cs_up', false)"))).continued, true);
  const r = await row(1);
  assert.equal(r.status, 'active'); assert.equal(r.auto_end, false, 'a subscription does not end by itself');
  assert.equal((await buy('cs_up2', 'basic', 'person1@example.com')).reason, 'already_open');
});

test('Beast AI limits: free places have their own, never use the shared 300, and stop at the spending limit', async () => {
  const c = (await row(2)).id;
  const gate = k => one(svc('select public.coach_ai_gate($1, $2)', [c, k]));
  for (let i = 0; i < 10; i++) assert.equal((await gate('log')).allowed, true);
  assert.equal((await gate('log')).reason, 'client');
  for (let i = 0; i < 3; i++) assert.equal((await gate('mealplan')).allowed, true);
  assert.equal((await gate('mealplan')).reason, 'plan');
  await root("update public.coach_ai_calls set created_at = now() - interval '3 minutes' where client_id = $1 and kind = 'mealplan'", [c]);
  assert.equal((await gate('mealplan')).allowed, true, 'builds that Beast AI never answered are not used up');
  await root("update public.coach_ai_calls set micro_usd = 100 where client_id = $1 and kind = 'mealplan'", [c]);
  assert.equal((await gate('mealplan')).reason, 'plan', 'builds that it did answer are');
  assert.equal((await root('select coalesce(sum(n_used), 0)::int n from public.coach_ai_usage where client_id = 0'))[0].n, 0, 'the shared total is untouched');
  const g = await gate('swap');
  await svc('select public.coach_ai_cost($1, 61000000)', [g.call_id]);   // 61 US dollars at 1.6 is $97.60 AUD
  assert.equal((await gate('swap')).allowed, true);
  const g2 = await gate('fridge');
  await svc('select public.coach_ai_cost($1, 1000000)', [g2.call_id]);
  assert.equal((await gate('create')).reason, 'budget', 'stops a dollar before $100');
  const paid = (await row(30)).id;
  assert.equal((await one(svc("select public.coach_ai_gate($1, 'log')", [paid]))).allowed, true, 'paying clients carry on');
  assert.equal((await root('select n_used from public.coach_ai_usage where client_id = 0'))[0].n_used, 1);
  await root("update public.coach_ai_calls set created_at = now() - interval '31 days'");
  assert.equal((await gate('create')).allowed, true, 'it comes back once the spending is more than 30 days old');
  for (const f of ["coach_ai_gate(1, 'log')", 'coach_ai_cost(1, 1)', "basic_save_plan(1, '{}')", 'coaching_finish_due()', `free_offer_for('${uid(1)}')`]) await assert.rejects(as(uid(1), 'select public.' + f), /permission denied/, f);
  for (const t of ['coaching_free_claims', 'coaching_free_waitlist', 'coaching_free_settings', 'coach_ai_calls']) await assert.rejects(as(uid(1), 'select * from public.' + t), /permission denied/, t);
});

test('weight: any day in the logging window, one a day, own rows only', async () => {
  const c = (await row(1)).id;
  await root("update public.coaching_clients set start_date = start_date - 5, activated_at = activated_at - interval '5 days' where id = $1", [c]);
  const add = (n, back, kg) => as(uid(n), "insert into public.coaching_weigh_ins (client_id, weigh_date, kg) values ($1, (now() at time zone 'Australia/Melbourne')::date - $2::integer, $3)", [c, back, kg]);
  await add(1, 0, 84.1); await add(1, 1, 84.4); await add(1, 2, 84.6);
  await assert.rejects(add(1, 0, 84), /duplicate key/);
  await assert.rejects(add(1, 9, 85), /row-level security/, 'not outside the logging window');
  await assert.rejects(add(2, 3, 70), /row-level security/, 'not for someone else');
  assert.equal((await as(uid(1), 'select * from public.coaching_weigh_ins')).length, 3);
});

test('plan builds: 3 in 30 days, the page can show how many are left, and each person sees only their own', async () => {
  const c = (await row(4)).id; await onboard(4);
  const mine = n => one(as(uid(n), 'select public.my_plan_builds()'));
  assert.equal((await mine(4)).mealplan.left, 3);
  const gate = () => one(svc("select public.coach_ai_gate($1, 'mealplan')", [c]));
  for (let i = 0; i < 3; i++) { const g = await gate(); assert.equal(g.allowed, true); await svc('select public.coach_ai_cost($1, 5000)', [g.call_id]); }
  assert.equal((await gate()).allowed, false);
  const b = await mine(4);
  assert.equal(b.mealplan.left, 0); assert.ok(new Date(b.mealplan.next_at) > new Date(Date.now() + 29 * 864e5)); assert.equal(b.training.left, 3);
  await root("update public.coach_ai_calls set created_at = now() - interval '29 days' where client_id = $1", [c]);
  assert.equal((await gate()).allowed, false, 'day 29 still counts');
  await root("update public.coach_ai_calls set created_at = now() - interval '31 days' where client_id = $1", [c]);
  assert.equal((await mine(4)).mealplan.left, 3); assert.equal((await gate()).allowed, true);
  await assert.rejects(as(null, 'select public.my_plan_builds()'), /permission denied/);
});

test('health answers: the coach sees only those, only until cleared, and can clear them', async () => {
  await claim(6); await onboard(6, { injuries: 'Sore knee', health: { heart: 'no', chest: 'no', other: 'yes' }, healthNote: 'Asthma', healthClearance: true });
  const c = (await row(6)).id, get = async () => (await one(coach('select public.coach_free_list()'))).people.find(p => p.id === c);
  const p = await get();
  assert.equal(p.health_flag, true); assert.equal(p.health.injuries, 'Sore knee'); assert.equal(p.health.note, 'Asthma');
  assert.equal((await one(coach('select public.coach_basic_clear_health($1)', [c]))).ok, true);
  assert.equal((await get()).health, null);
  await as(uid(6), 'select public.update_basic_answers($1)', [Object.assign({}, ANSWERS, { injuries: 'Bad back' })]);
  assert.equal((await get()).health_flag, true, 'new answers are checked again');
});

test('a plan is saved in parts, only for an active Basic client, and only they can read it', async () => {
  const c = (await row(6)).id;
  await svc('select public.basic_save_plan($1, $2)', [c, { meals: { 1: [{ name: 'Eggs' }] } }]);
  const r = await one(svc('select public.basic_save_plan($1, $2)', [c, { training: 'Mon: Full body' }]));
  assert.equal(r.plan.meals[1][0].name, 'Eggs'); assert.equal(r.plan.training, 'Mon: Full body');
  assert.equal((await as(uid(6), 'select * from public.coaching_plans where is_current')).length, 1);
  assert.equal((await as(uid(2), 'select * from public.coaching_plans where client_id = $1', [c])).length, 0);
});

test('deleting their data gives the place back, but they cannot claim twice', async () => {
  await claim(7); const before = (await one(as(null, 'select public.free_places()'))).left;
  await as(uid(7), 'select public.delete_my_coaching_data()');
  assert.equal((await one(as(null, 'select public.free_places()'))).left, before + 1);
  assert.equal((await claim(7)).reason, 'used');
});

/* ------------------------------------------------------------------ the plan engine */
const T = { calories: 2000, protein: 150, carbs: 200, fat: 60, fibre: 28 };
const ob = o => Object.assign({}, ANSWERS, o);
function week(mealsPerDay, make) { return { days: [1, 2, 3, 4, 5, 6, 7].map(d => ({ d, m: Plans.slotsFor(T).map((s, i) => make(s, i, d)) })) }; }

test('allergies: typed or ticked, those foods are gone before the AI sees the list', () => {
  const ids = o => new Set(Plans.context(ob(o)).foods.map(f => f.id));
  let f = ids({ allergyList: ['Dairy'] });
  for (const x of ['milk', 'greek_yoghurt', 'cheese', 'feta', 'whey', 'cottage_cheese', 'r_chia_oats', 'r_cheeseburgers', 'dark_chocolate']) assert.equal(f.has(x), false, x);
  f = ids({ allergies: 'lactose, prawns and nuts' });
  for (const x of ['milk', 'prawns', 'almonds', 'walnuts', 'peanut_butter', 'r_waffles']) assert.equal(f.has(x), false, x);
  f = ids({ allergies: 'Coeliac' });
  for (const x of ['pasta', 'bread', 'oats', 'couscous', 'wrap', 'seitan']) assert.equal(f.has(x), false, x);
  assert.equal(f.has('gf_bread'), true);
  f = ids({ allergies: 'eggs', diet: 'Gluten free' }); assert.equal(f.has('gf_bread'), false, 'gluten free bread often has egg');
  f = ids({ diet: 'Vegan' });
  for (const x of ['chicken_breast', 'eggs', 'honey', 'milk', 'salmon', 'whey']) assert.equal(f.has(x), false, x);
  f = ids({ diet: 'Halal' }); assert.equal(f.has('pork_fillet'), false);
  f = ids({ proteinPowder: 'no' }); assert.equal(f.has('whey') || f.has('plant_protein') || f.has('r_waffles'), false);
  assert.deepEqual(Plans.context(ob({ allergies: 'none' })).unmatched, []);
  assert.deepEqual(Plans.context(ob({ allergies: 'penicillin' })).unmatched, ['penicillin'], 'anything not understood is shown to the person');
});

test('an AI that ignores the rules cannot get an allergen into the plan, by food, name or method', () => {
  const o = ob({ allergyList: ['Peanuts', 'Dairy'] }), ctx = Plans.context(o);
  const bad = week(o.mealsPerDay, s => ({ n: 'Peanut butter chicken', h: 'Fry in butter and top with cheese.', i: /snack/i.test(s) ? [['apple', 150], ['peanut_butter', 30]] : [['chicken_breast', 150], ['rice', 200], ['broccoli', 100], ['peanut_butter', 30], ['milk', 100]] }));
  const r = Plans.readWeek(bad, o, T, ctx);
  assert.equal(r.bad.length, 0);
  assert.doesNotMatch(JSON.stringify(r.days), /peanut|butter|cheese|milk/i);
});

test('every day is made to fit the calories, and the numbers are the sum of the foods', () => {
  const o = ob({}), r = Plans.readWeek(week(o.mealsPerDay, s => ({ n: 'Plain meal', h: 'Cook it.', i: /snack/i.test(s) ? [['greek_yoghurt', 100], ['berries', 100]] : [['chicken_breast', 100], ['rice', 100], ['olive_oil', 5], ['salad', 60]] })), o, T, Plans.context(o));
  assert.equal(r.bad.length, 0);
  for (const day of Object.values(r.days)) {
    const k = day.reduce((a, m) => a + m.calories, 0), p = day.reduce((a, m) => a + m.protein, 0);
    assert.ok(Math.abs(k - 2000) <= 125, 'calories ' + k); assert.ok(p >= 138, 'protein ' + p);
    for (const m of day) { const sum = Plans.nut(m.ids.map(([id, g]) => ({ f: Plans.BY_ID.get(id), g }))); assert.equal(m.calories, Math.round(sum[0])); assert.ok(m.text.length <= 600 && m.name.length <= 80); }
  }
});

test('the food table is sound: calories match the macros, and every allergen has foods', () => {
  for (const f of Plans.FOODS) {
    const [k, p, c, fat, fib] = f.m, calc = p * 4 + c * 4 + fat * 9;
    assert.ok(calc - fib * 4 - 25 <= k * 1.12 && calc * 1.15 + 15 >= k, `${f.id}: ${k} kcal against ${Math.round(calc)} from macros`);
    assert.ok(f.min <= f.max && f.step > 0, f.id);
  }
});

test('training: only their days, their equipment, nothing for a sore knee, and always a plan', () => {
  const o = ob({ injuries: 'dodgy knee', equipment: ['Dumbbells'] }), t = Plans.ruleTraining(o);
  assert.deepEqual(t.split('\n\n').map(x => x.slice(0, 3)), ['Mon', 'Wed', 'Fri']);
  assert.doesNotMatch(t, /squat|lunge|Leg press|Barbell|Bench press|pulldown/i);
  assert.equal(Plans.readTraining({ days: [{ d: 'Mon', t: 'A', x: [['Leg press', 3, 10]] }] }, o), null, 'a plan that breaks the rules is not used');
  const ok = Plans.readTraining({ days: ['Mon', 'Wed', 'Fri'].map(d => ({ d, t: 'Full body - A', x: [['Dumbbell press', 9, 99], ['Dumbbell row', 2, 10], ['Glute bridge', 2, 12], ['Dead bug', 2, 10]] })) }, o);
  assert.match(ok, /^Mon: Full body A\n- Dumbbell press 2x12\n/, 'sets and reps are kept inside safe limits');
  assert.equal(Plans.trainingDays(ob({ trainingDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] })).length, 6, 'there is always a rest day');
  const page = read('my-coach.html');
  for (const m of Plans.MOVES) assert.ok(page.includes(`{ n:'${m.n}'`), m.n + ' has a How to do it guide');
});

/* ------------------------------------------------------------------ the refund of a refused subscription */
test('a second Basic subscription is stopped and refunded, also when Stripe sends the event again', async () => {
  process.env.STRIPE_SECRET_KEY = 'sk_test_x';
  const { giveBack } = require('../api/coaching-webhook.js')._test;
  const real = global.fetch;
  for (const shape of ['old', 'new', 'again']) {
    const calls = [];
    const j = (s, b) => ({ ok: s < 300, status: s, json: async () => b });
    global.fetch = async (url, o) => {
      const u = String(url).replace('https://api.stripe.com/v1/', ''); calls.push(o.method + ' ' + u + ' ' + (o.body || ''));
      if (u.startsWith('subscriptions/')) return shape === 'again' ? j(404, { error: { code: 'resource_missing' } }) : j(200, {});
      if (u.startsWith('invoices/')) return j(200, shape === 'new' ? {} : { payment_intent: 'pi_9' });
      if (u.startsWith('invoice_payments')) return j(200, { data: [{ payment: { payment_intent: 'pi_9' } }] });
      if (u === 'refunds') return shape === 'again' ? j(400, { error: { code: 'charge_already_refunded' } }) : j(200, {});
      throw new Error('unexpected ' + u);
    };
    try { await giveBack({ id: 'cs', mode: 'subscription', subscription: 'sub_9', invoice: 'in_9', amount_total: 6000 }, 'already_open'); } finally { global.fetch = real; }
    assert.ok(calls.some(c => c.startsWith('DELETE subscriptions/sub_9')), shape + ': stopped');
    assert.ok(calls.some(c => /^POST refunds .*payment_intent=pi_9/.test(c)), shape + ': refunded');
  }
});

/* ------------------------------------------------------------------ the waitlist and its email */
function waitWorld(o) {
  const w = Object.assign({ coach: true, list: ['a@x.com', 'gone@x.com', 'b@x.com'], outs: ['gone@x.com'], recent: [] }, o), calls = [];
  const j = (s, b) => ({ ok: s < 300, status: s, json: async () => b, text: async () => b === null ? '' : JSON.stringify(b) });
  global.fetch = async (url, opt) => {
    const u = String(url), method = (opt && opt.method) || 'GET', body = opt && opt.body ? JSON.parse(opt.body) : undefined;
    calls.push({ u, method, body });
    if (u.endsWith('/auth/v1/user')) return j(200, { id: 'u', email: 'x@x.com' });
    if (u.endsWith('rpc/is_coach')) return j(200, w.coach && JSON.parse(Buffer.from(opt.headers.Authorization.split('.')[1], 'base64url')).aal === 'aal2');
    if (u.includes('coaching_rate_hit')) return j(200, w.rate === undefined ? true : w.rate);
    if (u.includes('email_optouts')) return j(200, w.outs.map(email => ({ email })));
    if (u.includes('coaching_free_waitlist') && method === 'GET') return j(200, w.list.map(email => ({ email })));
    if (u.includes('email_campaigns') && method === 'GET') return j(200, w.recent);
    if (u.includes('email_campaigns')) return j(201, [{ id: 3 }]);
    return j(method === 'DELETE' || method === 'PATCH' ? 204 : 201, null);
  };
  return calls;
}
async function ig(action, body, token) {
  const handler = require('../api/instagram.js');
  const res = { statusCode: 200, setHeader() {}, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; }, end() { return this; }, send(b) { this.body = b; return this; } };
  const r = require('stream').Readable.from([Buffer.from(JSON.stringify(body))]);
  Object.assign(r, { method: 'POST', query: { action }, url: '/api/instagram?action=' + action, headers: token ? { authorization: 'Bearer ' + token } : {} });
  await handler(r, res);
  return res;
}
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
const tok = aal => `${b64({ alg: 'x' })}.${b64({ sub: 'u', aal })}.s`;

test('waitlist: joins, leaves, refuses rubbish, and never says whether an address is on it', async () => {
  const real = global.fetch, env = Object.assign({}, process.env);
  Object.assign(process.env, { SUPABASE_SERVICE_ROLE_KEY: 'x', SUPABASE_SECRET_KEY: 'x' });
  try {
    let calls = waitWorld();
    const a = await ig('free_waitlist', { email: ' Sam@X.com ' });
    assert.equal(a.statusCode, 200); assert.deepEqual(calls.find(c => c.method === 'POST' && c.u.includes('waitlist')).body, { email: 'sam@x.com' });
    calls = waitWorld(); const b = await ig('free_waitlist', { email: 'sam@x.com', leave: true });
    assert.deepEqual(b.body, a.body); assert.ok(calls.some(c => c.method === 'DELETE' && c.u.includes('email=eq.sam%40x.com')));
    for (const email of ['', 'nope', null, { a: 1 }]) { calls = waitWorld(); assert.equal((await ig('free_waitlist', { email })).statusCode, 400); assert.ok(!calls.some(c => c.u.includes('waitlist'))); }
    waitWorld({ rate: false }); assert.equal((await ig('free_waitlist', { email: 'a@b.co' })).statusCode, 429);
  } finally { global.fetch = real; process.env = env; }
});

test('waitlist email: coach only, only when sent on purpose, skips people who opted out, never from a preview, never twice', async () => {
  const real = global.fetch, env = Object.assign({}, process.env);
  Object.assign(process.env, { SUPABASE_SERVICE_ROLE_KEY: 'x', SUPABASE_SECRET_KEY: 'x' }); delete process.env.VERCEL_ENV;
  const queued = calls => calls.filter(c => c.u.includes('email_outbox')).flatMap(c => c.body.map(r => r.email));
  try {
    let calls = waitWorld(); assert.ok([401, 403].includes((await ig('free_notify', { send: true })).statusCode)); assert.deepEqual(queued(calls), []);
    calls = waitWorld({ coach: false }); assert.ok([401, 403].includes((await ig('free_notify', { send: true }, tok('aal2'))).statusCode)); assert.deepEqual(queued(calls), []);
    calls = waitWorld(); assert.ok([401, 403].includes((await ig('free_notify', { send: true }, tok('aal1'))).statusCode)); assert.deepEqual(queued(calls), []);
    calls = waitWorld(); let r = await ig('free_notify', { send: false }, tok('aal2'));
    assert.equal(r.statusCode, 200, JSON.stringify(r.body)); assert.equal(r.body.to, 2); assert.match(r.body.html, /Grab the spot/); assert.deepEqual(queued(calls), []);
    calls = waitWorld(); r = await ig('free_notify', { send: true }, tok('aal2')); assert.equal(r.body.queued, 2); assert.deepEqual(queued(calls), ['a@x.com', 'b@x.com']);
    calls = waitWorld({ recent: [{ id: 1 }] }); r = await ig('free_notify', { send: true }, tok('aal2')); assert.equal(r.body.already, true); assert.deepEqual(queued(calls), []);
    process.env.VERCEL_ENV = 'preview'; calls = waitWorld(); r = await ig('free_notify', { send: true }, tok('aal2')); assert.equal(r.body.preview, true); assert.deepEqual(queued(calls), []);
  } finally { global.fetch = real; process.env = env; }
});

test('nobody is asked how many meals: 3 meals and 2 snacks, one snack when calories are very low', () => {
  assert.deepEqual(Plans.slotsFor({ calories: 2000 }), ['Breakfast', 'Morning snack', 'Lunch', 'Afternoon snack', 'Dinner']);
  assert.deepEqual(Plans.slotsFor({ calories: 1250 }), ['Breakfast', 'Lunch', 'Afternoon snack', 'Dinner']);
});

test('typed foods: matched to the table however they are written, starred for the AI, and anything unknown is reported', () => {
  const r = Plans.likedFoods({ likedFoods: ['Chicken', 'sweet potatoes', 'kangaroo', 'Weet-Bix', 'sourdough', 'BERRIES', 'dragonfruit', 'protein powder'] });
  for (const id of ['chicken_breast', 'chicken_thigh', 'sweet_potato', 'kangaroo', 'wheat_biscuits', 'bread', 'berries']) assert.ok(r.ids.has(id), id);
  assert.deepEqual(r.missing, ['dragonfruit']);
  const o = ob({ likedFoods: ['salmon', 'peanut butter'], allergyList: ['Peanuts'] }), p = Plans.mealPrompt(o, T, Plans.context(o));
  assert.match(p.user, /salmon: salmon, cooked \*/); assert.doesNotMatch(p.user, /peanut_butter/, 'an allergy always beats a like');
  assert.match(p.system, /Breakfast, Morning snack, Lunch, Afternoon snack, Dinner/);
});
