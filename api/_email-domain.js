// Can the part after the @ get email at all? GET /api/check-email?domain=gmail.com (vercel.json sends it to api/recipes.js).
// Only the domain is asked about, never the person's address. Answers: yes, no, or unknown. Only a clear "no" stops anyone.
const dns = require('dns').promises;
const GONE = ['ENOTFOUND', 'ENODATA'];

async function domainGetsEmail(domain, resolver = dns) {
  try {
    const mx = await resolver.resolveMx(domain);
    // One record with an empty name is how a domain says "I never take email".
    return mx.some(m => m.exchange && m.exchange !== '.') ? 'yes' : 'no';
  } catch (e) { if (!GONE.includes(e.code)) return 'unknown'; }
  // No mail record. Mail can still go to the domain's own address, so look for one before saying no.
  const found = await Promise.all(['resolve4', 'resolve6'].map(k => resolver[k](domain).then(r => r.length ? 'yes' : 'no', e => GONE.includes(e.code) ? 'no' : 'unknown')));
  return found.includes('yes') ? 'yes' : found.includes('unknown') ? 'unknown' : 'no';
}

async function checkEmailDomain(req, res, resolver) {
  const domain = String((req.query && req.query.domain) || '').toLowerCase();
  if (domain.length > 253 || !/^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,63}$/.test(domain)) return res.status(200).json({ email: 'no' });
  const late = new Promise(r => setTimeout(r, 2500, 'unknown').unref());
  const email = await Promise.race([domainGetsEmail(domain, resolver).catch(() => 'unknown'), late]);
  return res.status(200).json({ email });
}
module.exports = { checkEmailDomain, domainGetsEmail };
