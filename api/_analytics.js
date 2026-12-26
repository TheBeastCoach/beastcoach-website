// Analytics hub (/analytics): saves Instagram numbers so the page can show history Instagram itself forgets.
// Routed through api/instagram.js (Vercel's free plan allows 12 server functions); the page reads the tables
// directly under the coach-only rules in supabase/analytics.sql.
//
// The every-minute timer (action=run) calls tick(), which does at most one job per run:
//   stories   every hour: each live story's numbers (stories disappear after 24 hours), plus a copy of its picture
//   daily     once a Melbourne day: the last 3 full days (Instagram settles numbers over 48 hours), the follower
//             count, and true 7 and 30 day reach (reach counts each person once, so days can't be added up)
//   audience  once a week: followers by age, gender, country and city
//   backfill  until done: the days back to 89 days ago, 2 days every 3 minutes (Instagram keeps 90 days)
// If Meta says we are calling too much, everything waits 30 minutes.
const { svc, SUPABASE_URL } = require('./_coaching.js');

const DAY_METRICS = ['views', 'reach', 'profile_views', 'website_clicks', 'profile_links_taps', 'accounts_engaged', 'total_interactions', 'likes', 'comments', 'saves', 'shares'];
const STORY_METRICS = ['reach', 'views', 'replies', 'shares', 'total_interactions', 'follows', 'profile_visits'];
const AUDIENCE = ['age', 'gender', 'country', 'city'];
const BACKFILL_DAYS = 89;
const HOUR = 3600000;

class RateLimited extends Error {}

