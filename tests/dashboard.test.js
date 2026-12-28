// The Dashboard: a visitor, a free account, and people who bought one or both programs. Set SHOTS=/some/folder for screenshots.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
let pw = null; try { pw = require(process.env.PLAYWRIGHT_CORE_PATH || 'playwright-core'); } catch (e) {}
const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome';
const SKIP = { skip: !(pw && fs.existsSync(CHROME)) && 'no browser' };
const STUB = o => `{const o=${JSON.stringify(o)};window.__in=[];const u={id:'u1',email:'Sam@Example.com',user_metadata:o.name===undefined?{full_name:'Sam Lee'}:{full_name:o.name}},s=o.out?null:{user:u,access_token:'t'};
const T={purchases:f=>f.product==='discipline-path'?(o.path?[{id:1}]:[]):(o.donated?[{id:2}]:[]),discipline_path_progress:()=>o.path&&o.path.day!=null?[{data:{path90:o.path}}]:[],coaching_clients:()=>o.client?[o.client]:[],coaching_meal_logs:()=>o.meals||[]};
const q=(t,f)=>new Proxy(function(){},{get:(_,k)=>k==='then'?((a,b)=>Promise.resolve(o.down?{data:null,error:{message:'down'}}:{data:(T[t]||(()=>[]))(f),error:null}).then(a,b)):k==='insert'?(r=>{window.__in.push([t,r]);return Promise.resolve({error:o.noWrite?{message:'no'}:null})}):(c,v)=>q(t,k==='eq'?{...f,[c]:v}:f)});
const R={claim_coaching:o.plan||{linked:false},path_basic_status:{state:o.extra||'none'},free_places:null};
window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:s}}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}}),signOut:async()=>({})},from:t=>q(t,{}),rpc:async n=>o.down?{data:null,error:{message:'down'}}:{data:R[n]===undefined?null:R[n],error:null}})};}`;
let browser;
test.before(async () => { if (!SKIP.skip) browser = await pw.chromium.launch({ executablePath: CHROME, headless: true }); });
test.after(async () => { if (browser) await browser.close(); });
async function open(o = {}, url = '/dashboard', w = 390) {
  const ctx = await browser.newContext({ viewport: { width: w, height: 844 }, timezoneId: 'Australia/Melbourne', reducedMotion: 'reduce', deviceScaleFactor: 1.5 }), p = await ctx.newPage();
  p.errors = []; p.on('pageerror', e => p.errors.push(e.message)); p.setDefaultTimeout(4000); p.posts = [];
  await p.route('**/*', r => {
    const u = new URL(r.request().url()); if (/supabase-js/.test(u.href)) return r.fulfill({ contentType: 'application/javascript', body: STUB(o) });
    if (u.hostname !== 'site.test') return r.abort();
    if (u.pathname === '/api/create-support-checkout') { p.posts.push(r.request().postDataJSON()); return o.noPay ? r.fulfill({ status: 502, json: { error: 'x' } }) : r.fulfill({ json: { url: 'https://site.test/stripe' } }); }
    const f = path.join(ROOT, u.pathname === '/dashboard' ? 'dashboard.html' : u.pathname);
    return fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ contentType: { '.css': 'text/css', '.html': 'text/html', '.js': 'application/javascript', '.webp': 'image/webp' }[path.extname(f)] || 'application/octet-stream', body: fs.readFileSync(f) }) : r.fulfill({ contentType: 'text/html', body: 'page ' + u.pathname });
  });
  await p.goto('https://site.test' + url); await p.waitForTimeout(400);
  p.look = async n => { if (process.env.SHOTS) await p.screenshot({ path: process.env.SHOTS + '/' + n + '.png', fullPage: true }); };
  p.fits = async () => assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'nothing runs off the side at ' + w);
  p.done = async () => { assert.deepEqual(p.errors, []); await ctx.close(); };
  return p;
}
const order = (p, view) => p.evaluate(v => document.querySelector(v).innerText.replace(/\s+/g, ' ').toUpperCase(), view);
const before = (t, ...words) => { let at = -1; for (const w of words) { const i = t.indexOf(w, at + 1); assert.ok(i > at, w + ' comes next in: ' + t.slice(0, 900)); at = i; } };
const now = new Date(Date.now() - 4 * 3600000), day = d => new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Melbourne' }).format(new Date(now.getTime() - d * 864e5));
const upto = (n, ...miss) => Object.fromEntries(Array.from({ length: n }, (_, i) => i + 1).filter(d => !miss.includes(d)).map(d => [d, 1]));

