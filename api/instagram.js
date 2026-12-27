// Instagram auto reply ("Beast Coach Replies"): one server function (Vercel's free plan allows 12 in total).
//
// From Meta:
//   GET  /api/instagram?hub.mode=subscribe...       one-time webhook check (hub.verify_token must equal IG_VERIFY_TOKEN)
//   POST /api/instagram                             new comments and DMs; checked against META_APP_SECRET, saved to ig_events,
//                                                   and a comment that matches a rule is queued with a random send time
// From the Supabase timer (every minute):
//   GET  /api/instagram?action=run&key=...          sends the queued DMs (and comment replies) that are due (key = IG_VERIFY_TOKEN)
// Setup helpers:
//   GET  /api/instagram?action=check                which Instagram account IG_ACCESS_TOKEN belongs to (never the token)
//   GET  /api/instagram?action=subscribe&key=...    turns on comment and DM webhooks for that account
//   GET  /api/instagram?action=insights_check&key=... read-only: which insight numbers this token can read (for the analytics build)
// From the admin page (/replies), signed in as the coach with MFA (checked with is_coach()):
//   GET  ?action=rules | media[&after=] | activity     POST ?action=rule_save | rule_delete
// From the Emails page (/emails), also coach only: see api/_email-campaigns.js
//   GET  ?action=email_campaigns                       POST ?action=email_test | email_send
// The timer (action=run) also sends queued emails, after the Instagram replies.
// From the Content page (/content), coach only: GET ?action=content_insights&id=<item>, POST ?action=content_ai (Claude feedback);
// the timer refreshes linked reels daily.
// The Analytics page (/analytics) reads its tables straight from Supabase; the timer fills them (api/_analytics.js).
// The free month of Basic: POST ?action=free_waitlist (anyone), POST ?action=free_notify (coach only): see api/_free.js
const crypto = require('crypto');
const { svc, SUPABASE_URL, PUBLISHABLE_KEY } = require('./_coaching.js');
const Emails = require('./_email-campaigns.js');
const Content = require('./_content.js');
const Analytics = require('./_analytics.js');
const Free = require('./_free.js');

const GRAPH = 'https://graph.facebook.com/v24.0';
const IG_GRAPH = 'https://graph.instagram.com/v24.0';
const MAX_SEND_PER_RUN = 25;
const MAX_ATTEMPTS = 6;
// Posted under the comment when Instagram won't let us DM that person. Each auto reply can have its own wording.
const DEFAULT_FALLBACK = "Unfortunately your account doesn't allow me to send you a message. Please DM me for the details.";
// Waits before trying a rate-limited DM again: 15, 30, 60, 120, 240 minutes. Private replies must go within 7 days of the comment.
function retryDelayMs(attempts) { return 15 * 60000 * Math.pow(2, Math.max(0, attempts - 1)); }

/* ------------------------------------------------------------------ helpers */
function readRawBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function validSignature(raw, header, secret) {
  if (!header || !secret || !header.startsWith('sha256=')) return false;
  const expected = crypto.createHmac('sha256', secret).update(raw).digest('hex');
  const given = header.slice(7);
  if (given.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(given, 'hex'), Buffer.from(expected, 'hex'));
}

async function graph(url, token, method, body) {
  try {
    const opts = { method: method || 'GET', headers: { Authorization: 'Bearer ' + token } };
    if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
    const r = await fetch(url, opts);
    let data = null; try { data = await r.json(); } catch (e) { data = null; }
    return { ok: r.ok, status: r.status, body: data };
  } catch (e) { return { ok: false, status: 0, body: { error: { message: e.message } } }; }
}

function metaError(r) {
  const e = r && r.body && r.body.error;
  return e ? { message: e.message, type: e.type, code: e.code } : { status: r && r.status };
}

