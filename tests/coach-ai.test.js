// Unit tests for api/coach-ai.js (Beast AI for real coaching clients). fetch is mocked: no network, no keys.
// Run with: node --test tests/coach-ai.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const handler = require(path.join(__dirname, '..', 'api', 'coach-ai.js'));
const { limitMessage } = handler._test;
const TOKEN = 'eyJhbGciOiJIUzI1NiJ9.test-access-token';

function makeRes() {
  return {
    statusCode: 200, body: undefined, headers: {},
    setHeader(k, v) { this.headers[k] = v; },
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; }
  };
}
function jsonResponse(status, obj) {
  return { ok: status >= 200 && status < 300, status, json: async () => obj, text: async () => JSON.stringify(obj) };
}
function setEnv(over) {
  const env = Object.assign({ ANTHROPIC_API_KEY: 'sk-test', SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_test' }, over || {});
  for (const k of ['ANTHROPIC_API_KEY', 'SUPABASE_SERVICE_ROLE_KEY']) {
    if (env[k] === undefined) delete process.env[k]; else process.env[k] = env[k];
  }
}
// routes: { user, plan, limit, ai }. Each is a function returning a response. Records every call in order.
function mockFetch(routes) {
  const calls = [];
  global.fetch = async (url, opts) => {
    const u = String(url);
    const body = opts && opts.body ? JSON.parse(opts.body) : undefined;
    calls.push({ url: u, body, headers: opts && opts.headers });
    if (u.endsWith('/auth/v1/user')) return routes.user ? routes.user() : jsonResponse(200, { id: 'user-1', email: 'client@example.com' });
    if (u.includes('/rest/v1/coaching_clients')) return routes.plan ? routes.plan() : jsonResponse(200, [{ id: 7 }]);
    if (u.includes('/rest/v1/coaching_admins')) return routes.admins ? routes.admins() : jsonResponse(200, []);
    if (u.includes('/rest/v1/rpc/coach_ai_use_coach')) return routes.coachLimit ? routes.coachLimit() : jsonResponse(200, [{ allowed: true, reason: 'ok' }]);
    if (u.includes('/rest/v1/rpc/coach_ai_gate')) return routes.limit ? routes.limit() : jsonResponse(200, { allowed: true, reason: 'ok', call_id: 55 });
    if (u.includes('/rest/v1/rpc/coach_ai_cost')) return jsonResponse(200, null);
    if (u.includes('/rest/v1/rpc/basic_save_plan')) return jsonResponse(200, { ok: true, plan: Object.assign({}, routes.saved, body.p_part) });
    if (u.includes('/rest/v1/coaching_plans')) return jsonResponse(200, routes.saved ? [{ plan: routes.saved }] : []);
    if (u.includes('api.anthropic.com')) {
      return routes.ai ? routes.ai(body) : jsonResponse(200, { content: [{ text: JSON.stringify({ name: 'Eggs on toast', calories: 380, protein: 18, carbs: 30, fat: 19, fibre: 4, items: [], note: 'Standard portions.', confidence: 'high' }) }] });
    }
    throw new Error('unexpected fetch ' + u);
  };
  return calls;
}
function req(over) {
  return Object.assign({ method: 'POST', headers: { authorization: 'Bearer ' + TOKEN }, body: { mode: 'log', text: 'two eggs on toast' } }, over || {});
}
const called = (calls, part) => calls.filter(c => c.url.includes(part)).length;

test.beforeEach(() => setEnv());
test.afterEach(() => { delete global.fetch; });

test('no token: 401 sign_in, and nothing is called', async () => {
  const calls = mockFetch({});
  const res = makeRes();
  await handler(req({ headers: {} }), res);
  assert.equal(res.statusCode, 401);
  assert.equal(res.body.error, 'sign_in');
  assert.equal(calls.length, 0, 'no Supabase or AI call');
});

test('a malformed Authorization header is treated as no token', async () => {
  const calls = mockFetch({});
  const res = makeRes();
  await handler(req({ headers: { authorization: 'Basic abc' } }), res);
  assert.equal(res.statusCode, 401);
  assert.equal(calls.length, 0);
});

test('a bad or expired token: 401, and no Anthropic call', async () => {
  const calls = mockFetch({ user: () => jsonResponse(401, { message: 'invalid JWT' }) });
  const res = makeRes();
  await handler(req(), res);
  assert.equal(res.statusCode, 401);
  assert.equal(res.body.error, 'sign_in');
  assert.equal(called(calls, 'api.anthropic.com'), 0);
});

test('a signed-in user with no active coaching plan: 403, and no Anthropic call', async () => {
  const calls = mockFetch({ plan: () => jsonResponse(200, []) });
  const res = makeRes();
  await handler(req(), res);
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.error, 'no_active_plan');
  assert.equal(called(calls, 'rpc/coach_ai_gate'), 0, 'the limit is not used up either');
  assert.equal(called(calls, 'api.anthropic.com'), 0);
});

test('the plan is read with the user\'s own token (row level security applies), not the service key', async () => {
  const calls = mockFetch({});
  await handler(req(), makeRes());
  const plan = calls.find(c => c.url.includes('/rest/v1/coaching_clients'));
  assert.equal(plan.headers.Authorization, 'Bearer ' + TOKEN);
  assert.ok(!JSON.stringify(plan.headers).includes('sb_secret_test'), 'the service key is not used to read the plan');
});

test('over the client limit: 429 client_limit with a friendly message, and no Anthropic call', async () => {
  const calls = mockFetch({ limit: () => jsonResponse(200, { allowed: false, reason: 'client' }) });
  const res = makeRes();
  await handler(req(), res);
  assert.equal(res.statusCode, 429);
  assert.equal(res.body.error, 'client_limit');
  assert.match(res.body.message, /reset at midnight Melbourne time/);
  assert.equal(called(calls, 'api.anthropic.com'), 0);
});

test('over the shared daily cap: 429 shared_limit with a friendly message, and no Anthropic call', async () => {
  const calls = mockFetch({ limit: () => jsonResponse(200, { allowed: false, reason: 'shared' }) });
  const res = makeRes();
  await handler(req(), res);
  assert.equal(res.statusCode, 429);
  assert.equal(res.body.error, 'shared_limit');
  assert.match(res.body.message, /whole coaching team today/);
  assert.equal(called(calls, 'api.anthropic.com'), 0);
});

test('the limit is counted for this client, by the kind of call, and the cost of the call is recorded', async () => {
  const calls = mockFetch({ ai: () => jsonResponse(200, { usage: { input_tokens: 1000, output_tokens: 200 }, content: [{ type: 'text', text: '{"name":"Eggs","calories":380,"protein":18,"carbs":30,"fat":19,"fibre":4,"items":[],"note":"","confidence":"high"}' }] }) });
  await handler(req(), makeRes());
  assert.deepEqual(calls.find(c => c.url.includes('rpc/coach_ai_gate')).body, { p_client_id: 7, p_kind: 'log' });
  assert.deepEqual(calls.find(c => c.url.includes('rpc/coach_ai_cost')).body, { p_call_id: 55, p_micro_usd: 2000 });
});

test('the limit is counted before the AI is called', async () => {
  const calls = mockFetch({});
  await handler(req(), makeRes());
  const rpcAt = calls.findIndex(c => c.url.includes('rpc/coach_ai_gate'));
  const aiAt = calls.findIndex(c => c.url.includes('api.anthropic.com'));
  assert.ok(rpcAt >= 0 && aiAt > rpcAt);
});

test('a valid Describe it request returns the estimate', async () => {
  mockFetch({});
  const res = makeRes();
  await handler(req(), res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.name, 'Eggs on toast');
  assert.equal(res.body.calories, 380);
});

test('the day mode is coach-only: a client gets 403 coach_only, and no AI call or counter', async () => {
  const calls = mockFetch({});
  const res = makeRes();
  await handler(req({ body: { mode: 'day', text: 'Breakfast: oats' } }), res);
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.error, 'coach_only');
  assert.equal(called(calls, 'api.anthropic.com'), 0);
  assert.equal(called(calls, '/rpc/coach_ai_gate'), 0, 'no counter is touched');
});

