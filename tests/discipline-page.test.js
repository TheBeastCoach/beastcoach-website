// The Discipline Path sales page: the two things people can press, the eight steps, and the checkout.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
let pw = null; try { pw = require('playwright-core'); } catch (e) {}
const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome';
const SKIP = { skip: !(pw && fs.existsSync(CHROME)) && 'no browser' };
const html = fs.readFileSync(path.join(ROOT, 'discipline-path.html'), 'utf8');
let browser;
test.before(async () => { if (!SKIP.skip) browser = await pw.chromium.launch({ executablePath: CHROME, headless: true }); });
test.after(async () => { if (browser) await browser.close(); });
const TYPES = { '.css': 'text/css', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.js': 'application/javascript' };
async function open(w, checkout) {
  const page = await (await browser.newContext({ viewport: { width: w, height: 760 }, isMobile: w < 700, hasTouch: true })).newPage();
  page.errors = []; page.on('pageerror', e => page.errors.push(e.message));
  await page.route('**/*', r => {
    const u = new URL(r.request().url());
    if (u.hostname !== 'site.test') return r.abort();
    if (u.pathname === '/discipline-path') return r.fulfill({ contentType: 'text/html', body: html });
    if (u.pathname === '/api/create-checkout') return r.fulfill(checkout || { status: 500, contentType: 'application/json', body: '{}' });
    if (u.pathname === '/paid') return r.fulfill({ contentType: 'text/html', body: 'stripe' });
    const f = path.join(ROOT, u.pathname);
    return fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ contentType: TYPES[path.extname(f)] || 'application/octet-stream', body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: '' });
  });
  await page.goto('https://site.test/discipline-path'); await page.waitForTimeout(200);
  return page;
}

test('the promises that matter are on the page and match the terms', () => {
  assert.match(html, /\$37/); assert.match(html, /48 hours/); assert.match(html, /diagnosed eating disorder/);
  assert.match(html, /Yours will be different/); assert.match(html, /not medical advice/i);
  assert.match(fs.readFileSync(path.join(ROOT, 'terms.html'), 'utf8'), /within 48 hours of buying/);
  assert.doesNotMatch(html, /every monday/i);
  assert.equal((html.match(/class="ps"/g) || []).length, 8);
});

test('each answer names a step that is really on the page', SKIP, async () => {
  const page = await open(390);
  for (let i = 0; i < 5; i++) {
    await page.click('[data-w="' + i + '"]');
    const n = await page.textContent('#wa-n'), name = (await page.textContent('#wa-s')).replace(/^Step \d: /, '');
    assert.ok((await page.textContent('#step-' + n + ' .nm')).startsWith(name), name);
  }
  assert.equal(await page.locator('.wq [aria-pressed="true"]').count(), 1);
  assert.deepEqual(page.errors, []);
});

test('step one runs like the real one: a new habit each day, the old ones stay, then day 30', SKIP, async () => {
  const page = await open(390);
  const on = () => page.locator('.t1-d .on').count(), list = page.locator('#t1-l button'), pick = n => page.click('#t1-o button:nth-child(' + n + ')');
  assert.equal(await page.locator('#t1-o > button').count(), 4);
  await pick(2);
  assert.equal(await page.locator('#t1-go').isVisible(), false, 'nothing to press until it is ticked');
  await page.click('#t1-x'); await pick(1);
  assert.match(await list.first().textContent(), /phone outside the bedroom/, 'they can change their mind');
  await list.first().click(); assert.equal(await on(), 1);
  await list.first().click(); assert.equal(await on(), 0, 'and untick it');
  await list.first().click(); await page.click('#t1-go');
  for (const d of [2, 3]) {
    assert.equal(await page.textContent('#t1-day'), 'Day ' + d);
    assert.equal(await page.locator('#t1-l [aria-checked="true"]').count(), d - 1, 'earlier days stay ticked');
    await pick(d); assert.equal(await list.count(), d);
    assert.equal(await page.locator('#t1-l [aria-checked="true"]').count(), d - 1, 'and still are after picking');
    assert.equal(await page.locator('#t1-go').isVisible(), false);
    await list.last().click(); // one tap, only the new one
    assert.equal(await page.locator('#t1-l [aria-checked="true"]').count(), d);
    assert.equal(await on(), d); await page.click('#t1-go');
  }
  await page.waitForFunction(() => document.querySelectorAll('.t1-d .on').length === 30);
  assert.equal(await page.textContent('#t1-day'), 'Day 30');
  await page.waitForTimeout(100); await page.click('#t1-x');
  assert.equal(await page.textContent('#t1-day'), 'Day 1'); assert.equal(await on(), 0); assert.equal(await list.count(), 0);
  assert.deepEqual(page.errors, []);
});

test('checkout opens, and says so when it does not', SKIP, async () => {
  let page = await open(390, { contentType: 'application/json', body: JSON.stringify({ url: 'https://site.test/paid' }) });
  await page.click('#dp-checkout-btn'); await page.waitForURL('**/paid');
  page = await open(390);
  await page.click('#dp-checkout-btn'); await page.waitForTimeout(200);
  assert.ok(await page.locator('#dp-checkout-error').isVisible());
  assert.equal(await page.locator('#dp-checkout-btn').isDisabled(), false);
});

for (const w of [320, 390, 1280]) test('nothing slides sideways and screenshots keep their shape at ' + w, SKIP, async () => {
  const page = await open(w);
  await page.evaluate(() => document.querySelectorAll('.ps').forEach(d => { d.open = true; }));
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  for (const r of await page.evaluate(() => [...document.querySelectorAll('.shot')].map(i => i.offsetWidth / i.offsetHeight))) assert.ok(Math.abs(r - 720 / 1063) < 0.03, String(r));
});

test('they can write their own habit, and nothing typed is ever run as code', SKIP, async () => {
  const page = await open(390);
  await page.click('.t1-own button'); assert.equal(await page.locator('#t1-l button').count(), 0, 'empty does nothing');
  await page.fill('#t1-mine', '<img src=x onerror=boom()> Call my sister'); await page.click('.t1-own button');
  assert.match(await page.textContent('#t1-l button'), /Call my sister/);
  assert.equal(await page.locator('#t1-l img').count(), 0);
  await page.click('#t1-l button'); await page.click('#t1-go');
  assert.equal(await page.locator('#t1-l [aria-checked="true"]').count(), 1);
  assert.ok(await page.locator('#t1-mine').isVisible(), 'and again on day 2');
  assert.deepEqual(page.errors, []);
});
