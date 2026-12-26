// The email writer: blocks -> email (email-blocks.js), and the server routes that send it (api/_email-campaigns.js).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const EB = require('../email-blocks.js');
const ig = require('../api/instagram.js');

test('email blocks: every kind renders, with the logo, the opt-out line and no em or en dashes', () => {
  const blocks = EB.KINDS.map(k => Object.assign({ kind: k.kind }, k.make()));
  blocks.find(b => b.kind === 'heading').text = 'Big news';
  blocks.find(b => b.kind === 'text').text = 'Hi {name},\nLine two';
  blocks.find(b => b.kind === 'calendar').date = '2027-02-01';
  blocks.find(b => b.kind === 'quote').text = 'A quote';
  blocks.find(b => b.kind === 'thanks').text = 'For backing me this year.';
  blocks.find(b => b.kind === 'recipe').title = 'A recipe';
  blocks.find(b => b.kind === 'community').number = '40,075';
  blocks.find(b => b.kind === 'picture').image = 'https://example.com/a.jpg';
  blocks.find(b => b.kind === 'button').label = 'Go';
  const out = EB.render(EB.clean(blocks), { first: 'Amy Walker', subject: 'S' });
  assert.match(out.html, /beastcoach-email-logo\.png/);
  assert.match(out.html, /Hi Amy,<br>Line two/);
  assert.match(out.html, /Monday 1 February/);
  assert.match(out.html, /Thank you, Amy/);
  assert.match(out.html, /reply &quot;no thanks&quot;/);
  assert.match(out.text, /Hi Amy,\nLine two/);
  assert.doesNotMatch(out.html + out.text, /\u2014|\u2013/);
});

test('email blocks: {name} falls back to "there"', () => {
  const out = EB.render([{ kind: 'text', text: 'Hi {name},' }], {});
  assert.match(out.html, /Hi there,/);
});

test('email blocks: text is escaped and only https links and pictures get through', () => {
  const out = EB.render(EB.clean([
    { kind: 'text', text: '<script>alert(1)</script>' },
    { kind: 'button', label: '<b>x</b>', url: 'javascript:alert(1)' },
    { kind: 'picture', image: 'http://insecure.example/a.jpg' },
    { kind: 'quote', text: 'q', name: 'n', role: '', photo: 'data:image/png;base64,AAAA' }
  ]), {});
  assert.doesNotMatch(out.html, /<script>alert/);
  assert.match(out.html, /&lt;script&gt;/);
  assert.doesNotMatch(out.html, /javascript:/);
  assert.doesNotMatch(out.html, /insecure\.example/);
  assert.doesNotMatch(out.html, /data:image/);
});

test('email blocks: clean refuses unknown blocks, too many blocks and over-long text', () => {
  assert.throws(() => EB.clean([{ kind: 'iframe' }]));
  assert.throws(() => EB.clean(new Array(31).fill({ kind: 'signoff' })));
  assert.throws(() => EB.clean([{ kind: 'text', text: 'x'.repeat(4001) }]));
  const c = EB.clean([{ kind: 'challenge', type: 'nope', days: '999', extra: 'dropped' }]);
  assert.equal(c[0].type, 'mindset');
  assert.equal(c[0].days, 365);
  assert.equal(c[0].extra, undefined);
});

function res() {
  return { code: 0, body: null, headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; }, send(b) { this.body = b; return this; } };
}
test('email routes: listing, test and send all refuse anyone without a coach session', async () => {
  let r = res();
  await ig({ method: 'GET', headers: {}, query: { action: 'email_campaigns' } }, r);
  assert.equal(r.code, 401);
  const { Readable } = require('stream');
  for (const action of ['email_test', 'email_send']) {
    const req = Readable.from([Buffer.from('{}')]); req.method = 'POST'; req.headers = {}; req.query = { action };
    r = res(); await ig(req, r);
    assert.equal(r.code, 401, action);
  }
});

test('email sending SQL: coach-only function, server-only tables, coach-only picture uploads', () => {
  const sql = fs.readFileSync(path.join(__dirname, '..', 'supabase', 'email-campaigns.sql'), 'utf8');
  for (const t of ['email_optouts', 'email_campaigns', 'email_outbox']) {
    assert.match(sql, new RegExp('alter table public\\.' + t + ' enable row level security'));
    assert.match(sql, new RegExp('revoke all on public\\.' + t + ' from anon, authenticated'));
  }
  assert.match(sql, /unique \(campaign_id, email\)/);
  assert.match(sql, /admin_set_optout[\s\S]*if not public\.is_coach\(\) then raise exception/);
  assert.match(sql, /with check \(bucket_id = 'email-images' and public\.is_coach\(\)\)/);
  const srv = fs.readFileSync(path.join(__dirname, '..', 'api', '_email-campaigns.js'), 'utf8');
  assert.match(srv, /const DAILY_CAP = 80;/);
  assert.match(srv, /knownList\(req\)/, 'only addresses already on the coach\'s list can be sent to');
  assert.match(srv, /message\(OWNER, '\[Test\] '/, 'test emails go to Stefan only');
});
