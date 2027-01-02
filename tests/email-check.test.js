// The email check on every sign-up form: what is stopped, what is only questioned, and that a real person never gets stuck.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path'), http = require('http');
const { domainGetsEmail } = require('../api/_email-domain.js'), recipes = require('../api/recipes.js');
let pw = null; try { pw = require('playwright-core'); } catch (e) {}
const ROOT = path.join(__dirname, '..'), CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome', SKIP = pw && fs.existsSync(CHROME) ? {} : { skip: 'no browser' };
const err = code => Promise.reject(Object.assign(new Error(code), { code }));

test('server: only a clear no is a no', async () => {
  const R = (mx, a, aaaa) => ({ resolveMx: () => mx(), resolve4: () => (a || (() => err('ENODATA')))(), resolve6: () => (aaaa || (() => err('ENODATA')))() });
  assert.equal(await domainGetsEmail('x.com', R(async () => [{ exchange: 'mx.x.com' }])), 'yes');
  assert.equal(await domainGetsEmail('x.com', R(async () => [{ exchange: '' }])), 'no');
  assert.equal(await domainGetsEmail('x.comm', R(() => err('ENOTFOUND'), () => err('ENOTFOUND'), () => err('ENOTFOUND'))), 'no');
  assert.equal(await domainGetsEmail('x.com', R(() => err('ENODATA'), async () => ['1.1.1.1'])), 'yes');
  assert.equal(await domainGetsEmail('x.com', R(() => err('ENODATA'), () => err('ETIMEOUT'))), 'unknown');
  for (const c of ['ETIMEOUT', 'ESERVFAIL', 'ECONNREFUSED']) assert.equal(await domainGetsEmail('x.com', R(() => err(c))), 'unknown');
  const call = async q => { let out; await recipes({ method: 'GET', headers: {}, query: q }, { setHeader() {}, status: s => ({ json: b => { out = [s, b]; } }) }); return out; };
  assert.deepEqual(await call({ check: 'email', domain: 'gshsj' }), [200, { email: 'no' }]); assert.deepEqual(await call({ check: 'email' }), [200, { email: 'no' }]);
  assert.equal((await call({ id: 'cheeseburgers' }))[0], 401, 'recipes are still locked');
  assert.match(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'), /"\/api\/check-email",\s+"destination": "\/api\/recipes\?check=email"/);
});

const FAKE = `window.__up=[];window.supabase={createClient:()=>{const ok=d=>Promise.resolve({data:d,error:null});const from=()=>{const a={};for(const k of ['select','eq','order','limit','in','gte','is','insert','upsert','update','delete','or','not','ilike'])a[k]=()=>a;a.maybeSingle=a.single=()=>ok(null);a.then=(y,n)=>ok([]).then(y,n);return a};
  const join=x=>{window.__up.push(x.email);return Promise.resolve({data:{},error:{message:'stop here'}})};
  return {from,rpc:n=>ok(n==='free_places'?{open:false,limit:100,left:0}:null),auth:{signUp:join,signInWithOtp:join,getSession:()=>ok({session:null}),getUser:()=>ok({user:null}),onAuthStateChange(cb){setTimeout(()=>cb('INITIAL_SESSION',null),0);return{data:{subscription:{unsubscribe(){}}}}}}}}};`;
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.png': 'image/png', '.json': 'application/json' };
// Every place that asks for an email: how to get to the box, what else to fill in, and the button.
const FORMS = [
  ['recipes', '/recipes/cheeseburgers', '#join-email', '#join-up button[type=submit]', { '#join-name': 'Sam', '#join-password': 'secret1' }],
  ['recipe-hub', '/recipes', '#join-email', '#join-up button[type=submit]', { '#join-name': 'Sam', '#join-password': 'secret1' }],
  ['dashboard', '/dashboard#signup', '#signup-email', '#signup-form button[type=submit]', { '#signup-name': 'Sam', '#signup-password': 'secret1' }],
  ['beast-challenge', '/beast-challenge', '#ob-email', '#ob-next', { '#ob-fullname': 'Sam', '#ob-pass': 'secret1' }, p => p.locator('[data-start]').first().click()],
  ['challenge', '/challenge', '#signup-email', '#signup-form button.btn-primary', {}],
  ['beta', '/', '#signup-email', '.signup-submit', {}],
  ['waiting-list', '/free', '#wl', '#wait button.btn', {}],
  ['buy-basic', '/basic-beast', '#bEmail', '#bGo', { '#bName': 'Sam Lee' }, async p => { await p.check('#bTerms'); await p.check('#bHealth'); }],
  ['buy-coaching', '/work-with-me', '#buyEmail', '#buyGo', { '#buyName': 'Sam Lee' }, async p => { await p.click('button[data-buy="core"]'); await p.check('#buyTerms'); await p.check('#buyHealth'); }]
];
test('every form', SKIP, async t => {
  const server = http.createServer((q, r) => { let u = decodeURIComponent(q.url.split('?')[0]), f = path.join(ROOT, u === '/' ? 'index.html' : u); if (!path.extname(f)) f += '.html'; if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || '' }); r.end(fs.readFileSync(f)); });
  await new Promise(r => server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + server.address().port;
  const browser = await pw.chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] });
  async function open([, url, box, , fill, before], answer, w = 390) {
    const ctx = await browser.newContext({ viewport: { width: w, height: 844 }, reducedMotion: 'reduce' }), p = await ctx.newPage(); p.errors = []; p.sent = []; p.asked = [];
    p.on('pageerror', e => p.errors.push(e.message)); p.on('dialog', d => d.accept());
    await p.route(u => !u.href.startsWith(base), r => { const q = r.request();
      if (/supabase-js/.test(q.url())) return r.fulfill({ contentType: 'text/javascript', body: FAKE });
      if (/early_access/.test(q.url()) && q.method() === 'POST') { p.sent.push(q.postDataJSON().email); return r.fulfill({ status: 201, body: '', headers: { 'access-control-allow-origin': '*' } }); }
      if (/free_places/.test(q.url())) return r.fulfill({ json: { open: false, limit: 100, taken: 0, left: 0 }, headers: { 'access-control-allow-origin': '*' } });
      return r.abort(); });
    await p.route('**/api/check-email*', r => { p.asked.push(new URL(r.request().url()).searchParams.get('domain')); return answer === 'down' ? r.abort() : answer === 'slow' ? 0 : r.fulfill({ json: { email: answer } }); });
    for (const a of ['coaching-checkout', 'instagram*']) await p.route('**/api/' + a, r => { p.sent.push(r.request().postDataJSON().email); return r.fulfill({ status: 500, json: { message: 'stop here' } }); });
    await p.goto(base + url); await p.waitForTimeout(450); if (before) await before(p);
    await p.waitForSelector(box); for (const k in fill) await p.fill(k, fill[k]);
    p.out = async () => p.sent.concat(await p.evaluate(() => window.__up || [])); p.end = async () => { assert.deepEqual(p.errors, [], url); await ctx.close(); };
    return p;
  }
  const settle = p => p.waitForTimeout(900);
  for (const f of FORMS) await t.test(f[0], async () => {
    const [name, , box, btn] = f, warn = box + '-check';
    let p = await open(f, 'no');
    const hint = await p.locator('.email-hint').first().textContent().catch(() => ''); if (!['beta', 'waiting-list'].includes(name)) assert.match(hint, /^Please make sure your email is correct\. It's how you log/);
    for (const bad of ['', 'me@gshsj', 'sam@gmail.comm', 'x@nowhere-at-all.zz']) { await p.fill(box, bad); await p.click(btn); await settle(p); assert.deepEqual(await p.out(), [], name + ' let in ' + bad); assert.equal(await p.locator(btn).isEnabled(), true); }
    await p.fill(box, 'sam@gmail.comm'); await p.click(btn); await settle(p);
    assert.match(await p.textContent(warn), /won't work\. Did you mean\s*sam@gmail\.com\?/); assert.equal(await p.locator(warn + ' button').count(), 1, 'no way to carry on with it');
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name + ' slides sideways');
    if (process.env.SHOTS) { await p.locator(warn).scrollIntoViewIfNeeded(); await p.screenshot({ path: path.join(process.env.SHOTS, 'ec-' + name + '.png') }); }
    await p.click(warn + ' .yes'); await settle(p); assert.deepEqual(await p.out(), ['sam@gmail.com'], name + ' after the fix'); assert.deepEqual(p.asked, p.asked.filter(d => !/@|gmail/.test(d)), 'never sends the address, and big names are not asked about'); await p.end();
    p = await open(f, 'yes'); await p.fill(box, 'sam@gmial.com'); await p.click(btn); await settle(p); assert.deepEqual(await p.out(), []); assert.equal(await p.locator(warn + ' button').count(), 2);
    await p.click(warn + ' button:not(.yes)'); await settle(p); assert.deepEqual(await p.out(), ['sam@gmial.com'], name + ': mine is right'); await p.end();
    p = await open(f, 'down'); await p.fill(box, 'sam@smalltown.org'); await p.click(btn); await settle(p); assert.deepEqual(await p.out(), ['sam@smalltown.org'], name + ' when the check is down'); await p.end();
  });
  await t.test('slow check: in after three seconds; and it says it is checking', async () => {
    const p = await open(FORMS[0], 'slow'); await p.fill('#join-email', 'sam@smalltown.org'); await p.click(FORMS[0][3]); await p.waitForTimeout(150);
    assert.equal(await p.textContent(FORMS[0][3]), 'Checking your email...'); if (process.env.SHOTS) { await p.locator('#join').scrollIntoViewIfNeeded(); await p.screenshot({ path: path.join(process.env.SHOTS, 'ec-checking.png') }); }
    await p.waitForTimeout(3300); assert.deepEqual(await p.out(), ['sam@smalltown.org']); await p.end();
  });
  await t.test('the address itself', async () => {
    const p = await open(FORMS[0], 'yes'), look = e => p.evaluate(x => EmailCheck.look(x), e);
    for (const e of ['a@hotmail.co.uk', 'a@yahoo.se', 'a@ymail.com', 'a@live.com.au', 'a@outlook.com.au', 'a.b+c@gmail.com', 'A@GMAIL.COM', 'a@me.com', 'a@school.edu', 'a@mail.ru', "o'neil@iinet.net.au"]) { const r = await look(e); assert.ok(r.shape && !r.fix && !r.bad, e); }
    for (const [e, want] of [['a@yhaoo.com', 'a@yahoo.com'], ['a@gmail', 'a@gmail.com'], ['a@gmail,com', 'a@gmail.com'], ['a@hotmial.co.uk', 'a@hotmail.co.uk'], ['a@outlook.con', 'a@outlook.com'], ['a@smalltown.con', 'a@smalltown.com']]) assert.equal((await look(e)).fix, want);
    for (const e of ['', 'sam', '@gmail.com', 'a b@gmail.com', 'a@yopmail.com']) assert.ok((await look(e)).bad, e);
    await p.end();
  });
  await browser.close(); server.close();
});
