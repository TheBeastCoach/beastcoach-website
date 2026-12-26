// Emails written on the Emails page (/emails) and sent to people Stefan ticks. Routed through api/instagram.js
// (Vercel's free plan allows 12 server functions, and that one already has the coach check and the every-minute timer).
//
//   GET  ?action=email_campaigns      the last 50 emails with their counts (coach only)
//   POST ?action=email_test           renders the email and sends it to Stefan only (coach only)
//   POST ?action=email_send           queues it for the ticked people: known addresses only, opted-out people left out (coach only)
//   the timer (action=run)            sends what is queued, at most DAILY_CAP a UTC day across all of these emails
//
// Resend's free plan allows 100 emails a UTC day, shared with the coaching receipts, so these stop at 80.
const { svc, SUPABASE_URL, PUBLISHABLE_KEY } = require('./_coaching.js');
const { FROM, REPLY_TO, OWNER } = require('./_email.js');
const EmailBlocks = require('../email-blocks.js');

const DAILY_CAP = 80;
const PER_RUN = 50;
const MAX_RECIPIENTS = 5000;

function cleanSubject(s) {
  s = String(s || '').replace(/\s+/g, ' ').trim();
  if (!s) throw new Error('Add a subject line.');
  if (s.length > 200) throw new Error('The subject is too long (200 characters at most).');
  return s;
}

function userToken(req) {
  const h = req.headers.authorization || '';
  return h.startsWith('Bearer ') ? h.slice(7) : '';
}

// The coach's own email list, read with the coach's session, so only addresses already in Beast Coach can be sent to.
async function knownList(req) {
  const r = await fetch(SUPABASE_URL + '/rest/v1/rpc/admin_email_list', {
    method: 'POST', headers: { apikey: PUBLISHABLE_KEY, Authorization: 'Bearer ' + userToken(req), 'Content-Type': 'application/json' }, body: '{}'
  });
  if (!r.ok) throw new Error('Could not read the email list (' + r.status + ')');
  return r.json();
}

async function resend(path, body, idem) {
  const key = process.env.RESEND_API_KEY;
  if (!key) return { ok: false, status: 0, body: { message: 'RESEND_API_KEY is not set' } };
  const headers = { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' };
  if (idem) headers['Idempotency-Key'] = idem;
  try {
    const r = await fetch('https://api.resend.com' + path, { method: 'POST', headers, body: JSON.stringify(body) });
    let data = null; try { data = await r.json(); } catch (e) { data = null; }
    return { ok: r.ok, status: r.status, body: data };
  } catch (e) { return { ok: false, status: 0, body: { message: e.message } }; }
}

function message(to, subject, blocks, first) {
  const out = EmailBlocks.render(blocks, { first, subject });
  return {
    from: FROM, to: [to], reply_to: REPLY_TO, subject, html: out.html, text: out.text,
    headers: { 'List-Unsubscribe': '<mailto:' + REPLY_TO + '?subject=no%20thanks>' }
  };
}

async function campaigns(req, res) {
  const rows = (await svc('GET', 'email_campaigns?select=id,subject,total,created_at&order=created_at.desc&limit=50')) || [];
  const ids = rows.map(r => r.id);
  const counts = {};
  if (ids.length) {
    const out = (await svc('GET', 'email_outbox?select=campaign_id,status&campaign_id=in.(' + ids.join(',') + ')&limit=100000')) || [];
    for (const o of out) {
      const c = counts[o.campaign_id] = counts[o.campaign_id] || { queued: 0, sending: 0, sent: 0, failed: 0, skipped: 0 };
      c[o.status] = (c[o.status] || 0) + 1;
    }
  }
  return res.status(200).json({ dailyCap: DAILY_CAP, campaigns: rows.map(r => ({ ...r, counts: counts[r.id] || {} })) });
}

async function test(req, res, body) {
  let subject, blocks;
  try { subject = cleanSubject(body.subject); blocks = EmailBlocks.clean(body.blocks); } catch (e) { return res.status(400).json({ error: e.message }); }
  if (!blocks.length) return res.status(400).json({ error: 'Add at least one block.' });
  const r = await resend('/emails', message(OWNER, '[Test] ' + subject, blocks, 'Stefan'));
  if (!r.ok) return res.status(502).json({ error: 'Resend refused the test email: ' + ((r.body && (r.body.message || r.body.name)) || r.status) });
  return res.status(200).json({ ok: true, to: OWNER });
}

async function send(req, res, body) {
  let subject, blocks;
  try { subject = cleanSubject(body.subject); blocks = EmailBlocks.clean(body.blocks); } catch (e) { return res.status(400).json({ error: e.message }); }
  if (!blocks.length) return res.status(400).json({ error: 'Add at least one block.' });
  const wanted = Array.isArray(body.emails) ? [...new Set(body.emails.map(e => String(e || '').trim().toLowerCase()).filter(Boolean))] : [];
  if (!wanted.length) return res.status(400).json({ error: 'Tick at least one person.' });
  if (wanted.length > MAX_RECIPIENTS) return res.status(400).json({ error: 'Too many people in one send.' });
  const list = await knownList(req);
  const byEmail = new Map(list.map(r => [r.email, r]));
  const rows = [], unknown = [], optedOut = [];
  for (const e of wanted) {
    const p = byEmail.get(e);
    if (!p) { unknown.push(e); continue; }
    if (p.unsubscribed) { optedOut.push(e); continue; }
    rows.push({ email: e, first_name: p.name ? String(p.name).trim().split(/\s+/)[0].slice(0, 60) : null });
  }
  if (!rows.length) return res.status(400).json({ error: 'Nobody left to send to: everyone ticked has opted out or is not on the list.' });
  const created = await svc('POST', 'email_campaigns', { subject, blocks, total: rows.length }, 'return=representation');
  const id = created[0].id;
  for (let i = 0; i < rows.length; i += 500) {
    await svc('POST', 'email_outbox?on_conflict=campaign_id,email', rows.slice(i, i + 500).map(r => ({ ...r, campaign_id: id })), 'resolution=ignore-duplicates,return=minimal');
  }
  return res.status(200).json({ ok: true, id, queued: rows.length, optedOut: optedOut.length, unknown: unknown.length, dailyCap: DAILY_CAP });
}

function utcMidnight() { const d = new Date(); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())).toISOString(); }