let accountCache = null;
async function igAccount(token) {
  if (accountCache && accountCache.token === token) return accountCache.value;
  let value;
  const fb = await graph(GRAPH + '/me/assigned_instagram_accounts?fields=id,username', token);
  if (fb.ok && fb.body && Array.isArray(fb.body.data) && fb.body.data.length) {
    value = { via: 'unified', base: GRAPH, accounts: fb.body.data.map(a => ({ id: String(a.id), username: a.username || null })) };
  } else {
    const ig = await graph(IG_GRAPH + '/me?fields=user_id,username', token);
    if (ig.ok && ig.body && ig.body.username) value = { via: 'instagram', base: IG_GRAPH, accounts: [{ id: String(ig.body.user_id || ig.body.id), username: ig.body.username }] };
    else return { error: { unified: metaError(fb), instagram: metaError(ig) } };
  }
  accountCache = { token, value };
  return value;
}

// Lower case, punctuation to spaces, single spaces: "Recipe please!!" -> "recipe please"
function normalise(s) { return ' ' + String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim() + ' '; }
// Typos allowed per keyword word: short words must match exactly, longer ones can be a letter or two off,
// so "recipie", "reciepe", "resipe" and "recipes" all count for "recipe".
function allowedTypos(word) { return word.length >= 6 ? 2 : word.length >= 4 ? 1 : 0; }
// Edit distance where swapping two neighbouring letters counts as one change ("reciepe").
function typoDistance(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const d = [];
  for (let i = 0; i <= a.length; i++) { d[i] = [i]; }
  for (let j = 0; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    let rowMin = Infinity;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      rowMin = Math.min(rowMin, d[i][j]);
    }
    if (rowMin > max) return max + 1;
  }
  return d[a.length][b.length];
}
function closeWord(word, key) { return word === key || typoDistance(word, key, allowedTypos(key)) <= allowedTypos(key); }
function matchesKeywords(text, keywords) {
  const keys = (keywords || []).map(k => normalise(k).trim()).filter(Boolean);
  if (!keys.length) return true; // no keywords: any comment on the reel
  const t = normalise(text), words = t.trim().split(' ').filter(Boolean);
  return keys.some(k => {
    if (t.includes(' ' + k + ' ')) return true;
    const kw = k.split(' ');
    for (let i = 0; i + kw.length <= words.length; i++) if (kw.every((w, j) => closeWord(words[i + j], w))) return true;
    return false;
  });
}
function pick(list) {
  const xs = (list || []).map(x => String(x || '').trim()).filter(Boolean);
  return xs.length ? xs[Math.floor(Math.random() * xs.length)] : null;
}
function randomDelayMs(minM, maxM) {
  let a = Math.max(0, Number(minM) || 0), b = Math.max(0, Number(maxM) || 0);
  if (b < a) [a, b] = [b, a];
  return Math.round((a + Math.random() * (b - a)) * 60000);
}

/* ------------------------------------------------------------------ the coach (admin page) */
async function isCoach(req) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : '';
  if (!token) return false;
  try {
    const r = await fetch(SUPABASE_URL + '/rest/v1/rpc/is_coach', {
      method: 'POST', headers: { apikey: PUBLISHABLE_KEY, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: '{}'
    });
    if (!r.ok) return false;
    return (await r.json()) === true;
  } catch (e) { return false; }
}

const RULE_COLS = 'id,media_id,media_caption,media_thumb,media_permalink,keywords,dm_text,reply_on,replies,delay_min,delay_max,active,created_at,updated_at';
const RULE_COLS_FALLBACK = RULE_COLS + ',fallback_on,fallback_text';

async function adminRules(req, res) {
  const rules = (await svc('GET', 'ig_rules?select=' + RULE_COLS_FALLBACK + '&order=created_at.desc').catch(() => svc('GET', 'ig_rules?select=' + RULE_COLS + '&order=created_at.desc'))) || [];
  const since = new Date(Date.now() - 31 * 86400000).toISOString();
  const recent = (await svc('GET', 'ig_queue?select=rule_id,status,sent_at,created_at&created_at=gte.' + encodeURIComponent(since) + '&limit=10000')) || [];
  const melDay = t => new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Melbourne' }).format(new Date(t));
  const today = melDay(Date.now());
  const monthStart = Date.now() - 30 * 86400000;
  const stats = { today: 0, month: 0, waiting: 0 };
  const perRule = {};
  for (const q of recent) {
    perRule[q.rule_id] = perRule[q.rule_id] || { sent: 0, waiting: 0, failed: 0 };
    if (q.status === 'sent') {
      perRule[q.rule_id].sent++;
      const t = new Date(q.sent_at || q.created_at).getTime();
      if (melDay(t) === today) stats.today++;
      if (t >= monthStart) stats.month++;
    } else if (q.status === 'queued' || q.status === 'sending') { perRule[q.rule_id].waiting++; stats.waiting++; }
    else if (q.status === 'failed') perRule[q.rule_id].failed++;
  }
  const acc = process.env.IG_ACCESS_TOKEN ? await igAccount(process.env.IG_ACCESS_TOKEN) : { error: true };
  return res.status(200).json({
    connected: !acc.error, account: acc.error ? null : acc.accounts[0].username,
    stats, rules: rules.map(r => ({ ...r, counts: perRule[r.id] || { sent: 0, waiting: 0, failed: 0 } }))
  });
}

