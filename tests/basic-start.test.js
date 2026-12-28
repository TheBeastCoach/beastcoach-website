// Starting the 12 weeks of Basic Beast from the Dashboard: its own tile, its own page, and never inside the Discipline Path.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
let pw = null; try { pw = require('playwright-core'); } catch (e) {}
const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome';
const SKIP = { skip: !(pw && fs.existsSync(CHROME)) && 'no browser' };
const fake = o => `{const o=${JSON.stringify(o)};window.__calls=[];const q=t=>{const p=new Proxy(function(){},{get:(_,k)=>k==='then'?((a,b)=>Promise.resolve({data:t==='purchases'&&o.bought?[{id:1}]:[],error:null}).then(a,b)):()=>p});return p};const u={id:'u',email:'a@b.co',user_metadata:{},created_at:'2026-01-01'},s=o.out?null:{access_token:'t',user:u};
window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:s}}),getUser:async()=>({data:{user:s&&u}}),onAuthStateChange:f=>{setTimeout(()=>f(s?'SIGNED_IN':'INITIAL_SESSION',s),0);return{data:{subscription:{unsubscribe(){}}}}},updateUser:async()=>({data:{},error:null})},from:q,rpc:(n)=>{window.__calls.push(n);const r=n==='path_basic_status'?(o.fail?{data:null,error:{message:'x'}}:{data:{state:o.state},error:null}):n==='claim_path_basic'?{data:o.claim,error:null}:n==='claim_coaching'?{data:{linked:!!o.plan,tier:o.plan},error:null}:{data:null,error:null};return Promise.resolve(r)}})}}`;
let browser;
test.before(async () => { if (!SKIP.skip) browser = await pw.chromium.launch({ executablePath: CHROME, headless: true }); });
test.after(async () => { if (browser) await browser.close(); });
async function open(p, o, w = 390) {
  const page = await (await browser.newContext({ viewport: { width: w, height: 800 } })).newPage(); page.errors = []; page.on('pageerror', e => page.errors.push(e.message)); page.setDefaultTimeout(4000);
  await page.route('**/*', r => {
    const u = new URL(r.request().url()); if (/supabase-js/.test(u.href)) return r.fulfill({ contentType: 'application/javascript', body: fake(o) }); if (u.hostname !== 'site.test') return r.abort();
    const f = path.join(ROOT, ['/dashboard', '/basic-start'].includes(u.pathname) ? u.pathname + '.html' : u.pathname);
    return fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ contentType: { '.css': 'text/css', '.html': 'text/html', '.js': 'application/javascript' }[path.extname(f)] || 'application/octet-stream', body: fs.readFileSync(f) }) : r.fulfill({ contentType: 'text/html', body: 'page ' + u.pathname });
  });
  await page.goto('https://site.test' + p); await page.waitForTimeout(500); return page;
}
test('the Discipline Path never mentions Basic Beast', () => assert.doesNotMatch(fs.readFileSync(path.join(ROOT, 'program.html'), 'utf8'), /Basic Beast|path_basic/));

test('the dashboard shows two separate tiles until it is started, and nothing to anyone else', SKIP, async () => {
  let p = await open('/dashboard', { bought: true, state: 'ready' }); const tile = p.locator('#pathBasicTile');
  assert.ok(await tile.isVisible()); assert.ok(await p.locator('#disciplineTile').isVisible()); assert.equal(await p.getAttribute('#disciplineTile', 'href'), '/program'); assert.equal(await tile.getAttribute('href'), '/basic-start');
  if (process.env.SHOTS) await p.screenshot({ path: process.env.SHOTS + '/bs1.png' });
  p = await open('/dashboard', { bought: true, state: 'open', plan: 'basic' }); assert.equal(await p.locator('#pathBasicTile').isVisible(), false); assert.match(await p.innerText('#myCoachTile'), /basic beast/i);
  for (const o of [{ state: 'none' }, { fail: 1 }]) { p = await open('/dashboard', o); assert.equal(await p.locator('#pathBasicTile').isVisible(), false); }
  p = await open('/dashboard', { bought: true, state: 'other_plan', plan: 'core' }); assert.match(await p.innerText('#pathBasicTile'), /when your current plan finishes/);
});

test('starting it: needs the tick, says what went wrong, then opens Basic Beast', SKIP, async () => {
  let p = await open('/basic-start', { state: 'ready', claim: { ok: false, error: 'Please try later.' } }, 320); assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  if (process.env.SHOTS) await p.screenshot({ path: process.env.SHOTS + '/bs2.png', fullPage: true });
  await p.click('#start'); assert.match(await p.innerText('#msg'), /Tick the box/); assert.ok(!(await p.evaluate(() => window.__calls)).includes('claim_path_basic'));
  await p.check('#agree'); await p.click('#start'); await p.waitForFunction(() => /try later/.test(document.getElementById('msg').textContent)); assert.equal(await p.isDisabled('#start'), false);
  p = await open('/basic-start', { state: 'ready', claim: { ok: true } }); await p.check('#agree'); await p.click('#start'); await p.waitForURL('**/my-coach'); assert.deepEqual(p.errors, []);
});

test('everyone else who opens the page is told where they stand', SKIP, async () => {
  let p = await open('/basic-start', { out: 1 }); assert.match(p.url(), /\/dashboard$/); p = await open('/basic-start', { state: 'open' }); assert.match(p.url(), /\/my-coach$/);
  for (const [o, re] of [[{ state: 'finished' }, /are finished/i], [{ state: 'other_plan' }, /waiting for you/], [{ state: 'none' }, /different email/], [{ fail: 1 }, /try again/i]]) { p = await open('/basic-start', o); assert.match(await p.innerText('main'), re); assert.deepEqual(p.errors, []); }
});
