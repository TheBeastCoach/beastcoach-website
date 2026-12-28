// The Discipline Path sales page: the promises, the things people can press, the day marker, and the checkout.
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
  assert.doesNotMatch(html, /every monday|free for life|lifetime access/i);
});

test('the seven sections run from day 1 to day 90 with no gaps', () => {
  const s = [...html.matchAll(/class="st[^"]*" id="s\d" data-a="(\d+)" data-z="(\d+)">\s*<div class="tx"><p class="dy">Days (\d+) to (\d+)</g)].map(m => m.slice(1).map(Number));
  assert.equal(s.length, 7); assert.equal(s[0][0], 1); assert.equal(s[6][1], 90);
  s.forEach(([a, z, x, y], i) => { assert.deepEqual([a, z], [x, y]); if (i) assert.equal(a, s[i - 1][1] + 1); });
});

test('Basic Beast is described the way it really works, and matches its own price and the terms', () => {
  assert.match(html, /12 weeks of Basic Beast/); assert.match(html, /\$60 AUD for 12 weeks/); assert.match(html, /ends by itself/);
  assert.match(fs.readFileSync(path.join(ROOT, 'basic-beast.html'), 'utf8'), /One payment, 12 weeks/); assert.match(fs.readFileSync(path.join(ROOT, 'terms.html'), 'utf8'), /includes 12 weeks of Basic Beast/);
});

test('it does not give the method away', () => {
  for (const x of [/same plain meal/i, /plain (food|meal)/i, /chicken and rice/i, /7 days of/i, /promise in the fridge/i]) assert.doesNotMatch(html, x);
});

test('no years on the page, and no quiz at the top', () => {
  assert.doesNotMatch(html.split('<main>')[1].split('</main>')[0], /\b2[0-9] years|many years|over years|id="when"/); assert.match(html, /My own result\. Yours will be different/); assert.match(html, /exactly what this plan is for/);
});

test('logging a lunch adds up and teaches something each time', SKIP, async () => {
  const page = await open(390), n = () => page.textContent('#lunch-n'), row = i => page.locator('#logs button').nth(i), said = new Set();
  const want = ['250', '285', '405', '675']; for (let i = 0; i < 4; i++) { await row(i).click(); assert.equal(await n(), want[i]); said.add(await page.textContent('#learn p')); } assert.equal(said.size, 4);
  assert.match([...said][3], /more calories than the chicken/); await page.click('[data-l="swap"]'); assert.equal(await n(), '495'); assert.match(await page.textContent('#learn'), /180 calories less/); assert.match(await row(3).textContent(), /1 spoon/);
  await page.click('[data-l="again"]'); assert.equal(await n(), '0'); await row(3).focus(); await page.keyboard.press('Enter'); assert.equal(await n(), '270', 'works from a keyboard, in any order'); await row(3).click(); assert.equal(await n(), '0', 'tap again to take it off');
  assert.deepEqual(page.errors, []);
});

test('every room and every answer at dinner says something', SKIP, async () => {
  const page = await open(390), seen = new Set();
  for (let i = 0; i < 6; i++) { await page.locator('.house g').nth(i).click(); seen.add(await page.textContent('#home-q')); assert.equal(await page.locator('.house [aria-pressed="true"]').count(), 1); assert.ok((await page.textContent('#home-a')).length > 40); }
  assert.equal(seen.size, 6);
  await page.locator('.house g').first().focus(); await page.keyboard.press('Enter'); assert.match(await page.textContent('#home-q'), /wake up/);
  for (let i = 0; i < 3; i++) { const b = page.locator('#chat-o button').nth(i); await b.click(); assert.equal(await page.textContent('.bub.me'), await b.textContent()); }
  assert.deepEqual(page.errors, []);
});

test('the marker starts under the photo, says what they are reading, then counts from day 1 to 90', SKIP, async () => {
  for (const [w, h] of [[320, 600], [390, 760], [390, 900], [1280, 760]]) {
    const page = await open(w); await page.setViewportSize({ width: w, height: h }); await page.waitForTimeout(100);
    const at = await page.evaluate(() => [document.getElementById('bead').getBoundingClientRect().top, document.querySelector('.dh-ph').getBoundingClientRect().bottom]); assert.ok(at[0] >= at[1], 'below the photo');
    const seen = await page.evaluate(async () => {
      document.documentElement.style.scrollBehavior = 'auto'; const out = [], way = document.getElementById('way'), b = document.getElementById('bead');
      for (let y = 0; y < way.offsetHeight + 100; y += 60) { scrollTo(0, y); await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); out.push(b.innerText.replace(/\s+/g, ' ').toLowerCase()); }
      return out;
    });
    const steps = seen.filter((x, i) => x !== seen[i - 1]), days = steps.filter(x => x.startsWith('day ')).map(x => +x.slice(4));
    assert.deepEqual(steps.slice(0, 5), ['start here', 'bad days', 'my story', 'the plan', 'day 1'], w + 'x' + h); assert.equal(steps.length, 4 + days.length, 'days never go back to words'); assert.equal(days.at(-1), 90); days.forEach((d, i) => assert.ok(!i || d > days[i - 1], days.join(' ')));
    const over = await page.evaluate(() => { const b = document.getElementById('bead'); return b.scrollWidth > b.clientWidth; }); assert.equal(over, false); assert.deepEqual(page.errors, []);
  }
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
  await page.locator('#chat-o button').last().click();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const shots = await page.evaluate(() => [...document.querySelectorAll('.shot')].map(i => i.offsetWidth / i.offsetHeight));
  assert.equal(shots.length, 5); shots.forEach((r, i) => assert.ok(Math.abs(r - (i < 3 ? 375 / 760 : 590 / 1276)) < 0.03, String(r)));
});

test('an arrow points at everything they can try, and goes once they have', SKIP, async () => {
  const page = await open(390), left = () => page.locator('.nud:not(.gone)').count();
  assert.equal(await left(), 3);
  await page.locator('.house g').nth(1).click(); await page.locator('#chat-o button').first().click();
  await page.locator('#logs button').first().click();
  assert.equal(await left(), 0); assert.deepEqual(page.errors, []);
});
