// The Basic Beast sales page in a real browser at phone size: free spots open, all taken and closed, the ring people can try,
// buying, a recording swapped in for a picture, and the copy.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const http = require('http');
const { chromium } = require('playwright-core');

const ROOT = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(ROOT, 'basic-beast.html'), 'utf8');
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.png': 'image/png', '.js': 'text/javascript', '.json': 'application/json' };

test('basic beast page: the five sections, accountable first, no half price offer, no dashes', () => {
  for (const t of ['plan', 'train', 'log', 'deficit', 'progress']) { assert.match(src, new RegExp('id="tab-' + t + '"')); assert.match(src, new RegExp('href="#tab-' + t + '"')); }
  for (const t of ['log', 'progress']) assert.ok(fs.existsSync(path.join(ROOT, 'app-img', 'web-' + t + '.jpg')));
  assert.doesNotMatch(src, /tab-today|tab-settings/);
  const hero = src.slice(src.indexOf('<section class="hero"'), src.indexOf('id="drive"'));
  assert.match(hero, /accountable/); assert.doesNotMatch(hero, /class="btn/, 'no buttons at the top');
  assert.match(src, /very small taster of what's coming in the Beast Coach app\.<\/p><a href="\/">/);
  assert.doesNotMatch(src, /\$30|half price/i, 'the half price offer is only for people already on a free month');
  assert.doesNotMatch(src, /[\u2013\u2014]/);
  assert.match(src, /One payment, 12 weeks/); assert.match(src, /You won't be charged again/); assert.doesNotMatch(src, /every 12 weeks|until you cancel/); assert.match(src, /class="deal" href="\/discipline-path"/);
  assert.match(fs.readFileSync(path.join(ROOT, 'sitemap.xml'), 'utf8'), /beastcoach\.fit\/basic-beast</);
  assert.match(fs.readFileSync(path.join(ROOT, 'free.html'), 'utf8'), /href="\/basic-beast#buy"/);
});

test('basic beast page in the browser', { timeout: 120000 }, async (t) => {
  if (!process.env.CHROME_PATH && !fs.existsSync('/usr/bin/google-chrome')) return t.skip('no browser');
  const server = http.createServer((q, r) => {
    let p = decodeURIComponent(q.url.split('?')[0]); if (p === '/') p = '/index'; let f = path.join(ROOT, p); if (!path.extname(f)) f += '.html';
    if (!f.startsWith(ROOT) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); }
    r.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' }); r.end(fs.readFileSync(f));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const shots = process.env.SHOTS;
  async function open(places, width = 390, query = '') {
    const ctx = await browser.newContext({ viewport: { width, height: width > 600 ? 900 : 844 }, reducedMotion: 'reduce' });
    const page = await ctx.newPage(); page.errors = []; page.bought = [];
    page.on('pageerror', e => page.errors.push(e.message));
    await page.route('**/rpc/free_places', r => places ? r.fulfill({ json: places, headers: { 'access-control-allow-origin': '*' } }) : r.abort());
    await page.route('**/api/coaching-checkout', r => { page.bought.push(r.request().postDataJSON()); r.fulfill({ json: { url: base + '/coaching-terms' } }); });
    await page.goto(base + '/basic-beast' + query); await page.waitForTimeout(300);
    return page;
  }
  const flat = async (page, w) => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth) <= w, 'no sideways scroll at ' + w);
  const snap = async (page, name) => { if (!shots) return;
    await page.evaluate(async () => { document.querySelectorAll('img').forEach(i => { i.loading = 'eager'; }); await Promise.all([...document.images].map(i => i.decode().catch(() => {}))); });
    await page.screenshot({ path: path.join(shots, name + '.png'), fullPage: true }); };
  try {
    await t.test('spots open: leads with the free month', async () => {
      const page = await open({ open: true, limit: 100, taken: 32, left: 68 });
      assert.equal(await page.locator('.what [data-cta]').textContent(), 'Claim my free month');
      assert.equal(await page.locator('.what [data-cta]').getAttribute('href'), '/free');
      assert.ok(await page.locator('.drive .press').isVisible(), 'Press me shows until they do');
      if (shots) { await page.locator('.eats').scrollIntoViewIfNeeded(); await page.screenshot({ path: path.join(shots, 'bb-top.png') }); }
      assert.match(await page.locator('.hero [data-spots]').textContent(), /68 of 100 free spots left/);
      for (const b of await page.locator('.eat').all()) await b.click();
      assert.ok(!(await page.locator('.drive .press').isVisible()));
      for (const [box, hit] of [['#tryForm', '#tryEg'], ['#planDemo', '[data-swap="0"]'], ['#trainDemo', '[data-ex="0"]'], ['#defDemo', '.tog [data-w]']]) {
        await page.locator(box).scrollIntoViewIfNeeded(); assert.ok(await page.locator(box + ' .press').isVisible(), box + ' says press me');
        if (shots) await page.locator(box).screenshot({ path: path.join(shots, 'tag-' + box.slice(1) + '.png') });
        await page.click(hit); assert.equal(await page.locator(box + ' .press:visible').count(), 0, box + ' stops once pressed');
      }
      assert.equal(await page.locator('#dEat').textContent(), '1,801'); assert.equal(await page.locator('#dLeft').textContent(), '323 kcal left');
      assert.equal(await page.locator('#d1').textContent(), '142g');
      await page.locator('.eat').first().click(); assert.equal(await page.locator('#dEat').textContent(), '1,389');
      await flat(page, 390); await snap(page, 'bb-phone');
      const broken = await page.evaluate(() => [...document.images].filter(i => i.complete && !i.naturalWidth).map(i => i.src)); assert.deepEqual(broken, []);
      assert.deepEqual(page.errors, []);
      await page.evaluate(() => document.getElementById('tab-plan').scrollIntoView()); await page.waitForTimeout(300);
      assert.equal(await page.locator('.menu a.on').textContent(), 'Meals', 'the menu follows the reader');
      if (shots) await page.screenshot({ path: path.join(shots, 'bb-tab.png') });
    });
    await t.test('the marker on the line: names each part once, in order, fits, and stops above the price', async () => {
      for (const w of [320, 390, 900, 1280]) {
        const page = await open(null, w); await page.waitForTimeout(100);
        const lead = await page.evaluate(() => [document.getElementById('bead').getBoundingClientRect(), document.querySelector('.hero .lead').getBoundingClientRect()].map(r => [r.top, r.left, r.right]));
        assert.ok(Math.abs(lead[0][0] - lead[1][0]) < 12 || lead[0][0] > lead[1][0], 'starts beside the first words'); assert.ok(lead[0][2] < lead[1][1], 'and does not cover them, at ' + w);
        const seen = await page.evaluate(async () => {
          const out = [], b = document.getElementById('bead'), hits = [];
          for (let y = 0; y < document.body.scrollHeight; y += 60) {
            scrollTo(0, y); await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
            const n = b.innerText.replace(/\s+/g, ' ').toLowerCase(), B = b.getBoundingClientRect(); if (n !== out.at(-1)) out.push(n);
            if (b.scrollWidth > b.clientWidth || b.querySelector('b').getBoundingClientRect().width > 46 || b.querySelector('span').getBoundingClientRect().width > 46) hits.push('too wide: ' + n);
            document.querySelectorAll('#road h2, #road .body, #road .ticks li, #road .tab-name, #road .steps li, #road .taste, #road .hero p, #road h1, #road .btn').forEach(x => { if (x.closest('.card,.way,.drive')) return; const r = x.getBoundingClientRect(); if (r.width && r.left < B.right && r.right > B.left && r.top < B.bottom && r.bottom > B.top) hits.push(n + ' covers ' + x.textContent.slice(0, 30)); });
          }
          return { out, hits: [...new Set(hits)] };
        });
        assert.deepEqual(seen.out, ['start here', 'beast ai', 'how it works', 'your meals', 'time to train', 'quick log', 'live deficit', 'the trend', 'your turn'], 'at ' + w); assert.deepEqual(seen.hits, [], 'at ' + w);
        const gap = await page.evaluate(() => document.querySelector('.deal').getBoundingClientRect().top - document.getElementById('bead').getBoundingClientRect().bottom); assert.ok(gap >= 10 && gap < 20, 'stops above the price, ' + gap);
        await flat(page, w); assert.deepEqual(page.errors, []);
      }
    });
    await t.test('Beast AI box: example, result, into the ring, and every problem', async () => {
      const page = await open({ open: true, limit: 100, taken: 32, left: 68 }); let reply, asked = [];
      await page.route('**/api/demo-ai', r => { asked.push(r.request().postDataJSON()); r.fulfill(reply); });
      await page.click('#tryGo'); assert.match(await page.locator('#tryErr').textContent(), /Type what you ate first/); assert.equal(asked.length, 0);
      await page.click('#tryEg');
      reply = { json: { name: 'Chicken <b>rice</b> and broccoli', calories: 545, protein: 61, carbs: 41, fat: 13, fibre: 5, items: [{ name: 'Chicken breast', grams: 180, calories: 297 }, { name: 'Brown rice', grams: 150, calories: 168 }], note: 'Allowed 1 teaspoon of oil.' } };
      await page.click('#tryGo'); await page.waitForSelector('#tryOut:not([hidden])');
      assert.deepEqual(asked[0], { try: true, text: '180 g of chicken breast cooked with olive oil, 150 g of brown rice, and broccoli' });
      assert.match(await page.locator('#tryOut').textContent(), /Chicken <b>rice<\/b> and broccoli545 kcal61gProtein/, 'shown as text, never as code');
      if (shots) await page.locator('#tryForm').screenshot({ path: path.join(shots, 'bb-try.png') });
      await page.click('#tryRing'); assert.equal(await page.locator('#dEat').textContent(), '545'); await flat(page, 390);
      if (shots) { await page.waitForTimeout(200); await page.screenshot({ path: path.join(shots, 'bb-ring.png') }); }
      reply = { status: 429, json: { error: 'your_limit', message: 'That is your goes.' } }; await page.click('#tryGo'); await page.waitForFunction(() => /your goes/.test(document.getElementById('tryErr').textContent));
      reply = { status: 422, json: { error: 'not_food' } }; await page.click('#tryGo'); await page.waitForFunction(() => /look like food/.test(document.getElementById('tryErr').textContent));
      assert.equal(await page.locator('#tryGo').textContent(), 'Work it out'); assert.deepEqual(page.errors, []);
    });
    await t.test('meal plan, workout and deficit can be played with', async () => {
      const page = await open({ open: true, limit: 100, taken: 32, left: 68 });
      const total = () => page.locator('#planOut .daytot b').textContent().then(x => Number(x.replace(/\D/g, '')));
      for (let d = 0; d < 7; d++) { await page.click(`[data-day="${d}"]`); const n = await total(); assert.ok(n > 1980 && n < 2270, 'day ' + d + ' is ' + n); assert.equal(await page.locator('#planOut .fold').count(), 5); }
      await page.click('[data-day="1"]'); const first = await page.locator('#planOut .fold span').first().textContent();
      await page.click('[data-swap="0"]'); assert.notEqual(await page.locator('#planOut .fold span').first().textContent(), first);
      await page.click('[data-ate="0"]'); assert.match(await page.locator('#planOut .daytot span').textContent(), /\d+ eaten/);
      for (let i = 0; i < 6; i++) { await page.click('[data-open="1"]'); await page.click('[data-swap="1"]'); await page.click('[data-open="1"]'); const n = await page.locator('#planOut .fold button span').allTextContents(); assert.notEqual(n[1], n[3], 'the two snacks differ'); }
      await page.click('[data-ex="0"]'); assert.match(await page.locator('#trainOut').textContent(), /Step by step.*Form tips.*Common mistakes.*Easier version/);
      if (shots) await page.locator('#trainDemo').screenshot({ path: path.join(shots, 'bb-train.png') });
      await page.click('[data-where="gym"]'); assert.match(await page.locator('#trainOut').textContent(), /Lat pulldown/);
      await page.click('[data-done]'); assert.match(await page.locator('[data-done]').textContent(), /240 kcal burnt/);
      assert.equal(await page.locator('#eGap').textContent(), '990'); await page.locator('.tog [data-k="610"]').click();
      // 1717.5 x 1.15 = 1975 a day. At 3pm: 1234 body + 274 steps - 1130 food = 378.
      assert.equal(await page.locator('#eGap').textContent(), '380'); assert.match(await page.locator('#eSay').textContent(), /under.*3pm/);
      await page.locator('.tog [data-w]').click(); assert.equal(await page.locator('#eGap').textContent(), '620');
      await page.locator('#sTime').fill('7'); assert.match(await page.locator('#eSay').textContent(), /over.*7am/);
      await page.locator('#sTime').fill('24'); assert.match(await page.locator('#eSay').textContent(), /midnight/);
      await flat(page, 390); assert.deepEqual(page.errors, []);
    });
    await t.test('the end: when free months are open they come first, and buying is still right there', async () => {
      const page = await open({ open: true, limit: 100, taken: 32, left: 68 });
      const say = await page.locator('#start').innerText(); assert.match(say, /no card needed/i); assert.match(say, /68 of 100 free spots left/); assert.ok(say.indexOf('$0') < say.indexOf('$60'));
      assert.ok(await page.locator('#bName').isVisible()); assert.equal(await page.locator('#buyTitle').textContent(), 'Or start right now'); assert.ok(await page.locator('.faq [data-free]').first().isVisible());
      assert.match(await (await open({ open: true, limit: 10, taken: 3, left: 7 })).locator('#freeWay [data-spots]').textContent(), /^7 free spots left right now$/);
    });
    await t.test('typing a meal: nothing on the page moves when the box is tapped or typed in', async () => {
      const page = await open({ open: true, limit: 100, taken: 32, left: 68 });
      assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).scrollBehavior), 'auto', 'smooth scrolling fights the phone keyboard');
      await page.locator('#tryText').scrollIntoViewIfNeeded();
      const spot = () => page.evaluate(() => [window.scrollY, document.getElementById('tryText').getBoundingClientRect().top, document.documentElement.scrollHeight]);
      const before = await spot(); await page.click('#tryText'); assert.deepEqual(await spot(), before);
      await page.setViewportSize({ width: 390, height: 500 }); await page.waitForTimeout(200); const small = await spot();
      await page.keyboard.type('two eggs on toast'); await page.waitForTimeout(200); assert.deepEqual(await spot(), small);
      await page.setViewportSize({ width: 390, height: 844 });
      await page.locator('.menu a').nth(3).click(); await page.waitForTimeout(300);
      const top = await page.evaluate(() => document.getElementById('tab-deficit').getBoundingClientRect().top); assert.ok(Math.abs(top - 136) < 3, 'menu links still land, at ' + top);
    });
    await t.test('closed, all taken, or the count cannot load: the page sells it, and says nothing about free', async () => {
      for (const p of [{ open: false, limit: 10, taken: 1, left: 9 }, { open: true, limit: 100, taken: 100, left: 0 }, null]) {
        const page = await open(p); for (const b of await page.locator('[data-cta]').all()) { assert.equal(await b.textContent(), 'Get 12 weeks for $60'); assert.equal(await b.getAttribute('href'), '#buy'); }
        assert.doesNotMatch(await page.locator('main').innerText(), /free month|waiting list|free spot|48 hour/i); assert.ok(await page.locator('#bName').isVisible()); assert.match(await page.locator('#start').innerText(), /\$60 AUD/);
        await page.locator('.what [data-cta]').click(); await page.waitForTimeout(200); const top = await page.evaluate(() => document.getElementById('buy').getBoundingClientRect().top); assert.ok(top > 0 && top < 300, 'lands on the price, at ' + top);
        if (shots && p && !p.open) await snap(page, 'bb-sale'); assert.deepEqual(page.errors, []);
      }
    });
    await t.test('buying: checks every box, then goes to payment', async () => {
      const page = await open({ open: true, limit: 100, taken: 100, left: 0 });
      await page.click('#bGo'); assert.equal(await page.locator('#bErr').textContent(), 'Enter your name.');
      await page.fill('#bName', 'Alex Smith'); await page.fill('#bEmail', 'alex@example.com');
      await page.click('#bGo'); assert.match(await page.locator('#bErr').textContent(), /agree to the terms/);
      await page.check('#bTerms'); await page.click('#bGo'); assert.match(await page.locator('#bErr').textContent(), /health information/);
      await page.check('#bHealth'); assert.equal(page.bought.length, 0);
      await flat(page, 390); if (shots) await page.locator('#buy').screenshot({ path: path.join(shots, 'bb-buy.png') });
      await page.click('#bGo'); await page.waitForURL('**/coaching-terms');
      assert.deepEqual(page.bought, [{ plan: 'basic', from: 'basic-beast', name: 'Alex Smith', email: 'alex@example.com', agreeTerms: true, agreeHealth: true, news: false }]);
      const back = await open({ open: true, limit: 100, taken: 100, left: 0 }, 390, '?checkout=cancelled#buy');
      assert.match(await back.locator('#bErr').textContent(), /Nothing has been charged/);
    });
    await t.test('a missing recording falls back to the picture; small phones and desktop fit', async () => {
      const ctx = await browser.newContext(); const page = await ctx.newPage();
      await page.route('**/basic-beast', async r => r.fulfill({ contentType: 'text/html', body: src.replace('data-tab="progress"', 'data-tab="progress" data-video="/app-img/none.mp4"').replace('data-tab="log"', 'data-tab="log" data-video="/app-img/smart-logging.mp4"') }));
      await page.goto(base + '/basic-beast'); await page.locator('#tab-progress').scrollIntoViewIfNeeded(); await page.waitForTimeout(800);
      assert.equal(await page.locator('#tab-progress figure img').count(), 1); assert.equal(await page.locator('#tab-log figure video').count(), 1);
      await flat(await open({ open: true, limit: 100, taken: 32, left: 68 }, 320), 320);
      const wide = await open({ open: true, limit: 100, taken: 32, left: 68 }, 1280); await flat(wide, 1280); await snap(wide, 'bb-desktop');
    });
  } finally { await browser.close(); server.close(); }
});