test('an unreachable usage counter: 503 busy, and no Anthropic call (the limit must hold)', async () => {
  const calls = mockFetch({ limit: () => jsonResponse(500, { message: 'boom' }) });
  const res = makeRes();
  await handler(req(), res);
  assert.equal(res.statusCode, 503);
  assert.equal(res.body.error, 'busy');
  assert.equal(called(calls, 'api.anthropic.com'), 0);
});

test('a Supabase outage while checking the token: 503 busy, not a crash', async () => {
  global.fetch = async () => { throw new Error('network down'); };
  const res = makeRes();
  await handler(req(), res);
  assert.equal(res.statusCode, 503);
});

test('missing keys: 500 not_configured, and nothing is called', async () => {
  setEnv({ SUPABASE_SERVICE_ROLE_KEY: undefined });
  const calls = mockFetch({});
  const res = makeRes();
  await handler(req(), res);
  assert.equal(res.statusCode, 500);
  assert.equal(calls.length, 0);
});

test('GET is refused', async () => {
  const res = makeRes();
  await handler(req({ method: 'GET' }), res);
  assert.equal(res.statusCode, 405);
});

test('the friendly limit messages are plain English', () => {
  assert.doesNotMatch(limitMessage('client').message, /-|-/);
  assert.doesNotMatch(limitMessage('shared').message, /-|-/);
});

