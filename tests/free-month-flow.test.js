// The whole free month, end to end, at phone size: the real pages, the real /api/coach-ai and /api/instagram code and
// the real SQL (PGlite). Only Claude's answers are made up. Set SHOTS=/some/folder to keep screenshots.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { PGlite } = require('@electric-sql/pglite');
const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
let pw = null; try { pw = require(process.env.PLAYWRIGHT_CORE_PATH || 'playwright-core'); } catch (e) {}
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const SKIP = pw ? {} : { skip: 'playwright-core not found' };
const SUPA = 'https://jgbcgbdbmqtsozwlllfj.supabase.co';
const uid = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const COACH = uid(999);
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
const token = (id, aal) => `${b64({ alg: 'x' })}.${b64({ sub: id, aal: aal || 'aal1' })}.s`;
let db, browser, server, base, queue = Promise.resolve();
const ai = { calls: 0, mode: 'good' };

/* a small PostgREST over PGlite: one statement at a time, as the role in the token */
function lock(job) { const p = queue.then(job, job); queue = p.catch(() => {}); return p; }
const ID = /^[a-z_0-9]+$/;
async function rest(method, url, headers, bodyText) {
  const u = new URL(url), h = k => headers[k] || headers[k.toLowerCase()] || '';
  const bearer = String(h('Authorization')).replace(/^Bearer /, '');
  let role = 'anon', claims = '';
  if (h('apikey') === 'service') role = 'service_role';
  else if (bearer.includes('.')) { claims = Buffer.from(bearer.split('.')[1], 'base64url').toString(); role = 'authenticated'; }
  const name = u.pathname.replace('/rest/v1/', ''), body = bodyText ? JSON.parse(bodyText) : undefined, prefer = h('Prefer');
  return lock(async () => {
    await db.exec('reset role'); await db.query("select set_config('request.jwt.claims', $1, false)", [claims]);
    try {
      if (name.startsWith('rpc/')) {
        const fn = name.slice(4), keys = Object.keys(body || {}); [fn, ...keys].forEach(k => assert.match(k, ID));
        const info = (await db.query("select proretset, prorettype::regtype::text t from pg_proc where proname = $1 and pronamespace = 'public'::regnamespace", [fn])).rows[0];
        if (!info) return { status: 404, body: { code: 'PGRST202', message: 'no function ' + fn } };
        const call = `public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')})`;
        await db.exec('set role ' + role);
        const r = (await db.query(info.proretset ? `select coalesce(json_agg(t), '[]') v from ${call} t` : info.t === 'void' ? `select ${call}, null v` : `select to_json(${call}) v`, keys.map(k => body[k]))).rows[0].v;
        return { status: 200, body: r };
      }
      assert.match(name, ID);
      const cols = (u.searchParams.get('select') || '*').split(','), where = [], args = [];
      cols.forEach(c => c === '*' || assert.match(c, ID));
      for (const [k, v] of u.searchParams) {
        if (['select', 'order', 'limit', 'on_conflict'].includes(k)) continue;
        const [, op, val] = /^(eq|gte|gt|in|not\.is)\.(.*)$/s.exec(v);
        if (op === 'not.is') where.push(`${k} is not null`);
        else if (op === 'in') { args.push(val.slice(1, -1).split(',')); where.push(`${k}::text = any($${args.length})`); }
        else { args.push(val); where.push(op === 'eq' ? `${k} = $${args.length}` : `${k} ${op === 'gte' ? '>=' : '>'} $${args.length}`); }
      }
      const w = where.length ? ' where ' + where.join(' and ') : '';
      const back = /return=representation/.test(prefer) ? ' returning *' : '';
      await db.exec('set role ' + role);
      let r;
      if (method === 'GET') {
        const o = u.searchParams.get('order'), lim = u.searchParams.get('limit');
        r = await db.query(`select coalesce(json_agg(t), '[]') v from (select ${cols.join(',')} from public.${name}${w}${o ? ' order by ' + o.split(',').map(x => x.replace(/\.(asc|desc)$/, ' $1')).join(',') : ''}${lim ? ' limit ' + Number(lim) : ''}) t`, args);
        return { status: 200, body: r.rows[0].v };
      }
      if (method === 'DELETE') { await db.query(`delete from public.${name}${w}`, args); return { status: 204 }; }
      const set = Object.keys(Array.isArray(body) ? body[0] : body); set.forEach(k => assert.match(k, ID));
      if (method === 'PATCH') { const n = args.length; await db.query(`update public.${name} set (${set.join(',')}) = (select ${set.join(',')} from json_populate_record(null::public.${name}, $${n + 1}))${w}`, args.concat([body])); return { status: 204 }; }
      const conflict = u.searchParams.get('on_conflict');
      const up = conflict ? ` on conflict (${conflict}) do ${/ignore-duplicates/.test(prefer) ? 'nothing' : 'update set ' + set.map(k => `${k} = excluded.${k}`).join(',')}` : '';
      r = await db.query(`insert into public.${name} (${set.join(',')}) select ${set.join(',')} from json_populate_recordset(null::public.${name}, $1)${up}${back}`, [[].concat(body)]);
      return { status: 201, body: back ? r.rows : undefined };
    } catch (e) {
      return { status: e.code === '42501' ? 403 : e.code === '23505' ? 409 : 400, body: { code: e.code || 'X', message: e.message } };
    } finally { await db.exec('reset role'); }
  });
}
const root = (sql, p) => lock(async () => { await db.exec('reset role'); return (await db.query(sql, p)).rows; });

