// Content hub (/content): the live Instagram numbers for a linked reel. Routed through api/instagram.js
// (Vercel's free plan allows 12 server functions). Everything else on the Content page is read and written
// straight from the browser under the coach-only rules in supabase/content-hub.sql.
//
//   GET ?action=content_insights&id=<item>   fetch the reel's numbers now, save today's snapshot (coach only)
//   the timer (action=run)                   once a day, refresh launched reels from the last 90 days (older ones weekly)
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

// Reels from the last 90 days refresh every day; older ones once a week (for the Analytics reel rankings).
function refreshDue(it, since, now) {
  if (!it.insights_at) return true;
  const recent = !it.posted_on || it.posted_on >= since;
  if (recent) return melbourneDay(it.insights_at) !== melbourneDay(now);
  return (now || Date.now()) - Date.parse(it.insights_at) >= 7 * 86400000;
}

// Called by the every-minute timer. Never throws.
async function refreshDaily(ig) {
  try {
    const token = process.env.IG_ACCESS_TOKEN;
    if (!token) return { skipped: 'no token' };
    const since = melbourneDay(Date.now() - 90 * 86400000);
    const items = (await svc('GET', 'content_items?select=id,media_id,insights_at,posted_on&status=eq.launched&media_id=not.is.null&order=insights_at.asc.nullsfirst&limit=60')) || [];
    const due = items.filter(i => refreshDue(i, since)).slice(0, PER_RUN);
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

module.exports = { insightsNow, refreshDaily, refreshDue, fetchMediaInsights, melbourneDay };

/* ------------------------------------------------------------------ Claude: feedback on an idea */
// POST ?action=content_ai (coach only). { mode: 'review' | 'field', field?: 'hook'|'open_loop'|'script'|'caption', item: {...} }
// Returns suggestions only. The page never replaces Stefan's words unless he taps "Use this".
// Counts against the coach's own Beast AI day limit (coach_ai_use_coach, 200 a day).
const AI_MODEL = 'claude-sonnet-5-5';
const FIELDS = { hook: 'Hook', open_loop: 'Open loop', script: 'Script', caption: 'Caption' };
const LIMITS = { title: 200, type: 40, note: 4000, hook: 1000, open_loop: 1000, script: 20000, caption: 2200, keyword: 120 };

const VOICE = `You help Stefan Botha (@stefanhealth_, Melbourne, Australia) sharpen short-form fitness and nutrition videos (Instagram reels) before he films them.
Stefan lost 70kg and is building Beast Coach. His audience already knows the basics of fitness and nutrition.

How Stefan wants feedback:
- Stefan's own playbook (given below when he has written one) comes first. It is based on what has actually performed for him. Where it disagrees with general advice, follow the playbook.
- Hooks create curiosity. Never give away the payoff or say what the viewer is going to get in the first line: Stefan's videos that tell people what they will get get scrolled past, and his viral ones open a question. Keep hooks tight. Respect the hook Stefan chose: improve it in the same direction rather than swapping it for a different style.
- Point out where the idea is fragile: a claim someone could call out in the comments, a loop the script never pays off, the real reason something works if the script credits the wrong thing. Be specific and honest, not flattering.
- Never frame well-known information as a secret or revelation ("what nobody tells you", "what they don't want you to know", "what X is really doing"). Write as an informed peer sharing a real take, not a teacher unveiling something.
- The open loop is the question the viewer stays to have answered. It must be paid off in the script, ideally near the end.
- Captions sound natural and human, like his own: "Forgot to make your overnight oats? I'm the same. I stumbled on this one by accident..." No hashtags, no emojis, no "follow me" lines. If there is a comment keyword, end with a plain invitation to comment it, like "Want the full recipe and steps? Comment recipe and I'll send it to you."
- Keep his voice. Improve, don't replace his personality with generic copy.
- Australian spelling (flavour, colour, fibre, yoghurt). Never use em dashes or en dashes; use commas, full stops or "to".
- No medical claims or promises of results.`;

function cleanItem(item) {
  const out = {};
  for (const k of Object.keys(LIMITS)) out[k] = String((item && item[k]) || '').slice(0, LIMITS[k]);
  return out;
}
function describe(it) {
  return Object.entries({ Name: it.title, Type: it.type, 'Rough note': it.note, Hook: it.hook, 'Open loop': it.open_loop, Script: it.script, Caption: it.caption, 'Comment keyword': it.keyword })
    .map(([k, v]) => k + ':\n' + (v.trim() ? v.trim() : '(empty)')).join('\n\n');
}
function promptFor(mode, field, it) {
  if (mode === 'field') {
    const name = FIELDS[field];
    return `Here is a video idea. Focus only on the ${name}, but read everything so your suggestions fit the rest.\n\n${describe(it)}\n\n` +
      `Reply with JSON only, no other text, in exactly this shape:\n{"feedback": "2 to 4 sentences on what works and what is weak in the ${name}, most important first", "suggestions": ["option 1", "option 2", "option 3"]}\n` +
      (field === 'script' ? 'Give 1 suggestion only for the script: one full rewrite. ' : 'Give 3 different options. ') +
      (field === 'open_loop' ? 'Each open loop option is one line: the question or promise the viewer stays for.' : '') +
      (field === 'hook' ? 'Each hook option is under 12 words.' : '') + ' If the box is empty, write it from the rough note and the rest.';
  }
  return `Here is a video idea Stefan has roughed out. Review it as a whole: does the hook earn the watch, does the open loop get paid off, does the script deliver, does the caption fit?\n\n${describe(it)}\n\n` +
    `Reply with JSON only, no other text, in exactly this shape:\n{"overall": "2 to 4 sentences, the biggest issue first", "fragile": ["each claim or line someone could call out, and why; empty list if none"], ` +
    `"fields": {"hook": {"feedback": "1 to 2 sentences", "suggestion": "one better version"}, "open_loop": {"feedback": "...", "suggestion": "..."}, "script": {"feedback": "...", "suggestion": "a full rewrite, or empty if it is already strong"}, "caption": {"feedback": "...", "suggestion": "..."}}}\n` +
    'Where a box is empty, suggest one from the rest of the idea.';
}
function parseJson(text) {
  const s = String(text || ''), a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a < 0 || b <= a) throw new Error('Claude did not reply in the expected shape');
  return JSON.parse(s.slice(a, b + 1));
}
const noDashes = v => typeof v === 'string' ? v.replace(/\s*[\u2014\u2013]\s*/g, ', ') : Array.isArray(v) ? v.map(noDashes) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, noDashes(x)])) : v;

