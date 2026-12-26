// Connection check for the Instagram auto reply (GET /api/ig-check).
// Uses the IG_ACCESS_TOKEN secret to ask Meta which Instagram account it belongs to.
// Returns only the account's id and username, never the token.
const GRAPH = 'https://graph.facebook.com/v24.0';
const IG_GRAPH = 'https://graph.instagram.com/v24.0';

async function getJson(url, token) {
  const r = await fetch(url, { headers: { Authorization: 'Bearer ' + token } });
  let body = null;
  try { body = await r.json(); } catch (e) { body = null; }
  return { ok: r.ok, status: r.status, body };
}

function metaError(res) {
  const e = res && res.body && res.body.error;
  return e ? { message: e.message, type: e.type, code: e.code } : { status: res && res.status };
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') return res.status(405).json({ error: 'method_not_allowed' });
  const token = process.env.IG_ACCESS_TOKEN;
  if (!token) return res.status(500).json({ connected: false, error: 'IG_ACCESS_TOKEN is not set in Vercel' });

  // A token from "API setup with Unified login" is a Facebook-side token: list the Instagram accounts it can use.
  const fb = await getJson(GRAPH + '/me/assigned_instagram_accounts?fields=id,username', token);
  if (fb.ok && fb.body && Array.isArray(fb.body.data) && fb.body.data.length) {
    return res.status(200).json({
      connected: true,
      via: 'unified',
      accounts: fb.body.data.map(a => ({ id: a.id, username: a.username || null }))
    });
  }

  // Fall back to an Instagram-side token.
  const ig = await getJson(IG_GRAPH + '/me?fields=user_id,username', token);
  if (ig.ok && ig.body && ig.body.username) {
    return res.status(200).json({ connected: true, via: 'instagram', accounts: [{ id: ig.body.user_id || ig.body.id, username: ig.body.username }] });
  }

  return res.status(502).json({ connected: false, unified: metaError(fb), instagram: metaError(ig) });
};