/* Claude, made up: sensible meals from the foods it was offered, plus an allergen it was told not to use */
function fakeClaude(body) {
  ai.calls++;
  if (ai.mode === 'down') return { status: 529, body: {} };
  const m0 = body.messages[0].content, user = typeof m0 === 'string' ? m0 : JSON.stringify(m0), sys = body.system || '';
  const out = o => ({ status: 200, body: { usage: { input_tokens: 3000, output_tokens: 1500 }, content: [{ type: 'text', text: JSON.stringify(o) }] } });
  if (/food_id/.test(sys)) {
    const has = id => new RegExp('\\b' + id + ': ').test(user);
    const P = ['chicken_breast', 'salmon', 'beef_mince', 'tuna', 'eggs', 'white_fish', 'turkey_mince'].filter(has), C = ['rice', 'potato', 'pasta', 'sweet_potato', 'oats'].filter(has), V = ['broccoli', 'spinach', 'capsicum', 'green_beans'].filter(has);
    const NAME = id => id.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase());
    const slots = /Exactly one object/.test(sys) ? ['Lunch'] : /in this order: ([^\n]*)\.\n/.exec(sys)[1].split(', ');
    const days = /Exactly one object/.test(sys) ? [1] : /Days to plan: ([\d, ]+)/.exec(user)[1].split(',').map(Number);
    return out({ days: days.map(d => ({ d, m: slots.map((s, i) => { const p = P[(d + i + ai.calls) % P.length], c = C[(d + i) % C.length], v = V[(d + i) % V.length];
      return /snack/i.test(s) ? { n: 'Yoghurt and berries', h: 'Mix it in a bowl.', i: [['greek_yoghurt', 170], ['berries', 100]] }
        : { n: `${NAME(p)} with ${NAME(c).toLowerCase()} and ${NAME(v).toLowerCase()}`, h: 'Cook the protein, then serve it with the rest.', i: [[p, 150], [c, 180], [v, 100], ['olive_oil', 8], ['peanut_butter', 30]] }; }) })) });
  }
  if (/image/.test(user) && /photo of a meal/.test(sys)) return out({ name: 'Steak and salad', calories: 520, protein: 45, carbs: 20, fat: 28, fibre: 5, items: [], note: 'I allowed for some oil in the pan.', confidence: 'medium' });
  if (/two eggs/i.test(user)) return out({ name: 'Two eggs on toast', calories: 380, protein: 20, carbs: 30, fat: 18, fibre: 4, items: [], note: 'Standard slices.', confidence: 'high' });
  return out({ days: [] });   // training: the fixed rules take over
}
const realFetch = global.fetch;
function wire() {
  global.fetch = async (url, o) => {
    const u = String(url), opt = o || {}, mk = r => ({ ok: r.status < 300, status: r.status, json: async () => r.body, text: async () => (r.body === undefined || r.body === null ? '' : JSON.stringify(r.body)) });
    if (u.endsWith('/auth/v1/user')) { const t = String(opt.headers.Authorization).slice(7); try { const id = JSON.parse(Buffer.from(t.split('.')[1], 'base64url')).sub; const x = (await root('select id, email from auth.users where id = $1', [id]))[0]; return mk({ status: 200, body: x }); } catch (e) { return mk({ status: 401, body: {} }); } }
    if (u.startsWith(SUPA + '/rest/v1/')) return mk(await rest(opt.method || 'GET', u, opt.headers || {}, opt.body));
    if (u.includes('api.anthropic.com')) return mk(fakeClaude(JSON.parse(opt.body)));
    throw new Error('unexpected fetch ' + u);
  };
}