async function adminMedia(req, res) {
  const token = process.env.IG_ACCESS_TOKEN;
  const acc = token ? await igAccount(token) : null;
  if (!acc || acc.error) return res.status(502).json({ error: 'not_connected' });
  const ig = acc.accounts[0];
  const q = req.query || {};
  let url = acc.base + '/' + ig.id + '/media?fields=id,caption,media_type,media_product_type,thumbnail_url,media_url,permalink,timestamp&limit=24';
  if (q.after) url += '&after=' + encodeURIComponent(q.after);
  const r = await graph(url, token);
  if (!r.ok) return res.status(502).json({ error: 'meta', meta: metaError(r) });
  const items = (r.body.data || []).map(m => ({
    id: String(m.id), caption: m.caption || '', type: m.media_product_type || m.media_type,
    thumb: m.thumbnail_url || (m.media_type === 'IMAGE' || m.media_type === 'CAROUSEL_ALBUM' ? m.media_url : null),
    permalink: m.permalink || null, timestamp: m.timestamp || null
  }));
  const after = r.body.paging && r.body.paging.next && r.body.paging.cursors ? r.body.paging.cursors.after : null;
  return res.status(200).json({ items, after });
}

async function adminActivity(req, res) {
  const cols = 'id,rule_id,media_id,username,comment_text,status,send_at,sent_at,error,reply_text,created_at,ig_rules(dm_text,media_caption)';
  const q = '&order=created_at.desc&limit=300';
  const rows = (await svc('GET', 'ig_queue?select=' + cols + ',fallback' + q).catch(() => svc('GET', 'ig_queue?select=' + cols + q))) || [];
  return res.status(200).json({ rows });
}

function cleanList(x, max) {
  return (Array.isArray(x) ? x : String(x || '').split(',')).map(s => String(s || '').trim()).filter(Boolean).slice(0, max);
}

async function adminRuleSave(req, res, body) {
  const b = body || {};
  const mediaId = String(b.media_id || '').trim();
  const dm = String(b.dm_text || '').trim();
  if (!/^\d+$/.test(mediaId)) return res.status(400).json({ error: 'Pick a reel first.' });
  if (!dm) return res.status(400).json({ error: 'Write the DM first.' });
  if (dm.length > 1000) return res.status(400).json({ error: 'The DM is too long (1000 characters at most).' });
  let dmin = Math.round(Number(b.delay_min)), dmax = Math.round(Number(b.delay_max));
  if (!isFinite(dmin) || dmin < 0) dmin = 2;
  if (!isFinite(dmax) || dmax < 0) dmax = 6;
  if (dmin > 1440) dmin = 1440;
  if (dmax > 1440) dmax = 1440;
  if (dmax < dmin) [dmin, dmax] = [dmax, dmin];
  const row = {
    media_id: mediaId,
    media_caption: String(b.media_caption || '').slice(0, 300),
    media_thumb: b.media_thumb ? String(b.media_thumb).slice(0, 2000) : null,
    media_permalink: b.media_permalink ? String(b.media_permalink).slice(0, 500) : null,
    keywords: cleanList(b.keywords, 30).map(k => k.slice(0, 60)),
    dm_text: dm,
    reply_on: !!b.reply_on,
    replies: cleanList(b.replies, 3).map(r => r.slice(0, 300)),
    delay_min: dmin, delay_max: dmax,
    active: b.active !== false,
    fallback_on: b.fallback_on !== false,
    fallback_text: String(b.fallback_text || '').trim().slice(0, 300),
    updated_at: new Date().toISOString()
  };
  if (row.reply_on && !row.replies.length) return res.status(400).json({ error: 'Add at least one comment reply, or switch replies off.' });
  const write = r => b.id ? svc('PATCH', 'ig_rules?id=eq.' + Number(b.id), r, 'return=representation')
    : svc('POST', 'ig_rules?on_conflict=media_id', r, 'resolution=merge-duplicates,return=representation');
  let saved;
  try { saved = await write(row); }
  catch (e) {   // the fallback columns aren't there yet (supabase/ig-replies-fallback.sql): save the rest
    if (e.status !== 400 || !/fallback/.test(e.message)) throw e;
    const r = Object.assign({}, row); delete r.fallback_on; delete r.fallback_text;
    saved = await write(r);
  }
  return res.status(200).json({ rule: saved && saved[0] });
}

