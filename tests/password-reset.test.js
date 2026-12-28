// Setting a new password: a mismatch can be fixed without refreshing, old messages never linger, and it lands on the dashboard.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
let pw = null; try { pw = require('playwright-core'); } catch (e) {}
const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome';
const SKIP = { skip: !(pw && fs.existsSync(CHROME)) && 'no browser' };
const BASE = 'https://site.test';
const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css' };
// Like the real library: the email link signs the person in first (SIGNED_IN), then says it is a password reset.
const FAKE = `window.__saves=[];(function(){const any=()=>new Proxy(function(){},{get:(t,k)=>k==='then'?r=>r({data:[],error:null}):()=>any()});
const s={access_token:'good',user:{id:'u1',email:'sam@example.com',user_metadata:{full_name:'Sam'}}},m=window.__mode;
window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:m.recovery?s:null}}),signOut:async()=>({}),
onAuthStateChange:cb=>{if(m.recovery)setTimeout(()=>{cb('SIGNED_IN',s);cb('PASSWORD_RECOVERY',s)},20);return {}},
updateUser:async a=>{window.__saves.push(a.password);await new Promise(r=>setTimeout(r,m.wait||0));if(m.offline&&window.__saves.length===1)throw new Error('Load failed');if(m.same&&window.__saves.length===1)return {data:{user:null},error:{message:'New password should be different from the old password.'}};return {data:{user:s.user},error:null}},
signInWithPassword:async a=>a.password==='right1'?{data:{session:s,user:s.user},error:null}:{data:{},error:{message:'Invalid login credentials'}}},rpc:async()=>({data:null,error:null}),from:()=>any()})}})();`;
let browser;
test.before(async () => { if (!SKIP.skip) browser = await pw.chromium.launch({ executablePath: CHROME, headless: true }); });
test.after(async () => { if (browser) await browser.close(); });
async function open(url, mode) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 760 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage(); page.errors = [];
  page.on('pageerror', e => page.errors.push(e.message));
  await page.route('**/*', r => {
    const u = new URL(r.request().url());
    if (/supabase-js/.test(u.href)) return r.fulfill({ contentType: 'application/javascript', body: FAKE });
    if (u.origin !== BASE) return r.abort();
    let f = path.join(ROOT, u.pathname); if (!path.extname(f)) f += '.html';
    return fs.existsSync(f) ? r.fulfill({ contentType: TYPES[path.extname(f)] || 'application/octet-stream', body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: '' });
  });
  await page.addInitScript(m => { window.__mode = m; }, mode || {});
  await page.goto(BASE + url); await page.waitForTimeout(300);
  return page;
}
const msg = page => page.locator('#reset-status').innerText();
const fill = async (page, a, b) => { await page.fill('#reset-password', a); await page.fill('#reset-password-confirm', b); };
const send = page => page.click('#reset-form button[type=submit]');
const onDash = page => page.locator('#view-dashboard').isVisible();
const done = async page => { assert.deepEqual(page.errors, []); await page.context().close(); };

test('get it wrong several times, fix it, and it saves without a refresh', SKIP, async () => {
  const page = await open('/dashboard', { recovery: 1 });
  for (const wrong of ['beastmod', 'beastmode2', 'Beastmode1']) {
    await fill(page, 'beastmode1', wrong); await send(page);
    assert.match(await msg(page), /aren't the same/);
  }
  assert.deepEqual(await page.evaluate(() => window.__saves), [], 'nothing is sent while they differ');
  await page.fill('#reset-password-confirm', 'beastmode1');
  assert.equal((await msg(page)).trim(), '', 'the old error goes as soon as they type');
  assert.equal(await page.locator('#reset-match').innerText(), 'They match');
  await send(page); await page.waitForTimeout(1300);
  assert.deepEqual(await page.evaluate(() => window.__saves), ['beastmode1']);
  assert.ok(await onDash(page), 'it goes to the dashboard, not back to the same screen');
  await done(page);
});

test('while it is saving, the old error is not on screen', SKIP, async () => {
  const page = await open('/dashboard', { recovery: 1, wait: 800 });
  await fill(page, 'beastmode1', 'beastmode2'); await send(page);
  // iPhone autofill can change a box without telling the page, so set it silently.
  await page.evaluate(() => { document.getElementById('reset-password-confirm').value = 'beastmode1'; });
  await send(page); await page.waitForTimeout(150);
  assert.equal((await msg(page)).trim(), '');
  await page.waitForTimeout(1900); assert.ok(await onDash(page));
  await done(page);
});

test('no connection, or the old password again: it says so, and the next try works', SKIP, async () => {
  for (const [mode, re] of [[{ recovery: 1, offline: 1 }, /Check your connection/], [{ recovery: 1, same: 1 }, /your old password/]]) {
    const page = await open('/dashboard', mode);
    await fill(page, 'beastmode1', 'beastmode1'); await send(page); await page.waitForTimeout(150);
    assert.match(await msg(page), re);
    await fill(page, 'beastmode9', 'beastmode9'); await send(page); await page.waitForTimeout(1300);
    assert.ok(await onDash(page));
    await done(page);
  }
});

test('they can see what they typed', SKIP, async () => {
  const page = await open('/dashboard', { recovery: 1 });
  await page.check('#reset-show');
  assert.equal(await page.getAttribute('#reset-password', 'type'), 'text');
  assert.equal(await page.getAttribute('#reset-password-confirm', 'type'), 'text');
  await done(page);
});

test('a signed-out buyer who opens the program logs in and lands back in the program', SKIP, async () => {
  assert.match(fs.readFileSync(path.join(ROOT, 'program.html'), 'utf8'), /location.replace\('\/dashboard\?next=program'\)/);
  const page = await open('/dashboard?next=program');
  assert.ok(await page.locator('#signin-form').isVisible(), 'the log in form is already open');
  await page.fill('#signin-email', 'sam@example.com');
  await page.fill('#signin-password', 'wrong1'); await page.click('#signin-form button[type=submit]');
  assert.match(await page.locator('#auth-status').innerText(), /Invalid login/);
  await page.fill('#signin-password', 'right1');
  assert.equal((await page.locator('#auth-status').innerText()).trim(), '');
  const went = page.waitForRequest(r => new URL(r.url()).pathname === '/program', { timeout: 5000 });
  await page.click('#signin-form button[type=submit]'); await went;
  await page.context().close();
});