/* ------------------------------------------------------------------ dates (Melbourne days) */
function melbourneDay(t) { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Melbourne' }).format(t ? new Date(t) : new Date()); }
function offsetMs(t) {   // Melbourne minus UTC at time t
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'Australia/Melbourne', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    .formatToParts(new Date(t)).filter(x => x.type !== 'literal').map(x => [x.type, +x.value]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(t / 1000) * 1000;
}
function dayStart(day) {   // unix seconds of Melbourne midnight starting that day
  const [y, m, d] = day.split('-').map(Number);
  const utc = Date.UTC(y, m - 1, d);
  let t = utc - offsetMs(utc);
  t = utc - offsetMs(t);
  return Math.floor(t / 1000);
}
function addDay(day, n) { const [y, m, d] = day.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); }

/* ------------------------------------------------------------------ Meta helpers */
function rateLimited(r) {
  if (!r) return false;
  if (r.status === 429) return true;
  const e = r.body && r.body.error;
  if (!e) return false;
  if ([4, 17, 32, 613, 80001, 80002, 80006, 80008].includes(Number(e.code))) return true;
  return /rate limit|too many calls|request limit/i.test(String(e.message || ''));
}
function errMsg(r) { const e = r && r.body && r.body.error; return e ? String(e.message || 'error').slice(0, 200) : 'Instagram ' + (r && r.status); }
// total_value metrics: { name, total_value: { value, breakdowns } }; time series: { name, values: [{ value }] }
function totals(body) {
  const out = {};
  for (const m of (body && body.data) || []) {
    const v = m.total_value && typeof m.total_value.value === 'number' ? m.total_value.value : (m.values && m.values[0] && typeof m.values[0].value === 'number' ? m.values[0].value : null);
    if (v != null) out[m.name] = v;
  }
  return out;
}
function breakdown(body) {   // [{ k, v }] biggest first
  const m = body && body.data && body.data[0];
  const res = m && m.total_value && m.total_value.breakdowns && m.total_value.breakdowns[0] && m.total_value.breakdowns[0].results || [];
  return res.map(r => ({ k: String((r.dimension_values || [])[0] || ''), v: Number(r.value) || 0 })).filter(x => x.k).sort((a, b) => b.v - a.v);
}

/* ------------------------------------------------------------------ state */
async function loadState() {
  const rows = (await svc('GET', 'ig_analytics_state?select=key,value')) || [];
  return Object.fromEntries(rows.map(r => [r.key, r.value]));
}
async function setState(key, value) {
  await svc('POST', 'ig_analytics_state?on_conflict=key', { key, value, updated_at: new Date().toISOString() }, 'resolution=merge-duplicates,return=minimal');
}

/* ------------------------------------------------------------------ jobs */
// Asks for every metric at once. When Instagram refuses the set, finds which metric it won't give (once) and
// remembers it, so the next days ask without it.
async function fetchDay(ctx, day) {
  const range = '&period=day&since=' + dayStart(day) + '&until=' + dayStart(addDay(day, 1));
  const url = ms => ctx.base + '/' + ctx.ig + '/insights?metric=' + ms.join(',') + '&metric_type=total_value' + range;
  let metrics = DAY_METRICS.filter(m => !(ctx.state.bad_metrics || []).includes(m));
  const data = {};
  let r = await ctx.graph(url(metrics), ctx.token);
  if (rateLimited(r)) throw new RateLimited();
  if (r.ok) Object.assign(data, totals(r.body));
  else {
    const bad = [];
    for (const m of metrics) {
      const one = await ctx.graph(url([m]), ctx.token);
      if (rateLimited(one)) throw new RateLimited();
      if (one.ok) Object.assign(data, totals(one.body)); else bad.push(m);
    }
    if (bad.length && bad.length < metrics.length) {
      ctx.state.bad_metrics = [...new Set([...(ctx.state.bad_metrics || []), ...bad])];
      await setState('bad_metrics', ctx.state.bad_metrics);
    }
  }
  const f = await ctx.graph(ctx.base + '/' + ctx.ig + '/insights?metric=follows_and_unfollows&metric_type=total_value&breakdown=follow_type' + range, ctx.token);
  if (rateLimited(f)) throw new RateLimited();
  if (f.ok) {
    for (const x of breakdown(f.body)) {
      if (x.k === 'FOLLOWER') data.follows = x.v;
      if (x.k === 'NON_FOLLOWER') data.unfollows = x.v;
    }
  }
  const row = { day, data, fetched_at: new Date().toISOString() };
  if (!Object.keys(data).length) row.data = { _error: errMsg(r) };
  await svc('POST', 'ig_daily?on_conflict=day', row, 'resolution=merge-duplicates,return=minimal');
  return Object.keys(data).length;
}

async function totalsFor(ctx, from, to) {   // reach and accounts engaged across a whole range, each person once
  const r = await ctx.graph(ctx.base + '/' + ctx.ig + '/insights?metric=reach,accounts_engaged&metric_type=total_value&period=day&since=' + dayStart(from) + '&until=' + dayStart(to), ctx.token);
  if (rateLimited(r)) throw new RateLimited();
  return r.ok ? totals(r.body) : null;
}

async function daily(ctx) {
  const today = melbourneDay(ctx.now);
  let n = 0;
  for (let i = 1; i <= 3; i++) n += (await fetchDay(ctx, addDay(today, -i))) ? 1 : 0;
  const prof = await ctx.graph(ctx.base + '/' + ctx.ig + '?fields=followers_count,media_count,username', ctx.token);
  if (rateLimited(prof)) throw new RateLimited();
  if (prof.ok && prof.body && typeof prof.body.followers_count === 'number') {
    await setState('followers', { count: prof.body.followers_count, media: prof.body.media_count, username: prof.body.username || null, at: new Date().toISOString() });
    await svc('PATCH', 'ig_daily?day=eq.' + addDay(today, -1), { followers: prof.body.followers_count }, 'return=minimal');
  }
  const windows = { day: today };
  for (const [key, back, len] of [['w7', 7, 7], ['p7', 14, 7], ['w30', 30, 30], ['p30', 60, 30]]) {
    windows[key] = await totalsFor(ctx, addDay(today, -back), addDay(today, -back + len));
  }
  await setState('windows', windows);
  await setState('daily_day', today);
  return { daily: n };
}

async function audience(ctx) {
  const day = melbourneDay(ctx.now);
  let n = 0;
  for (const b of AUDIENCE) {
    const base = ctx.base + '/' + ctx.ig + '/insights?metric=follower_demographics&period=lifetime&metric_type=total_value&breakdown=' + b;
    let r = await ctx.graph(base, ctx.token);
    if (rateLimited(r)) throw new RateLimited();
    if (!r.ok) { r = await ctx.graph(base + '&timeframe=this_month', ctx.token); if (rateLimited(r)) throw new RateLimited(); }
    if (r.ok) {
      const data = breakdown(r.body).slice(0, b === 'city' || b === 'country' ? 15 : 20);
      if (data.length) { await svc('POST', 'ig_audience?on_conflict=day,breakdown', { day, breakdown: b, data }, 'resolution=merge-duplicates,return=minimal'); n++; }
    }
  }
  await setState('audience_at', new Date().toISOString());
  return { audience: n };
}

async function backfill(ctx) {
  const today = melbourneDay(ctx.now);
  const oldest = addDay(today, -BACKFILL_DAYS);
  const have = new Set(((await svc('GET', 'ig_daily?select=day&day=gte.' + oldest)) || []).map(r => r.day));
  const missing = [];
  for (let i = 1; i <= BACKFILL_DAYS; i++) { const d = addDay(today, -i); if (!have.has(d)) missing.push(d); }   // newest first
  if (!missing.length) { await setState('backfill', { done: true, at: new Date().toISOString() }); return { backfill: 'done' }; }
  for (const d of missing.slice(0, 2)) await fetchDay(ctx, d);
  await setState('backfill', { done: false, left: Math.max(0, missing.length - 2), at: new Date().toISOString() });
  return { backfill: Math.min(2, missing.length) };
}

// The story's picture expires on Instagram's servers, so a copy goes in the private content-images bucket.
async function copyPicture(url, id) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  try {
    const img = await fetch(url);
    if (!img.ok) return null;
    const type = (img.headers.get('content-type') || 'image/jpeg').split(';')[0];
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(type)) return null;
    const buf = Buffer.from(await img.arrayBuffer());
    const path = 'stories/' + String(id).replace(/[^0-9A-Za-z_-]/g, '') + (type === 'image/png' ? '.png' : type === 'image/webp' ? '.webp' : '.jpg');
    const up = await fetch(SUPABASE_URL + '/storage/v1/object/content-images/' + path, {
      method: 'POST', headers: { Authorization: 'Bearer ' + key, apikey: key, 'Content-Type': type, 'x-upsert': 'true' }, body: buf
    });
    return up.ok ? path : null;
  } catch (e) { return null; }
}

