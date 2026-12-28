// The AI function behind the Discipline Path: who can use it, the limits, and that nothing odd gets through.
const test = require('node:test');
const assert = require('node:assert');
const handler = require('../api/beast-ai.js'), { cleanLabel, cleanMeal, cleanWeek, AI_DAYS } = handler._test;
const IMG = { type: 'image/jpeg', data: 'QUJD' };
async function call(body, o = {}) {
  o = Object.assign({ user: { id: 'u1', email: 'a@b.co' }, bought: '2027-03-01T00:00:00+00:00', days: [], allowed: true, says: ['{}'] }, o);
  const asked = [], real = global.fetch; process.env.ANTHROPIC_API_KEY = 'k'; process.env.SUPABASE_SERVICE_ROLE_KEY = 's';
  let used = 0;
  global.fetch = async (url, opt) => {
    const j = (s, b) => ({ ok: s < 300, status: s, json: async () => b, text: async () => JSON.stringify(b) });
    if (/auth\/v1\/user/.test(url)) return o.user ? j(200, o.user) : j(401, {});
    if (/rest\/v1\/purchases/.test(url)) return j(200, o.bought ? [{ created_at: o.bought }] : []);
    if (/beast_ai_usage/.test(url)) return j(200, o.days.map(day => ({ day })));
    if (/beast_ai_use/.test(url)) { used++; return j(200, [{ allowed: o.allowed, used: 1 }]); }
    asked.push(JSON.parse(opt.body)); return j(200, { content: [{ text: o.says[Math.min(asked.length - 1, o.says.length - 1)] }] });
  };
  const res = { setHeader() {}, status(s) { this.s = s; return this; }, json(b) { this.b = b; } };
  try { await handler({ method: 'POST', headers: o.token === '' ? {} : { authorization: 'Bearer t' }, body }, res); } finally { global.fetch = real; }
  return { s: res.s, b: res.b, asked, used };
}
const MEAL = '{"items":[{"name":"2 eggs","amount":"100 g","calories":150,"protein":12}],"note":"ok \u2014 fine"}';

test('only people who are signed in and bought it', async () => {
  assert.equal((await call({ mode: 'meal', text: 'eggs' }, { token: '' })).s, 401); assert.equal((await call({ mode: 'meal', text: 'eggs' }, { user: null })).s, 401);
  const r = await call({ mode: 'meal', text: 'eggs' }, { bought: null }); assert.equal(r.s, 403); assert.equal(r.asked.length, 0); assert.equal(r.used, 0);
});
test('90 days of use come with it, today never counts against them, and earlier buyers keep it for life', async () => {
  const days = n => Array.from({ length: n }, (_, i) => new Date(Date.UTC(2020, 0, 1 + i)).toISOString().slice(0, 10)), today = new Date().toLocaleDateString('en-CA', { timeZone: 'Australia/Melbourne' });
  assert.equal((await call({ mode: 'meal', text: 'eggs' }, { days: days(AI_DAYS - 1).concat(today), says: [MEAL] })).s, 200);
  const r = await call({ mode: 'meal', text: 'eggs' }, { days: days(AI_DAYS) }); assert.deepEqual([r.s, r.b.error, r.used], [403, 'ended', 0]);
  assert.equal((await call({ mode: 'meal', text: 'eggs' }, { days: days(91), bought: '2026-11-20T16:19:28+00:00', says: [MEAL] })).s, 200);
});
test('the daily limit stops it before anything is spent', async () => { const r = await call({ mode: 'meal', text: 'eggs' }, { allowed: false }); assert.deepEqual([r.s, r.b.error, r.asked.length], [429, 'daily_limit', 0]); });
test('bad requests are refused without using up a turn', async () => {
  for (const b of [{ mode: 'nope' }, { mode: 'constructor' }, { mode: 'meal', text: '' }, { mode: 'meal', text: 'x'.repeat(601) }, { mode: 'label' }, { mode: 'pantry', image: { type: 'text/html', data: 'QUJD' } }, { mode: 'label', image: { type: 'image/png', data: '<svg>' } }, { mode: 'talk', who: 'boss', turns: ['hi'] }, { mode: 'talk', who: 'friend', turns: [] }]) { const r = await call(b); assert.equal(r.s, 400, JSON.stringify(b).slice(0, 60)); assert.equal(r.used, 0); }
});
test('meals, labels, weeks and talk come back clean', async () => {
  let r = await call({ mode: 'meal', text: '2 eggs' }, { says: [MEAL] }); assert.equal(r.b.result.items[0].calories, 150); assert.equal(r.b.result.note, 'ok, fine', 'no dashes');
  r = await call({ mode: 'meal', image: IMG }, { says: ['not json', MEAL] }); assert.equal(r.s, 200, 'one more try when the answer is garbled'); assert.equal(r.asked.length, 2); assert.equal(r.asked[0].messages[0].content[0].type, 'image');
  r = await call({ mode: 'label', image: IMG }, { says: ['{"error":"not_label"}'] }); assert.deepEqual([r.s, r.b.error], [422, 'not_label']);
  r = await call({ mode: 'week', avoid: 'nuts' }, { says: [JSON.stringify({ days: Array(7).fill('Fish') })] }); assert.equal(r.b.result.days.length, 7); assert.match(r.asked[0].messages[0].content, /nuts/);
  r = await call({ mode: 'talk', who: 'friend', turns: ['a', 'b', 'c', 'd'] }, { says: ['{"say":"Fair enough."}'] }); assert.equal(r.b.result.say, 'Fair enough.'); assert.match(r.asked[0].system, /end of the conversation/);
  r = await call({ mode: 'talk', who: 'friend', turns: ['a', 'b'] }, { says: ['{"error":"care"}'] }); assert.equal(r.b.error, 'care');
  assert.equal(cleanLabel({ energy: 9000, unit: 'kj' }), null, 'misread'); assert.equal(cleanWeek({ days: ['a'] }), null); assert.deepEqual(cleanMeal({ items: 'x' }).items, []);
});