async function adminRuleDelete(req, res, body) {
  const id = Number(body && body.id);
  if (!id) return res.status(400).json({ error: 'missing id' });
  await svc('DELETE', 'ig_rules?id=eq.' + id, undefined, 'return=minimal');
  return res.status(200).json({ deleted: true });
}

/* ------------------------------------------------------------------ webhook */
async function queueComment(v) {
  const token = process.env.IG_ACCESS_TOKEN;
  if (!token || !v || !v.id || !v.media || !v.media.id || !v.from) return;
  const acc = await igAccount(token);
  if (acc.error) return;
  const me = acc.accounts[0];
  if (String(v.from.id) === me.id || (v.from.username && me.username && v.from.username.toLowerCase() === me.username.toLowerCase())) return; // never reply to ourselves
  const rules = (await svc('GET', 'ig_rules?select=id,keywords,delay_min,delay_max&active=is.true&media_id=eq.' + encodeURIComponent(String(v.media.id)) + '&limit=1')) || [];
  const rule = rules[0];
  if (!rule || !matchesKeywords(v.text, rule.keywords)) return;
  const row = {
    rule_id: rule.id, media_id: String(v.media.id), comment_id: String(v.id),
    ig_user_id: String(v.from.id), username: v.from.username || null, comment_text: String(v.text || '').slice(0, 500),
    send_at: new Date(Date.now() + randomDelayMs(rule.delay_min, rule.delay_max)).toISOString(), status: 'queued'
  };
  try { await svc('POST', 'ig_queue', row, 'return=minimal'); }
  catch (e) { if (e.status !== 409) throw e; } // already queued for this comment, or this person already got this reel's DM
}

async function webhook(req, res, raw) {
  if (!validSignature(raw, req.headers['x-hub-signature-256'], process.env.META_APP_SECRET)) {
    console.error('instagram webhook: bad or missing signature');
    return res.status(401).json({ error: 'bad_signature' });
  }
  let body;
  try { body = JSON.parse(raw.toString('utf8')); } catch (e) { return res.status(400).json({ error: 'bad_json' }); }
  const rows = [], comments = [];
  for (const entry of (body.entry || [])) {
    for (const change of (entry.changes || [])) {
      rows.push({ field: change.field || null, payload: change });
      if (change.field === 'comments') comments.push(change.value);
    }
    for (const msg of (entry.messaging || [])) rows.push({ field: 'messaging', payload: msg });
  }
  if (!rows.length) rows.push({ field: body.object || null, payload: body });
  try { await svc('POST', 'ig_events', rows, 'return=minimal'); }
  catch (e) { console.error('instagram webhook: could not save event', e.message); }
  for (const v of comments) {
    try { await queueComment(v); } catch (e) { console.error('instagram webhook: could not queue', e.message); }
  }
  return res.status(200).json({ received: rows.length });
}