const FAKE = `(function () {
  const U = ${JSON.stringify(SUPA)}, cbs = [];
  async function send(method, url, body, extra) {
    const s = window.__s, r = await fetch(U + url, { method, headers: Object.assign({ apikey: 'pub', 'Content-Type': 'application/json' }, s ? { Authorization: 'Bearer ' + s.access_token } : {}, extra || {}), body: body === undefined ? undefined : JSON.stringify(body) });
    const t = await r.text(), d = t ? JSON.parse(t) : null;
    return r.ok ? { data: d, error: null } : { data: null, error: d };
  }
  function from(table) {
    const q = new URLSearchParams(); let m = 'GET', b, ex = {};
    const api = { select(c) { q.set('select', c.replace(/\\s/g, '')); return api; }, eq(c, v) { q.append(c, 'eq.' + v); return api; }, gte(c, v) { q.append(c, 'gte.' + v); return api; }, in(c, v) { q.append(c, 'in.(' + v.join(',') + ')'); return api; },
      order(c, o) { q.set('order', c + (o && o.ascending === false ? '.desc' : '.asc')); return api; }, limit(n) { q.set('limit', n); return api; }, single() { return api; }, maybeSingle() { return api; },
      insert(x) { m = 'POST'; b = x; return api; }, upsert(x, o) { m = 'POST'; b = x; if (o && o.onConflict) q.set('on_conflict', o.onConflict); ex = { Prefer: 'resolution=merge-duplicates' }; return api; }, update(x) { m = 'PATCH'; b = x; return api; }, delete() { m = 'DELETE'; return api; },
      then(a, z) { return send(m, '/rest/v1/' + table + '?' + q, b, ex).then(a, z); } };
    return api;
  }
  const ok = d => Promise.resolve({ data: d, error: null });
  window.supabase = { createClient: () => ({ from, rpc: (n, a) => { const q = { order: () => q, range: () => q, then: (y, z) => send('POST', '/rest/v1/rpc/' + n, a || {}).then(y, z), catch: z => q.then(x => x, z) }; return q; },
    auth: { getSession: () => ok({ session: window.__s || null }), onAuthStateChange(cb) { setTimeout(() => cb('INITIAL_SESSION', window.__s || null), 0); return { data: { subscription: { unsubscribe() {} } } }; }, signOut: () => { window.__s = null; return ok({}); }, updateUser: () => ok({}),
      mfa: { getAuthenticatorAssuranceLevel: () => ok({ currentLevel: 'aal2', nextLevel: 'aal2' }), listFactors: () => ok({ totp: [{ id: 'f', status: 'verified' }], all: [] }) } } }) };
})();`;

const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.jpg': 'image/jpeg', '.webp': 'image/webp' };
test.before(async () => {
  if (!pw) return;
  db = new PGlite();
  const shim = /const SHIM = `([\s\S]*?)`;/.exec(read('tests/coaching-portal-rls.test.js'))[1].replace('email_confirmed_at timestamptz', 'email_confirmed_at timestamptz, raw_user_meta_data jsonb');
  await db.exec(shim);
  for (const f of ['coaching', 'coaching-portal', 'coaching-portal-4b', 'coaching-portal-4b2', 'coaching-portal-4c', 'coaching-portal-4c2', 'coaching-portal-4d', 'coaching-portal-4d2', 'admin-emails', 'email-campaigns', 'free-month', 'free-month-2', 'free-month-3']) await db.exec(f === 'email-campaigns' ? read('supabase/' + f + '.sql').split(/^.*storage\.buckets/m)[0] : read('supabase/' + f + '.sql'));
  await db.exec('alter table auth.users add column if not exists last_sign_in_at timestamptz; alter table auth.users add column if not exists created_at timestamptz default now(); create table if not exists public.beast_challenge_profiles (user_id uuid, first_name text, created_at timestamptz default now()); create table if not exists public.purchases (email text, product text, created_at timestamptz default now()); revoke all on public.beast_challenge_profiles, public.purchases from anon, authenticated;');
  for (const [n, name] of [[1, 'Sam Lee'], [2, 'Bo Chan'], [3, 'Kim Ray'], [4, 'Ana Diaz']]) await db.query('insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values ($1, $2, now(), $3)', [uid(n), name.split(' ')[0].toLowerCase() + '@example.com', { full_name: name }]);
  await db.query('insert into auth.users (id, email, email_confirmed_at) values ($1, $2, now())', [COACH, 'coach@example.com']);
  await db.query('insert into public.coaching_admins (user_id) values ($1)', [COACH]);
  Object.assign(process.env, { ANTHROPIC_API_KEY: 'k', SUPABASE_SERVICE_ROLE_KEY: 'service', VERCEL_ENV: 'preview' });
  wire();
  server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x'), p = decodeURIComponent(url.pathname);
    if (p.startsWith('/api/')) {
      const r = { status(c) { res.statusCode = c; return this; }, setHeader(k, v) { res.setHeader(k, v); return this; }, json(b) { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(b)); return this; }, send(b) { res.end(b); return this; }, end(b) { res.end(b); return this; } };
      req.query = Object.fromEntries(url.searchParams);
      if (p === '/api/instagram') return require('../api/instagram.js')(req, r);
      if (p === '/api/coach-ai') { let t = ''; for await (const c of req) t += c; req.body = JSON.parse(t); return require('../api/coach-ai.js')(req, r); }
      res.statusCode = 404; return res.end('{}');
    }
    let file = path.join(ROOT, p === '/' ? 'index.html' : p); if (!fs.existsSync(file)) file += '.html';
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.statusCode = 404; return res.end(); }
    res.setHeader('content-type', TYPES[path.extname(file)] || 'application/octet-stream'); fs.createReadStream(file).pipe(res);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = 'http://127.0.0.1:' + server.address().port;
  browser = await pw.chromium.launch({ executablePath: CHROME, headless: true });
});
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); global.fetch = realFetch; if (db) await db.close(); });

