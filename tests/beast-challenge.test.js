// The Beast Challenge (/beast-challenge) in a real browser at phone size, with a made-up Supabase that remembers what
// was saved. Set SHOTS=/some/folder to keep screenshots.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const http = require('http');
let pw = null; try { pw = require('playwright-core'); } catch (e) {}
const ROOT = path.join(__dirname, '..');
const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome';
const SKIP = pw && fs.existsSync(CHROME) ? {} : { skip: 'no browser' };
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.js': 'text/javascript', '.json': 'application/json' };
let server, base, browser;

// A tiny stand-in for supabase-js: tables in memory, the same calls the page makes.
const FAKE = `(() => { const T = window.__T, log = window.__log = [];
  const run = q => { let rows = T[q.t] = T[q.t] || []; const hit = r => q.f.every(([op, k, v]) => op === 'eq' ? r[k] === v : op === 'gte' ? r[k] >= v : v.includes(r[k]));
    if (q.op) log.push([q.op, q.t, q.v || q.f]);
    if (window.__fail) return { data: null, error: { message: 'offline' } };
    if (q.op === 'insert') { const r = Object.assign({ id: Math.floor(Math.random() * 1e9) }, q.v); rows.push(r); return { data: r, error: null }; }
    if (q.op === 'upsert') { const same = r => r.user_id === q.v.user_id && r.day === q.v.day; const old = rows.find(same); if (old) Object.assign(old, q.v); else rows.push(q.v); return { data: null, error: null }; }
    if (q.op === 'update') { rows.filter(hit).forEach(r => Object.assign(r, q.v)); return { data: null, error: null }; }
    if (q.op === 'delete') { T[q.t] = rows.filter(r => !hit(r)); return { data: null, error: null }; }
    const out = rows.filter(hit); return { data: q.one ? out[0] || null : out, error: null }; };
  const from = t => { const q = { t, f: [] }; const a = { select: () => a, order: () => a, eq: (k, v) => (q.f.push(['eq', k, v]), a), gte: (k, v) => (q.f.push(['gte', k, v]), a), in: (k, v) => (q.f.push(['in', k, v]), a),
    insert: v => (q.op = 'insert', q.v = v, a), upsert: v => (q.op = 'upsert', q.v = v, a), update: v => (q.op = 'update', q.v = v, a), delete: () => (q.op = 'delete', a),
    maybeSingle: () => (q.one = 1, a), single: () => (q.one = 1, a), then: (y, n) => Promise.resolve(run(q)).then(y, n) }; return a; };
  const u = window.__user, s = u ? { user: u, access_token: 't' } : null;
  window.supabase = { createClient: () => ({ from, rpc: async () => ({ data: 48213, error: null }), auth: { getSession: async () => ({ data: { session: s } }), onAuthStateChange() {}, signOut: async () => ({}),
    signUp: async v => ({ data: { user: { id: 'u1', email: v.email, user_metadata: v.options.data }, session: {} }, error: null }) } }) };
})();`;
const iso = back => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - back); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
// Alex, on day 12: a couple of missed days, yesterday not logged, today half done.
function alex(dayNo = 12) {
  const T = { beast_challenge_profiles: [{ user_id: 'u1', first_name: 'Alex', why: 'To keep up with my kids', region: 'Australia', route: null, tracked: ['steps', 'workout', 'calories', 'protein', 'water', 'sleep', 'alcohol'],
    calorie_target: 2124, protein_target: 160, water_target: 8, sleep_target: 7.5, workout_days: [0, 1, 2, 3, 4, 5, 6], start_date: iso(dayNo - 1), weight_kg: 88, maintenance: 2600, steps_baseline: 10000 }], beast_challenge_days: [], beast_challenge_calories: [], beast_challenge_workouts: [] };
  for (let d = 1; d <= Math.min(30, dayNo); d++) {
    if (d === 4 || d === dayNo - 1) continue;
    const day = iso(dayNo - d), now = d === dayNo;
    T.beast_challenge_days.push({ user_id: 'u1', day, steps: now ? 6400 : 8200 + (d * 977) % 4200, water: now ? 5 : 8, sleep: now ? null : 7.5, protein_hit: !now && d % 3 > 0, alcohol_free: true });
    T.beast_challenge_calories.push({ user_id: 'u1', id: d * 10, day, kcal: 620 }, { user_id: 'u1', id: d * 10 + 1, day, kcal: now ? 540 : 1480 });
    if (d % 2) T.beast_challenge_workouts.push({ user_id: 'u1', id: d, day, location: 'Gym', type: 'Strength', minutes: 45 });
  }
  return T;
}
async function open(T, o = {}) {
  const ctx = await browser.newContext({ viewport: { width: o.width || 390, height: 844 }, deviceScaleFactor: 2, reducedMotion: 'reduce' });
  const page = await ctx.newPage(); page.errors = []; page.on('pageerror', e => page.errors.push(e.message));
  await page.route(u => !u.href.startsWith(base) && !/^(data|blob):/.test(u.href), r => r.abort());
  await page.route(/cdn\.jsdelivr\.net/, r => r.fulfill({ contentType: 'text/javascript', body: FAKE }));
  await page.route('**/api/recipes*', r => r.fulfill({ json: { recipe: { blurb: 'One of my favourites.', ingredients: ['200 g Greek yoghurt', '1 scoop protein'], instructions: ['Mix it.', 'Chill it.'], notes: [] } } }));
  await page.addInitScript(([t, u]) => { window.__T = t; window.__user = u; }, [T || {}, o.guest ? null : { id: 'u1', email: 'alex@example.com', user_metadata: { full_name: 'Alex Smith' } }]);
  await page.goto(base + '/beast-challenge' + (o.query || '')); await page.waitForFunction(() => !document.querySelector('#screen .loading'));
  page.done = async () => { assert.deepEqual(page.errors, []); await ctx.close(); };
  return page;
}
async function look(page, name) {
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth); assert.ok(wide <= 0, name + ' scrolls sideways by ' + wide);
  if (process.env.SHOTS) { await page.waitForTimeout(250); await page.screenshot({ path: path.join(process.env.SHOTS, name + '.png'), fullPage: !/^m-/.test(name) }); }
}
test.before(async () => {
  if (SKIP.skip) return;
  server = http.createServer((q, r) => { let p = decodeURIComponent(q.url.split('?')[0]), f = path.join(ROOT, p); if (!path.extname(f)) f += '.html';
    if (!f.startsWith(ROOT) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' }); r.end(fs.readFileSync(f)); });
  await new Promise(r => server.listen(0, '127.0.0.1', r)); base = 'http://127.0.0.1:' + server.address().port;
  browser = await pw.chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] });
});
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });

