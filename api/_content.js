// Content hub (/content): the live Instagram numbers for a linked reel. Routed through api/instagram.js
// (Vercel's free plan allows 12 server functions). Everything else on the Content page is read and written
// straight from the browser under the coach-only rules in supabase/content-hub.sql.
//
//   GET ?action=content_insights&id=<item>   fetch the reel's numbers now, save today's snapshot (coach only)
//   the timer (action=run)                   once a day, refresh launched reels from the last 90 days
const { svc } = require('./_coaching.js');

const METRICS = ['views', 'reach', 'saved', 'shares', 'likes', 'comments', 'total_interactions'];
const PER_RUN = 8;

function melbourneDay(t) { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Melbourne' }).format(t ? new Date(t) : new Date()); }

// The reel's numbers. Asks for all metrics at once; if Instagram refuses the set (some reels lack a metric),
// asks one by one so the rest still come through.
async function fetchMediaInsights(graph, base, token, mediaId) {
  const out = {};
  const basic = await graph(base + '/' + encodeURIComponent(mediaId) + '?fields=like_count,comments_count,permalink,thumbnail_url,media_url,timestamp', token);
  if (basic.ok && basic.body) {
    if (basic.body.like_count != null) out.likes = basic.body.like_count;
    if (basic.body.comments_count != null) out.comments = basic.body.comments_count;
  }
  const take = body => (body && body.data || []).forEach(m => { const v = m.values && m.values[0] ? m.values[0].value : m.total_value && m.total_value.value; if (typeof v === 'number') out[m.name] = v; });
  const all = await graph(base + '/' + encodeURIComponent(mediaId) + '/insights?metric=' + METRICS.join(','), token);
  let error = null;
  if (all.ok) take(all.body);
  else {
    for (const m of METRICS) {
      const one = await graph(base + '/' + encodeURIComponent(mediaId) + '/insights?metric=' + m, token);
      if (one.ok) take(one.body);
      else if (!error) error = (one.body && one.body.error && one.body.error.message) || ('Instagram ' + one.status);
    }
  }
  const meta = basic.ok && basic.body ? { permalink: basic.body.permalink || null, thumb: basic.body.thumbnail_url || basic.body.media_url || null } : {};
  return { numbers: out, error: Object.keys(out).length ? null : (error || 'No numbers came back'), meta };
}

async function save(itemId, result) {
  const now = new Date().toISOString();
  const patch = { insights: result.numbers, insights_at: now };
  if (result.meta && result.meta.thumb) patch.media_thumb = result.meta.thumb;
  if (result.meta && result.meta.permalink) patch.media_permalink = result.meta.permalink;
  await svc('PATCH', 'content_items?id=eq.' + itemId, patch, 'return=minimal');
  await svc('POST', 'content_insights?on_conflict=item_id,day', { item_id: itemId, day: melbourneDay(), data: result.numbers }, 'resolution=merge-duplicates,return=minimal');
}

async function insightsNow(req, res, ig) {
  const id = parseInt((req.query || {}).id, 10);
  if (!id) return res.status(400).json({ error: 'No idea given' });
  const rows = await svc('GET', 'content_items?select=id,media_id&id=eq.' + id);
  if (!rows || !rows.length) return res.status(404).json({ error: 'Idea not found' });
  if (!rows[0].media_id) return res.status(400).json({ error: 'Link a reel first' });
  const token = process.env.IG_ACCESS_TOKEN;
  const acc = token ? await ig.igAccount(token) : null;
  if (!acc || acc.error) return res.status(502).json({ error: 'Instagram is not connected' });
  const result = await fetchMediaInsights(ig.graph, acc.base, token, rows[0].media_id);
  if (Object.keys(result.numbers).length) await save(id, result);
  const history = (await svc('GET', 'content_insights?select=day,data&item_id=eq.' + id + '&order=day.asc&limit=120')) || [];
  return res.status(200).json({ insights: result.numbers, error: result.error, at: new Date().toISOString(), history });
}

// Called by the every-minute timer. Never throws.
async function refreshDaily(ig) {
  try {
    const token = process.env.IG_ACCESS_TOKEN;
    if (!token) return { skipped: 'no token' };
    const since = melbourneDay(Date.now() - 90 * 86400000);
    const items = (await svc('GET', 'content_items?select=id,media_id,insights_at&status=eq.launched&media_id=not.is.null&or=(posted_on.is.null,posted_on.gte.' + since + ')&order=insights_at.asc.nullsfirst&limit=50')) || [];
    const today = melbourneDay();
    const due = items.filter(i => !i.insights_at || melbourneDay(i.insights_at) !== today).slice(0, PER_RUN);
    if (!due.length) return { refreshed: 0 };
    const acc = await ig.igAccount(token);
    if (acc.error) return { error: 'not connected' };
    let n = 0;
    for (const it of due) {
      const result = await fetchMediaInsights(ig.graph, acc.base, token, it.media_id);
      if (Object.keys(result.numbers).length) { await save(it.id, result); n++; }
      else await svc('PATCH', 'content_items?id=eq.' + it.id, { insights_at: new Date().toISOString() }, 'return=minimal');   // try again tomorrow
    }
    return { refreshed: n };
  } catch (e) { console.error('content insights:', e.message); return { error: e.message }; }
}

module.exports = { insightsNow, refreshDaily, fetchMediaInsights, melbourneDay };