test('a visitor: free tools first, each marked Free, then an account, then the programs, with no prices', SKIP, async () => {
  const p = await open({ out: 1 }); const t = await order(p, '#view-guest');
  before(t, 'YOUR FREE TOOLS', 'RECIPE HUB', 'BEAST CHALLENGE', 'BMI CALCULATOR', 'WALKING STUDY', 'CREATE AN ACCOUNT', 'WHY?', 'CHECK OUT MY PRODUCTS AND BECOME ACCOUNTABLE', 'THE DISCIPLINE PATH', 'READ MORE', 'BASIC BEAST', 'READ MORE', 'HELP KEEP THE LIGHTS ON', 'JOIN THE BETA');
  assert.equal(await p.locator('#guest-tools .dc-free').count(), 4); assert.doesNotMatch(t, /\$37|\$60|GOT AN IDEA|WORK WITH ME|ADVENT|SHOP/);
  assert.equal(await p.getAttribute('#guest-path a', 'href'), '/discipline-path'); assert.equal(await p.getAttribute('#guest-basic a', 'href'), '/basic-beast');
  assert.match(await p.getAttribute('#guest-path [aria-label^="Day 33"]', 'class'), /miss/); await p.fits(); await p.look('d-visitor');
  await p.click('#why-btn'); assert.match(await p.innerText('#why'), /All I ask for is your email/); await p.look('d-why'); await p.click('#why button'); assert.equal(await p.isVisible('#why'), false);
  await p.click('.dc-join [data-gate-go]'); assert.ok(await p.isVisible('#signup-form')); await p.done();
  const q = await open({ out: 1 }); await q.click('.dc-login'); assert.ok(await q.isVisible('#signin-form')); await q.done();
});
test('the calendar, the steps and the calorie bar answer a tap', SKIP, async () => {
  const p = await open({ out: 1 }), foot = () => p.innerText('#guest-path .dc-foot p'), bar = () => p.innerText('#guest-path .dc-calbar span');
  assert.equal(await bar(), 'Days 31 to 60'); await p.click('#guest-path [data-step="5"]'); assert.match(await foot(), /Your bad day plan\s+Days 77 to 82/); assert.equal(await bar(), 'Days 61 to 90'); assert.ok(await p.isDisabled('#guest-path [data-page="1"]'));
  await p.click('#guest-path [data-page="-1"]'); await p.click('#guest-path [data-page="-1"]'); assert.equal(await bar(), 'Days 1 to 30'); assert.match(await foot(), /Identity reset/);
  assert.match(await p.innerText('#guest-basic'), /1,240\s*of 2,124 kcal\s*884 left/); await p.click('[data-meal="3"]'); assert.match(await p.innerText('#guest-basic'), /1,880[\s\S]*244 left/); await p.done();
});
test('the whole card opens the program; the small buttons inside do not', SKIP, async () => {
  const me = { path: { day: 3, last: day(0), done: upto(2) }, plan: { linked: true, tier: 'basic', status: 'active', client_id: 9 }, client: { id: 9, status: 'active', targets: { calories: 2000 } } };
  for (const [o, id, to] of [[{ out: 1 }, '#guest-path', '/discipline-path'], [{ out: 1 }, '#guest-basic', '/basic-beast'], [me, '#disciplineTile', '/program'], [me, '#myCoachTile', '/my-coach'], [{ extra: 'ready' }, '#pathBasicTile', '/basic-start']]) for (const spot of ['h3', id === '#guest-path' || id === '#disciplineTile' ? '.dc-days li:nth-child(25)' : '.dc-track']) {
    const p = await open(o); await p.click(id + ' ' + spot); await p.waitForURL('**' + to); await p.done(); }
  let p = await open({ out: 1 }); for (const b of ['#guest-path [data-step="3"]', '#guest-path [data-page="-1"]', '#guest-basic [data-meal="3"]']) await p.click(b); await p.waitForTimeout(200); assert.equal(new URL(p.url()).pathname, '/dashboard'); await p.done();
  p = await open({ extra: 'other_plan' }); await p.click('#pathBasicTile h3'); await p.waitForTimeout(200); assert.equal(new URL(p.url()).pathname, '/dashboard', 'nothing to open yet'); await p.done();
});
test('a free account: greeted by first name, no Free dots or sign-up, and Read more on both programs', SKIP, async () => {
  const p = await open({}); const t = await order(p, '#view-dashboard');
  assert.match(t, /^(MORNING|AFTERNOON|EVENING), SAM /); before(t, 'YOUR FREE TOOLS', 'RECIPE HUB', 'CHECK OUT MY PRODUCTS', 'THE DISCIPLINE PATH', 'READ MORE', 'BASIC BEAST', 'READ MORE', 'GOT AN IDEA', 'HELP KEEP THE LIGHTS ON', 'JOIN THE BETA');
  assert.doesNotMatch(t, /YOUR PROGRAMS|CREATE AN ACCOUNT|LEE|EXAMPLE\.COM|HIRE ME/); assert.equal(await p.locator('#dash-tools .dc-free').count(), 0); await p.fits(); await p.look('d-account');
  await p.click('#dash-tools [data-go="recipes"]'); assert.ok(await p.isVisible('#view-recipes')); await p.done();
});
test('no name, or an odd one, just says hello', SKIP, async () => {
  for (const name of [null, '', 'sam@example.com', 'x9912', 'Bartholomewthethirdofhisname']) { const p = await open({ name }); assert.match(await p.textContent('#dash-greeting'), /^(Morning|Afternoon|Evening)$/); await p.done(); }
  const p = await open({ name: '<img src=x onerror=alert(1)>' }); assert.equal(await p.locator('#dash-greeting img').count(), 0); await p.done();
});
test('both programs: under the free tools, with their own day and their own calories', SKIP, async () => {
  const p = await open({ path: { day: 38, last: day(0), done: upto(37, 33, 36) }, plan: { linked: true, tier: 'basic', status: 'active', client_id: 9 }, client: { id: 9, status: 'active', targets: { calories: 2000 }, time_zone: 'Australia/Melbourne' }, meals: [{ calories: 500 }, { calories: 300 }], extra: 'open' });
  const t = await order(p, '#view-dashboard'); before(t, 'YOUR FREE TOOLS', 'WALKING STUDY', 'YOUR PROGRAMS', 'THE DISCIPLINE PATH', 'DO DAY 38', 'BASIC BEAST', '800 OF 2,000 KCAL', '1,200 LEFT', '2 MEALS LOGGED TODAY', 'LOG A MEAL', 'GOT AN IDEA'); assert.doesNotMatch(t, /CHECK OUT MY PRODUCTS|READ MORE/);
  assert.equal(await p.getAttribute('#disciplineTile a', 'href'), '/program'); assert.equal(await p.getAttribute('#myCoachTile a', 'href'), '/my-coach');
  const cls = d => p.getAttribute(`#disciplineTile [aria-label^="Day ${d},"]`, 'class'); assert.match(await cls(37), /done/); assert.match(await cls(33), /miss/); assert.match(await cls(38), /now/); await p.fits(); await p.look('d-both'); await p.done();
});
test('the day follows the program: a new date opens the next day, done days say open, never past 90', SKIP, async () => {
  const cta = async path => { const p = await open({ path }); const c = await p.innerText('#disciplineTile .dc-foot a'); await p.done(); return c; };
  assert.equal(await cta({}), 'Start day 1'); assert.equal(await cta({ day: 0, done: {} }), 'Start day 1'); assert.equal(await cta({ day: 4, last: day(3), done: upto(4) }), 'Do day 5');
  assert.equal(await cta({ day: 4, last: day(0), done: upto(4) }), 'Open day 4'); assert.equal(await cta({ day: 2, real: 12, last: day(0), done: upto(11) }), 'Do day 12'); assert.equal(await cta({ day: 90, last: day(5), done: upto(90) }), 'Open day 90');
});
test('one program: free tools, then theirs, then the other one offered; the included 12 weeks can be started', SKIP, async () => {
  let p = await open({ plan: { linked: true, tier: 'basic', status: 'awaiting_onboarding', client_id: 9 }, client: { id: 9, status: 'awaiting_onboarding' } }); before(await order(p, '#view-dashboard'), 'YOUR FREE TOOLS', 'YOUR PROGRAMS', 'BASIC BEAST', 'SET IT UP', 'CHECK OUT MY PRODUCTS', 'THE DISCIPLINE PATH', 'READ MORE'); assert.equal(await p.locator('#basicOffer').count(), 0); await p.done();
  p = await open({ path: { day: 3, last: day(0), done: upto(2) }, extra: 'ready' }); before(await order(p, '#view-dashboard'), 'YOUR FREE TOOLS', 'YOUR PROGRAMS', 'THE DISCIPLINE PATH', 'DO DAY 3', 'BASIC BEAST', 'IT CAME WITH YOUR DISCIPLINE PATH', 'START MY 12 WEEKS'); assert.equal(await p.getAttribute('#pathBasicTile a', 'href'), '/basic-start'); assert.equal(await p.innerText('#dash-offers'), ''); await p.look('d-included'); await p.done();
  p = await open({ plan: { linked: true, tier: 'basic', status: 'finished', client_id: 9 } }); assert.match(await p.innerText('#myCoachTile'), /have finished/); await p.done();
});
test('if the checks fail, the page still works', SKIP, async () => { const p = await open({ down: 1 }); before(await order(p, '#view-dashboard'), 'YOUR FREE TOOLS', 'CHECK OUT MY PRODUCTS', 'READ MORE', 'READ MORE'); await p.done(); });
test('ideas: saved under their email as a recipe or a tool', SKIP, async () => {
  let p = await open({}); await p.click('#ti-send'); assert.match(await p.innerText('#ti-msg'), /Type your idea/); await p.fill('#ti-text', ' A pizza '); await p.click('#ti-send'); await p.waitForSelector('#ti-done:visible');
  await p.click('#ti-again'); await p.click('[data-kind="Tool"]'); assert.match(await p.innerText('#ti-label'), /tool do/); await p.fill('#ti-text', 'Protein counter'); await p.click('#ti-send'); await p.waitForSelector('#ti-done:visible');
  assert.deepEqual(await p.evaluate(() => window.__in), [['recipe_ideas', { email: 'sam@example.com', idea: 'Recipe: A pizza' }], ['recipe_ideas', { email: 'sam@example.com', idea: 'Tool: Protein counter' }]]); await p.done();
  p = await open({ noWrite: 1 }); await p.fill('#ti-text', 'Keep me'); await p.click('#ti-send'); await p.waitForFunction(() => /didn't send/.test(document.getElementById('ti-msg').textContent)); assert.equal(await p.inputValue('#ti-text'), 'Keep me'); await p.done();
});
test('the $5: asks first, works with and without an account, and says thanks', SKIP, async () => {
  for (const [o, v, email] of [[{ out: 1 }, '#view-guest', undefined], [{}, '#view-dashboard', 'Sam@Example.com']]) {
    let p = await open(o); await p.click(v + ' [data-donate-open]'); assert.equal(p.posts.length, 0); await p.click(v + ' [data-donate-go]'); await p.waitForURL('**/stripe'); assert.deepEqual(p.posts, [Object.assign(email ? { email } : {}, { from: 'dashboard' })]); await p.done();
    p = await open(o, '/dashboard?donation=thanks'); assert.match(await p.innerText(v), /Thank you, legend/); assert.equal(new URL(p.url()).search, ''); await p.done();
  }
  let p = await open({ noPay: 1 }); await p.click('#view-dashboard [data-donate-open]'); await p.click('#view-dashboard [data-donate-go]'); await p.waitForFunction(() => /Couldn't open checkout/.test(document.querySelector('#view-dashboard [data-donate-msg]').textContent)); await p.done();
  p = await open({ donated: 1 }); assert.match(await p.innerText('#view-dashboard .dc-lights'), /already chipped in/); await p.done();
});
test('it fits small phones and big screens', SKIP, async () => {
  for (const w of [320, 1280]) for (const o of [{ out: 1 }, { path: { day: 38, last: day(0), done: upto(37) }, plan: { linked: true, tier: 'core', status: 'active', client_id: 9 }, client: { id: 9, status: 'active', targets: { calories: 1800 } }, meals: [{ calories: 2400 }] }]) { const p = await open(o, '/dashboard', w); await p.fits(); await p.look('d-' + w + (o.out ? '-visitor' : '-both')); if (!o.out) assert.match(await p.innerText('#myCoachTile'), /My Coach[\s\S]*600 over/i); await p.done(); }
});
test('no em or en dashes in the new files', () => { for (const f of ['dash.css', 'dash-cards.js', 'dashboard.html']) assert.doesNotMatch(f === 'dashboard.html' ? fs.readFileSync(path.join(ROOT, f), 'utf8').split('id="view-guest"')[1].split('AUTH')[0] : fs.readFileSync(path.join(ROOT, f), 'utf8'), /[—–]/); });
