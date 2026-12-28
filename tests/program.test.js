// The Discipline Path itself (/program): who gets in, that nothing they do is ever lost, when a new day opens,
// what the AI and camera do, and that the whole 90 days can be played through on a phone.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
let pw = null; try { pw = require('playwright-core'); } catch (e) {}
const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome';
const SKIP = { skip: !(pw && fs.existsSync(CHROME)) && 'no browser' };
const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.jpg': 'image/jpeg' };
// A pretend Supabase. The "account" lives in the test (window.__db), so it survives reloads and other phones.
const FAKE = `(()=>{const q=(t)=>{let ins=null;const p={select:()=>p,eq:()=>p,limit:()=>p,maybeSingle:()=>p,upsert:v=>{ins=v;return p},then:(a,b)=>window.__db(t,ins?JSON.stringify(ins):null).then(x=>JSON.parse(x)).then(a,b)};return p};
window.supabase={createClient:()=>({auth:{getSession:async()=>JSON.parse(await window.__db('session',null))},from:q,rpc:(n,a)=>window.__db('rpc:'+n,a?JSON.stringify(a):null).then(x=>JSON.parse(x))})}})()`;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
let browser;
test.before(async () => { if (!SKIP.skip) browser = await pw.chromium.launch({ executablePath: CHROME, headless: true }); });
test.after(async () => { if (browser) await browser.close(); });

function account(o) { return Object.assign({ user: { id: 'u1', email: 'Sam@Example.com' }, bought: true, row: null, writes: 0, failRead: false, failWrite: false, ai: () => [500, {}], asked: [], rpcs: [], rpc: () => ({ data: null, error: { message: 'no such function' } }) }, o); }
async function open(acc, { w = 390, host = 'www.beastcoach.fit', now, wait = 250 } = {}) {
  const ctx = await browser.newContext({ viewport: { width: w, height: 780 }, timezoneId: 'Australia/Melbourne' }), page = await ctx.newPage();
  page.setDefaultTimeout(4000); page.errors = []; page.on('pageerror', e => page.errors.push(e.message));
  if (now) await page.clock.install({ time: new Date(now) });
  await page.exposeFunction('__db', async (t, up) => {
    if (t === 'session') return JSON.stringify({ data: { session: acc.user ? { access_token: 'tok', user: acc.user } : null } });
    if (t.startsWith('rpc:')) { acc.rpcs.push(t.slice(4)); return JSON.stringify(acc.rpc(t.slice(4))); }
    if (t === 'purchases') return JSON.stringify({ data: acc.bought ? [{ id: 1 }] : [], error: null });
    if (up) { if (acc.failWrite) return JSON.stringify({ error: { message: 'no' } }); acc.row = JSON.parse(up); acc.writes++; return JSON.stringify({ error: null }); }
    if (acc.failRead) return JSON.stringify({ error: { message: 'no' }, data: null });
    return JSON.stringify({ data: acc.row ? { data: acc.row.data, updated_at: acc.row.updated_at.replace('Z', '+00:00') } : null, error: null });
  });
  await page.route('**/*', async r => {
    const u = new URL(r.request().url());
    if (/supabase-js/.test(u.href)) return r.fulfill({ contentType: 'application/javascript', body: FAKE });
    if (u.hostname !== host) return r.abort();
    if (u.pathname === '/api/beast-ai') { const b = r.request().postDataJSON(); acc.asked.push(b); const [st, j] = await acc.ai(b); return r.fulfill({ status: st, contentType: 'application/json', body: JSON.stringify(j) }); }
    if (u.pathname === '/program') return r.fulfill({ contentType: 'text/html', body: fs.readFileSync(path.join(ROOT, 'program.html')) });
    const f = path.join(ROOT, u.pathname);
    return fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ contentType: TYPES[path.extname(f)] || 'application/octet-stream', body: fs.readFileSync(f) }) : r.fulfill({ contentType: 'text/html', body: 'page ' + u.pathname });
  });
  await page.goto('https://' + host + '/program'); if (now) await page.clock.runFor(wait); else await page.waitForTimeout(wait);
  page.st = x => page.evaluate(x); page.t = () => page.innerText('main'); page.c = s => page.locator('main ' + s).first().click();
  page.tab = v => page.click('#tabs [data-v=' + v + ']'); page.host = host;
  return page;
}
async function begin(page, name = 'Sam') {
  await page.fill('#nm', name); for (let i = 0; i < 3; i++) await page.c('.btn-primary');
  await page.c('[data-a=agree]'); await page.c('.btn-primary'); await page.c('.btn-primary');
}
const saved = async (page, acc, f, ms = 6000) => { for (let i = 0; i < ms / 50; i++) { if (acc.row && acc.row.data.path90 && f(acc.row.data.path90)) return true; await page.waitForTimeout(50); } return false; };
const jump = async (page, d) => { await page.evaluate(x => { while (S.day < x) skipDay(); S.last = today(); S.v = 'today'; draw(true); }, d); for (const a of ['metin', 'met', 'tmet']) if (await page.locator('main [data-a=' + a + ']').count()) await page.c('[data-a=' + a + ']'); };

