// Turns on comment and DM webhooks for the connected Instagram account (GET /api/ig-subscribe?key=<IG_VERIFY_TOKEN>).
// Run once after the webhook is set up in Meta. Safe to run again.
const GRAPH = 'https://graph.facebook.com/v24.0';

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const q = req.query || {};
  if (!process.env.IG_VERIFY_TOKEN || q.key !== process.env.IG_VERIFY_TOKEN) return res.status(403).json({ error: 'forbidden' });
  const token = process.env.IG_ACCESS_TOKEN;
  if (!token) return res.status(500).json({ error: 'IG_ACCESS_TOKEN is not set in Vercel' });
  const auth = { Authorization: 'Bearer ' + token };

  const acc = await fetch(GRAPH + '/me/assigned_instagram_accounts?fields=id,username', { headers: auth }).then(r => r.json()).catch(() => null);
  const ig = acc && acc.data && acc.data[0];
  if (!ig) return res.status(502).json({ error: 'no_instagram_account', meta: acc && acc.error });

  const fields = 'comments,messages';
  const sub = await fetch(GRAPH + '/' + ig.id + '/subscribed_apps?subscribed_fields=' + fields, { method: 'POST', headers: auth }).then(r => r.json()).catch(e => ({ error: { message: e.message } }));
  const now = await fetch(GRAPH + '/' + ig.id + '/subscribed_apps', { headers: auth }).then(r => r.json()).catch(() => null);
  return res.status(sub && sub.success ? 200 : 502).json({ account: ig.username, subscribed: !!(sub && sub.success), result: sub, current: now });
};