async function aiAssist(req, res, body) {
  const mode = body && body.mode === 'field' ? 'field' : 'review';
  const field = body && body.field;
  if (mode === 'field' && !FIELDS[field]) return res.status(400).json({ error: 'Unknown box' });
  const it = cleanItem(body && body.item);
  if (!Object.values(it).some(v => v.trim())) return res.status(400).json({ error: 'Write a rough note or a hook first, so Claude has something to work with.' });
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return res.status(500).json({ error: 'Claude is not set up (ANTHROPIC_API_KEY)' });
  const lim = await svc('POST', 'rpc/coach_ai_use_coach', { p_limit: 200 }).catch(() => null);
  const row = Array.isArray(lim) ? lim[0] : lim;
  if (row && row.allowed === false) return res.status(429).json({ error: 'That is the Beast AI limit for today. It resets at midnight.' });
  let r;
  try {
    r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: AI_MODEL, max_tokens: mode === 'review' || field === 'script' ? 2500 : 900, system: VOICE, messages: [{ role: 'user', content: promptFor(mode, field, it) }] })
    });
  } catch (e) { return res.status(502).json({ error: 'Could not reach Claude. Try again in a moment.' }); }
  const j = await r.json().catch(() => null);
  if (!r.ok) return res.status(502).json({ error: 'Claude is busy. Try again in a moment.', detail: j && j.error && j.error.message });
  const text = (j && j.content || []).filter(c => c.type === 'text').map(c => c.text).join('');
  let out;
  try { out = noDashes(parseJson(text)); } catch (e) { return res.status(502).json({ error: 'Claude replied in an odd shape. Try again.' }); }
  return res.status(200).json({ mode, field: mode === 'field' ? field : null, result: out });
}