// The coach: a token whose payload says aal2 (signed in with an authenticator code).
const b64url = o => Buffer.from(JSON.stringify(o)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const COACH_TOKEN = b64url({ alg: 'HS256' }) + '.' + b64url({ sub: 'coach-1', aal: 'aal2' }) + '.sig';
const AAL1_TOKEN = b64url({ alg: 'HS256' }) + '.' + b64url({ sub: 'coach-1', aal: 'aal1' }) + '.sig';
const DAY_AI = () => jsonResponse(200, { content: [{ text: JSON.stringify({ meals: [
  { calories: 420, protein: 25, carbs: 55, fat: 10, fibre: 8 }, { calories: 610, protein: 45, carbs: 60, fat: 18, fibre: 6 }] }) }] });
const coachReq = (token, body) => req({ headers: { authorization: 'Bearer ' + token }, body: body || { mode: 'day', clientId: 7, text: 'Breakfast: 60g oats, 1 banana\nLunch: 150g chicken, 150g rice' } });

test('coach (in coaching_admins, aal2): the meal plan builder returns numbers per line, counted on the coach\'s own limit of 200', async () => {
  const calls = mockFetch({ admins: () => jsonResponse(200, [{ user_id: 'user-1' }]), ai: DAY_AI });
  const res = makeRes();
  await handler(coachReq(COACH_TOKEN), res);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.equal(res.body.meals.length, 2);
  assert.equal(res.body.meals[0].label, 'Breakfast');
  const counter = calls.find(c => c.url.includes('/rpc/coach_ai_use_coach'));
  assert.deepEqual(counter.body, { p_limit: 200 });
  assert.equal(calls.filter(c => /\/rpc\/coach_ai_gate$/.test(c.url)).length, 0, 'the client and shared counters are not touched');
  assert.equal(called(calls, 'status=eq.active'), 0, 'no client plan lookup (the client\'s own active plan is not used)');
  const adminCall = calls.find(c => c.url.includes('/rest/v1/coaching_admins'));
  assert.equal(adminCall.headers.Authorization, 'Bearer ' + COACH_TOKEN, 'the admin list is read with the coach\'s own token');
});

test('coach signed in without an authenticator code (aal1): 403 coach_only, no AI call', async () => {
  const calls = mockFetch({ admins: () => jsonResponse(200, [{ user_id: 'user-1' }]), ai: DAY_AI });
  const res = makeRes();
  await handler(coachReq(AAL1_TOKEN), res);
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.error, 'coach_only');
  assert.equal(called(calls, 'api.anthropic.com'), 0);
  assert.equal(called(calls, '/rpc/coach_ai_use_coach'), 0);
});

test('an aal2 user who is not in coaching_admins: 403 coach_only, no AI call', async () => {
  const calls = mockFetch({ admins: () => jsonResponse(200, []), ai: DAY_AI });
  const res = makeRes();
  await handler(coachReq(COACH_TOKEN), res);
  assert.equal(res.statusCode, 403);
  assert.equal(called(calls, 'api.anthropic.com'), 0);
});

