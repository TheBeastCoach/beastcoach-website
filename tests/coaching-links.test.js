// Static checks for the coaching links: the menu's "Work With Me" sits before Dashboard, the App Beta tile is back,
// and the changed copy has no em or en dashes. Plain file checks; no browser needed.
// Run with: node --test tests/coaching-links.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

for (const f of ['index.html', 'beast-challenge.html']) {
  test(`${f}: the menu has Work With Me, placed before Dashboard`, () => {
    const html = read(f);
    const w = html.indexOf('href="/work-with-me">Work With Me');
    const d = html.indexOf('href="/dashboard">Dashboard');
    assert.ok(w > -1, 'Work With Me links to /work-with-me');
    assert.ok(d > -1, 'the Dashboard link is still there');
    assert.ok(w < d, 'Work With Me comes before Dashboard');
  });
}

test('dashboard.html: the App Beta tile is back, and the hire tile links to /coaching with the agreed copy', () => {
  const html = read('dashboard.html');
  assert.match(html, /id="appBetaTile" href="\/#early-access"/);
  assert.match(html, /id="hireCoachTile" href="\/work-with-me"/);
  assert.match(html, /Hire me as your personal coach/);
  assert.match(html, /4 options available/);
});

test('the changed pages have no em or en dashes', () => {
  for (const f of ['dashboard.html', 'index.html', 'beast-challenge.html']) {
    const html = read(f);
    const menuAndTile = html.slice(html.indexOf('Work With Me') - 100, html.indexOf('Work With Me') + 100);
    assert.doesNotMatch(menuAndTile, /[—–]/, f + ' menu');
  }
  const hire = read('dashboard.html').match(/<a class="tile coach-tile" id="hireCoachTile"[\s\S]*?<\/a>/)[0];
  assert.doesNotMatch(hire, /[—–]/, 'the hire tile copy');
});

// ---------------------------------------------------------------------------
// The homepage switch (Dec 2026): / is the app page, the coaching sales page is /work-with-me, /app and /coaching redirect (301).
// ---------------------------------------------------------------------------
const vercel = JSON.parse(read('vercel.json'));

test('/coaching and /coaching.html redirect to /work-with-me, and /app to /, permanently (301)', () => {
  const r = vercel.redirects || [];
  const hit = src => r.find(x => x.source === src);
  assert.deepEqual([hit('/coaching').destination, hit('/coaching').statusCode], ['/work-with-me', 301]);
  assert.deepEqual([hit('/coaching.html').destination, hit('/coaching.html').statusCode], ['/work-with-me', 301]);
  assert.deepEqual([hit('/app').destination, hit('/app').statusCode], ['/', 301]);
});