/* ------------------------------------------------------------------ Claude chat (one thread per idea) */
// POST ?action=content_ai { mode: 'chat', item: {...}, messages: [{ role: 'user'|'assistant', text }] }
// Claude sees: Stefan's rules, his playbook, his best launched videos, the whole idea, and the conversation.
// Reply: { reply, suggestions: [{ field: 'hook'|'open_loop'|'script'|'caption', text }] }
// Used until Stefan saves his own playbook on the Content page (the page shows the same text to start from).
const DEFAULT_PLAYBOOK = `What works for me:
- My videos that went viral open with curiosity. The first line makes people need to know what comes next.
- Never tell people what they are going to get in the first line. When I have done that, people scroll straight past.
- A hook I like: "Sometimes it's not what you have in the meals, it's what you have in between."
- The open loop gets paid off near the end, not straight away.
- Keep it real and honest. My audience already knows the basics, so no "secrets" or "what nobody tells you".
- Captions sound like me talking: no hashtags, no emojis, no "follow me".`;
async function context() {
  const [settings, best] = await Promise.all([
    svc('GET', 'content_settings?select=playbook&id=eq.true').catch(() => []),
    svc('GET', 'content_items?select=title,hook,open_loop,rating,insights,how_it_went&status=eq.launched&limit=60').catch(() => [])
  ]);
  const playbook = settings && settings[0] && settings[0].playbook ? settings[0].playbook.trim() : DEFAULT_PLAYBOOK;
  const views = x => (x.insights && typeof x.insights.views === 'number') ? x.insights.views : 0;
  const top = (best || []).filter(x => x.hook && x.hook.trim())
    .sort((a, b) => (views(b) - views(a)) || ((b.rating || 0) - (a.rating || 0))).slice(0, 6);
  return { playbook, top };
}
function chatSystem(ctx) {
  let sys = VOICE;
  if (ctx.playbook) sys += '\n\nSTEFAN\'S PLAYBOOK (what has worked for him; follow it first):\n' + ctx.playbook.slice(0, 8000);
  if (ctx.top.length) sys += '\n\nHIS BEST LAUNCHED VIDEOS (learn from these hooks):\n' + ctx.top.map(x =>
    '- "' + x.hook.trim().slice(0, 200) + '"' + (x.open_loop && x.open_loop.trim() ? ' (open loop: ' + x.open_loop.trim().slice(0, 160) + ')' : '') +
    (x.insights && typeof x.insights.views === 'number' ? ', ' + x.insights.views + ' views' : '') + (x.rating ? ', rated ' + x.rating + '/5' : '') +
    (x.how_it_went && x.how_it_went.trim() ? '. His notes: ' + x.how_it_went.trim().slice(0, 200) : '')).join('\n');
  sys += `\n\nYou are in a conversation with Stefan about one idea. Talk to him like a sharp creative partner: direct, warm, short. Answer what he asked; if he pushes back, adjust. Ask one question when you genuinely need more to go on.
Always reply with JSON only, no other text, in exactly this shape:
{"reply": "your message to Stefan, plain text, short paragraphs", "suggestions": [{"field": "hook", "text": "a ready-to-use version"}]}
"field" is one of hook, open_loop, script, caption. Include suggestions only when you are offering text he could drop straight into that box (0 to 4 of them). Never put suggestions inside "reply".`;
  return sys;
}
function cleanMessages(list) {
  return (Array.isArray(list) ? list : []).slice(-20)
    .map(m => ({ role: m && m.role === 'assistant' ? 'assistant' : 'user', content: String((m && m.text) || '').slice(0, 4000) }))
    .filter(m => m.content.trim());
}
async function aiChat(req, res, body) {
  const it = cleanItem(body && body.item);
  const msgs = cleanMessages(body && body.messages);
  if (!msgs.length || msgs[msgs.length - 1].role !== 'user') return res.status(400).json({ error: 'Type a message first.' });
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return res.status(500).json({ error: 'Claude is not set up (ANTHROPIC_API_KEY)' });
  const lim = await svc('POST', 'rpc/coach_ai_use_coach', { p_limit: 200 }).catch(() => null);
  const row = Array.isArray(lim) ? lim[0] : lim;
  if (row && row.allowed === false) return res.status(429).json({ error: 'That is the Beast AI limit for today. It resets at midnight.' });
  const ctx = await context();
  // The idea as it stands now goes with the latest message, so Claude always sees the current boxes.
  const last = msgs[msgs.length - 1];
  last.content = 'THE IDEA RIGHT NOW:\n' + describe(it) + '\n\nSTEFAN SAYS:\n' + last.content;
  // Anthropic needs the conversation to start with Stefan and alternate.
  const turns = [];
  for (const m of msgs) { if (!turns.length && m.role !== 'user') continue; if (turns.length && turns[turns.length - 1].role === m.role) turns[turns.length - 1].content += '\n\n' + m.content; else turns.push({ ...m }); }
  let r;
  try {
    r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: AI_MODEL, max_tokens: 2500, system: chatSystem(ctx), messages: turns })
    });
  } catch (e) { return res.status(502).json({ error: 'Could not reach Claude. Try again in a moment.' }); }
  const j = await r.json().catch(() => null);
  if (!r.ok) return res.status(502).json({ error: 'Claude is busy. Try again in a moment.', detail: j && j.error && j.error.message });
  const text = (j && j.content || []).filter(c => c.type === 'text').map(c => c.text).join('');
  let out;
  try { out = noDashes(parseJson(text)); } catch (e) { out = { reply: noDashes(text.trim()).slice(0, 6000), suggestions: [] }; }
  const sugg = (Array.isArray(out.suggestions) ? out.suggestions : []).filter(x => x && FIELDS[x.field] && typeof x.text === 'string' && x.text.trim()).slice(0, 4)
    .map(x => ({ field: x.field, text: x.text.trim().slice(0, LIMITS[x.field]) }));
  return res.status(200).json({ reply: String(out.reply || '').trim().slice(0, 6000), suggestions: sugg, usedPlaybook: !!ctx.playbook, usedVideos: ctx.top.length });
}