test('coach over the daily limit: 429 coach_limit, no AI call', async () => {
  const calls = mockFetch({ admins: () => jsonResponse(200, [{ user_id: 'user-1' }]), coachLimit: () => jsonResponse(200, [{ allowed: false, reason: 'coach' }]) });
  const res = makeRes();
  await handler(coachReq(COACH_TOKEN), res);
  assert.equal(res.statusCode, 429);
  assert.equal(res.body.error, 'coach_limit');
  assert.match(res.body.message, /200/);
  assert.equal(called(calls, 'api.anthropic.com'), 0);
});

test('the coach cannot use the client modes through the coach path (only day is coach-only; log still needs a client plan)', async () => {
  const calls = mockFetch({ admins: () => jsonResponse(200, [{ user_id: 'user-1' }]), plan: () => jsonResponse(200, []) });
  const res = makeRes();
  await handler(coachReq(COACH_TOKEN, { mode: 'log', text: 'two eggs' }), res);
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.error, 'no_active_plan');
  assert.equal(called(calls, 'api.anthropic.com'), 0);
});

test('tokenAal reads the assurance level, and a broken token gives null', () => {
  const { tokenAal } = handler._test;
  assert.equal(tokenAal(COACH_TOKEN), 'aal2');
  assert.equal(tokenAal(AAL1_TOKEN), 'aal1');
  assert.equal(tokenAal('not-a-jwt'), null);
});

// Protein powder: the instruction the model gets depends on the client's own onboarding answer, read from the database.
const sysOf = calls => (calls.find(c => c.url.includes('api.anthropic.com')) || {}).body.system;
const onboardingRoute = ob => () => jsonResponse(200, [{ id: 7, onboarding: ob }]);

test('client Describe it: "no" tells the model never to suggest protein powder', async () => {
  const calls = mockFetch({ plan: onboardingRoute({ proteinPowder: 'no' }) });
  const res = makeRes();
  await handler(req(), res);
  assert.equal(res.statusCode, 200);
  assert.match(sysOf(calls), /does not use it\. Never suggest or include protein powder/);
});

test('client: "yes" with a brand tells the model to use that brand and flavour', async () => {
  const calls = mockFetch({ plan: onboardingRoute({ proteinPowder: 'yes', proteinBrand: 'Brand X vanilla' }) });
  const res = makeRes();
  await handler(req(), res);
  assert.match(sysOf(calls), /uses the brand and flavour "Brand X vanilla"/);
});

test('client: "open" lets the model suggest protein powder', async () => {
  const calls = mockFetch({ plan: onboardingRoute({ proteinPowder: 'open' }) });
  const res = makeRes();
  await handler(req(), res);
  assert.match(sysOf(calls), /open to it\. You may suggest protein powder/);
});

test('a client who never answered (Not asked) is treated as "no": never suggested', async () => {
  const calls = mockFetch({ plan: onboardingRoute({}) });
  await handler(req(), makeRes());
  assert.match(sysOf(calls), /does not use it\. Never suggest/);
});

test('the protein answer comes from the database, not the request: a body that claims otherwise is ignored', async () => {
  const calls = mockFetch({ plan: onboardingRoute({ proteinPowder: 'no' }) });
  await handler(req({ body: { mode: 'log', text: 'two eggs', protein: { answer: 'open' }, proteinPowder: 'open' } }), makeRes());
  assert.match(sysOf(calls), /does not use it/);
  assert.doesNotMatch(sysOf(calls), /open to it/);
});

test('coach Calculate: the prompt uses THIS client\'s protein answer, read with the coach token', async () => {
  const calls = mockFetch({ admins: () => jsonResponse(200, [{ user_id: 'user-1' }]), plan: onboardingRoute({ proteinPowder: 'open' }), ai: DAY_AI });
  const res = makeRes();
  await handler(coachReq(COACH_TOKEN, { mode: 'day', clientId: 7, text: 'Breakfast: oats\nLunch: rice' }), res);
  assert.equal(res.statusCode, 200);
  assert.match(sysOf(calls), /open to it\. You may suggest protein powder/);
  const read = calls.find(c => c.url.includes('/rest/v1/coaching_clients') && c.url.includes('select=onboarding'));
  assert.equal(read.headers.Authorization, 'Bearer ' + COACH_TOKEN, 'the client row is read with the coach\'s token, through row level security');
});

