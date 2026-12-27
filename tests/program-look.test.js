// Inside The Discipline Path: real day counting, honest finishes, readable text, and nobody's saved answers lost.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
let pw = null; try { pw = require('playwright-core'); } catch (e) {}
const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome';
const SKIP = { skip: !(pw && fs.existsSync(CHROME)) && 'no browser' };
const HTML = fs.readFileSync(path.join(ROOT, 'program.html'), 'utf8');
const TYPES = { '.css': 'text/css', '.jpg': 'image/jpeg', '.webp': 'image/webp' };
const FAKE = `window.__saved=[];const ch=t=>{const p=new Proxy(function(){},{get:(_,k)=>k==='then'?((a,b)=>Promise.resolve({data:t==='purchases'?[{id:1}]:(window.__server||null),error:null}).then(a,b)):k==='upsert'?(v=>{window.__saved.push(JSON.parse(JSON.stringify(v)));return ch(t)}):()=>p});return p};
const u={id:'u',email:'a@b.co'};window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:{access_token:'t',user:u}}})},from:t=>ch(t)})}`;
const PROF = { name: 'Sam Lee', age: '40', height: '170', weight: '80', sex: 'f', goal: 'loss', activity: '1.375' };
const HABITS = ['Make your bed immediately after getting up', 'Drink a glass of water before coffee', 'Ring my mum', 'Stretch'];
const VIEWS = ['program', 'cover', 'profile', 'step1', 'step2', 'step3', 'taste', 'step4', 'step5', 'step6', 'step7', 'creator', 'log', 'dailylog', 'mealplan', 'psychology', 'education'];
let browser;
test.before(async () => { if (!SKIP.skip) browser = await pw.chromium.launch({ executablePath: CHROME, headless: true }); });
test.after(async () => { if (browser) await browser.close(); });
async function open(state, o = {}) {
  const ctx = await browser.newContext({ viewport: { width: o.w || 390, height: 760 }, isMobile: (o.w || 390) < 700, hasTouch: true });
  const page = await ctx.newPage(); page.errors = []; page.on('pageerror', e => page.errors.push(e.message));
  if (o.server) await page.addInitScript(d => { window.__server = d; }, { data: o.server, updated_at: '2026-12-01T00:00:00Z' });
  await page.route('**/*', r => {
    const u = new URL(r.request().url());
    if (/supabase-js/.test(u.href)) return r.fulfill({ contentType: 'application/javascript', body: FAKE });
    if (u.hostname !== 'site.test') return r.abort();
    if (u.pathname === '/program') return r.fulfill({ contentType: 'text/html', body: HTML });
    const f = path.join(ROOT, u.pathname);
    return fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ contentType: TYPES[path.extname(f)] || 'application/octet-stream', body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: '' });
  });
  await page.goto('https://site.test/program'); await page.waitForTimeout(350);
  if (state) await page.evaluate(s => window.__dp.setState(s), { prof: PROF, termsOk: true, view: 'program', ...state });
  await page.waitForTimeout(80);
  return page;
}
const st = (page, k) => page.evaluate(k => window.__dp.state[k], k);
const day = (page, d) => page.evaluate(d => { window.__dp.today = () => d; window.__dp.render(); }, d);