/* ------------------------------------------------------------------ import past reels */
// POST ?action=content_import { max } (coach only). Brings in posted reels and videos as Launched items, newest first,
// skipping any already linked. Numbers arrive through the daily refresh (last 90 days) or Refresh now.
async function importReels(req, res, body, ig) {
  const max = Math.max(1, Math.min(100, parseInt(body && body.max, 10) || 50));
  const token = process.env.IG_ACCESS_TOKEN;
  const acc = token ? await ig.igAccount(token) : null;
  if (!acc || acc.error) return res.status(502).json({ error: 'Instagram is not connected' });
  const me = acc.accounts[0];
  const media = [];
  let url = acc.base + '/' + me.id + '/media?fields=id,caption,media_type,media_product_type,thumbnail_url,media_url,permalink,timestamp&limit=50';
  while (url && media.length < 200) {
    const r = await ig.graph(url, token);
    if (!r.ok) return res.status(502).json({ error: 'Instagram refused the list of posts' });
    for (const m of r.body.data || []) if (m.media_type === 'VIDEO' || m.media_product_type === 'REELS') media.push(m);
    url = media.length < max && r.body.paging && r.body.paging.next ? r.body.paging.next : null;
  }
  const have = new Set(((await svc('GET', 'content_items?select=media_id&media_id=not.is.null&limit=10000')) || []).map(x => x.media_id));
  const fresh = media.filter(m => !have.has(String(m.id))).slice(0, max);
  const rows = fresh.map(m => {
    const cap = String(m.caption || '').trim();
    const first = (cap.split(/\r?\n/).find(l => l.trim()) || '').trim();
    return {
      title: (first || 'Reel ' + String(m.timestamp || '').slice(0, 10)).slice(0, 80),
      status: 'launched', hook: first.slice(0, 1000), caption: cap.slice(0, 2200),
      media_id: String(m.id), media_permalink: m.permalink || null, media_thumb: m.thumbnail_url || m.media_url || null,
      posted_on: m.timestamp ? melbourneDay(m.timestamp) : null, planned_date: m.timestamp ? melbourneDay(m.timestamp) : null
    };
  });
  if (rows.length) await svc('POST', 'content_items', rows, 'return=minimal');
  return res.status(200).json({ added: rows.length, skipped: media.length - fresh.length, seen: media.length });
}
module.exports.importReels = importReels;


