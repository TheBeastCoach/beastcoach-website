// Analytics hub (/analytics): coach-only tables, the timer's jobs (stories, daily, audience, backfill),
// pausing on Meta's rate limit, and auto-reply DMs waiting and retrying instead of failing.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const Analytics = require('../api/_analytics.js');
const Content = require('../api/_content.js');

test('analytics SQL: coach reads, nothing for anon, server-only writes, DM attempts column', () => {
  const sql = fs.readFileSync(path.join(ROOT, 'supabase', 'analytics.sql'), 'utf8');
  for (const t of ['ig_daily', 'ig_audience', 'ig_stories', 'ig_analytics_state']) {
    assert.match(sql, new RegExp('alter table public\\.' + t + ' enable row level security'));
    assert.match(sql, new RegExp('on public\\.' + t + ' for select to authenticated using \\(public\\.is_coach\\(\\)\\)'));
  }
  assert.match(sql, /revoke all on public\.ig_daily, public\.ig_audience, public\.ig_stories, public\.ig_analytics_state from anon/);
  assert.match(sql, /grant select on public\.ig_daily, public\.ig_audience, public\.ig_stories, public\.ig_analytics_state to authenticated;/);
  assert.doesNotMatch(sql, /grant (insert|update|delete)/, 'only the server writes');
  assert.match(sql, /alter table public\.ig_queue add column if not exists attempts int not null default 0/);
});

