// Content hub (/content): coach-only tables and screenshots, and the live reel numbers.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const ig = require('../api/instagram.js');
const Content = require('../api/_content.js');
const ROOT = path.join(__dirname, '..');

test('content hub SQL: coach-only tables, private screenshots, nothing for anon', () => {
  const sql = fs.readFileSync(path.join(ROOT, 'supabase', 'content-hub.sql'), 'utf8');
  for (const t of ['content_items', 'content_insights']) {
    assert.match(sql, new RegExp('alter table public\\.' + t + ' enable row level security'));
    assert.match(sql, new RegExp('revoke all on public\\.' + t + ' from anon'));
  }
  assert.match(sql, /"content: coach full access" on public\.content_items for all to authenticated\s+using \(public\.is_coach\(\)\) with check \(public\.is_coach\(\)\)/);
  assert.match(sql, /values \('content-images', 'content-images', false,/, 'screenshots bucket is private');
  for (const op of ['select', 'insert', 'delete']) assert.match(sql, new RegExp('for ' + op + ' to authenticated[\\s\\S]{0,80}bucket_id = \'content-images\' and public\\.is_coach\\(\\)'));
  assert.match(sql, /check \(status in \('idea', 'rough', 'draft', 'complete', 'launched'\)\)/);
});

test('content hub page: noindex, coach sign-in, no secrets, no em or en dashes, calendar leaves ideas out', () => {
  const h = fs.readFileSync(path.join(ROOT, 'content.html'), 'utf8');
  assert.match(h, /<meta name="robots" content="noindex, nofollow">/);
  assert.match(h, /AdminCommon\.start\(\{ page: 'content'/);
  assert.doesNotMatch(h, /service_role|sb_secret_/);
  assert.doesNotMatch(h, /\u2014|\u2013/);
  assert.match(h, /function onCalendar\(it\) \{ return it\.status !== 'idea' && itemDate\(it\); \}/);
});

function res() {
  return { code: 0, body: null, headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; }, send(b) { this.body = b; return this; } };
}
test('content hub: live reel numbers refuse anyone without a coach session', async () => {
  const r = res();
  await ig({ method: 'GET', headers: {}, query: { action: 'content_insights', id: '1' } }, r);
  assert.equal(r.code, 401);
});

test('content hub: reel numbers fall back to one metric at a time when Instagram refuses the set', async () => {
  const calls = [];
  const graph = async url => {
    calls.push(url);
    if (url.includes('?fields=')) return { ok: true, status: 200, body: { like_count: 12, comments_count: 3, permalink: 'https://instagram.com/p/x' } };
    if (url.includes('metric=views,')) return { ok: false, status: 400, body: { error: { message: 'bad metric' } } };
    const m = /metric=(\w+)$/.exec(url)[1];
    if (m === 'total_interactions') return { ok: false, status: 400, body: { error: { message: 'not for this reel' } } };
    return { ok: true, status: 200, body: { data: [{ name: m, values: [{ value: 7 }] }] } };
  };
  const out = await Content.fetchMediaInsights(graph, 'https://g', 't', '123');
  assert.equal(out.numbers.views, 7);
  assert.equal(out.numbers.likes, 7, 'insights value wins over the basic count when both come back');
  assert.equal(out.numbers.comments, 7);
  assert.equal(out.numbers.total_interactions, undefined);
  assert.equal(out.error, null);
  assert.equal(out.meta.permalink, 'https://instagram.com/p/x');
});

test('content hub Claude: refuses anyone without a coach session', async () => {
  const { Readable } = require('stream');
  const req = Readable.from([Buffer.from('{"mode":"review","item":{"hook":"x"}}')]); req.method = 'POST'; req.headers = {}; req.query = { action: 'content_ai' };
  const r = res(); await ig(req, r);
  assert.equal(r.code, 401);
});

test('content hub Claude: prompts carry Stefan\'s rules, replies are parsed and lose any dashes', () => {
  const A = Content._ai;
  assert.match(A.VOICE, /fragile/);
  assert.match(A.VOICE, /Keep hooks tight/);
  assert.match(A.VOICE, /No hashtags, no emojis, no "follow me"/);
  assert.match(A.VOICE, /Australian spelling/);
  assert.match(A.VOICE, /Never use em dashes or en dashes/);
  const p = A.promptFor('field', 'hook', A.cleanItem({ hook: 'Forgot your oats?', note: 'n' }));
  assert.match(p, /Focus only on the Hook/);
  assert.match(p, /under 12 words/);
  assert.match(A.promptFor('review', null, A.cleanItem({ note: 'n' })), /"fragile"/);
  const out = A.noDashes(A.parseJson('Sure! {"feedback": "Good \u2014 but long", "suggestions": ["a \u2013 b"]} thanks'));
  assert.equal(out.feedback, 'Good, but long');
  assert.deepEqual(out.suggestions, ['a, b']);
  assert.throws(() => A.parseJson('no json here'));
  assert.equal(A.cleanItem({ script: 'x'.repeat(30000) }).script.length, 20000);
});

test('content hub Claude chat: playbook first, best videos included, curiosity hooks, page and server start from the same playbook', () => {
  const A = Content._ai;
  assert.match(A.VOICE, /Hooks create curiosity\. Never give away the payoff/);
  assert.match(A.VOICE, /playbook[\s\S]*comes first/);
  const sys = A.chatSystem({ playbook: 'Curiosity first.', top: [{ hook: 'In between meals', insights: { views: 900000 }, rating: 5, how_it_went: 'Went viral' }] });
  assert.match(sys, /STEFAN'S PLAYBOOK[\s\S]*Curiosity first\./);
  assert.match(sys, /"In between meals", 900000 views, rated 5\/5\. His notes: Went viral/);
  assert.match(sys, /"suggestions": \[\{"field": "hook"/);
  const msgs = A.cleanMessages([{ role: 'assistant', text: 'hi' }, { role: 'user', text: 'x'.repeat(5000) }]);
  assert.equal(msgs[1].content.length, 4000);
  const page = fs.readFileSync(path.join(ROOT, 'content.html'), 'utf8');
  const starter = /const STARTER_PLAYBOOK = `([\s\S]*?)`;/.exec(page)[1];
  assert.equal(starter, A.DEFAULT_PLAYBOOK);
  assert.match(A.DEFAULT_PLAYBOOK, /Sometimes it's not what you have in the meals, it's what you have in between/);
});

test('content hub import: refuses anyone without a coach session', async () => {
  const { Readable } = require('stream');
  const req = Readable.from([Buffer.from('{}')]); req.method = 'POST'; req.headers = {}; req.query = { action: 'content_import' };
  const r = res(); await ig(req, r);
  assert.equal(r.code, 401);
});