test('coach Calculate: a client id is required (400 bad_client), and no AI call is made without one', async () => {
  const calls = mockFetch({ admins: () => jsonResponse(200, [{ user_id: 'user-1' }]), ai: DAY_AI });
  const res = makeRes();
  await handler(coachReq(COACH_TOKEN, { mode: 'day', text: 'Lunch: rice' }), res);
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.error, 'bad_client');
  assert.equal(called(calls, 'api.anthropic.com'), 0);
});

test('the protein rule for each answer, and nothing at all for the demo (no answer given)', () => {
  const { proteinRule } = require(path.join(__dirname, '..', 'api', 'demo-ai.js'))._core;
  assert.equal(proteinRule(undefined), '', 'the demo adds nothing');
  assert.match(proteinRule({ answer: 'no' }), /Never suggest or include protein powder/);
  assert.match(proteinRule({ answer: 'open' }), /You may suggest protein powder/);
  assert.match(proteinRule({ answer: 'yes', brand: 'Brand X' }), /"Brand X"/);
  assert.match(proteinRule({ answer: null }), /Never suggest/);
});

/* ---------------------------------------------------------------- Basic: photo, meal plan, training plan, swap */
const Plans = require('../api/_plans.js');
const OB = { version: '2', sex: 'Male', age: 34, weightKg: 84, heightCm: 182, goalKind: 'fatloss', proteinPowder: 'open', likedFoods: ['Chicken'], allergyList: ['Peanuts'], allergies: '', avoid: '', diet: 'No restrictions',
  mealsPerDay: '3 meals', cookTime: '15 min', trainingDays: ['Mon', 'Thu'], sessionLength: '30', place: 'Home', equipment: ['Dumbbells'], experience: 'Beginner', injuries: '', health: { heart: 'no', chest: 'no', other: 'no' } };
const T = { calories: 2000, protein: 150, carbs: 200, fat: 60, fibre: 28 };
const basic = o => () => jsonResponse(200, [Object.assign({ id: 7, tier: 'basic', onboarding: OB, targets: T, health_flag: false, health_cleared_at: null }, o)]);
const claude = o => jsonResponse(200, { usage: { input_tokens: 10, output_tokens: 10 }, content: [{ type: 'text', text: JSON.stringify(o) }] });
const go = async (body, routes) => { const calls = mockFetch(routes), res = makeRes(); await handler(req({ body }), res); return { calls, res }; };
const dayOf = d => ({ d, m: Plans.slotsFor(OB.mealsPerDay).map(() => ({ n: 'Chicken and rice', h: 'Cook it all.', i: [['chicken_breast', 150], ['rice', 150], ['broccoli', 100], ['peanut_butter', 40]] })) });

test('meal plan: a full week is saved, every day near the calories, and an allergen the AI slips in is dropped', async () => {
  const { calls, res } = await go({ mode: 'mealplan' }, { plan: basic(), ai: b => claude({ days: [1, 2, 3, 4, 5, 6, 7].map(dayOf) }) });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.deepEqual(Object.keys(res.body.plan.meals), ['1', '2', '3', '4', '5', '6', '7']);
  assert.doesNotMatch(JSON.stringify(res.body.plan.meals), /peanut/i);
  for (const day of Object.values(res.body.plan.meals)) assert.ok(Math.abs(day.reduce((a, m) => a + m.calories, 0) - 2000) <= 130);
  const sent = calls.filter(c => c.url.includes('api.anthropic.com'));
  assert.equal(sent.length, 3); assert.equal(called(calls, 'rpc/coach_ai_gate'), 1, 'one build is counted once');
  assert.doesNotMatch(JSON.stringify(sent.map(c => c.body)), /client@example\.com|peanut_butter/, 'no email, and the allergen is never offered');
});

test('meal plan: if the AI answers nothing useful, nothing is saved and the person is told', async () => {
  const { calls, res } = await go({ mode: 'mealplan' }, { plan: basic(), ai: () => claude({ days: [] }) });
  assert.equal(res.statusCode, 502); assert.match(res.body.message, /try again/i);
  assert.equal(called(calls, 'basic_save_plan'), 0);
});

