// Instagram auto reply: one server function (Vercel's free plan allows 12 in total).
// GET  /api/instagram?hub.mode=subscribe...      Meta's one-time webhook check (hub.verify_token must equal IG_VERIFY_TOKEN)
// POST /api/instagram                            Meta sends new comments and DMs here; each is checked against META_APP_SECRET and saved to ig_events
// GET  /api/instagram?action=check               shows which Instagram account IG_ACCESS_TOKEN belongs to (never the token)
// GET  /api/instagram?action=subscribe&key=...   turns on comment and DM webhooks for that account (key = IG_VERIFY_TOKEN)
const crypto = require('crypto');
const { svc } = require('./_coaching.js');

const GRAPH = 'https://graph.facebook.com/v24.0';
const IG_GRAPH = 'https://graph.instagram.com/v24.0';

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

async function getJson(url, token, method) {
  try {
    const r = await fetch(url, { method: method || 'GET', headers: { Authorization: 'Bearer ' + token } });
    let body = null; try { body = await r.json(); } catch (e) { body = null; }
    return { ok: r.ok, status: r.status, body };
  } catch (e) { return { ok: false, status: 0, body: { error: { message: e.message } } }; }
}

function metaError(r) {
  const e = r && r.body && r.body.error;
  return e ? { message: e.message, type: e.type, code: e.code } : { status: r && r.status };
}

async function igAccount(token) {
  const fb = await getJson(GRAPH + '/me/assigned_instagram_accounts?fields=id,username', token);
  if (fb.ok && fb.body && Array.isArray(fb.body.data) && fb.body.data.length) return { via: 'unified', accounts: fb.body.data.map(a => ({ id: a.id, username: a.username || null })) };
  const ig = await getJson(IG_GRAPH + '/me?fields=user_id,username', token);
  if (ig.ok && ig.body && ig.body.username) return { via: 'instagram', accounts: [{ id: ig.body.user_id || ig.body.id, username: ig.body.username }] };
  return { error: { unified: metaError(fb), instagram: metaError(ig) } };
}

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
  const base = a.via === 'unified' ? GRAPH : IG_GRAPH;
  const sub = await getJson(base + '/' + ig.id + '/subscribed_apps?subscribed_fields=comments,messages', token, 'POST');
  const now = await getJson(base + '/' + ig.id + '/subscribed_apps', token);
  const ok = !!(sub.ok && sub.body && sub.body.success);
  return res.status(ok ? 200 : 502).json({ account: ig.username, subscribed: ok, result: sub.body, current: now.body });
}

async function webhook(req, res) {
  const raw = await readRawBody(req);
  if (!validSignature(raw, req.headers['x-hub-signature-256'], process.env.META_APP_SECRET)) {
    console.error('instagram webhook: bad or missing signature');
    return res.status(401).json({ error: 'bad_signature' });
  }
  let body;
  try { body = JSON.parse(raw.toString('utf8')); } catch (e) { return res.status(400).json({ error: 'bad_json' }); }
  const rows = [];
  for (const entry of (body.entry || [])) {
    for (const change of (entry.changes || [])) rows.push({ field: change.field || null, payload: change });
    for (const msg of (entry.messaging || [])) rows.push({ field: 'messaging', payload: msg });
  }
  if (!rows.length) rows.push({ field: body.object || null, payload: body });
  try { await svc('POST', 'ig_events', rows, 'return=minimal'); }
  catch (e) { console.error('instagram webhook: could not save', e.message); }
  // Always answer quickly: Meta retries, then turns the webhook off if we keep failing.
  return res.status(200).json({ received: rows.length });
}

async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const q = req.query || {};
  if (req.method === 'POST') return webhook(req, res);
  if (req.method !== 'GET') return res.status(405).json({ error: 'method_not_allowed' });
  if (q['hub.mode'] !== undefined) {
    const ok = q['hub.mode'] === 'subscribe' && process.env.IG_VERIFY_TOKEN && q['hub.verify_token'] === process.env.IG_VERIFY_TOKEN;
    if (!ok) return res.status(403).send('Forbidden');
    res.setHeader('Content-Type', 'text/plain');
    return res.status(200).send(String(q['hub.challenge'] || ''));
  }
  if (q.action === 'check') return check(req, res);
  if (q.action === 'subscribe') return subscribe(req, res);
  return res.status(404).json({ error: 'not_found' });
}

module.exports = Object.assign(handler, { config: { api: { bodyParser: false } }, validSignature });