/* ------------------------------------------------------------------ sender (every minute) */
async function run(req, res) {
  const q = req.query || {};
  if (!process.env.IG_VERIFY_TOKEN || q.key !== process.env.IG_VERIFY_TOKEN) return res.status(403).json({ error: 'forbidden' });
  const token = process.env.IG_ACCESS_TOKEN;
  if (!token) { const emails = await Emails.processOutbox(); return res.status(500).json({ error: 'IG_ACCESS_TOKEN is not set', emails }); }
  const acc = await igAccount(token);
  if (acc.error) { const emails = await Emails.processOutbox(); return res.status(502).json({ error: 'not_connected', ...acc.error, emails }); }
  const me = acc.accounts[0];
  const now = new Date().toISOString();
  // Anything stuck in "sending" for 10 minutes (a crash mid-send) is marked failed rather than sent twice.
  const stale = new Date(Date.now() - 10 * 60000).toISOString();
  await svc('PATCH', 'ig_queue?status=eq.sending&send_at=lt.' + encodeURIComponent(stale), { status: 'failed', error: 'Stopped while sending' }, 'return=minimal').catch(() => {});
  const dueQuery = (cols, rule) => 'ig_queue?select=' + cols + 'ig_rules(' + rule + ')&status=eq.queued&send_at=lte.' + encodeURIComponent(now) + '&order=send_at.asc&limit=' + MAX_SEND_PER_RUN;
  // Still sends if newer columns haven't been added yet (supabase/analytics.sql, supabase/ig-replies-fallback.sql).
  const due = (await svc('GET', dueQuery('id,comment_id,rule_id,attempts,', 'dm_text,reply_on,replies,active,fallback_on,fallback_text'))
    .catch(() => svc('GET', dueQuery('id,comment_id,rule_id,attempts,', 'dm_text,reply_on,replies,active')))
    .catch(() => svc('GET', dueQuery('id,comment_id,rule_id,', 'dm_text,reply_on,replies,active')))) || [];
  // A queue update that leaves out columns the database doesn't have yet, rather than failing.
  const patchQueue = (id, row) => svc('PATCH', 'ig_queue?id=eq.' + id, row, 'return=minimal').catch(e => {
    if (e.status !== 400) throw e;
    const r = Object.assign({}, row); delete r.fallback; delete r.attempts;
    return svc('PATCH', 'ig_queue?id=eq.' + id, r, 'return=minimal');
  });
  let sent = 0, failed = 0, skipped = 0, retry = 0;
  for (const item of due) {
    const claimed = await svc('PATCH', 'ig_queue?id=eq.' + item.id + '&status=eq.queued', { status: 'sending' }, 'return=representation');
    if (!claimed || !claimed.length) continue; // another run took it
    const rule = item.ig_rules;
    if (!rule || !rule.active) { await svc('PATCH', 'ig_queue?id=eq.' + item.id, { status: 'skipped', error: 'Auto reply switched off' }, 'return=minimal'); skipped++; continue; }
    const dm = await graph(acc.base + '/' + me.id + '/messages', token, 'POST', { recipient: { comment_id: item.comment_id }, message: { text: rule.dm_text } });
    // Meta's rate limit: put it back in the queue for later (no comment reply yet), and stop sending this run.
    const attempts = (item.attempts || 0) + 1;
    if (!dm.ok && Analytics.rateLimited(dm) && attempts < MAX_ATTEMPTS) {
      await patchQueue(item.id, { status: 'queued', attempts, send_at: new Date(Date.now() + retryDelayMs(attempts)).toISOString(), error: 'Waiting: Meta rate limit (try ' + attempts + ' of ' + MAX_ATTEMPTS + ')' });
      retry++;
      break;
    }
    let replyText = null, replyErr = null;
    if (dm.ok) {
      if (rule.reply_on) {
        replyText = pick(rule.replies);
        if (replyText) {
          const rr = await graph(acc.base + '/' + item.comment_id + '/replies', token, 'POST', { message: replyText });
          if (!rr.ok) replyErr = 'Comment reply: ' + (metaError(rr).message || rr.status);
        }
      }
      await patchQueue(item.id, { status: 'sent', sent_at: new Date().toISOString(), reply_text: replyText, error: replyErr, attempts });
      sent++;
    } else {
      // Instagram won't let us DM them (their account doesn't accept messages, or they blocked it): ask them under
      // their comment to DM instead. Never the usual "I sent you a DM" reply, because they didn't get one.
      let fallback = false;
      if (rule.fallback_on !== false && !Analytics.rateLimited(dm)) {   // not after giving up on Meta's rate limit: they could get DMs
        replyText = String(rule.fallback_text || '').trim() || DEFAULT_FALLBACK;
        const rr = await graph(acc.base + '/' + item.comment_id + '/replies', token, 'POST', { message: replyText });
        if (rr.ok) fallback = true;
        else { replyErr = 'Comment reply: ' + (metaError(rr).message || rr.status); replyText = null; }
      }
      await patchQueue(item.id, { status: 'failed', reply_text: replyText, attempts, fallback, error: ('DM: ' + (metaError(dm).message || dm.status) + (replyErr ? ' | ' + replyErr : '')).slice(0, 500) });
      failed++;
    }
  }
  const emails = await Emails.processOutbox();
  // When Meta has just said "too many calls", the number jobs wait for the next run.
  const content = retry ? { skipped: 'rate limit' } : await Content.refreshDaily({ igAccount, graph });
  const analytics = retry ? { skipped: 'rate limit' } : await Analytics.tick({ igAccount, graph });
  return res.status(200).json({ due: due.length, sent, failed, skipped, retry, emails, content, analytics });
}