test('training plan: always ends with a plan, even when the AI is down', async () => {
  const { res } = await go({ mode: 'training' }, { plan: basic(), ai: () => jsonResponse(529, {}) });
  assert.equal(res.statusCode, 200); assert.match(res.body.plan.training, /^Mon: /);
});

test('plans: Basic only, only with the full answers, and held while a health answer waits for Stefan', async () => {
  const err = async (mode, o) => { const { res, calls } = await go({ mode }, { plan: basic(o), ai: () => claude({}) }); assert.equal(called(calls, 'api.anthropic.com'), 0); return res.body.error; };
  assert.equal(await err('mealplan', { tier: 'core' }), 'basic_only');
  assert.equal(await err('mealplan', { onboarding: { proteinPowder: 'no' } }), 'needs_answers');
  assert.equal(await err('training', { health_flag: true }), 'health_check');
  assert.equal(await err('mealplan', { health_flag: true, onboarding: Object.assign({}, OB, { health: { heart: 'no', chest: 'no', other: 'yes' } }) }), 'health_check');
  const { res } = await go({ mode: 'mealplan' }, { plan: basic({ health_flag: true, onboarding: Object.assign({}, OB, { injuries: 'knee' }) }), ai: () => claude({ days: [1, 2, 3, 4, 5, 6, 7].map(dayOf) }) });
  assert.equal(res.statusCode, 200, 'a sore knee does not hold the meals');
});

test('swap: changes only that meal, and refuses a meal that is not there', async () => {
  const meals = Plans.readWeek({ days: [1, 2, 3, 4, 5, 6, 7].map(dayOf) }, OB, T, Plans.context(OB)).days, saved = { meals, training: 'Mon: x' };
  const { res } = await go({ mode: 'swap', day: 2, index: 1 }, { plan: basic(), saved, ai: () => claude({ days: [{ d: 1, m: [{ n: 'Tuna and potato', h: 'Heat it.', i: [['tuna', 150], ['potato', 300], ['salad', 60], ['olive_oil', 10]] }] }] }) });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.notDeepEqual(res.body.plan.meals[2][1], meals[2][1]); assert.deepEqual(res.body.plan.meals[2][0], meals[2][0]); assert.deepEqual(res.body.plan.meals[3], meals[3]);
  assert.ok(Math.abs(res.body.meal.calories - meals[2][1].calories) < 90, 'about the same calories');
  for (const b of [{ day: 9, index: 0 }, { day: 1, index: 40 }, { day: '__proto__', index: 0 }, {}]) assert.equal((await go(Object.assign({ mode: 'swap' }, b), { plan: basic(), saved })).res.statusCode, 400);
});

test('photo: a meal photo gives the numbers; no food, a bad file and a huge file are refused', async () => {
  const image = { type: 'image/jpeg', data: 'aGVsbG8=' };
  let r = await go({ mode: 'photo', image, text: 'half eaten' }, { plan: basic(), ai: () => claude({ name: 'Pasta', calories: 600, protein: 25, carbs: 80, fat: 18, fibre: 6, items: [], note: 'x', confidence: 'medium' }) });
  assert.equal(r.res.body.calories, 600); assert.equal(r.calls.find(c => c.url.includes('coach_ai_gate')).body.p_kind, 'log');
  r = await go({ mode: 'photo', image }, { plan: basic(), ai: () => claude({ error: 'not_food' }) }); assert.equal(r.res.statusCode, 422);
  for (const bad of [null, { type: 'image/svg+xml', data: 'aGVsbG8=' }, { type: 'image/jpeg', data: '<x>' }, { type: 'image/jpeg', data: 'a'.repeat(9e6) }]) {
    r = await go({ mode: 'photo', image: bad }, { plan: basic() }); assert.equal(r.res.statusCode, 400); assert.equal(called(r.calls, 'coach_ai_gate'), 0);
  }
});

test('free places at the spending limit are told plainly, and the AI is not called', async () => {
  const { res, calls } = await go({ mode: 'mealplan' }, { plan: basic(), limit: () => jsonResponse(200, { allowed: false, reason: 'budget' }) });
  assert.equal(res.statusCode, 429); assert.match(res.body.message, /taking a break for free spots/); assert.equal(called(calls, 'api.anthropic.com'), 0);
});