test('who gets in: not signed out, not without buying, and a bad connection never looks like lost progress', SKIP, async () => {
  let p = await open(account({ user: null })); await p.waitForURL('**/dashboard?next=program');
  p = await open(account({ bought: false })); await p.waitForURL('**/discipline-path');
  const acc = account({ failRead: true, row: { data: { path90: { day: 40 } }, updated_at: new Date().toISOString() } }); p = await open(acc);
  assert.match(await p.t(), /couldn't open your path/i); assert.equal(acc.writes, 0, 'and nothing is written over what they have');
  assert.deepEqual(p.errors, []);
});

test('the yellow test bar never shows on the real site', SKIP, async () => {
  assert.equal(await (await open(account())).locator('.test').isVisible(), false);
  assert.equal(await (await open(account(), { host: 'beastcoach.fit' })).locator('.test').isVisible(), false);
  assert.equal(await (await open(account(), { host: 'beastcoach-website-abc.vercel.app' })).locator('.test').isVisible(), true);
});

test('it saves to the account, keeps their old answers, and opens in the same place on another phone', SKIP, async () => {
  const acc = account({ row: { data: { habits: ['old'], prof: { name: 'S' } }, updated_at: '2026-11-20T00:00:00.000Z' } });
  const a = await open(acc); await begin(a, 'Sam <b>x</b>'); await a.c('[data-a=tmet]'); await a.c('.pick');
  assert.ok(await saved(a, acc, s => s.picks && s.picks[1]));
  assert.deepEqual(acc.row.data.habits, ['old'], 'the earlier program is still there'); assert.equal(acc.row.data.path90.busy, undefined);
  const b = await open(acc); assert.equal(await b.st(() => S.day), 1); assert.equal(await b.st(() => S.name), 'Sam <b>x</b>'); assert.ok(await b.st(() => S.picks[1]));
  assert.deepEqual([...a.errors, ...b.errors], []);
});

test('when saving fails it says so, keeps trying, and a reload loses nothing', SKIP, async () => {
  const acc = account({ failWrite: true }), p = await open(acc); await begin(p); await p.c('[data-a=tmet]'); await p.c('.pick');
  await p.waitForFunction(() => /Not saved yet/.test(document.getElementById('top').innerText)); assert.equal(acc.row, null);
  acc.failWrite = false; await p.reload(); await p.waitForTimeout(400);
  assert.equal(await p.st(() => S.day), 1); assert.ok(await p.st(() => S.picks[1])); assert.ok(await saved(p, acc, s => s.day === 1), 'what was only on the phone gets to the account');
});

test('a second person on the same phone never sees the first person\'s answers', SKIP, async () => {
  const one = account(), p = await open(one); await begin(p, 'Sam'); assert.ok(await saved(p, one, s => s.day === 1));
  one.user = { id: 'u2', email: 'b@b.co' }; one.row = null; await p.reload(); await p.waitForTimeout(400);
  assert.equal(await p.st(() => S.day), 0); assert.equal(await p.st(() => S.name), '');
});

test('a new day opens on a new date, one at a time, and at 4 am rather than midnight', SKIP, async () => {
  const acc = account(), p = await open(acc, { now: '2027-01-10T20:00:00+11:00' }); await begin(p); assert.equal(await p.st(() => S.day), 1);
  const at = async t => { await p.clock.setFixedTime(new Date(t)); await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); for (let i = 0; i < 5; i++) await p.evaluate(() => new Promise(r => { const c = new MessageChannel(); c.port1.onmessage = r; c.port2.postMessage(0); })); return p.st(() => S.day); };
  assert.equal(await at('2027-01-10T23:50:00+11:00'), 1); assert.equal(await at('2027-01-11T02:30:00+11:00'), 1, 'still last night');
  assert.equal(await at('2027-01-11T06:00:00+11:00'), 2); assert.equal(await at('2027-01-11T21:00:00+11:00'), 2, 'only once a day');
  assert.equal(await at('2027-01-20T09:00:00+11:00'), 3, 'nine days away is not nine missed days');
  assert.deepEqual(p.errors, []);
});

