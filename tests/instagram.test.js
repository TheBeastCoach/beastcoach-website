// Beast Coach Replies: the Instagram auto reply server logic (api/instagram.js).
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const { Readable } = require('stream');
const ig = require('../api/instagram.js');

function res() {
  return { code: 0, body: null, headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; }, send(b) { this.body = b; return this; } };
}
function post(body, headers, query) {
  const r = Readable.from([Buffer.from(body)]);
  r.method = 'POST'; r.headers = headers || {}; r.query = query || {};
  return r;
}

test('instagram: signature check accepts only Meta-signed bodies', () => {
  const raw = Buffer.from('{"entry":[]}');
  const sig = 'sha256=' + crypto.createHmac('sha256', 'secret').update(raw).digest('hex');
  assert.equal(ig.validSignature(raw, sig, 'secret'), true);
  assert.equal(ig.validSignature(raw, sig, 'other'), false);
  assert.equal(ig.validSignature(raw, undefined, 'secret'), false);
  assert.equal(ig.validSignature(raw, 'sha256=abc', 'secret'), false);
});

test('instagram: keywords match words (and close spellings), any case, ignoring punctuation and extra words', () => {
  assert.equal(ig.matchesKeywords('Recipe please!!', ['recipe']), true);
  assert.equal(ig.matchesKeywords('RECIPE', ['recipe', 'send']), true);
  assert.equal(ig.matchesKeywords('can you send it', ['send it']), true);
  assert.equal(ig.matchesKeywords('nice one', ['recipe']), false);
  assert.equal(ig.matchesKeywords('recipes', ['recipe']), true, 'close spellings and plurals count now');
  assert.equal(ig.matchesKeywords('anything at all', []), true, 'no keywords means any comment');
});

test('instagram: the random wait stays inside the range, even if min and max are swapped', () => {
  for (let i = 0; i < 200; i++) {
    const a = ig.randomDelayMs(2, 6), b = ig.randomDelayMs(6, 2);
    assert.ok(a >= 120000 && a <= 360000);
    assert.ok(b >= 120000 && b <= 360000);
  }
});

test('instagram: a webhook POST without a valid signature is refused', async () => {
  process.env.META_APP_SECRET = 'secret';
  const r = res();
  await ig(post('{"entry":[]}', { 'x-hub-signature-256': 'sha256=00' }), r);
  assert.equal(r.code, 401);
});

test('instagram: the admin actions refuse anyone without a coach session', async () => {
  for (const action of ['rules', 'media', 'activity']) {
    const r = res();
    await ig({ method: 'GET', headers: {}, query: { action } }, r);
    assert.equal(r.code, 401, action);
  }
  const r = res();
  await ig(post('{}', {}, { action: 'rule_save' }), r);
  assert.equal(r.code, 401);
});

test('instagram: the sender and the subscribe link need the key', async () => {
  process.env.IG_VERIFY_TOKEN = 'k';
  for (const action of ['run', 'subscribe']) {
    const r = res();
    await ig({ method: 'GET', headers: {}, query: { action, key: 'wrong' } }, r);
    assert.equal(r.code, 403, action);
  }
});

test('instagram: Meta webhook check echoes the challenge only with the right verify token', async () => {
  process.env.IG_VERIFY_TOKEN = 'vt';
  let r = res();
  await ig({ method: 'GET', headers: {}, query: { 'hub.mode': 'subscribe', 'hub.verify_token': 'vt', 'hub.challenge': '42' } }, r);
  assert.deepEqual([r.code, r.body], [200, '42']);
  r = res();
  await ig({ method: 'GET', headers: {}, query: { 'hub.mode': 'subscribe', 'hub.verify_token': 'no', 'hub.challenge': '42' } }, r);
  assert.equal(r.code, 403);
});

test('instagram: the admin pages are coach only and the repo holds no keys for the timer', () => {
  const fs = require('fs'), path = require('path');
  const sql = fs.readFileSync(path.join(__dirname, '..', 'supabase', 'ig-replies.sql'), 'utf8');
  assert.doesNotMatch(sql, /net\.http_get|key=/, 'the every-minute timer SQL (with its key) is not kept in the public repo');
  const common = fs.readFileSync(path.join(__dirname, '..', 'admin-common.js'), 'utf8');
  assert.match(common, /is_coach/);
  assert.match(common, /aal2/);
});

test('instagram: the insights check needs the key', async () => {
  process.env.IG_VERIFY_TOKEN = 'k';
  const r = res();
  await ig({ method: 'GET', headers: {}, query: { action: 'insights_check', key: 'nope' } }, r);
  assert.equal(r.code, 403);
});