test('logging: every habit saves what it always saved', SKIP, async () => {
  const p = await open(alex()); const last = () => p.evaluate(() => window.__log[window.__log.length - 1]);
  await look(p, 'bc-today');
  await p.click('[data-open="steps"]'); await look(p, 'bc-steps'); await p.click('[data-add="5000"]'); await p.click('#saveSteps'); await p.waitForTimeout(80);
  let l = await last(); assert.deepEqual([l[0], l[1], l[2].steps, l[2].day], ['upsert', 'beast_challenge_days', 11400, iso(0)]);
  await p.click('[data-open="workout"]'); await p.click('[data-pick="where"][data-v="Home"]'); await p.click('[data-pick="type"][data-v="Cardio"]'); await p.click('[data-min="30"]'); await look(p, 'bc-workout'); await p.click('#logW'); await p.waitForTimeout(80);
  l = await last(); assert.deepEqual([l[0], l[2].location, l[2].type, l[2].minutes], ['insert', 'Home', 'Cardio', 30]);
  await p.click('[data-open="calories"]'); await p.fill('#kIn', '450'); await look(p, 'bc-calories'); await p.click('#addK'); await p.waitForTimeout(80); l = await last(); assert.equal(l[2].kcal, 450);
  const before = await p.locator('[data-delk]').count(); await p.click('[data-delk="0"]'); assert.equal(await p.locator('[data-delk]').count(), before - 1); await p.click('#closeK');
  await p.click('[data-open="water"]'); await p.click('[data-glass="8"]'); await p.waitForTimeout(80); await look(p, 'bc-water'); assert.equal((await last())[2].water, 8); await p.click('[data-glass-extra]'); await p.waitForTimeout(80); assert.equal((await last())[2].water, 9); await p.click('#closeW');
  await p.click('[data-open="sleep"]'); await p.click('[data-sq="7"]'); await p.click('[data-sh="0.5"]'); await look(p, 'bc-sleep'); await p.click('#saveSleep'); await p.waitForTimeout(80); assert.equal((await last())[2].sleep, 7.5);
  await p.click('[data-act="protein"]'); await p.waitForTimeout(80); assert.equal((await last())[2].protein_hit, true);
  await p.click('[data-act="alcohol"]'); await p.waitForTimeout(80); assert.equal((await last())[2].alcohol_free, false); await p.click('[data-act="alcohol"]'); await p.waitForTimeout(80);
  assert.match(await p.locator('.hello').innerText(), /100/, 'all seven done is 100'); await look(p, 'bc-done');
  await p.click(`[data-logday="11"]`); await look(p, 'bc-yesterday'); await p.click('[data-act="protein"]'); await p.waitForTimeout(80); assert.equal((await last())[2].day, iso(1), 'yesterday saves to yesterday');
  await p.done();
});
test('a save that fails says so', SKIP, async () => {
  const p = await open(alex()); await p.evaluate(() => { window.__fail = true; }); await p.click('[data-act="protein"]'); await p.waitForFunction(() => /Couldn't save/.test(document.body.innerText)); await p.done();
});
test('route: open the sign, choose another, lock it in', SKIP, async () => {
  const p = await open(alex()); await p.click('[data-signtoggle]'); await look(p, 'bc-sign'); await p.click('[data-goroute]'); await p.locator('[data-route][aria-pressed="false"]').first().click(); await look(p, 'bc-route');
  await p.click('[data-route-lock]'); await p.waitForFunction(() => /Locked in/.test(document.body.innerText)); assert.equal((await p.evaluate(() => window.__log.at(-1)))[0], 'update'); await p.done();
});
test('progress, meals, the share card and restarting', SKIP, async () => {
  const p = await open(alex()); await p.click('[data-tab="progress"]'); await p.waitForTimeout(200); await look(p, 'bc-progress');
  if (process.env.SHOTS) fs.writeFileSync(path.join(process.env.SHOTS, 'bc-card.png'), Buffer.from((await p.evaluate(() => document.getElementById('card').toDataURL())).split(',')[1], 'base64'));
  assert.equal(await p.locator('.cal > div').count(), 30); await p.click('[data-logyest]'); assert.equal(await p.getAttribute('[data-logday="11"]', 'aria-pressed'), 'true');
  await p.click('[data-tab="meals"]'); await p.click('[data-mf="snack"]'); await look(p, 'm-meals'); await p.click('[data-mf="smoothie"]'); await p.locator('[data-recipe]', { hasText: 'Spinach, Mango' }).click(); await look(p, 'm-meal'); await p.click('#addDay'); await look(p, 'm-add'); await p.click('#dlgYes'); await p.waitForTimeout(80);
  assert.equal((await p.evaluate(() => window.__log.at(-1)))[1], 'beast_challenge_calories'); await p.click('#sheetBack');
  await p.click('[data-tab="today"]'); await p.click('[data-restart-ask]'); await look(p, 'm-restart'); await p.click('#restart-yes'); await p.waitForFunction(() => /Day 1/.test(document.body.innerText)); await p.done();
});
test('30 days done, and day 1', SKIP, async () => {
  let p = await open(alex(33)); assert.match(await p.locator('#screen').innerText(), /30 days are done/); await look(p, 'bc-finished'); await p.done();
  const T = alex(1); T.beast_challenge_days = []; T.beast_challenge_calories = []; T.beast_challenge_workouts = []; p = await open(T); await look(p, 'bc-day1'); await p.click('[data-tab="progress"]'); await look(p, 'bc-day1-progress'); await p.done();
  p = await open(alex(), { width: 320 }); await look(p, 'bc-320'); await p.click('[data-tab="progress"]'); await look(p, 'bc-320-progress'); await p.done();
});
test('the intro and all the sign-up questions', SKIP, async () => {
  let p = await open({}, { guest: true }); await look(p, 'bc-intro'); await p.locator('[data-start]').first().click(); await look(p, 'm-ob0'); await p.done();
  p = await open({}); await p.locator('[data-start]').first().click(); await p.click('#ob-next'); await p.waitForFunction(() => /Enter an age/.test(document.body.innerText));
  await p.fill('#ob-age', '34'); await p.click('[data-seg="sex"] [data-v="male"]'); await p.fill('#ob-cm', '180'); await p.fill('#ob-kg', '88'); await look(p, 'm-ob1'); await p.click('#ob-next'); await look(p, 'm-ob2'); await p.click('#ob-next'); await look(p, 'm-ob3'); await p.click('#ob-next'); await look(p, 'm-ob4'); await p.click('#ob-next'); await look(p, 'm-ob5');
  await p.check('#ob-agree'); await p.click('#ob-next'); await p.waitForFunction(() => /Hey Alex/i.test(document.body.innerText));
  const row = (await p.evaluate(() => window.__T.beast_challenge_profiles))[0]; assert.deepEqual([row.first_name, row.age, row.tracked.join(), row.calorie_target > 1500], ['Alex', 34, 'steps,calories,protein,water', true]); await p.done();
});