test('after day 90 the food log carries on, a new page each day', SKIP, async () => {
  const p = await open(account()); await begin(p); await jump(p, 90);
  await p.evaluate(() => { nextDay(); nextDay(); draw(true); }); assert.equal(await p.st(() => S.day), 90);
  await p.tab('foodlog'); assert.match(await p.t(), /Today, day 92/); await p.c('.daynav button'); assert.match(await p.t(), /Day 91/);
});

const meal = b => [200, { result: { items: [{ name: b.image ? 'pasta <i>' : '2 eggs', amount: '100 g', calories: 150, protein: 12 }, { name: 'butter', amount: '10 g', calories: 72, protein: 0 }], note: 'Say how it was cooked.' } }];
test('logging a meal: typed, and from a photo that is made smaller first', SKIP, async () => {
  const acc = account({ ai: meal }), p = await open(acc); await begin(p); await jump(p, 9); await p.c('.pick'); await p.c('[data-a=tool]');
  await p.fill('#fd', '2 eggs in butter'); await p.c('[data-a=logread]'); await p.waitForSelector('[data-a=logadd]');
  assert.equal(await p.st(() => sum(S.got, 'k')), 222); assert.equal(acc.asked[0].text, '2 eggs in butter');
  await p.c('[data-a=logadd]'); assert.equal(await p.st(() => S.done[9]), 1);
  await p.tab('foodlog'); await p.c('[data-a=logmore]');
  const [ch] = await Promise.all([p.waitForEvent('filechooser'), p.c('[data-a=logpic]')]); await ch.setFiles({ name: 'p.png', mimeType: 'image/png', buffer: await p.screenshot({ type: 'png' }) });
  await p.waitForSelector('[data-a=logadd]'); const im = acc.asked[1].image; assert.equal(im.type, 'image/jpeg'); assert.ok(im.data.length > 500 && im.data.length < 2800000);
  assert.match(await p.t(), /pasta <i>/, 'shown as text, never run'); await p.c('[data-a=logadd]'); assert.equal(await p.st(() => S.log[9].length), 2);
  assert.deepEqual(p.errors, []);
});

