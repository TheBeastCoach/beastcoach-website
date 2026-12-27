// The free tools at phone size: the BMI and macro calculator and the walking formula, on their public pages and inside
// the dashboard. The numbers here were taken before the December 2026 restyle and must not move.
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
const FAKE = `(() => { const s = window.__in ? { access_token: 't', user: { id: 'u1', email: 'alex@example.com', user_metadata: { full_name: 'Alex Smith' } } } : null;
  const ok = data => Promise.resolve({ data, error: null });
  const from = () => { const a = {}; for (const k of ['select', 'eq', 'order', 'limit', 'in', 'gte', 'is', 'insert', 'upsert', 'update', 'delete', 'or', 'not', 'ilike']) a[k] = () => a; a.maybeSingle = a.single = () => ok(null); a.then = (y, n) => ok([]).then(y, n); return a; };
  window.supabase = { createClient: () => ({ from, rpc: () => ok(null), auth: { getSession: () => ok({ session: s }), getUser: () => ok({ user: s && s.user }), signOut: () => ok({}), onAuthStateChange(cb) { setTimeout(() => cb('INITIAL_SESSION', s), 0); return { data: { subscription: { unsubscribe() {} } } }; } } }) }; })();`;
let server, base, browser;
test.before(async () => {
  if (SKIP.skip) return;
  server = http.createServer((q, r) => { let p = decodeURIComponent(q.url.split('?')[0]), f = path.join(ROOT, p); if (!path.extname(f)) f += '.html';
    if (!f.startsWith(ROOT) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' }); r.end(fs.readFileSync(f)); });
  await new Promise(r => server.listen(0, '127.0.0.1', r)); base = 'http://127.0.0.1:' + server.address().port;
  browser = await pw.chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] });
});
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });
async function open(where, o = {}) {
  const ctx = await browser.newContext({ viewport: { width: o.width || 390, height: 844 }, deviceScaleFactor: 2, reducedMotion: 'reduce' });
  const page = await ctx.newPage(); page.errors = []; page.on('pageerror', e => page.errors.push(e.message)); page.on('dialog', d => { page.errors.push('popup: ' + d.message()); d.accept(); });
  await page.route(u => !u.href.startsWith(base) && !/^(data|blob):/.test(u.href), r => r.abort());
  await page.route(/cdn\.jsdelivr\.net/, r => r.fulfill({ contentType: 'text/javascript', body: FAKE }));
  await page.addInitScript(i => { window.__in = i; }, !!o.in);
  await page.goto(base + where); await page.waitForTimeout(500);
  page.done = async () => { assert.deepEqual(page.errors, []); await ctx.close(); };
  return page;
}
async function look(page, name) {
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth); assert.ok(wide <= 0, name + ' scrolls sideways by ' + wide);
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, name + '.png'), fullPage: !/^m-/.test(name) });
}
const n = async (p, id) => (await p.textContent('#' + id)).replace(/,/g, '').replace(/\s+/g, ' ').trim();

test('calculator page: same numbers, goals, sex and units', SKIP, async () => {
  const p = await open('/calculator'); await look(p, 't-calc'); await look(p, 'm-calc');
  assert.deepEqual([await n(p, 'bmiNumber'), await n(p, 'targetValue'), await n(p, 'proteinGrams'), await n(p, 'carbGrams'), await n(p, 'fatGrams'), await n(p, 'fibreGrams')], ['25.2', '2224 kcal / day', '176 g', '241 g', '62 g', '31 g / day']);
  await p.click('[data-goal="muscle"]'); assert.equal(await n(p, 'targetValue'), '3024 kcal / day'); await p.click('[data-sex="female"]'); assert.equal(await n(p, 'targetValue'), '2817 kcal / day');
  await p.click('#unitSwitch'); assert.equal(await p.inputValue('#weight'), '176'); assert.equal(await p.inputValue('#heightFt'), '5'); await look(p, 't-calc-lb');
  await p.click('#unitSwitch'); assert.equal(await p.isVisible('#heightCm'), true); await p.done();
  for (const w of [320, 1280]) { const q = await open('/calculator', { width: w }); await look(q, 't-calc-' + w); await q.done(); }
});
test('calculator in the dashboard: same numbers, and a missing answer is explained', SKIP, async () => {
  const p = await open('/dashboard#calculator', { in: true }); assert.ok(await p.isVisible('#calc-btn')); await look(p, 't-dash-calc');
  await p.fill('#calc-age', '30'); await p.fill('#calc-weight', '80'); await p.click('#calc-btn');
  if (!p.errors.length) { assert.match(await p.textContent('#calc-err'), /height/); await look(p, 'm-dash-err'); } p.errors = [];
  await p.fill('#calc-height', '178'); await p.click('#calc-btn'); await p.waitForTimeout(200);
  assert.deepEqual([await n(p, 'res-bmi'), await n(p, 'res-calories'), await n(p, 'res-protein'), await n(p, 'res-carbs'), await n(p, 'res-fat'), await n(p, 'res-fibre')], ['25.2', '2224', '176g', '241g', '62g', '31g']);
  await look(p, 't-dash-calc-done'); await look(p, 'm-dash-calc-done'); await p.done();
  const g = await open('/dashboard'); await g.locator('#view-guest [data-nav="calculator"]').first().click(); await g.waitForTimeout(150); await look(g, 'm-guest-calc'); await g.mouse.click(200, 560); await g.waitForTimeout(250); assert.ok(await g.locator('.gate-scrim.open').count(), 'visitors are still asked to sign up'); await g.done();
});
test('walking formula: public page and the working one', SKIP, async () => {
  let p = await open('/walking-study'); await look(p, 't-walk'); assert.equal(await p.locator('a[href="/dashboard#study"]').count(), 1); await p.done();
  p = await open('/dashboard#study', { in: true }); assert.deepEqual([await n(p, 'wk-mid'), await n(p, 'wk-rng')], ['188', 'Likely range 160 to 216 kcal']); await look(p, 't-dash-walk');
  await p.fill('#wk-d', '10'); assert.equal(await n(p, 'wk-mid'), '376'); await p.fill('#wk-w', ''); assert.match(await n(p, 'wk-rng'), /Enter your weight/); await p.done();
  for (const w of [320, 1280]) { const q = await open('/walking-study', { width: w }); await look(q, 't-walk-' + w); await q.done(); }
});
test('the BMI words never touch the scale, on any phone, in any range', SKIP, async () => {
  for (const w of [320, 390]) { const p = await open('/calculator', { width: w });
    for (const [kg, word] of [['50', 'underweight'], ['70', 'normal range'], ['85', 'overweight'], ['110', 'obese']]) { await p.fill('#weight', kg); assert.equal(await p.textContent('#bmiCat'), word);
      const gap = await p.evaluate(() => { const r = document.createRange(); r.selectNodeContents(document.getElementById('bmiCat')); const g = document.querySelector('.gauge').getBoundingClientRect(), before = document.getElementById('bmiCat'); const text = r.getBoundingClientRect().width + 38; return g.width * 172 / 268 - text; });
      assert.ok(gap > 0, word + ' at ' + w + ' is over by ' + -gap); }
    await p.done(); }
});
