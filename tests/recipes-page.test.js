// The recipe pages: the big three never shuffle, one free recipe, filters, and the sign-up that unlocks a recipe on the spot.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const http = require('http');
const ROOT = path.resolve(__dirname, '..');
let pw = null; try { pw = require('playwright-core'); } catch (e) {}
const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome';
const SKIP = { skip: !(pw && fs.existsSync(CHROME)) && 'no browser' };
const FULL = JSON.parse(fs.readFileSync(path.join(ROOT, 'private/recipes-full.json'), 'utf8'));
const PAGE = JSON.parse(fs.readFileSync(path.join(ROOT, 'private/recipes-page.json'), 'utf8'));
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const LOCKED = 'magnesium-hot-chocolate-powder';
const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.webp': 'image/webp', '.jpg': 'image/jpeg' };
const FAKE = `window.__up=[];(function(){const any=()=>new Proxy(function(){},{get:(t,k)=>k==='then'?r=>r({data:[],error:null}):()=>any()});
const s={access_token:'good',user:{id:'u1',email:'sam@example.com',user_metadata:{full_name:'Sam'}}};
window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:window.__stub.in?s:null}}),onAuthStateChange:()=>({}),signOut:async()=>({}),
signUp:async a=>{window.__up.push(a);return window.__stub.signUp||{data:{session:s,user:s.user},error:null}},
signInWithPassword:async a=>window.__stub.bad?{data:{},error:{message:'Invalid login credentials'}}:{data:{session:s,user:s.user},error:null}},rpc:async()=>({data:null,error:null}),from:()=>any()})}})();`;
let server, base, browser;
test.before(async () => {
  if (SKIP.skip) return;
  server = http.createServer((q, s) => {
    const u = new URL(q.url, 'http://x');
    if (u.pathname === '/api/recipes') {
      s.setHeader('content-type', 'application/json');
      if (q.headers.authorization !== 'Bearer good') { s.statusCode = 401; return s.end('{}'); }
      return s.end(JSON.stringify({ recipe: FULL.find(r => r.id === u.searchParams.get('id')) }));
    }
    let f = path.join(ROOT, u.pathname);
    if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) f += '.html';
    if (!fs.existsSync(f)) { s.statusCode = 404; return s.end(); }
    s.setHeader('content-type', TYPES[path.extname(f)] || 'application/octet-stream');
    fs.createReadStream(f).pipe(s);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = 'http://127.0.0.1:' + server.address().port;
  browser = await pw.chromium.launch({ executablePath: CHROME, headless: true });
});
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });
async function open(url, stub, vp, store) {
  const ctx = await browser.newContext({ viewport: vp || { width: 390, height: 760 }, isMobile: !vp || vp.width < 700, hasTouch: true });
  const page = await ctx.newPage(); page.errors = [];
  page.on('pageerror', e => page.errors.push(e.message));
  await page.route(u => /^http/.test(u.href) && !u.href.startsWith(base), r => /supabase-js/.test(r.request().url()) ? r.fulfill({ contentType: 'application/javascript', body: FAKE }) : r.abort());
  await page.addInitScript(([s, l]) => { window.__stub = s; if (l && !sessionStorage.seeded) { sessionStorage.seeded = 1; for (const k in l) localStorage.setItem(k, l[k]); } }, [stub || {}, store || null]);
  await page.goto(base + url); await page.waitForTimeout(250);
  return page;
}
const close = async page => { assert.deepEqual(page.errors, []); await page.context().close(); };
const wide = page => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