test('analytics page: noindex, coach sign-in, no secrets, no dashes, in every admin switch', () => {
  const h = fs.readFileSync(path.join(ROOT, 'analytics.html'), 'utf8');
  assert.match(h, /<meta name="robots" content="noindex, nofollow">/);
  assert.match(h, /AdminCommon\.start\(\{ page: 'analytics'/);
  assert.doesNotMatch(h, /service_role|sb_secret_/);
  assert.doesNotMatch(h, /\u2014|\u2013/);
  assert.match(fs.readFileSync(path.join(ROOT, 'admin-common.js'), 'utf8'), /a\('analytics', '\/analytics', 'Analytics'\)/);
  const coach = fs.readFileSync(path.join(ROOT, 'coach.html'), 'utf8');
  assert.match(coach, /<a href="\/analytics">Analytics<\/a><\/nav>/);
  assert.match(coach, /\['replies', 'emails', 'content', 'analytics', 'admin'\]\.includes\(next\)/);
  assert.match(fs.readFileSync(path.join(ROOT, 'admin.html'), 'utf8'), /href="\/analytics"/);
});

test('analytics: Melbourne day boundaries, daylight saving included', () => {
  const iso = d => new Date(Analytics.dayStart(d) * 1000).toISOString();
  assert.equal(iso('2026-12-26'), '2026-12-25T13:00:00.000Z');   // AEDT +11
  assert.equal(iso('2026-07-01'), '2026-06-30T14:00:00.000Z');   // AEST +10
  assert.equal(iso('2026-04-05'), '2026-04-04T13:00:00.000Z');   // the night daylight saving ends
  assert.equal(iso('2026-04-06'), '2026-04-05T14:00:00.000Z');
  assert.equal(Analytics.addDay('2026-12-31', 1), '2027-01-01');
  assert.equal(Analytics.addDay('2027-03-01', -1), '2027-02-28');
});

test('analytics: what counts as Meta\'s rate limit', () => {
  const err = (code, message) => ({ ok: false, status: 400, body: { error: { code, message } } });
  assert.equal(Analytics.rateLimited(err(4, 'Application request limit reached')), true);
  assert.equal(Analytics.rateLimited(err(17, 'User request limit reached')), true);
  assert.equal(Analytics.rateLimited(err(613, 'Calls to this api have exceeded the rate limit.')), true);
  assert.equal(Analytics.rateLimited({ ok: false, status: 429, body: null }), true);
  assert.equal(Analytics.rateLimited(err(100, 'Invalid parameter')), false);
  assert.equal(Analytics.rateLimited(err(10, 'Application does not have permission')), false);
});

/* ------------------------------------------------------------------ a fake Supabase (the timer's tables) */
function fakeSupabase(initialState) {
  const db = { state: Object.assign({}, initialState || {}), daily: {}, audience: [], stories: {}, uploads: [], queue: [], calls: [] };
  const orig = global.fetch;
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service';
  global.fetch = async (url, opts) => {
    url = String(url); opts = opts || {};
    const method = opts.method || 'GET';
    const json = (b, status) => ({ ok: (status || 200) < 400, status: status || 200, headers: { get: () => 'application/json' }, text: async () => JSON.stringify(b), json: async () => b });
    if (url.includes('/storage/v1/object/')) { db.uploads.push(url.split('/storage/v1/object/')[1]); return json({ Key: 'x' }); }
    if (url.startsWith('https://cdn.example/')) return { ok: true, status: 200, headers: { get: () => 'image/jpeg' }, arrayBuffer: async () => new ArrayBuffer(4) };
    const m = /\/rest\/v1\/([^?]+)(\?.*)?$/.exec(url);
    if (!m) return orig(url, opts);
    const table = m[1], q = m[2] || '';
    const body = opts.body ? JSON.parse(opts.body) : null;
    db.calls.push(method + ' ' + table + q);
    if (table === 'ig_analytics_state') {
      if (method === 'GET') return json(Object.entries(db.state).map(([key, value]) => ({ key, value })));
      db.state[body.key] = body.value; return json(null, 201);
    }
    if (table === 'ig_daily') {
      if (method === 'GET') return json(Object.keys(db.daily).map(day => ({ day })));
      if (method === 'POST') { db.daily[body.day] = Object.assign(db.daily[body.day] || {}, body); return json(null, 201); }
      if (method === 'PATCH') { const day = /day=eq\.([\d-]+)/.exec(q)[1]; if (db.daily[day]) Object.assign(db.daily[day], body); return json(null, 204); }
    }
    if (table === 'ig_audience') { db.audience.push(body); return json(null, 201); }
    if (table === 'ig_stories') {
      if (method === 'GET') return json(Object.values(db.stories).map(s => ({ media_id: s.media_id, thumb_path: s.thumb_path || null })));
      db.stories[body.media_id] = Object.assign(db.stories[body.media_id] || {}, body); return json(null, 201);
    }
    return json([]);
  };
  db.restore = () => { global.fetch = orig; };
  return db;
}
const okData = data => ({ ok: true, status: 200, body: { data } });
const igStub = graph => ({ graph, igAccount: async () => ({ base: 'https://g', accounts: [{ id: '17841', username: 'stefanhealth_' }] }) });

test('analytics timer: first job is stories; saves numbers, kept-watching navigation and a private copy of the picture', async () => {
  process.env.IG_ACCESS_TOKEN = 'tok';
  const db = fakeSupabase();
  try {
    const graph = async url => {
      if (url.includes('/stories?')) return okData([{ id: '999', media_type: 'IMAGE', media_url: 'https://cdn.example/a.jpg', timestamp: '2026-12-26T08:00:00+0000', permalink: 'https://instagram.com/s/1' }]);
      if (url.includes('metric=navigation')) return okData([{ name: 'navigation', total_value: { value: 100, breakdowns: [{ results: [{ dimension_values: ['TAP_FORWARD'], value: 60 }, { dimension_values: ['TAP_EXIT'], value: 9 }, { dimension_values: ['SWIPE_FORWARD'], value: 3 }] }] } }]);
      if (url.includes('/999/insights')) return okData([{ name: 'reach', values: [{ value: 1820 }] }, { name: 'replies', values: [{ value: 14 }] }, { name: 'views', values: [{ value: 2100 }] }]);
      throw new Error('unexpected ' + url);
    };
    const out = await Analytics.tick(igStub(graph), Date.parse('2026-12-26T09:00:00Z'));
    assert.deepEqual(out, { stories: 1 });
    const s = db.stories['999'];
    assert.equal(s.insights.reach, 1820);
    assert.equal(s.insights.replies, 14);
    assert.deepEqual(s.insights.navigation, { tap_forward: 60, tap_exit: 9, swipe_forward: 3 });
    assert.equal(s.thumb_path, 'stories/999.jpg');
    assert.deepEqual(db.uploads, ['content-images/stories/999.jpg']);
    assert.ok(db.state.stories_at, 'remembers when stories were last saved');
  } finally { db.restore(); }
});

test('analytics timer: daily job saves the last 3 days, follows and unfollows, followers and true 7 and 30 day reach; skips a metric Instagram refuses', async () => {
  process.env.IG_ACCESS_TOKEN = 'tok';
  const now = Date.parse('2026-12-26T09:00:00Z');   // 8pm in Melbourne
  const db = fakeSupabase({ stories_at: new Date(now - 60000).toISOString() });
  try {
    const seen = [];
    const graph = async url => {
      seen.push(url);
      if (url.includes('fields=followers_count')) return { ok: true, status: 200, body: { followers_count: 24081, media_count: 209, username: 'stefanhealth_' } };
      if (url.includes('metric=follows_and_unfollows')) return okData([{ name: 'follows_and_unfollows', total_value: { breakdowns: [{ results: [{ dimension_values: ['FOLLOWER'], value: 70 }, { dimension_values: ['NON_FOLLOWER'], value: 20 }] }] } }]);
      if (url.includes('metric=reach,accounts_engaged&')) return okData([{ name: 'reach', total_value: { value: 500000 } }, { name: 'accounts_engaged', total_value: { value: 40000 } }]);
      const ms = /metric=([\w,]+)&/.exec(url)[1].split(',');
      if (ms.includes('website_clicks')) return { ok: false, status: 400, body: { error: { code: 100, message: 'website_clicks is not available' } } };
      return okData(ms.map(name => ({ name, total_value: { value: 10 } })));
    };
    const out = await Analytics.tick(igStub(graph), now);
    assert.deepEqual(out, { daily: 3 });
    assert.deepEqual(Object.keys(db.daily).sort(), ['2026-12-23', '2026-12-24', '2026-12-25']);
    const y = db.daily['2026-12-25'];
    assert.equal(y.data.views, 10);
    assert.equal(y.data.website_clicks, undefined);
    assert.equal(y.data.follows, 70);
    assert.equal(y.data.unfollows, 20);
    assert.equal(y.followers, 24081);
    assert.deepEqual(db.state.bad_metrics, ['website_clicks'], 'remembered, so later days ask without it');
    assert.equal(db.state.followers.username, 'stefanhealth_');
    assert.equal(db.state.windows.w7.reach, 500000);
    assert.equal(db.state.daily_day, '2026-12-26');
    // After the first day found the bad metric, the next days asked for the rest in one go.
    const combined = seen.filter(u => u.includes('metric=views,') && !u.includes('website_clicks'));
    assert.equal(combined.length, 2);
  } finally { db.restore(); }
});

test('analytics timer: backfill fills the newest missing days first, 2 at a time', async () => {
  process.env.IG_ACCESS_TOKEN = 'tok';
  const now = Date.parse('2026-12-26T09:00:00Z');
  const db = fakeSupabase({ stories_at: new Date(now).toISOString(), daily_day: '2026-12-26', audience_at: new Date(now).toISOString() });
  db.daily['2026-12-25'] = { day: '2026-12-25' }; db.daily['2026-12-24'] = { day: '2026-12-24' };
  try {
    const graph = async url => okData([{ name: 'views', total_value: { value: 3 } }]);
    const out = await Analytics.tick(igStub(graph), now);
    assert.deepEqual(out, { backfill: 2 });
    assert.ok(db.daily['2026-12-23'] && db.daily['2026-12-22']);
    assert.equal(db.state.backfill.left, 85);
    // A minute later it waits (every 3 minutes).
    assert.deepEqual(await Analytics.tick(igStub(graph), now + 60000), { idle: true });
  } finally { db.restore(); }
});

test('analytics timer: Meta\'s rate limit pauses every job for 30 minutes', async () => {
  process.env.IG_ACCESS_TOKEN = 'tok';
  const now = Date.parse('2026-12-26T09:00:00Z');
  const db = fakeSupabase();
  try {
    const graph = async () => ({ ok: false, status: 400, body: { error: { code: 4, message: 'Application request limit reached' } } });
    assert.deepEqual(await Analytics.tick(igStub(graph), now), { paused: 'rate limit' });
    assert.equal(db.state.pause_until, new Date(now + 30 * 60000).toISOString());
    const out = await Analytics.tick(igStub(async () => { throw new Error('should not call'); }), now + 10 * 60000);
    assert.ok(out.paused);
  } finally { db.restore(); }
});

test('analytics timer: weekly audience saves age, gender, country and city', async () => {
  process.env.IG_ACCESS_TOKEN = 'tok';
  const now = Date.parse('2026-12-26T09:00:00Z');
  const db = fakeSupabase({ stories_at: new Date(now).toISOString(), daily_day: '2026-12-26' });
  try {
    const graph = async url => {
      const b = /breakdown=(\w+)/.exec(url)[1];
      return okData([{ name: 'follower_demographics', total_value: { breakdowns: [{ results: [{ dimension_values: [b === 'gender' ? 'M' : 'x'], value: 5 }, { dimension_values: [b === 'gender' ? 'F' : 'y'], value: 9 }] }] } }]);
    };
    assert.deepEqual(await Analytics.tick(igStub(graph), now), { audience: 4 });
    assert.deepEqual(db.audience.map(a => a.breakdown), ['age', 'gender', 'country', 'city']);
    assert.deepEqual(db.audience[1].data, [{ k: 'F', v: 9 }, { k: 'M', v: 5 }], 'biggest first');
  } finally { db.restore(); }
});

test('content hub: recent reels refresh daily, older reels weekly (for the reel rankings)', () => {
  const since = '2026-09-27', now = Date.parse('2026-12-26T09:00:00Z');
  assert.equal(Content.refreshDue({ insights_at: null, posted_on: '2025-01-01' }, since, now), true);
  assert.equal(Content.refreshDue({ insights_at: '2026-12-26T01:00:00Z', posted_on: '2026-12-20' }, since, now), false);
  assert.equal(Content.refreshDue({ insights_at: '2026-12-25T01:00:00Z', posted_on: '2026-12-20' }, since, now), true);
  assert.equal(Content.refreshDue({ insights_at: '2026-12-22T01:00:00Z', posted_on: '2025-06-01' }, since, now), false);
  assert.equal(Content.refreshDue({ insights_at: '2026-12-18T01:00:00Z', posted_on: '2025-06-01' }, since, now), true);
});

test('auto replies: a DM refused for Meta\'s rate limit goes back in the queue to try later, with no comment reply yet', async () => {
  const ig = require('../api/instagram.js');
  assert.equal(ig.retryDelayMs(1), 15 * 60000);
  assert.equal(ig.retryDelayMs(3), 60 * 60000);
  process.env.IG_VERIFY_TOKEN = 'key'; process.env.IG_ACCESS_TOKEN = 'tok-retry'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'svc';
  const orig = global.fetch;
  const patches = [], posted = [];
  global.fetch = async (url, opts) => {
    url = String(url); opts = opts || {};
    const method = opts.method || 'GET';
    const json = (b, status) => ({ ok: (status || 200) < 400, status: status || 200, text: async () => JSON.stringify(b), json: async () => b });
    if (url.includes('assigned_instagram_accounts')) return json({ data: [{ id: '17841', username: 'stefanhealth_' }] });
    if (url.endsWith('/17841/messages')) { posted.push('dm'); return json({ error: { code: 4, message: 'Application request limit reached' } }, 400); }
    if (url.includes('/replies')) { posted.push('reply'); return json({ id: 'r' }); }
    if (url.includes('/rest/v1/ig_queue')) {
      if (method === 'GET') return json([{ id: 5, comment_id: 'c1', rule_id: 1, attempts: 0, ig_rules: { dm_text: 'Here you go', reply_on: true, replies: ['Sent!'], active: true } }]);
      if (method === 'PATCH') { const b = JSON.parse(opts.body); patches.push(b); return json(b.status === 'sending' ? [{ id: 5 }] : null); }
    }
    return json([]);
  };
  try {
    const r = { code: 0, body: null, setHeader() {}, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
    await ig({ method: 'GET', headers: {}, query: { action: 'run', key: 'key' } }, r);
    assert.equal(r.code, 200);
    assert.equal(r.body.retry, 1);
    assert.equal(r.body.failed, 0);
    assert.deepEqual(posted, ['dm'], 'no comment reply until the DM goes');
    const back = patches.find(p => p.status === 'queued');
    assert.equal(back.attempts, 1);
    assert.match(back.error, /rate limit/);
    assert.ok(Date.parse(back.send_at) > Date.now() + 14 * 60000);
    assert.deepEqual(r.body.analytics, { skipped: 'rate limit' });
  } finally { global.fetch = orig; }
});