/* ------------------------------------------------------------------ Claude: why the top reels worked (Analytics page) */
// POST ?action=content_ai { mode: 'analyse' } (coach only). Compares the 10 most viewed launched reels with the rest.
// Reply: { findings: ["..."], playbook: "lines Stefan could add to his playbook" }. Nothing is saved unless he taps Add.
function reelLine(x) {
  const n = x.insights || {}, v = n.views || 0;
  const wd = x.posted_on ? new Intl.DateTimeFormat('en-AU', { weekday: 'short', timeZone: 'UTC' }).format(new Date(x.posted_on + 'T00:00:00Z')) : '?';
  const words = (String(x.script || '').trim().match(/\S+/g) || []).length;
  return '- "' + String(x.hook || x.title || '').trim().slice(0, 160) + '"' + (x.type ? ' [' + x.type + ']' : '') + ', posted ' + (x.posted_on || '?') + ' (' + wd + ')' +
    ', ' + v + ' views, ' + (n.saved || 0) + ' saves, ' + (n.shares || 0) + ' shares' + (words ? ', script ' + words + ' words' : '') +
    (x.rating ? ', his rating ' + x.rating + '/5' : '') + (x.how_it_went && x.how_it_went.trim() ? '. His notes: ' + x.how_it_went.trim().slice(0, 160) : '');
}
async function aiAnalyse(req, res) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return res.status(500).json({ error: 'Claude is not set up (ANTHROPIC_API_KEY)' });
  const items = ((await svc('GET', 'content_items?select=title,type,hook,script,posted_on,rating,insights,how_it_went&status=eq.launched&limit=300')) || [])
    .filter(x => x.insights && typeof x.insights.views === 'number').sort((a, b) => b.insights.views - a.insights.views);
  if (items.length < 6) return res.status(400).json({ error: 'Claude needs at least 6 launched reels with numbers to compare.' });
  const lim = await svc('POST', 'rpc/coach_ai_use_coach', { p_limit: 200 }).catch(() => null);
  const row = Array.isArray(lim) ? lim[0] : lim;
  if (row && row.allowed === false) return res.status(429).json({ error: 'That is the Beast AI limit for today. It resets at midnight.' });
  const settings = await svc('GET', 'content_settings?select=playbook&id=eq.true').catch(() => []);
  const playbook = settings && settings[0] && settings[0].playbook ? settings[0].playbook.trim() : DEFAULT_PLAYBOOK;
  const top = items.slice(0, 10), rest = items.slice(10, 60);
  const prompt = `Here are Stefan's reels with their Instagram numbers.\n\nHIS 10 MOST VIEWED:\n${top.map(reelLine).join('\n')}\n\nTHE REST (${rest.length}):\n${rest.map(reelLine).join('\n')}\n\n` +
    `HIS CURRENT PLAYBOOK:\n${playbook.slice(0, 6000)}\n\n` +
    `What do the top reels have in common that the rest don't? Look at the hooks, type of video, script length, posting day, and saves and shares compared with views. ` +
    `Be honest about how sure you can be: with this few reels, say when a pattern could be chance, and say when views were probably driven by something outside the reel itself. Don't repeat what his playbook already says unless the numbers contradict it.\n\n` +
    `Reply with JSON only, no other text, in exactly this shape:\n{"findings": ["3 to 5 short findings, most useful first, each naming the reels or numbers it is based on"], "playbook": "2 to 4 lines starting with '- ' that he could add to his playbook, written in his voice (first person)"}`;
  let r;
  try {
    r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: AI_MODEL, max_tokens: 1800, system: VOICE, messages: [{ role: 'user', content: prompt }] })
    });
  } catch (e) { return res.status(502).json({ error: 'Could not reach Claude. Try again in a moment.' }); }
  const j = await r.json().catch(() => null);
  if (!r.ok) return res.status(502).json({ error: 'Claude is busy. Try again in a moment.' });
  const text = (j && j.content || []).filter(c => c.type === 'text').map(c => c.text).join('');
  let out;
  try { out = noDashes(parseJson(text)); } catch (e) { return res.status(502).json({ error: 'Claude replied in an unexpected way. Try again.' }); }
  const findings = (Array.isArray(out.findings) ? out.findings : []).filter(x => typeof x === 'string' && x.trim()).slice(0, 6).map(x => x.trim().slice(0, 600));
  return res.status(200).json({ findings, playbook: String(out.playbook || '').trim().slice(0, 1500), current: playbook, compared: items.length });
}

module.exports.aiAssist = (req, res, body) => (body && body.mode === 'chat') ? aiChat(req, res, body) : (body && body.mode === 'analyse') ? aiAnalyse(req, res) : aiAssist(req, res, body);
module.exports._ai = { reelLine, promptFor, parseJson, noDashes, cleanItem, VOICE, chatSystem, cleanMessages, DEFAULT_PLAYBOOK };