test('the coaching sales page is at /work-with-me, with its own canonical and social tags', () => {
  const html = read('work-with-me.html');
  assert.match(html, /<title>Online coaching with Stefan \| Beast Coach<\/title>/);
  assert.match(html, /<link rel="canonical" href="https:\/\/www\.beastcoach\.fit\/work-with-me">/);
  assert.match(html, /<meta property="og:url" content="https:\/\/www\.beastcoach\.fit\/work-with-me">/);
  assert.match(html, /<meta property="og:title" content="Online coaching with Stefan \| Beast Coach">/);
  assert.match(html, /<meta name="description" content="Online coaching with Stefan/);
});

test('the app page is the homepage (index.html), with its canonical, and keeps its title', () => {
  const html = read('index.html');
  assert.match(html, /<link rel="canonical" href="https:\/\/www\.beastcoach\.fit\/">/);
  assert.match(html, /<title>The Beast Coach app \| Beast Coach<\/title>/);
  assert.match(html, /id="early-access"/, 'the early access anchor works on /');
});

test('old app anchors on /work-with-me are sent on to / with the anchor (the hash never reaches a server)', () => {
  const html = read('work-with-me.html');
  assert.match(html, /APP_ANCHORS = \["early-access", "features", "pricing"/);
  assert.match(html, /window\.location\.replace\("\/#" \+ h\)/);
});

test('/work-with-me passes sign-in and sign-up links on to the homepage', () => {
  assert.match(read('work-with-me.html'), /access_token=\|refresh_token=\|type=recovery\|token_hash=\|\[\?&\]code=/);
});

test('the site menu on the homepage, the app and the shared-header pages: Work With Me, The App, then the rest', () => {
  for (const f of ['work-with-me.html', 'index.html', 'about.html', 'features.html', 'privacy.html', 'beast-challenge.html']) {
    const html = read(f);
    // the first match of each link in the page (the homepage marks its own item with aria-current)
    const at = re => { const m = re.exec(html); return m ? m.index : -1; };
    const w = at(/href="\/work-with-me"[^>]*>Work With Me/), a = at(/href="\/"[^>]*>The App/), d = at(/href="\/dashboard"[^>]*>Dashboard/);
    assert.ok(w > -1 && a > -1 && d > -1, f + ' has Work With Me, The App and Dashboard');
    assert.ok(w < a && a < d, f + ': Work With Me, then The App, then Dashboard');
  }
});

test('no page still links to /coaching or to work-with-me.html (the old homepage file)', () => {
  const files = fs.readdirSync(ROOT).filter(f => f.endsWith('.html') && f !== 'coach.html');
  for (const f of files) {
    const html = read(f);
    assert.doesNotMatch(html, /href="\/coaching"/, f + ' links to /coaching');
    assert.doesNotMatch(html, /href="index\.html/, f + ' links to work-with-me.html');
  }
});

test('the coaching checkout returns to /work-with-me, not /coaching', () => {
  assert.match(read('api/coaching-checkout.js'), /cancel_url: .*site \+ '\/work-with-me\?checkout=cancelled#plans'/);
});

// ---------------------------------------------------------------------------
// Homepage polish: the menu shows only the five main items and a See plans button; the portal screenshots are
// never cropped (no object-fit: cover, and the frames are at most 300px wide).
// ---------------------------------------------------------------------------
test('the homepage menu: Work With Me, The App, Discipline Path, Recipes, Dashboard, and a green See plans button (no Get Early Access)', () => {
  const html = read('work-with-me.html');
  const desktop = html.match(/<div class="site-nav-links">([\s\S]*?)<\/div>/)[1];
  const mobile = html.match(/<div class="site-nav-mobile" id="siteMenu">([\s\S]*?)<\/div>/)[1];
  for (const menu of [desktop, mobile]) {
    const labels = [...menu.matchAll(/<a [^>]*>([^<]+)<\/a>/g)].map(m => m[1]);
    assert.deepEqual(labels, ['Work With Me', 'The App', 'Discipline Path', 'Recipes', 'Dashboard', 'See plans']);
    assert.doesNotMatch(menu, /Features|Our Story|Privacy|Get Early Access/);
  }
  assert.match(desktop, /<a href="#plans" class="site-nav-cta">See plans<\/a>/);
  assert.match(html, /#plans\{scroll-margin-top:72px\}/, 'the fixed menu does not cover the plans heading');
});

test('the portal screenshots show in full: no object-fit cover, and the frames are at most 300px wide', () => {
  const html = read('work-with-me.html');
  // The portal screenshots (and the frames they sit in) are never cropped. The founder photo is a portrait, not a screenshot.
  const shots = [...html.matchAll(/<img [^>]*coach-img\/portal\/[^>]*>/g)].map(m => m[0]);
  assert.equal(shots.length, 8, 'the eight portal screenshots are on the page');
  shots.forEach(t => assert.doesNotMatch(t, /object-fit:\s*cover/, 'not cropped: ' + t.slice(0, 80)));
  assert.doesNotMatch(html.match(/\.phone img\{[^}]*\}/)[0], /cover/);
  assert.match(html, /\.phone img\{display:block;width:100%;height:auto;border-radius:30px;object-fit:contain\}/);
  assert.match(html, /\.phone\{box-sizing:border-box;width:100%/);
  assert.match(html, /\.portal-item\{flex:0 0 min\(74vw,300px\)/);
  assert.match(html, /@media \(min-width:900px\)\{[\s\S]*?\.phone\{max-width:300px;margin:0 auto\}/);
});