// Called by the every-minute timer. Never throws: a problem here must not stop the Instagram replies.
async function processOutbox() {
  try {
    const stale = new Date(Date.now() - 10 * 60000).toISOString();
    await svc('PATCH', 'email_outbox?status=eq.sending&claimed_at=lt.' + encodeURIComponent(stale), { status: 'failed', error: 'Stopped while sending' }, 'return=minimal').catch(() => {});
    const sentToday = await svc('GET', 'email_outbox?select=id&status=eq.sent&sent_at=gte.' + encodeURIComponent(utcMidnight()) + '&limit=' + (DAILY_CAP + 1));
    const room = Math.min(PER_RUN, DAILY_CAP - (sentToday || []).length);
    if (room <= 0) return { sent: 0, waiting: 'daily cap' };
    const due = (await svc('GET', 'email_outbox?select=id,campaign_id,email,first_name&status=eq.queued&order=created_at.asc,id.asc&limit=' + room)) || [];
    if (!due.length) return { sent: 0 };
    const optouts = new Set(((await svc('GET', 'email_optouts?select=email&email=in.(' + due.map(d => '"' + d.email.replace(/"/g, '') + '"').join(',') + ')')) || []).map(o => o.email));
    const claimed = (await svc('PATCH', 'email_outbox?status=eq.queued&id=in.(' + due.map(d => d.id).join(',') + ')', { status: 'sending', claimed_at: new Date().toISOString() }, 'return=representation')) || [];
    if (!claimed.length) return { sent: 0 };
    const skip = claimed.filter(c => optouts.has(c.email));
    if (skip.length) await svc('PATCH', 'email_outbox?id=in.(' + skip.map(s => s.id).join(',') + ')', { status: 'skipped', error: 'Opted out' }, 'return=minimal');
    const go = claimed.filter(c => !optouts.has(c.email));
    if (!go.length) return { sent: 0, skipped: skip.length };
    const cids = [...new Set(go.map(g => g.campaign_id))];
    const camps = new Map(((await svc('GET', 'email_campaigns?select=id,subject,blocks&id=in.(' + cids.join(',') + ')')) || []).map(c => [c.id, c]));
    const msgs = [], rows = [];
    for (const g of go) {
      const c = camps.get(g.campaign_id);
      if (!c) { await svc('PATCH', 'email_outbox?id=eq.' + g.id, { status: 'failed', error: 'Email not found' }, 'return=minimal'); continue; }
      try { msgs.push(message(g.email, c.subject, EmailBlocks.clean(c.blocks), g.first_name)); rows.push(g); }
      catch (e) { await svc('PATCH', 'email_outbox?id=eq.' + g.id, { status: 'failed', error: e.message.slice(0, 300) }, 'return=minimal'); }
    }
    if (!msgs.length) return { sent: 0 };
    const r = await resend('/emails/batch', msgs, 'outbox-' + rows.map(x => x.id).join('-').slice(0, 200));
    const ids = rows.map(x => x.id).join(',');
    if (r.ok) {
      await svc('PATCH', 'email_outbox?id=in.(' + ids + ')', { status: 'sent', sent_at: new Date().toISOString(), error: null }, 'return=minimal');
      return { sent: rows.length };
    }
    const why = String((r.body && (r.body.message || r.body.name)) || ('Resend ' + r.status)).slice(0, 300);
    // Over Resend's daily allowance or a passing problem: put them back to try again later. Anything else is a real failure.
    if (r.status === 429 || r.status === 0 || r.status >= 500) {
      await svc('PATCH', 'email_outbox?id=in.(' + ids + ')', { status: 'queued', error: why }, 'return=minimal');
      return { sent: 0, retry: why };
    }
    // Refused as a whole (one bad address fails a batch): send one by one, so only the bad ones fail.
    let sent = 0, failed = 0;
    for (let i = 0; i < rows.length; i++) {
      const one = await resend('/emails', msgs[i], 'outbox-one-' + rows[i].id);
      if (one.ok) { sent++; await svc('PATCH', 'email_outbox?id=eq.' + rows[i].id, { status: 'sent', sent_at: new Date().toISOString(), error: null }, 'return=minimal'); }
      else if (one.status === 429) { await svc('PATCH', 'email_outbox?id=eq.' + rows[i].id, { status: 'queued', error: 'Daily limit reached' }, 'return=minimal'); }
      else { failed++; await svc('PATCH', 'email_outbox?id=eq.' + rows[i].id, { status: 'failed', error: String((one.body && (one.body.message || one.body.name)) || ('Resend ' + one.status)).slice(0, 300) }, 'return=minimal'); }
    }
    return { sent, failed, batchError: why };
  } catch (e) {
    console.error('email outbox:', e.message);
    return { error: e.message };
  }
}

module.exports = { campaigns, test, send, processOutbox, DAILY_CAP, _message: message };
