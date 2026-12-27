// The free month of Basic: the waitlist and its email. Routed through api/instagram.js (Vercel's free plan allows
// 12 server functions). Claiming, cancelling and the counts are database functions (supabase/free-month.sql).
//
//   POST ?action=free_waitlist   { email }            anyone: email me when a spot opens
//   POST ?action=free_notify     { send: false }      coach only: shows the email that would go out, and to how many
//   POST ?action=free_notify     { send: true }       coach only: queues it for everyone waiting
//
// Nothing is ever emailed by itself. It goes out only when Stefan taps the button, through the same queue as the
// Emails page (at most 80 a day, in the order people joined).
const { svc, isEmail, clientIp, underLimit, siteUrl } = require('./_coaching.js');
const EmailBlocks = require('../email-blocks.js');

const SUBJECT = 'A free spot just opened';
function blocks() {
  return EmailBlocks.clean([
    { kind: 'text', text: 'Hi {name},' },
    { kind: 'text', text: 'You asked me to tell you when a free month of Basic Beast opened up. One just has.' },
    { kind: 'text', text: 'Your meals and training built for you, plus all the tracking, free for 30 days. No card needed. First to claim it gets it, so if it has gone by the time you look, you are still on the list for the next one.' },
    { kind: 'button', label: 'Grab the spot', url: siteUrl() + '/free' },
    { kind: 'signoff' },
    { kind: 'text', text: 'Don\'t want these any more? Take yourself off the list at ' + siteUrl() + '/free?leave=1' }
  ]);
}

async function join(req, res, body) {
  const email = String(body.email || '').trim().toLowerCase();
  if (!isEmail(email)) return res.status(400).json({ error: 'bad_email', message: 'Enter a valid email.' });
  let ok;
  try { ok = await underLimit('waitlist:' + clientIp(req), 10, 3600); }
  catch (e) { return res.status(503).json({ error: 'busy', message: 'Please try again in a moment.' }); }
  if (!ok) return res.status(429).json({ error: 'rate_limited', message: 'Too many tries. Please wait a while.' });
  if (body.leave === true) await svc('DELETE', 'coaching_free_waitlist?email=eq.' + encodeURIComponent(email), undefined, 'return=minimal');
  else await svc('POST', 'coaching_free_waitlist?on_conflict=email', { email }, 'resolution=ignore-duplicates,return=minimal');
  // The same answer whether or not the address was there, so this cannot be used to look people up.
  return res.status(200).json({ ok: true });
}

async function waiting() {
  const [list, out] = await Promise.all([
    svc('GET', 'coaching_free_waitlist?select=email&order=created_at.asc&limit=5000'),
    svc('GET', 'email_optouts?select=email&limit=10000')
  ]);
  const gone = new Set((out || []).map(o => o.email));
  return (list || []).map(r => r.email).filter(e => !gone.has(e));
}

async function notify(req, res, body) {
  const b = blocks(), emails = await waiting();
  if (body.send !== true) return res.status(200).json({ subject: SUBJECT, html: EmailBlocks.render(b, { first: 'Sam', subject: SUBJECT }).html, to: emails.length });
  if (!emails.length) return res.status(200).json({ ok: true, queued: 0 });
  // A preview link shares the real waitlist, so it never emails anyone.
  if (process.env.VERCEL_ENV === 'preview') return res.status(200).json({ ok: true, queued: 0, preview: true });
  // Two taps in a row must not email people twice.
  const recent = await svc('GET', 'email_campaigns?select=id&subject=eq.' + encodeURIComponent(SUBJECT) + '&created_at=gt.' + encodeURIComponent(new Date(Date.now() - 120000).toISOString()) + '&limit=1');
  if (recent && recent.length) return res.status(200).json({ ok: true, queued: 0, already: true });
  const c = await svc('POST', 'email_campaigns', { subject: SUBJECT, blocks: b, total: emails.length }, 'return=representation');
  for (let i = 0; i < emails.length; i += 500) {
    await svc('POST', 'email_outbox?on_conflict=campaign_id,email', emails.slice(i, i + 500).map(email => ({ email, first_name: null, campaign_id: c[0].id })), 'resolution=ignore-duplicates,return=minimal');
  }
  await svc('PATCH', 'coaching_free_waitlist?email=not.is.null', { notified_at: new Date().toISOString() }, 'return=minimal');
  return res.status(200).json({ ok: true, queued: emails.length });
}

module.exports = { join, notify, SUBJECT, blocks };