test('no demo shortcuts and no made-up numbers are left in the program', () => {
  for (const bad of [/Show Step \d completed/, /Fill every room/, /h \+= c\.charCodeAt/, /Egg and spinach scramble on rye', 380/, /1,970 kcal/, /30 - \(i \* 2/]) assert.doesNotMatch(HTML, bad);
});

test('days count from real ticks: half the list counts, a new day starts unticked, a missed day costs nothing, day 30 finishes it', SKIP, async () => {
  const page = await open({ myHabits: HABITS, view: 'step1' });
  const box = n => page.locator('.ch-habit').nth(n), big = () => page.textContent('.day-t b');
  await day(page, '2027-01-01');
  assert.equal(await big(), 'Day 1');
  await box(0).click(); assert.equal(await page.locator('.dots .on').count(), 0, 'one of four is not half');
  await box(1).click(); assert.equal(await page.locator('.dots .on').count(), 1);
  await box(1).click(); assert.equal(await page.locator('.dots .on').count(), 0, 'unticking takes it back');
  await box(1).click();
  await day(page, '2027-01-02');
  assert.equal(await big(), 'Day 2'); assert.equal(await page.locator('.ch-habit[aria-checked="true"]').count(), 0);
  await day(page, '2027-01-09');
  assert.equal(await big(), 'Day 2', 'a week off does not send them back');
  for (let i = 1; i < 30; i++) { await day(page, '2027-02-' + String(i).padStart(2, '0')); await box(0).click(); await box(2).click(); }
  assert.equal(await st(page, 's1Complete'), true);
  assert.match(await page.textContent('.ch-done'), /30 days of proof/);
  assert.match(await page.textContent('.stp-end'), /Step 1 is done/);
  assert.match(await page.locator('.ch-rev').first().textContent(), /Ticked on 30 days/);
  assert.match(await page.locator('.ch-rev').nth(1).textContent(), /Ticked on 1 day$/);
  assert.deepEqual(page.errors, []);
});

test('someone who started before this keeps everything, and is asked once how many days they have done', SKIP, async () => {
  const saved = { prof: PROF, termsOk: true, view: 'step1', myHabits: HABITS, ticks: { 'Stretch': true }, dayOff: 0, home: 'others', envAct: { 'kitchen|0': 'bin' }, envDone: { 'kitchen|0': true }, rb: { saved: true, days: ['Mon'], plan: 'Sun' }, bd: { saved: true, line: 'mine' } };
  const page = await open(null, { server: saved });
  for (const k of ['myHabits', 'envAct', 'envDone', 'rb', 'bd', 'prof', 'home']) assert.deepEqual(await st(page, k), saved[k], k);
  await page.fill('#s1-base', '12'); await page.click('.ask .ch-add');
  assert.equal(await page.textContent('.day-t b'), 'Day 13');
  assert.equal(await page.locator('.ask').count(), 0);
  const done = await open(null, { server: { ...saved, s1Complete: true } });
  assert.match(await done.textContent('.ch-done'), /30 days of proof/, 'a finished step stays finished');
  assert.equal(await done.locator('.ask').count(), 0);
});

test('home shows the real next step, and nothing says done until it is', SKIP, async () => {
  const page = await open({});
  assert.match(await page.textContent('.pg.home h1'), /Hi Sam/);
  assert.match(await page.textContent('.next h2'), /Identity Reset/);
  await page.evaluate(h => window.__dp.setState({ myHabits: h, envComplete: true }), HABITS);
  assert.match(await page.textContent('.next h2'), /Social Playbook/, 'habits run alongside, so the next step moves on');
  assert.ok(await page.locator('.today').isVisible());
  assert.equal(await page.locator('.pth.done').count(), 1);
  for (const v of ['step1', 'step3', 'step4', 'step5', 'step6']) { await page.evaluate(v => window.__dp.setState({ view: v }), v); assert.match(await page.textContent('.stp-end'), /Not finished yet/, v); }
  await page.evaluate(() => window.__dp.setState({ view: 'step2' })); assert.match(await page.textContent('.stp-end'), /Step 2 is done/);
  await page.evaluate(() => window.__dp.setState({ view: 'step7' }));
  const t = await page.evaluate(() => window.__dp.targetsFor(window.__dp.state.prof));
  assert.ok((await page.locator('table.plan').textContent()).includes(t.protein + 'g / day'), 'their own targets');
});

test('take a habit off the list, and the menu reaches everything', SKIP, async () => {
  const page = await open({ myHabits: HABITS, view: 'step1' });
  await page.locator('.cta2', { hasText: 'Change my list' }).click(); await page.locator('.ch-x').first().click();
  assert.deepEqual(await st(page, 'myHabits'), HABITS.slice(1));
  for (const label of ['Your Profile', 'Workout Plan', 'Education']) { await page.locator('.tab').last().click(); await page.locator('.more-i', { hasText: label }).click(); assert.equal(await page.locator('.more').count(), 0); }
  assert.equal(await st(page, 'view'), 'education');
});

const audit = () => {
  const P = c => { const m = c.match(/[\d.]+/g).map(Number); return /^color\(srgb/.test(c) ? [m[0] * 255, m[1] * 255, m[2] * 255, m[3] === undefined ? 1 : m[3]] : [m[0], m[1], m[2], m[3] === undefined ? 1 : m[3]]; };
  const L = c => { const f = c.slice(0, 3).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2]; };
  const over = (a, b) => [0, 1, 2].map(i => a[i] * a[3] + b[i] * (1 - a[3])).concat(1), out = [];
  const w = document.createTreeWalker(document.getElementById('app'), NodeFilter.SHOW_TEXT);
  while (w.nextNode()) {
    const t = w.currentNode.nodeValue.trim(), e = w.currentNode.parentElement, r = e.getBoundingClientRect();
    if (!t || !r.width || !r.height || e.closest('option')) continue;
    const st = []; let x = e, grad = false;
    while (x) { const c = getComputedStyle(x); if (/gradient/.test(c.backgroundImage) && !x.matches('.bai-hero')) grad = true; st.push(P(c.backgroundColor)); x = x.parentElement; }
    if (grad) continue;
    let bg = [11, 12, 10, 1]; st.reverse().forEach(c => { bg = over(c, bg); });
    const a = L(over(P(getComputedStyle(e).color), bg)), b = L(bg), k = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    if (k < 4) out.push(k.toFixed(1) + ' ' + t.slice(0, 50));
  }
  return out;
};
test('the finished screens are readable too', SKIP, async () => {
  const page = await open({ myHabits: HABITS });
  await page.evaluate(() => window.__dp.renderVals().fin.fillAll());
  for (const v of VIEWS) {
    await page.evaluate(v => window.__dp.setState({ view: v, shOpen: { sh1: true, sh2: true, sh3: true, sh4: true, sh5: true, sh6: true, poster: true } }), v);
    await page.evaluate(() => document.querySelectorAll('details').forEach(d => { d.removeAttribute('name'); d.open = true; }));
    assert.deepEqual(await page.evaluate(audit), [], v);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), v);
  }
  await page.evaluate(() => window.__dp.setState({ view: 'step7' })); assert.match(await page.textContent('.fin-cong'), /You did it/);
  for (const w of [320, 360, 390]) { await page.setViewportSize({ width: w, height: 700 }); assert.ok(await page.evaluate(() => { const e = document.querySelector('.fin-cong-t'); return e.scrollWidth <= e.clientWidth + 1; }), 'title fits at ' + w); }
  await page.evaluate(() => window.__dp.setState({ view: 'program' })); assert.match(await page.textContent('.next'), /You built the lot/);
  assert.deepEqual(page.errors, []);
});

for (const w of [320, 390, 1280]) test('every screen is readable and fits at ' + w, SKIP, async () => {
  const page = await open({ myHabits: HABITS, home: 'alone' }, { w });
  for (const v of VIEWS) {
    await page.evaluate(v => { window.__dp.setState({ view: v }); }, v);
    assert.equal(await page.locator('details.why[open]').count(), 0, v + ' opens tidy');
    await page.evaluate(() => document.querySelectorAll('details').forEach(d => { d.removeAttribute('name'); d.open = true; }));
    assert.deepEqual(await page.evaluate(audit), [], v);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), v + ' wide at ' + w);
  }
  assert.deepEqual(page.errors, []);
});
