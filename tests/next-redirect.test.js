// Returning a signed-out visitor to the members page they asked for, after sign-in.
// The dashboard's safeNext() only allows a same-site path. Browser tests use the same recording Supabase stub as
// tests/security-pages.test.js. Run with:
//   PLAYWRIGHT_CORE_PATH=/path/to/node_modules/playwright-core CHROME_PATH="/path/to/Chrome" node --test tests/next-redirect.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
let pw = null, pwError = '';
try { pw = require(process.env.PLAYWRIGHT_CORE_PATH || 'playwright-core'); }
catch (e) { pwError = 'playwright-core not found. See the instructions at the top of this file.'; }
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const SKIP = pwError ? { skip: pwError } : {};
const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg' };
let browser, server, base;

const FAKE_SUPABASE = `
(function () {
  window.__calls = [];
  window.__stub = window.__stub || {};
  function chain(table, path) {
    const c = {};
    ['select','eq','order','limit','single','maybeSingle','in','gte','lte','neq','is'].forEach(m => {
      c[m] = (...args) => chain(table, path.concat([m]));
    });
    ['insert','upsert','update','delete'].forEach(m => { c[m] = () => chain(table, path.concat([m])); });
    c.then = (res, rej) => Promise.resolve({ data: [], error: null }).then(res, rej);
    return c;
  }
  const client = {
    auth: {
      getSession: async () => ({ data: { session: window.__stub.session || null } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      signOut: async () => ({})
    },
    rpc: async () => ({ data: [], error: null }),
    from: table => chain(table, [])
  };
  window.supabase = { createClient: () => client };
})();
`;

test.before(async () => {
  if (!pw) return;
  server = http.createServer((req, res) => {
    let p = decodeURIComponent(req.url.split('?')[0]);
    if (p === '/') p = '/index.html';
    let file = path.join(ROOT, p);
    if (!fs.existsSync(file) && fs.existsSync(file + '.html')) file = file + '.html';
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.statusCode = 404; return res.end(); }
    res.setHeader('content-type', TYPES[path.extname(file)] || 'application/octet-stream');
    fs.createReadStream(file).pipe(res);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = 'http://127.0.0.1:' + server.address().port;
  browser = await pw.chromium.launch({ executablePath: CHROME, headless: true });
});
test.after(async () => {
  if (browser) await browser.close();
  if (server) server.close();
});

async function openPage(urlPath, stub, init) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, timezoneId: 'Australia/Melbourne' });
  const page = await ctx.newPage();
  page.errors = [];
  page.navs = [];
  page.on('pageerror', e => page.errors.push(e.message));
  page.on('request', r => { if (r.isNavigationRequest()) page.navs.push(new URL(r.url()).pathname); });
  await page.route(url => /^https?:\/\//.test(url.href) && !url.href.startsWith(base) && !/fonts\.(googleapis|gstatic)\.com/.test(url.href), r => r.abort());
  await page.route(/cdn\.jsdelivr\.net\/npm\/@supabase/, r => r.fulfill({ status: 200, contentType: 'application/javascript', body: FAKE_SUPABASE }));
  await page.addInitScript(s => { window.__stub = s; }, stub || {});
  if (init) await page.addInitScript(init);
  await page.goto(base + urlPath);
  await page.waitForLoadState('domcontentloaded');
  return { ctx, page };
}
const SIGNED_IN = { user: { id: 'u-1', email: 'member@example.com', user_metadata: { full_name: 'Member' } }, access_token: 'tok', refresh_token: 'ref' };

// ---------------------------------------------------------------------------
test('the dashboard check accepts only same-site paths', () => {
  const src = fs.readFileSync(path.join(ROOT, 'dashboard.html'), 'utf8');
  const fn = src.match(/function safeNext\(v\) \{[\s\S]*?\n\}/)[0];
  const safeNext = eval('(' + fn + ')');
  for (const ok of ['/program', '/program-classic', '/my-coach', '/program?x=1']) assert.equal(safeNext(ok), ok, ok);
  for (const bad of ['//evil.com', 'https://evil.com', 'http://evil.com', '/\\evil.com', 'javascript:alert(1)', '', 'my-coach', ' /program', '/\t/evil.com', null, 42]) {
    assert.equal(safeNext(bad), null, JSON.stringify(bad));
  }
});

test('the members pages send a signed-out visitor to /dashboard with their own path as next', () => {
  for (const f of ['program.html', 'program-classic.html']) {
    const html = fs.readFileSync(path.join(ROOT, f), 'utf8');
    assert.doesNotMatch(html, /lock\('\/dashboard'\)/, f + ' has no bare redirect to the dashboard');
    assert.match(html, /lock\('\/dashboard\?next=' \+ encodeURIComponent\(window\.location\.pathname\)\)/, f + ' passes its path');
  }
  assert.match(fs.readFileSync(path.join(ROOT, 'my-coach.html'), 'utf8'), /\/dashboard\?next=' \+ encodeURIComponent\('\/my-coach'\)/);
});

test('a signed-out visit to /program goes to /dashboard?next=/program', SKIP, async () => {
  const { ctx, page } = await openPage('/program', { session: null });
  await page.waitForURL(u => new URL(u).pathname === '/dashboard', { timeout: 8000 });
  assert.equal(new URL(page.url()).searchParams.get('next'), '/program');
  await ctx.close();
});

test('after sign-in, the dashboard returns the visitor to /program', SKIP, async () => {
  const { ctx, page } = await openPage('/dashboard?next=' + encodeURIComponent('/program'), { session: SIGNED_IN });
  // The course page may send a stub account with no purchase on again, so wait for the navigation to /program itself.
  await page.waitForTimeout(2500);
  assert.ok(page.navs.includes('/program'), 'the dashboard sent the visitor to /program; navigations: ' + page.navs.join(' '));
  await ctx.close();
});

test('the return path is kept through the confirmation or reset link, which comes back without it', SKIP, async () => {
  const { ctx, page } = await openPage('/dashboard', { session: SIGNED_IN }, () => {
    try { localStorage.setItem('bc_next', '/program'); } catch (e) {}
  });
  await page.waitForTimeout(2500);
  assert.ok(page.navs.includes('/program'), 'the stored return path was used; navigations: ' + page.navs.join(' '));
  await ctx.close();
});

for (const unsafe of ['//evil.com', 'https://evil.com']) {
  test(`an unsafe next value (${unsafe}) goes to the normal dashboard, never to another site`, SKIP, async () => {
    const { ctx, page } = await openPage('/dashboard?next=' + encodeURIComponent(unsafe), { session: SIGNED_IN });
    await page.waitForTimeout(1500);
    const here = new URL(page.url());
    assert.equal(here.host, new URL(base).host, 'stays on this site');
    assert.equal(here.pathname, '/dashboard', 'the normal dashboard');
    assert.equal(page.errors.length, 0, page.errors.join('; '));
    await ctx.close();
  });
}
