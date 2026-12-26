// Instagram webhook (GET and POST /api/ig-webhook).
// GET: Meta checks the address once when the webhook is set up (hub.verify_token must equal IG_VERIFY_TOKEN).
// POST: Meta sends new comments and DMs here. Each one is checked against META_APP_SECRET, then saved to ig_events.
// Stage 1 only saves what arrives, so we can prove comments come in. Replies come in a later stage.
const crypto = require('crypto');
const { svc } = require('./_coaching.js');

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

module.exports = Object.assign(async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'GET') {
    const q = req.query || {};
    const ok = q['hub.mode'] === 'subscribe' && process.env.IG_VERIFY_TOKEN && q['hub.verify_token'] === process.env.IG_VERIFY_TOKEN;
    if (!ok) return res.status(403).send('Forbidden');
    res.setHeader('Content-Type', 'text/plain');
    return res.status(200).send(String(q['hub.challenge'] || ''));
  }

  if (req.method !== 'POST') return res.status(405).json({ error: 'method_not_allowed' });

  const raw = await readRawBody(req);
  if (!validSignature(raw, req.headers['x-hub-signature-256'], process.env.META_APP_SECRET)) {
    console.error('ig-webhook: bad or missing signature');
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

  try {
    await svc('POST', 'ig_events', rows, 'return=minimal');
  } catch (e) {
    console.error('ig-webhook: could not save', e.message);
  }
  // Always answer quickly: Meta retries and then turns the webhook off if we keep failing.
  return res.status(200).json({ received: rows.length });
}, { config: { api: { bodyParser: false } }, validSignature });