/* ------------------------------------------------------------------ setup helpers */
async function check(req, res) {
  const token = process.env.IG_ACCESS_TOKEN;
  if (!token) return res.status(500).json({ connected: false, error: 'IG_ACCESS_TOKEN is not set in Vercel' });
  const a = await igAccount(token);
  if (a.error) return res.status(502).json({ connected: false, ...a.error });
  return res.status(200).json({ connected: true, via: a.via, accounts: a.accounts });
}

async function subscribe(req, res) {
  const q = req.query || {};
  if (!process.env.IG_VERIFY_TOKEN || q.key !== process.env.IG_VERIFY_TOKEN) return res.status(403).json({ error: 'forbidden' });
  const token = process.env.IG_ACCESS_TOKEN;
  if (!token) return res.status(500).json({ error: 'IG_ACCESS_TOKEN is not set in Vercel' });
  const a = await igAccount(token);
  if (a.error) return res.status(502).json({ error: 'no_instagram_account', ...a.error });
  const ig = a.accounts[0];
  const sub = await graph(a.base + '/' + ig.id + '/subscribed_apps?subscribed_fields=comments,messages', token, 'POST');
  const now = await graph(a.base + '/' + ig.id + '/subscribed_apps', token);
  const ok = !!(sub.ok && sub.body && sub.body.success);
  return res.status(ok ? 200 : 502).json({ account: ig.username, subscribed: ok, result: sub.body, current: now.body });
}

// Read-only. Tries each account metric on its own, plus one recent post, and reports which work.
async function insightsCheck(req, res) {
  const q = req.query || {};
  if (!process.env.IG_VERIFY_TOKEN || q.key !== process.env.IG_VERIFY_TOKEN) return res.status(403).json({ error: 'forbidden' });
  const token = process.env.IG_ACCESS_TOKEN;
  if (!token) return res.status(500).json({ error: 'IG_ACCESS_TOKEN is not set in Vercel' });
  const a = await igAccount(token);
  if (a.error) return res.status(502).json({ error: 'no_instagram_account', ...a.error });
  const ig = a.accounts[0];
  const until = Math.floor(Date.now() / 1000), since = until - 2 * 86400;
  const tries = [
    ['reach', 'period=day&since=' + since + '&until=' + until],
    ['follower_count', 'period=day&since=' + since + '&until=' + until],
    ['views', 'period=day&metric_type=total_value'],
    ['profile_views', 'period=day&metric_type=total_value'],
    ['profile_links_taps', 'period=day&metric_type=total_value'],
    ['website_clicks', 'period=day&metric_type=total_value'],
    ['accounts_engaged', 'period=day&metric_type=total_value'],
    ['total_interactions', 'period=day&metric_type=total_value'],
    ['saves', 'period=day&metric_type=total_value'],
    ['shares', 'period=day&metric_type=total_value'],
    ['follows_and_unfollows', 'period=day&metric_type=total_value&breakdown=follow_type'],
    ['follower_demographics', 'period=lifetime&metric_type=total_value&timeframe=this_month&breakdown=country']
  ];
  const account = {};
  for (const [m, extra] of tries) {
    const r = await graph(a.base + '/' + ig.id + '/insights?metric=' + m + '&' + extra, token);
    account[m] = r.ok ? 'ok' : (metaError(r).message || 'error ' + r.status);
  }
  const prof = await graph(a.base + '/' + ig.id + '?fields=followers_count,media_count', token);
  const media = await graph(a.base + '/' + ig.id + '/media?fields=id,media_product_type,timestamp&limit=1', token);
  let post = 'no posts';
  const m = media.ok && media.body && media.body.data && media.body.data[0];
  if (m) {
    const r = await graph(a.base + '/' + m.id + '/insights?metric=reach,views,saved,shares,likes,comments,total_interactions', token);
    post = r.ok ? (r.body.data || []).map(x => x.name).join(', ') : (metaError(r).message || 'error ' + r.status);
  }
  return res.status(200).json({ account: ig.username, profile: prof.ok ? prof.body : metaError(prof), insights: account, latestPost: post });
}