async function open(n, where, aal) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, timezoneId: 'Australia/Melbourne' });
  const page = await ctx.newPage(); page.errors = [];
  page.on('pageerror', e => page.errors.push(e.message)); page.on('dialog', d => d.accept());
  await page.route(u => !u.href.startsWith(base) && !u.href.startsWith('data:') && !u.href.startsWith('blob:') && !/fonts\.(googleapis|gstatic)/.test(u.href), r => r.abort());
  await page.route(/cdn\.jsdelivr\.net\/npm\/@supabase/, r => r.fulfill({ status: 200, contentType: 'application/javascript', body: FAKE }));
  await page.route(SUPA + '/**', async route => { const q = route.request(); const o = await rest(q.method(), q.url(), q.headers(), q.postData()); await route.fulfill({ status: o.status, contentType: 'application/json', body: o.body === undefined || o.status === 204 ? '' : JSON.stringify(o.body) }); });
  const id = n === 'coach' ? COACH : n ? uid(n) : null;
  const email = id ? (await root('select email from auth.users where id = $1', [id]))[0].email : null;
  await page.addInitScript(s => { window.__s = s; }, id ? { access_token: token(id, aal), user: { id, email, user_metadata: {} } } : null);
  await page.goto(base + where); await page.waitForLoadState('domcontentloaded');
  page.done = async () => { assert.deepEqual(page.errors, [], 'no page errors'); await ctx.close(); };
  return page;
}
async function look(page, name) {   // fits the phone, and a picture if asked for
  await page.waitForTimeout(150);
  const wide = await page.evaluate(() => { const w = document.documentElement.clientWidth; return [...document.querySelectorAll('body *')].filter(e => { const r = e.getBoundingClientRect(), c = getComputedStyle(e); if (!r.width || c.position === 'fixed' || r.right <= w + 1) return false; for (let p = e.parentElement; p; p = p.parentElement) if (/auto|scroll|hidden/.test(getComputedStyle(p).overflowX)) return false; return true; }).map(e => e.tagName + '.' + e.className).slice(0, 4); });
  assert.deepEqual(wide, [], name + ': nothing is wider than the phone');
  if (process.env.SHOTS) {
    await page.evaluate(() => { const s = document.createElement('style'); s.id = 'flat'; s.textContent = 'html:has(body.has-nav),body.has-nav,body.has-nav #scroller{height:auto!important;overflow:visible!important;display:block!important}'; document.head.appendChild(s); });
    await page.screenshot({ path: path.join(process.env.SHOTS, name + '.png'), fullPage: true }); await page.evaluate(() => document.getElementById('flat').remove());
  }
}
const pop = async (p, name) => { await p.waitForTimeout(900); if (process.env.SHOTS) await p.screenshot({ path: path.join(process.env.SHOTS, name + '.png') }); };
const text = p => p.evaluate(() => document.body.innerText.replace(/\s+/g, ' '));
const see = (p, t) => p.waitForFunction(x => document.body.innerText.toLowerCase().includes(x.toLowerCase()), t, { timeout: 15000 }).catch(async () => { throw new Error('never saw "' + t + '" in: ' + (await text(p)).slice(0, 700)); });
const done = async (p, t) => { await p.waitForFunction(x => document.getElementById('sheetRoot').textContent.includes(x), t, { timeout: 15000 }); await p.click('#doneBtn'); };
const act = (p, a, extra) => p.click(`[data-act="${a}"]${extra || ''}`);
const shift = (n, h) => root(`update public.coaching_clients set created_at = created_at - interval '${h} hours', last_log_at = last_log_at - interval '${h} hours' where user_id = $1`, [uid(n)]);

