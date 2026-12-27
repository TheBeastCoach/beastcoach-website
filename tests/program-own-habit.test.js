// Inside The Discipline Path, step one: people can write their own habit, not only pick from the list.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
let pw = null; try { pw = require('playwright-core'); } catch (e) {}
const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome';
const SKIP = { skip: !(pw && fs.existsSync(CHROME)) && 'no browser' };
const FAKE = `window.__saved=[];const ch=t=>{const p=new Proxy(function(){},{get:(_,k)=>k==='then'?((a,b)=>Promise.resolve({data:t==='purchases'?[{id:1}]:null,error:null}).then(a,b)):k==='upsert'?(v=>{window.__saved.push(JSON.parse(JSON.stringify(v)));return ch(t)}):()=>p});return p};
const u={id:'u',email:'a@b.co'};window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:{access_token:'t',user:u}}}),getUser:async()=>({data:{user:u}}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}})},from:t=>ch(t),rpc:async()=>({data:null})})}`;
const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.jpg': 'image/jpeg' };

test('write your own habit: it joins the list, saves, survives a reload and shows on the printout', SKIP, async () => {
  const browser = await pw.chromium.launch({ executablePath: CHROME, headless: true });
  try {
    const page = await (await browser.newContext({ viewport: { width: 390, height: 760 }, isMobile: true, hasTouch: true })).newPage();
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', r => {
      const u = new URL(r.request().url());
      if (/supabase-js/.test(u.href)) return r.fulfill({ contentType: 'application/javascript', body: FAKE });
      if (u.hostname !== 'site.test') return r.abort();
      const f = path.join(ROOT, u.pathname === '/program' ? 'program.html' : u.pathname);
      return fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ contentType: TYPES[path.extname(f)] || 'application/octet-stream', body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: '' });
    });
    await page.goto('https://site.test/program'); await page.waitForTimeout(600);
    await page.evaluate(() => window.__dp.setState({ prof: { ...window.__dp.state.prof, name: 'Sam', age: '40', height: '170', weight: '80', sex: 'female', gender: 'female' }, termsOk: true, view: 'step1' }));
    await page.waitForTimeout(200);
    const box = page.locator('#own-habit'), add = page.locator('label:has(#own-habit) button'), names = () => page.locator('.ch-habit .ch-name').allTextContents();
    if (process.env.SHOTS) { await box.scrollIntoViewIfNeeded(); await page.screenshot({ path: path.join(process.env.SHOTS, 'own-1.png') }); }
    await add.click(); assert.deepEqual(await names(), [], 'empty adds nothing');
    await box.pressSequentially('Ring my mum <b>x</b>'); await add.click(); await page.waitForTimeout(150);
    assert.deepEqual(await names(), ['Ring my mum <b>x</b>'], 'plain text, never run as code');
    await page.locator('.ch-habit').first().click();
    if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, 'own-2.png') });
    // Anything ticked from the list comes along with it.
    await page.locator('.ch-addnew').click();
    await page.locator('details.scn summary').nth(1).click(); await page.locator('details.scn[open] .ch-pickrow').first().click();
    await box.pressSequentially('Water the plants'); await add.click(); await page.waitForTimeout(150);
    const all = await names();
    assert.equal(all.length, 3); assert.ok(all.includes('Water the plants')); assert.ok(all.includes('Make your bed immediately after getting up'));
    await page.locator('.ch-addnew').click(); await box.pressSequentially('Water the plants'); await add.click(); await page.waitForTimeout(150);
    assert.equal(await page.evaluate(() => window.__dp.state.myHabits.length), 3, 'no doubles');
    assert.match(await page.evaluate(() => JSON.stringify(window.__dp.__sh.ch.sections.map(x => x.h))), /My own habits/);
    await page.waitForTimeout(1700);
    assert.ok((await page.evaluate(() => window.__saved.slice(-1)[0].data.myHabits)).includes('Water the plants'), 'saved to the account');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.reload(); await page.waitForTimeout(600);
    assert.equal(await page.evaluate(() => window.__dp.state.myHabits.length), 3);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