/* ------------------------------------------------------------------ router */
async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const q = req.query || {};
  const action = q.action || '';
  try {
    if (req.method === 'GET') {
      if (q['hub.mode'] !== undefined) {
        const ok = q['hub.mode'] === 'subscribe' && process.env.IG_VERIFY_TOKEN && q['hub.verify_token'] === process.env.IG_VERIFY_TOKEN;
        if (!ok) return res.status(403).send('Forbidden');
        res.setHeader('Content-Type', 'text/plain');
        return res.status(200).send(String(q['hub.challenge'] || ''));
      }
      if (action === 'check') return check(req, res);
      if (action === 'subscribe') return subscribe(req, res);
      if (action === 'insights_check') return insightsCheck(req, res);
      if (action === 'run') return run(req, res);
      if (action === 'content_insights') {
        if (!(await isCoach(req))) return res.status(401).json({ error: 'not_coach' });
        return Content.insightsNow(req, res, { igAccount, graph });
      }
      if (action === 'email_campaigns') {
        if (!(await isCoach(req))) return res.status(401).json({ error: 'not_coach' });
        return Emails.campaigns(req, res);
      }
      if (['rules', 'media', 'activity'].includes(action)) {
        if (!(await isCoach(req))) return res.status(401).json({ error: 'not_coach' });
        if (action === 'rules') return adminRules(req, res);
        if (action === 'media') return adminMedia(req, res);
        return adminActivity(req, res);
      }
      return res.status(404).json({ error: 'not_found' });
    }
    if (req.method === 'POST') {
      const raw = await readRawBody(req);
      if (!action) return webhook(req, res, raw);
      if (action === 'free_waitlist') {
        let b; try { b = JSON.parse(raw.toString('utf8') || '{}'); } catch (e) { return res.status(400).json({ error: 'bad_json' }); }
        return await Free.join(req, res, b || {});
      }
      if (!(await isCoach(req))) return res.status(401).json({ error: 'not_coach' });
      let body = {}; try { body = raw.length ? JSON.parse(raw.toString('utf8')) : {}; } catch (e) { return res.status(400).json({ error: 'bad_json' }); }
      if (action === 'rule_save') return adminRuleSave(req, res, body);
      if (action === 'rule_delete') return adminRuleDelete(req, res, body);
      if (action === 'free_notify') return await Free.notify(req, res, body);
      if (action === 'email_test') return Emails.test(req, res, body);
      if (action === 'content_ai') return Content.aiAssist(req, res, body);
      if (action === 'content_import') return Content.importReels(req, res, body, { igAccount, graph });
      if (action === 'email_send') return Emails.send(req, res, body);
      return res.status(404).json({ error: 'not_found' });
    }
    return res.status(405).json({ error: 'method_not_allowed' });
  } catch (e) {
    console.error('instagram:', action || req.method, e.message);
    return res.status(500).json({ error: 'server_error', message: e.message });
  }
}

module.exports = Object.assign(handler, { DEFAULT_FALLBACK, config: { api: { bodyParser: false } }, validSignature, matchesKeywords, typoDistance, normalise, randomDelayMs, retryDelayMs });