async function storyInsights(ctx, id) {
  const out = {};
  const base = ctx.base + '/' + encodeURIComponent(id) + '/insights?metric=';
  const metrics = STORY_METRICS.filter(m => !(ctx.state.bad_story_metrics || []).includes(m));
  const all = await ctx.graph(base + metrics.join(','), ctx.token);
  if (rateLimited(all)) throw new RateLimited();
  if (all.ok) Object.assign(out, totals(all.body));
  else {
    const bad = [];
    for (const m of metrics) {
      const one = await ctx.graph(base + m, ctx.token);
      if (rateLimited(one)) throw new RateLimited();
      if (one.ok) Object.assign(out, totals(one.body)); else bad.push(m);
    }
    if (bad.length && bad.length < metrics.length) {
      ctx.state.bad_story_metrics = [...new Set([...(ctx.state.bad_story_metrics || []), ...bad])];
      await setState('bad_story_metrics', ctx.state.bad_story_metrics);
    }
  }
  const nav = await ctx.graph(base + 'navigation&breakdown=story_navigation_action_type', ctx.token);
  if (rateLimited(nav)) throw new RateLimited();
  if (nav.ok) { out.navigation = {}; for (const x of breakdown(nav.body)) out.navigation[x.k.toLowerCase()] = x.v; }
  return out;
}

async function stories(ctx) {
  const list = await ctx.graph(ctx.base + '/' + ctx.ig + '/stories?fields=id,media_type,media_url,thumbnail_url,timestamp,permalink,caption', ctx.token);
  if (rateLimited(list)) throw new RateLimited();
  await setState('stories_at', new Date().toISOString());
  if (!list.ok) return { stories: 'error: ' + errMsg(list) };
  const live = (list.body && list.body.data) || [];
  if (!live.length) return { stories: 0 };
  const known = new Map(((await svc('GET', 'ig_stories?select=media_id,thumb_path&media_id=in.(' + live.map(s => '"' + String(s.id).replace(/"/g, '') + '"').join(',') + ')')) || []).map(r => [r.media_id, r]));
  let n = 0;
  for (const s of live.slice(0, 30)) {
    const insights = await storyInsights(ctx, s.id);
    const row = {
      media_id: String(s.id), posted_at: s.timestamp || null, media_type: s.media_type || null,
      caption: s.caption ? String(s.caption).slice(0, 500) : null, permalink: s.permalink || null, insights, captured_at: new Date().toISOString()
    };
    const k = known.get(String(s.id));
    if (!k || !k.thumb_path) { const p = await copyPicture(s.thumbnail_url || s.media_url, s.id); if (p) row.thumb_path = p; }
    await svc('POST', 'ig_stories?on_conflict=media_id', row, 'resolution=merge-duplicates,return=minimal');
    n++;
  }
  return { stories: n };
}

/* ------------------------------------------------------------------ the timer */
// One job per run, most urgent first. Never throws.
async function tick(ig, now) {
  now = now || Date.now();
  try {
    const token = process.env.IG_ACCESS_TOKEN;
    if (!token) return { skipped: 'no token' };
    const state = await loadState();
    if (state.pause_until && Date.parse(state.pause_until) > now) return { paused: state.pause_until };
    const ago = k => state[k] ? now - Date.parse(typeof state[k] === 'string' ? state[k] : state[k].at) : Infinity;
    let job = null;
    if (ago('stories_at') >= 55 * 60000) job = stories;
    else if (state.daily_day !== melbourneDay(now)) job = daily;
    else if (ago('audience_at') >= 7 * 24 * HOUR) job = audience;
    else if (!(state.backfill && state.backfill.done) && ago('backfill') >= 3 * 60000) job = backfill;
    if (!job) return { idle: true };
    const acc = await ig.igAccount(token);
    if (acc.error) return { error: 'not connected' };
    const ctx = { graph: ig.graph, base: acc.base, ig: acc.accounts[0].id, token, state, now };
    try { return await job(ctx); }
    catch (e) {
      if (e instanceof RateLimited) { await setState('pause_until', new Date(now + 30 * 60000).toISOString()); return { paused: 'rate limit' }; }
      throw e;
    }
  } catch (e) { console.error('analytics:', e.message); return { error: e.message }; }
}

module.exports = { tick, rateLimited, melbourneDay, dayStart, addDay, totals, breakdown, _jobs: { fetchDay, daily, audience, backfill, stories } };