test('when the AI can\'t be reached: common foods still add up, and every problem is explained', SKIP, async () => {
  let ans = [502, { error: 'try_again' }]; const acc = account({ ai: () => ans }), p = await open(acc); await begin(p); await p.tab('foodlog'); await p.c('[data-a=logmore]');
  const type = async t => { await p.fill('#fd', t); await p.c('[data-a=logread]'); await p.waitForSelector('.err'); return p.innerText('.err'); };
  assert.match(await type('2 eggs'), /list of common foods/); assert.equal(await p.st(() => sum(S.got, 'k')), 150); await p.c('[data-a=logfix]');
  assert.match(await type('zzz'), /didn't work/); assert.equal(await p.inputValue('#fd'), 'zzz', 'what they typed is still there');
  ans = [422, { error: 'not_food' }]; assert.match(await type('a chair'), /couldn't find any food/);
  ans = [429, { error: 'daily_limit' }]; assert.match(await type('zzz'), /20 times today/); ans = [403, { error: 'ended' }]; assert.match(await type('zzz'), /first 90 days/);
  const [ch] = await Promise.all([p.waitForEvent('filechooser'), p.c('[data-a=logpic]')]); await ch.setFiles({ name: 'x.png', mimeType: 'image/png', buffer: Buffer.from('nope') });
  await p.waitForFunction(() => /couldn't open that photo/.test(document.body.innerText)); assert.deepEqual(p.errors, []);
});

test('walking away while it is thinking never drops an answer into the wrong place', SKIP, async () => {
  let let1; const acc = account({ ai: () => new Promise(r => { let1 = () => r(meal({})); }) }), p = await open(acc); await begin(p); await p.tab('foodlog'); await p.c('[data-a=logmore]');
  await p.fill('#fd', '2 eggs'); await p.c('[data-a=logread]'); await p.waitForSelector('.wait'); await p.tab('today'); let1(); await p.waitForTimeout(200);
  assert.ok(!(await p.st(() => S.got))); assert.equal(await p.st(() => S.busy), 0); await p.tab('foodlog'); assert.equal(await p.locator('.wait').count(), 0);
});

test('the sauce label and the pantry photo fill in real answers', SKIP, async () => {
  const acc = account({ ai: b => b.mode === 'label' ? [200, { result: { name: 'aioli', energy: 2900, unit: 'kj', sugar: 3 } }] : [200, { result: { helping: { foods: ['oats'], say: 'Put them at the front.' }, holding: { foods: [], say: '' }, move: { foods: ['peanut butter'], say: 'Try a higher shelf.' } } }] });
  const p = await open(acc); await begin(p); await jump(p, 11); await p.c('.pick'); await p.c('[data-a=tool]');
  const snap = async a => { const [ch] = await Promise.all([p.waitForEvent('filechooser'), p.c('[data-a=' + a + ']')]); await ch.setFiles({ name: 'p.png', mimeType: 'image/png', buffer: await p.screenshot({ type: 'png' }) }); };
  await snap('labpic'); await p.waitForFunction(() => document.getElementById('l1') && document.getElementById('l1').value === '2900'); await p.fill('#l3', '40'); await p.c('[data-a=label]'); assert.match(await p.t(), /277/);
  await p.evaluate(() => { S.v = 'today'; S.at = 0; draw(true); }); await jump(p, 31); await p.c('[data-a=more]').catch(() => {}); await p.locator('main [data-a=room][data-v=pantry]').first().click(); await p.c('[data-a=flow]');
  for (let i = 0; i < 6 && !await p.locator('main [data-a=photo]').count(); i++) await p.c('.btn-primary, .pick');
  await snap('photo'); await p.waitForFunction(() => /Put them at the front/.test(document.body.innerText)); assert.doesNotMatch(await p.t(), /holding you back/); assert.deepEqual(p.errors, []);
});

test('dinners leave out what they can\'t eat, and never fall back to a list that might include it', SKIP, async () => {
  let ok = false; const acc = account({ ai: b => b.mode === 'week' && ok ? [200, { result: { days: ['A', 'B', 'C', 'D', 'E', 'F', 'G'] } }] : [502, { error: 'try_again' }] });
  const p = await open(acc); await begin(p); await jump(p, 68); await p.c('[data-a=flow]'); await p.c('.pick'); await p.c('.pick'); await p.fill('#wr', 'prawns and eggs'); await p.c('[data-a=write]');
  await p.waitForSelector('.err'); assert.equal(acc.asked[0].avoid, 'prawns and eggs'); assert.equal(await p.locator('[data-a=week0]').count(), 0); assert.doesNotMatch(await p.t(), /Prawn|Eggs on toast/);
  ok = true; await p.c('[data-a=week2]'); await p.waitForFunction(() => S.wk); assert.match(await p.t(), /left out prawns and eggs/); await p.c('.btn-primary'); assert.equal(await p.st(() => S.done[68]), 1);
  assert.deepEqual(p.errors, []);
});

test('tonight\'s dinner uses what they have, and practice conversations answer what they typed', SKIP, async () => {
  const acc = account({ ai: b => b.mode === 'create' ? [200, { result: { meals: [{ name: 'Egg rice', calories: 400, protein: 25, uses: ['2 eggs'], pantry: [], steps: ['Fry it.'], tip: '' }] } }] : [200, { result: { say: 'Fair point, mate.' } }] });
  const p = await open(acc); await begin(p); await p.tab('tools'); await p.c('[data-v=dinner]'); await p.fill('#have', 'feta'); await p.fill('#skipf', 'nuts'); await p.c('[data-a=cook]');
  await p.waitForFunction(() => /EGG RICE/i.test(document.querySelector('main').innerText)); assert.equal(acc.asked[0].have, 'Chicken, Rice, feta'); assert.equal(acc.asked[0].avoid, 'nuts');
  await p.tab('today'); await jump(p, 47); await p.c('[data-a=flow]'); await p.c('.pick'); await p.c('.pick');
  await p.fill('#ownt', 'No, I am training tomorrow'); await p.keyboard.press('Enter'); await p.waitForFunction(() => /Fair point, mate/.test(document.body.innerText));
  assert.equal(acc.asked[1].turns.length, 2); await p.fill('#ownt', 'See you there though'); await p.c('[data-a=chatown]'); await p.waitForSelector('[data-a=step]'); assert.equal(acc.asked[2].turns.length, 4);
  assert.deepEqual(p.errors, []);
});

test('12 weeks of Basic Beast: they find it, tick, start it once, and land in Basic Beast', SKIP, async () => {
  let state = { state: 'ready' }, claim = { data: { ok: false, error: 'Please try later.' }, error: null };
  const acc = account({ rpc: n => n === 'path_basic_status' ? { data: state, error: null } : claim }), p = await open(acc, { w: 320 }); await begin(p);
  await p.c('[data-a=tmet]'); await p.c('.pick'); assert.equal(await p.locator('main [data-v=basic]').count(), 0, 'not in the way of today');
  await p.evaluate(() => { S.done[1] = 1; S.v = 'today'; draw(true); }); assert.equal(await p.locator('main [data-v=basic]').count(), 1);
  await p.tab('tools'); await p.c('[data-v=basic]'); assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await p.c('[data-a=gift]'); assert.match(await p.innerText('.err'), /Tick the box/); assert.ok(!acc.rpcs.includes('claim_path_basic'), 'nothing starts without the tick');
  await p.c('[data-a=gagree]'); await p.c('[data-a=gift]'); await p.waitForFunction(() => /Please try later/.test(document.body.innerText));
  claim = { data: { ok: true }, error: null }; await p.c('[data-a=gift]'); await p.waitForURL('**/my-coach'); assert.deepEqual(p.errors, []);
  state = { state: 'open', end_date: '2027-03-22' }; const q = await open(acc); await q.tab('tools'); await q.waitForSelector('main [data-v=basic]'); assert.match(await q.t(), /Yours until 22 March/);
});

test('without the 12 weeks, or if the check fails, nothing about it shows and the rest works', SKIP, async () => {
  for (const rpc of [() => ({ data: { state: 'none' }, error: null }), () => ({ data: null, error: { message: 'x' } })]) { const p = await open(account({ rpc })); await begin(p); await p.tab('tools'); assert.equal(await p.locator('main [data-v=basic]').count(), 0); assert.deepEqual(p.errors, []); }
});

for (const w of [320, 390, 1280]) test('all 90 days can be played at ' + w, { ...SKIP, timeout: 240000 }, async () => {
  const AI = b => ({ meal: meal(b), week: [200, { result: { days: Array(7).fill('Chicken and salad') } }] }[b.mode] || [502, { error: 'try_again' }]);
  const acc = account({ ai: AI }), p = await open(acc, { w }); await begin(p); const has = x => p.locator('main ' + x).count(), bad = [];
  for (let d = 1; d <= 90; d++) {
    for (let k = 0; k < 60 && !await p.evaluate(x => S.done[x], d); k++) {
      if (await has('.wait')) { await p.waitForSelector('main .wait', { state: 'detached' }); continue; }
      const o = await p.evaluate(() => [document.documentElement.scrollWidth - innerWidth, (document.querySelector('main').innerText.match(/undefined|NaN|\[object/) || [])[0]]); if (o[0] > 0 || o[1]) bad.push([d, k, o]);
      if (await has('#fd')) { await p.fill('#fd', '2 eggs'); await p.c('[data-a=logread]'); continue; }
      if (await has('#ml')) { await p.fill('#ml', '30'); await p.c('[data-a=oil]'); continue; }
      if (await has('#l1')) { await p.fill('#l1', '2900'); await p.fill('#l3', '40'); await p.c('[data-a=label]'); continue; }
      if (await has('[data-a=serve]')) { await p.c('[data-a=serve]'); await p.fill('#sg', '45'); await p.c('[data-a=servego]'); continue; }
      if (await has('#wr')) { await p.fill('#wr', 'walk more'); await p.c('.btn-primary'); continue; }
      if (await has('[data-a=wd]') && !await has('[data-a=wd][aria-pressed=true]')) { await p.c('[data-a=wd]'); continue; }
      if (await has('[data-a=many]') && !await has('[data-a=many][aria-pressed=true]')) { await p.c('[data-a=many]'); continue; }
      if (await has('.stack .pick') && !await has('[data-a=many]')) { await p.c('.stack .pick'); continue; }
      if (await has('[data-a=photo]') && await has('[data-v=Skipped]')) { await p.c('[data-v=Skipped]'); continue; }
      if (await has('.btn-primary')) { await p.c('.btn-primary'); continue; }
      bad.push([d, 'stuck', (await p.t()).slice(0, 80)]); break;
    }
    if (await has('[data-a=keep]')) await p.c('[data-a=keep]');
    if (d < 90) await p.evaluate(() => { nextDay(); draw(true); });
  }
  assert.deepEqual(bad, []); assert.deepEqual(p.errors, []); assert.equal(await p.evaluate(() => Object.keys(S.done).length), 90);
  assert.ok(await saved(p, acc, s => Object.keys(s.done).length === 90), 'saved ' + acc.writes + ' ' + (acc.row && Object.keys(acc.row.data.path90.done).length)); assert.ok(JSON.stringify(acc.row).length < 200000, 'size ' + JSON.stringify(acc.row).length);
});
