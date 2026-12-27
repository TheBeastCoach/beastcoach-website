// The free month of Basic: the waitlist. Routed through api/instagram.js (Vercel's free plan allows
// 12 server functions). Claiming, cancelling and the counts are database functions (supabase/free-month.sql).
//
//   POST ?action=free_waitlist   { email } or { email, leave: true }      anyone: put me on the list, or take me off
//
// This file never sends an email. Stefan writes and sends every one himself on the Emails page (/emails), where free
// month people and the waitlist have their own filter.
const { svc, isEmail, clientIp, underLimit } = require('./_coaching.js');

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

module.exports = { join };