async function answer(page, over) {
  const o = Object.assign({ allergy: null, injuries: '', other: 'no' }, over);
  await page.fill('#f-age', '34'); await page.check('input[name="f-sex"][value="Male"]'); await page.fill('#f-heightCm', '182'); await page.fill('#f-weight', '84');
  await act(page, 'tzPick', '[data-iana="Australia/Melbourne"]'); if (over && over.shots) await look(page, 'q1'); await act(page, 'obNext');
  await see(page, 'Step 2 of 6');
  await page.check('input[name="f-goalKind"][value="fatloss"]'); await page.check('input[name="f-jobMult"][value="1.15"]'); await page.fill('#f-stepsEveryday', '5000'); await page.fill('#f-stepsRealistic', '9000');
  if (over && over.shots) await look(page, 'q2'); await act(page, 'obNext'); await see(page, 'Step 3 of 6');
  await see(page, 'put a comma in between'); await act(page, 'obNext'); assert.match(await page.textContent('#err-likedProteins'), /at least 3 foods/);
  await page.fill('#f-likedProteins', 'chicken, beef mince, tuna'); await page.fill('#f-likedCarbs', 'rice, sweet potato'); await page.fill('#f-likedFruit', 'berries, dragonfruit');
  await page.check('input[name="f-proteinPowder"][value="open"]'); if (over && over.shots) await look(page, 'q3'); await act(page, 'obNext'); await see(page, 'Step 4 of 6');
  if (o.allergy) await page.check(`input[data-group="allergyList"][value="${o.allergy}"]`);
  assert.equal(await page.locator('input[name="f-mealsPerDay"]').count(), 0, 'nobody is asked how many meals');
  for (const k of ['diet', 'cookTime']) await page.locator(`input[name="f-${k}"]`).first().check();
  if (over && over.shots) await look(page, 'q4'); await act(page, 'obNext'); await see(page, 'Step 5 of 6');
  for (const d of ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']) await page.check(`input[data-group="trainingDays"][value="${d}"]`);
  await page.locator('input[name="f-sessionLength"]').first().check(); await page.check('input[name="f-trainingIntensity"][value="350"]'); await page.check('input[name="f-place"][value="Home"]');
  await page.locator('input[data-group="equipment"]').first().check(); await page.locator('input[name="f-experience"]').first().check(); if (o.injuries) await page.fill('#f-injuries', o.injuries);
  if (over && over.shots) await look(page, 'q5'); await act(page, 'obNext'); await see(page, 'Step 6 of 6');
  for (const k of ['heart', 'chest']) await page.check(`input[name="h-${k}"][value="no"]`);
  await page.check(`input[name="h-other"][value="${o.other}"]`); if (o.other === 'yes') { await page.fill('#f-healthNote', 'Asthma'); await page.check('input[data-f="healthClearance"]'); }
  await page.check('input[data-f="agreeNotCoach"]'); await page.check('input[data-f="agreeTerms"]'); if (over && over.shots) await look(page, 'q6');
  await act(page, 'basicSubmit'); await see(page, 'Your daily targets');
}

test('closed: the dashboard says nothing, /free says it is not open; the coach opens 2 spots', SKIP, async () => {
  let p = await open(null, '/dashboard'); await p.waitForTimeout(600); assert.equal(await p.locator('.free-tile:visible').count(), 0); await p.done();
  p = await open(null, '/free'); await see(p, 'Not open'); await look(p, 'free-closed'); await p.done();
  p = await open('coach', '/coach#free', 'aal2'); await see(p, 'Add 10 spots'); await look(p, 'coach-empty');
  await p.fill('#freeLimit', '2'); await act(p, 'freeSave'); await see(p, 'Saved.'); await act(p, 'freeToggle'); await see(p, 'Close the spots');
  await act(p, 'freeAdd', '[data-n="10"]'); await see(p, '10 spots added.'); assert.equal(await p.inputValue('#freeLimit'), '12'); await p.fill('#freeLimit', '2'); await act(p, 'freeSave'); await p.waitForFunction(() => document.querySelector('.free-nums .c-amber').textContent === '2');
  await p.done();
});

test('the dashboard tile shows the count to everyone; claiming needs an account and the tick', SKIP, async () => {
  let p = await open(null, '/dashboard'); await p.waitForSelector('.free-tile:visible'); assert.match(await p.locator('.free-tile:visible').first().innerText(), /2\s+of 2 spots left/i); await look(p, 'dashboard-guest'); await p.done();
  p = await open(1, '/dashboard'); await p.waitForSelector('.free-tile:visible'); await look(p, 'dashboard-member'); await p.done();
  p = await open(null, '/free'); await see(p, '2 of 2 spots left'); await look(p, 'free-open'); await p.click('#claim'); await see(p, 'Tick the box'); await p.check('#agree'); await p.click('#claim'); await p.waitForURL(/dashboard\?next=free/); await see(p, 'account'); await look(p, 'signup'); await p.done();
});

test('claim, all the questions, the plan is built, and every promised thing works', SKIP, async () => {
  let p = await open(1, '/free'); await see(p, '2 of 2 spots left'); await p.check('#agree'); await p.click('#claim'); await see(p, "You're in"); await look(p, 'free-claimed'); await p.click('a[href="/my-coach"]');
  await see(p, 'Step 1 of 6'); await act(p, 'obNext'); assert.ok(await p.locator('.err:visible').count() >= 4, 'empty answers are pointed out');
  await answer(p, { allergy: 'Peanuts', shots: true }); await look(p, 'targets');
  await act(p, 'buildPlan'); await see(p, 'Building your plan'); await see(p, 'Your training'); await see(p, 'I ate this'); await look(p, 'plan');
  assert.doesNotMatch(await text(p), /peanut/i, 'the allergen is nowhere in the plan'); await see(p, 'dragonfruit'); assert.equal(await p.locator('.plan-meal').count(), 5, '3 meals and 2 snacks');
  const plan = (await root('select plan from public.coaching_plans where is_current'))[0].plan;
  assert.equal(Object.keys(plan.meals).length, 7); assert.doesNotMatch(JSON.stringify(plan), /peanut/i); assert.equal(plan.training.split('\n\n').length, 6);
  // swap, I ate this
  const first = await p.locator('.plan-meal h3').first().innerText(); await act(p, 'swapMeal', '[data-i="0"]'); await see(p, 'Swapped.'); assert.notEqual(await p.locator('.plan-meal h3').first().innerText(), first);
  // two quick taps on a slow connection log it once
  await p.evaluate(() => { const b = document.querySelector('[data-act="ateMeal"][data-i="0"]'); b.click(); b.click(); b.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  await p.waitForSelector('#doneBtn'); await pop(p, 'logged'); await done(p, 'Meal logged');
  assert.equal((await root('select count(*)::int n from public.coaching_meal_logs'))[0].n, 1, 'logged once');
  await act(p, 'ateMeal', '[data-i="1"]'); await p.waitForSelector('[data-act="undoLog"]'); await act(p, 'undoLog'); await see(p, 'Undone');
  assert.equal((await root('select count(*)::int n from public.coaching_meal_logs'))[0].n, 1, 'undo takes it off again');
  await see(p, '2 of 3 builds left'); await act(p, 'buildPlan'); await see(p, 'You have 2 builds left'); await pop(p, 'rebuild'); await p.click('#askNo');
  // how to do it
  await p.locator('[data-act="howTo"]').first().click(); await p.waitForSelector('.sheet'); await look(p, 'howto'); await p.click('.sheet button[data-act="closeSheet"]');
  // today: text, photo, typed
  await act(p, 'tab', '[data-tab="today"]'); await look(p, 'today-top'); await act(p, 'goLog', '[data-to="addMealCard"]'); await look(p, 'log'); await act(p, 'addMode', '[data-m="photo"]'); assert.equal(await p.getAttribute('#mealPhotoCam', 'capture'), 'environment', 'opens the camera'); assert.equal(await p.getAttribute('#mealPhoto', 'capture'), null, 'and a file can be chosen'); await act(p, 'addMode', '[data-m="describe"]'); await p.fill('#describe', 'two eggs on toast'); await act(p, 'calculate'); await see(p, 'Standard slices.');
  await see(p, '380 kcal'); await act(p, 'portion', '[data-by="10"]'); await see(p, '418 kcal'); await see(p, '110%'); await act(p, 'portion', '[data-by="-10"]'); await act(p, 'portion', '[data-by="-10"]'); await see(p, '342 kcal'); await see(p, '90%'); await look(p, 'got-less'); await act(p, 'portion', '[data-by="10"]'); await see(p, '380 kcal'); await look(p, 'today-describe'); await act(p, 'saveDescribe'); await done(p, 'Two eggs on toast'); await see(p, 'So far: 2 meals');
  await act(p, 'addMode', '[data-m="photo"]'); await p.setInputFiles('#mealPhoto', { name: 'm.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') });
  await p.waitForSelector('.photo-has img'); await look(p, 'log-photo'); await act(p, 'calculate'); await p.waitForSelector('#gotMeal'); await see(p, 'Steak and salad'); await look(p, 'got'); await act(p, 'saveDescribe'); await done(p, 'Steak and salad'); await see(p, 'So far: 3 meals');
  // the test client trains 6 days, so Sunday is a rest day: no dead button, just the boxes
  if (await p.locator('[data-act="woMode"][data-m="other"]').count()) await act(p, 'woMode', '[data-m="other"]'); else await see(p, 'Nothing in your plan for this day');
  assert.match(await p.getAttribute('#wo-what', 'placeholder'), /30 minutes full body exercise/);
  await p.fill('#wo-what', 'Walk'); await act(p, 'saveWorkout'); await see(p, 'how many minutes');
  await p.fill('#wo-what', '30 minute walk'); await act(p, 'saveWorkout'); await done(p, 'About 110 kcal burnt');   // (3.5 - 1) x 84 kg x half an hour, minutes read from the words
  assert.equal((await root('select minutes from public.coaching_workout_logs'))[0].minutes, 30);
  await p.fill('#st-val', '8000'); await act(p, 'saveSteps'); await done(p, '1,000 to go');
  await p.fill('#wi-val', '83.6'); await act(p, 'saveWeigh'); await done(p, '83.6 kg');
  assert.deepEqual(await p.evaluate(() => ['1 hour', '1h 20', '1.5 hours run', 'an hour and a half', 'half an hour', '45min hiit', '5km run', '3 x 10 squats'].map(minutesIn)), [60, 80, 90, 90, 30, 45, 0, 0]);
  await see(p, 'Change them in My plan');
  await act(p, 'addMode', '[data-m="builder"]'); assert.match(await p.getAttribute('#have', 'placeholder'), /List all the ingredients/); assert.equal(await p.locator('#fridgeCam').count(), 1); await look(p, 'log-builder');
  await p.fill('#have', 'chicken, rice');
  await act(p, 'tab', '[data-tab="today"]'); await see(p, 'About 100 kcal burnt'); await see(p, 'Steak and salad'); await see(p, '8,000 of');   // from the new weight, 83.6 kg
  const en = await p.evaluate(() => { const e = energy(S.day), [h, m] = new Date().toLocaleTimeString('en-GB', { timeZone: 'Australia/Melbourne', hour: '2-digit', minute: '2-digit' }).split(':').map(Number); return Object.assign(e, { part: (h % 24 * 60 + m) / 1440 }); });
  const bmr = 10 * 83.6 + 6.25 * 182 - 5 * 34 + 5;
  assert.ok(Math.abs(en.body - bmr * 1.15 * en.part) < 3, 'the body burns through the day'); assert.equal(en.train, 100);
  assert.ok(Math.abs(en.steps - (8000 * 83.6 * 0.00057 - 100)) < 1, 'the logged walk is not counted twice'); const ate = await p.evaluate(() => S.meals.map(m => Number(m.calories))); assert.ok(ate.includes(520) && ate.includes(380)); assert.equal(en.eaten, ate.reduce((t, k) => t + k, 0), 'the planned meal is different each day of the week');
  assert.ok(Math.abs(en.gap - (en.body + en.steps + en.train - en.eaten)) < 0.01); await see(p, 'How this works'); await look(p, 'today');
  await p.evaluate(() => { document.getElementById('scroller').scrollTop = 900; });
  // the page scrolls inside itself, so the menu never moves and Safari's toolbar stays put; one tap is enough even mid scroll
  const menu = await p.evaluate(() => { const r = document.querySelector('.tabs').getBoundingClientRect(); return { inner: document.getElementById('scroller').scrollTop, body: document.documentElement.scrollHeight - innerHeight, gap: innerHeight - r.bottom, node: (window.__nav = document.querySelector('.tab[data-tab="log"]')) && 1 }; });
  assert.ok(menu.inner > 500); assert.ok(menu.body <= 0, 'the body itself does not scroll'); assert.equal(Math.round(menu.gap), 0);
  await p.evaluate(() => { document.getElementById('scroller').scrollTo({ top: 200, behavior: 'smooth' }); }); await p.touchscreen.tap(...(await p.evaluate(() => { const r = window.__nav.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }))); await see(p, 'Log it');
  assert.ok(await p.evaluate(() => window.__nav === document.querySelector('.tab[data-tab="log"]')), 'the menu buttons are never replaced'); await act(p, 'tab', '[data-tab="log"]'); assert.equal(await p.evaluate(() => scrollY + document.getElementById('scroller').scrollTop), 0, 'a new tab starts at the top'); await look(p, 'log-full'); await act(p, 'tab', '[data-tab="today"]');
  await p.locator('[data-act="deleteWorkout"]').click(); await see(p, 'Delete this workout?'); await pop(p, 'delete'); await p.click('#askNo'); assert.equal((await root('select count(*)::int n from public.coaching_workout_logs'))[0].n, 1, 'nothing goes without a yes');
  await p.locator('[data-act="deleteMeal"]').nth(1).click(); await see(p, 'Two eggs on toast'); await act(p, 'confirmYes'); await see(p, 'Meal deleted.'); assert.equal((await root('select count(*)::int n from public.coaching_meal_logs'))[0].n, 2);
  await act(p, 'tab', '[data-tab="progress"]'); await p.waitForTimeout(400); await look(p, 'progress'); await act(p, 'tab', '[data-tab="settings"]'); await look(p, 'settings');
  const sent = []; await p.route('**/api/coaching-checkout', r => { sent.push(r.request().postDataJSON()); return r.fulfill({ status: 400, contentType: 'application/json', body: '{"message":"Test stop"}' }); });
  await act(p, 'takeOffer'); await see(p, 'Tick the box'); assert.equal(sent.length, 0); await p.check('#renewAgree'); await act(p, 'takeOffer'); await see(p, 'Test stop'); assert.equal(sent[0].offer, true); assert.equal(sent[0].plan, 'basic'); assert.doesNotMatch(await text(p), /marketing/i);
  await p.reload(); await see(p, 'Your free month');
  if (process.env.SHOTS) {
    await p.evaluate(() => { S.building = { meals: 'now', training: 'wait' }; render(); }); await p.waitForTimeout(900); await look(p, 'building'); await p.evaluate(() => { S.building = null; render(); });
    await p.setViewportSize({ width: 1200, height: 900 }); await p.waitForTimeout(1000); await p.screenshot({ path: path.join(process.env.SHOTS, 'desktop.png') }); await p.setViewportSize({ width: 390, height: 844 });
  }
  await p.done();
  const n = (await root('select (select count(*) from public.coaching_meal_logs)::int m, (select count(*) from public.coaching_step_logs)::int s, (select count(*) from public.coaching_workout_logs)::int w'))[0];
  assert.deepEqual(n, { m: 2, s: 1, w: 1 });
});

test('Beast AI down: told plainly, nothing is lost, and it can be built later', SKIP, async () => {
  let p = await open(2, '/free'); await see(p, '1 of 2 spots left'); await p.check('#agree'); await p.click('#claim'); await see(p, "You're in"); await p.goto(base + '/my-coach'); await see(p, 'Step 1 of 6');
  await answer(p, { injuries: 'Sore knee', other: 'yes' }); await act(p, 'buildPlan'); await see(p, 'Stefan checks that first'); await look(p, 'plan-health-hold');
  p.done && await p.done();
  const c = await open('coach', '/coach', 'aal2'); await act(c, 'coachPage', '[data-p="free"]'); await see(c, 'Asthma'); await see(c, 'Sore knee'); await look(c, 'coach-health'); await act(c, 'freeClear'); await see(c, 'Cleared.'); await c.done();
  ai.mode = 'down'; p = await open(2, '/my-coach'); await act(p, 'tab', '[data-tab="plan"]'); await act(p, 'buildMeals'); await see(p, 'could not finish your meals'); await look(p, 'plan-ai-down'); await act(p, 'buildTraining'); await see(p, 'How to do it');
  ai.mode = 'good'; await root("update public.coach_ai_calls set created_at = created_at - interval '3 minutes'"); await act(p, 'buildMeals'); await see(p, 'I ate this'); assert.doesNotMatch(await text(p), /squat|lunge/i, 'nothing that hurts a sore knee'); await p.done();
});

test('all gone: the waitlist, then 48 hours quiet, cancel, and the spot is open again', SKIP, async () => {
  let p = await open(null, '/free'); await see(p, 'are gone'); await p.fill('#wl', 'kim@example.com'); await look(p, 'free-full'); await p.click('#wait button'); await see(p, "You're on the list"); await p.done();
  p = await open(3, '/dashboard'); await p.waitForSelector('.free-tile:visible'); await look(p, 'dashboard-full'); await p.done();
  await shift(2, 60); await shift(1, 3);
  const c = await open('coach', '/coach', 'aal2'); await act(c, 'coachPage', '[data-p="free"]'); await see(c, 'Bo Chan'); await look(c, 'coach');
  const t = await text(c); assert.doesNotMatch(t, /Steak|eggs/i, 'the coach never sees the food'); assert.match(t, /Never logged/);
  // a reminder: the writer opens for Bo only, ready to edit, and nothing goes until Send is pressed twice
  const queue = () => root('select o.email, o.first_name, c.subject, c.blocks from public.email_outbox o join public.email_campaigns c on c.id = o.campaign_id order by o.id');
  await c.evaluate(() => localStorage.setItem('bc-email-draft', JSON.stringify({ subject: 'Mine', blocks: [{ kind: 'text', text: 'Half written' }] })));
  await act(c, 'freeWrite', '[data-t="remind"]'); await c.waitForURL('**/emails'); await see(c, 'To 1 person (Bo Chan)'); assert.equal(await c.inputValue('#subj'), 'Your free month is waiting for you');
  await c.waitForSelector('#pv'); await c.waitForTimeout(400); assert.match(await c.frameLocator('#pv').locator('body').innerText(), /Hi Bo,/); await look(c, 'email-remind'); assert.deepEqual(await queue(), [], 'opening it sends nothing');
  await act(c, 'sendask'); await see(c, 'Are you sure you want to send this to 1 person'); assert.deepEqual(await queue(), []); await act(c, 'sendyes'); await see(c, 'On its way');
  let sent = await queue(); assert.deepEqual(sent.map(x => [x.email, x.first_name]), [['bo@example.com', 'Bo']]);
  assert.match(await c.evaluate(() => localStorage.getItem('bc-email-draft')), /Half written/, 'an email he was already writing is left alone');
  // the emails page: their own filter and flags, the waitlist included, and free is not paid
  await act(c, 'done'); await act(c, 'filter', '[data-f="free"]'); await see(c, 'Free month: quiet 48 hours'); await see(c, 'Free month: waitlist'); await see(c, 'Free month: on it now'); await look(c, 'email-free');
  await act(c, 'freeFilter', '[data-f="wait"]'); assert.equal(await c.locator('.em').count(), 1); await act(c, 'filter', '[data-f="paid"]'); assert.equal(await c.locator('.em').count(), 0, 'free people are not under Paid');
  await c.goto(base + '/coach#free'); await see(c, 'Email waiting to go: Your free month is waiting for you');
  // removing sends nothing; then a removed email with a link to buy, and one to the waitlist
  await act(c, 'freeAsk'); await see(c, 'No email is sent'); await look(c, 'coach-cancel'); await act(c, 'freeCancel'); await see(c, 'Bo Chan is removed'); assert.equal((await queue()).length, 1); await look(c, 'coach-removed');
  await c.click('#freeGone [data-t="removed"]'); await c.waitForURL('**/emails'); await see(c, 'To 1 person (Bo Chan)'); await look(c, 'email-removed');
  await act(c, 'sendask'); await act(c, 'sendyes'); await see(c, 'On its way'); sent = await queue(); assert.equal(sent.length, 2); assert.match(JSON.stringify(sent[1].blocks), /basic-beast#buy/);
  await c.goto(base + '/coach#free'); await act(c, 'freeWrite', '[data-t="open"]'); await c.waitForURL('**/emails'); await see(c, 'To 1 person (Kim Ray)'); await act(c, 'sendask'); await act(c, 'sendyes'); await see(c, 'On its way');
  sent = await queue(); assert.equal(sent[2].email, 'kim@example.com'); assert.match(JSON.stringify(sent[2].blocks), /\/free/); await c.done();
  p = await open(2, '/my-coach'); await see(p, 'Your free spot has gone to someone else'); await look(p, 'cancelled'); await p.done();
  p = await open(3, '/free'); await see(p, '1 of 2 spots left'); await p.done();
});

test('day 30: the month is over, the half price offer, and logging is closed', SKIP, async () => {
  await root("update public.coaching_clients set start_date = start_date - 30, end_date = end_date - 30, activated_at = activated_at - interval '30 days' where user_id = $1", [uid(1)]);
  await root("update public.coaching_meal_logs set log_date = log_date - 28");
  const p = await open(1, '/my-coach'); await see(p, '30 days done'); await see(p, 'Keep going for $30'); await look(p, 'day30');
  const t = await text(p); assert.match(t, /no recurring payment/i); assert.equal(await p.locator('#st-val').count(), 0); await p.done();
});