test('the big three are in Stefan\'s order: free smoothie, hot chocolate, pumpkin latte', () => {
  const ids = [...read('recipes.html').matchAll(/class="hcard[^"]*" href="\/recipes\/([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(ids, ['cacao-chia-pumpkin-smoothie', 'magnesium-hot-chocolate-powder', 'spiced-pumpkin-latte-creami']);
  assert.equal(PAGE.free, 'cacao-chia-pumpkin-smoothie');
});

test('every recipe is still on the list, and every one but the free one is locked with the reason above the sign-up', () => {
  const list = read('recipes.html').split('id="recipe-grid"')[1];
  for (const r of FULL) {
    assert.ok(list.includes('href="/recipes/' + r.id + '"'), r.id);
    const p = read('recipes/' + r.id + '.html');
    assert.equal(p.includes('id="recipe-lock"'), r.id !== PAGE.free, r.id);
    assert.ok(p.indexOf('my pride and joy') > 0 && p.indexOf('my pride and joy') < p.indexOf('id="join-up"'), r.id + ' reason first');
    assert.doesNotMatch(p.replace(/<script[\s\S]*?<\/script>/g, ''), /[–—]/, r.id + ' no long dashes');
  }
  assert.ok(read('recipes/' + PAGE.free + '.html').includes('class="rsteps"'), 'the free one has its method');
});

test('the numbers back up the filters', () => {
  const f = id => FULL.find(r => r.id === id);
  for (const id of PAGE.tags.protein.ids) assert.ok(f(id).protein >= 20, id + ' protein');
  for (const id of PAGE.tags.fibre.ids) assert.ok(f(id).fibre >= 7, id + ' fibre');
  for (const id of PAGE.tags.light.ids) assert.ok(f(id).kcal < 160, id + ' calories');
  for (const id of PAGE.tags.magnesium.ids) assert.match(f(id).ingredients.join(' '), /pumpkin seed|cacao|chia/i, id);
  for (const id of PAGE.tags.omega.ids) assert.match(f(id).ingredients.join(' '), /chia|flax/i, id);
});

test('the hot chocolate opens in the middle and the arrows and dots move it', SKIP, async () => {
  const page = await open('/recipes');
  const on = () => page.locator('.hcard.on .hcard-n').textContent();
  assert.equal(await on(), 'Magnesium Hot Chocolate Powder');
  await page.click('.harr[data-step="-1"]'); await page.waitForTimeout(700);
  assert.equal(await on(), 'Magnesium Smoothie');
  assert.equal(await page.locator('.harr[data-step="-1"]').isVisible(), false);
  await page.click('.hdots button:nth-child(3)'); await page.waitForTimeout(900);
  assert.equal(await on(), 'Spiced Pumpkin Latte Creami');
  await close(page);
});

test('filters, search and a link straight to a filter', SKIP, async () => {
  const page = await open('/recipes?for=calm');
  assert.equal(await page.textContent('#recipe-all-title'), 'Anti-inflammatory foods');
  assert.equal(await page.locator('#recipe-grid .rc:visible').count(), PAGE.tags.calm.ids.length);
  await page.click('.chip[data-chip=""]');
  assert.equal(await page.locator('#recipe-grid .rc:visible').count(), FULL.length);
  await page.click('.rbar-s'); await page.fill('#recipe-search', 'matcha');
  assert.equal(await page.locator('#recipe-grid .rc:visible').count(), 2);
  await page.fill('#recipe-search', 'zzz');
  assert.ok(await page.locator('#recipe-empty').isVisible());
  await close(page);
});

for (const w of [320, 390, 1280]) test('nothing slides sideways at ' + w, SKIP, async () => {
  for (const u of ['/recipes', '/recipes/' + LOCKED, '/recipes/' + PAGE.free, '/recipes/chia-pita-pocket']) {
    const page = await open(u, {}, { width: w, height: 760 });
    assert.ok(await wide(page) <= 0, u + ' at ' + w);
    if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, 'rp-' + w + u.replace(/\//g, '-') + '.png') });
    await close(page);
  }
});

const signUp = async page => { await page.fill('#join-name', 'Sam'); await page.fill('#join-email', 'sam@example.com'); await page.fill('#join-password', 'secret1'); await page.click('#join-up button'); await page.waitForTimeout(1100); };

test('signing up on a locked recipe unlocks it right there', SKIP, async () => {
  const page = await open('/recipes/' + LOCKED);
  assert.doesNotMatch(await page.content(), /40 grams cacao/);
  await signUp(page);
  assert.deepEqual(await page.evaluate(() => [window.__up[0].email, window.__up[0].options.data.full_name]), ['sam@example.com', 'Sam']);
  assert.match(await page.textContent('#recipe-full'), /40 grams cacao/);
  assert.equal(await page.locator('#join').isVisible(), false);
  assert.equal(await page.locator('.rstick').isVisible(), false);
  await close(page);
});

test('an email that already has an account goes to log in, and a wrong password says so', SKIP, async () => {
  const page = await open('/recipes/' + LOCKED, { signUp: { data: { user: { identities: [] }, session: null }, error: null }, bad: true });
  await signUp(page);
  assert.equal(await page.inputValue('#login-email'), 'sam@example.com');
  assert.match(await page.textContent('#join-msg'), /already have an account/);
  await page.fill('#login-password', 'nope'); await page.click('#join-in button'); await page.waitForTimeout(200);
  assert.match(await page.textContent('#join-msg'), /don't match/);
  assert.equal(await page.locator('#recipe-full').isVisible(), false);
  await close(page);
});

test('if an email has to be confirmed first, the recipe opens when they come back', SKIP, async () => {
  const page = await open('/recipes/' + LOCKED, { signUp: { data: { user: { identities: [{}] }, session: null }, error: null } });
  await signUp(page);
  assert.match(await page.textContent('#join-msg'), /sent you an email/);
  const saved = await page.evaluate(() => localStorage.getItem('bc_open_recipe'));
  await close(page);
  const back = await open('/dashboard', { in: true }, null, { bc_open_recipe: saved });
  await back.waitForTimeout(400);
  assert.equal(await back.textContent('#recipe-title'), 'Magnesium Hot Chocolate Powder');
  assert.match(await back.textContent('#recipe-body'), /40 grams cacao/);
  await close(back);
});

test('the dashboard: filters, shopping list, the full recipe and a link straight to one', SKIP, async () => {
  const page = await open('/dashboard#recipe=' + LOCKED, { in: true });
  await page.waitForTimeout(300);
  assert.match(await page.textContent('#recipe-body'), /40 grams cacao/);
  assert.equal(await page.locator('#print-recipe-btn').isDisabled(), false);
  await page.click('#add-to-list-btn');
  assert.match(await page.textContent('#add-to-list-btn'), /Added/);
  await page.click('#recipe-back');
  assert.ok(await wide(page) <= 0);
  assert.equal(await page.locator('#recipe-chips .rc').count(), FULL.length);
  await page.click('[data-chip="protein"]');
  assert.equal(await page.locator('#recipe-chips .rc').count(), PAGE.tags.protein.ids.length);
  await page.click('#recipe-find'); await page.fill('#filter-kcal-max', '200');
  const n = await page.locator('#recipe-chips .rc').count(); assert.ok(n > 0 && n < PAGE.tags.protein.ids.length);
  await page.click('#recipe-filters-clear');
  assert.equal(await page.locator('#recipe-chips .rc').count(), FULL.length);
  await page.click('#shopping-bar-go'); await page.waitForTimeout(300);
  assert.match(await page.textContent('#shopping-list-body'), /40 grams cacao/);
  await page.evaluate(() => { showView('recipe-book'); return renderRecipeBook(); });
  assert.equal(await page.locator('#recipe-book-body .book-recipe').count(), FULL.length);
  await close(page);
});

test('every recipe has a short, true little tag, and nothing says "free recipe"', () => {
  const f = id => FULL.find(r => r.id === id), L = PAGE.labels;
  for (const r of FULL) { assert.ok(L[r.id] && L[r.id].length <= 24, r.id); assert.doesNotMatch(read('recipes/' + r.id + '.html'), /free recipe/i); }
  assert.doesNotMatch(read('recipes.html'), /free recipe/i);
  for (const id in L) {
    let m;
    if ((m = /^(\d+)g (?:of )?protein/.exec(L[id]))) assert.equal(Math.round(f(id).protein), +m[1], id);
    if ((m = /^(\d+)g of fibre/.exec(L[id]))) assert.equal(f(id).fibre, +m[1], id);
    if ((m = /^Only (\d) ingredients/.exec(L[id]))) assert.equal(f(id).ingredients.length, +m[1], id);
    if ((m = /^Only (\d+) calories/.exec(L[id]))) assert.equal(f(id).kcal, +m[1], id);
    // "470mg+ a tub": the whole tub in the recipe's own notes has to be at least that.
    if ((m = /^(\d+)mg\+ magnesium a tub/.exec(L[id]))) assert.ok(+/whole tub.*?(\d+)mg magnesium/.exec(f(id).notes.join(' '))[1] >= +m[1], id);
    if ((m = /^(\d+)mg magnesium/.exec(L[id]))) assert.match(JSON.stringify(f(id)), new RegExp(m[1] + 'mg'), id);
  }
});

test('chipping in: hidden until a recipe is open, comes back to that recipe, and thanks them once', SKIP, async () => {
  let page = await open('/recipes/' + LOCKED);
  assert.equal(await page.locator('.rshout').isVisible(), false);
  await close(page);
  page = await open('/recipes/' + LOCKED, { in: true });
  let body = null;
  await page.route('**/api/create-support-checkout', r => { body = r.request().postDataJSON(); return r.fulfill({ status: 500, contentType: 'application/json', body: '{}' }); });
  await page.click('[data-shout]'); await page.waitForTimeout(200);
  assert.deepEqual(body, { email: 'sam@example.com', from: 'recipe', recipe: LOCKED });
  assert.match(await page.textContent('.rshout-s'), /not been charged/);
  await close(page);
  page = await open('/recipes/' + LOCKED + '?donation=thanks', { in: true });
  assert.match(await page.textContent('.rshout'), /Thank you/);
  assert.equal(await page.evaluate(() => location.search), '');
  await close(page);
});

test('the checkout returns to the recipe, and never to an address someone made up', async () => {
  const handler = require('../api/create-support-checkout.js'), old = global.fetch, key = process.env.STRIPE_SECRET_KEY;
  process.env.STRIPE_SECRET_KEY = 'x'; let sent;
  global.fetch = async (u, o) => { sent = new URLSearchParams(o.body); return { ok: true, json: async () => ({ url: 'https://checkout' }) }; };
  const call = async body => { await handler({ method: 'POST', headers: { origin: 'https://www.beastcoach.fit' }, body }, { status() { return this; }, json() { return this; } }); return [sent.get('success_url'), sent.get('cancel_url'), sent.get('line_items[0][price_data][unit_amount]')]; };
  try {
    assert.deepEqual(await call({ from: 'recipe', recipe: LOCKED }), ['https://www.beastcoach.fit/recipes/' + LOCKED + '?donation=thanks', 'https://www.beastcoach.fit/recipes/' + LOCKED, '500']);
    assert.match((await call({ from: 'recipe', recipe: '../../evil.com' }))[0], /\/beast-challenge\?support=thanks$/);
    assert.match((await call({ from: 'dashboard' }))[0], /\/dashboard\?donation=thanks$/);
  } finally { global.fetch = old; if (key === undefined) delete process.env.STRIPE_SECRET_KEY; else process.env.STRIPE_SECRET_KEY = key; }
});
