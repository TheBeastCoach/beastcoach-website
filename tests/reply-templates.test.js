// Beast Coach Replies: templates to fill an auto reply in one tap, and keywords that forgive close spellings.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const ig = require('../api/instagram.js');
const ROOT = path.join(__dirname, '..');

test('keywords: close spellings of longer words match, short words stay exact', () => {
  const m = ig.matchesKeywords;
  for (const c of ['Recipe please!!', 'recipie', 'reciepe', 'receipe', 'recipi', 'resipe', 'resipi', 'recipes 🙏', 'can I get the RECIPE']) assert.equal(m(c, ['recipe']), true, c);
  for (const c of ['reply', 'I need this', 'rec', 'looks great']) assert.equal(m(c, ['recipe']), false, c);
  assert.equal(m('chalenge', ['challenge']), true);
  assert.equal(m('bmi?', ['bmi']), true);
  assert.equal(m('bmo', ['bmi']), false, 'three letter keywords must be exact');
  assert.equal(m('dicipline path pls', ['discipline path']), true, 'phrases match word by word');
  assert.equal(m('take a bath', ['discipline path']), false);
  assert.equal(m('anything', []), true, 'no keywords: every comment');
  assert.equal(ig.typoDistance('reciepe', 'recipe', 2), 1, 'swapped letters count as one');
});

test('reply templates: coach-only table, starters for recipes, challenge, calculator, Discipline Path and walking study', () => {
  const sql = fs.readFileSync(path.join(ROOT, 'supabase', 'reply-templates.sql'), 'utf8');
  assert.match(sql, /alter table public\.ig_reply_templates enable row level security/);
  assert.match(sql, /revoke all on public\.ig_reply_templates from anon/);
  assert.match(sql, /for all to authenticated\s+using \(public\.is_coach\(\)\) with check \(public\.is_coach\(\)\)/);
  const h = fs.readFileSync(path.join(ROOT, 'replies.html'), 'utf8');
  for (const [name, link] of [['Recipes', '/recipes'], ['Beast Challenge', '/beast-challenge'], ['BMI calculator', '/calculator'], ['Discipline Path', '/discipline-path'], ['Walking study', '/walking-study']]) {
    assert.match(h, new RegExp("name: '" + name + "'[\\s\\S]{0,600}https://beastcoach\\.fit" + link + "'"), name);
  }
  assert.doesNotMatch(h, /\u2014|\u2013/);
  for (const f of ['recipes', 'beast-challenge', 'calculator', 'discipline-path', 'walking-study']) assert.ok(fs.existsSync(path.join(ROOT, f + '.html')), f + ' page exists');
});

test('saved pieces: coach-only DMs, links, keywords and replies; starter links point at real pages', () => {
  const sql = fs.readFileSync(path.join(ROOT, 'supabase', 'reply-templates.sql'), 'utf8');
  assert.match(sql, /kind in \('dm', 'link', 'keywords', 'replies'\)/);
  assert.match(sql, /alter table public\.ig_snippets enable row level security/);
  assert.match(sql, /revoke all on public\.ig_snippets from anon/);
  assert.match(sql, /"snippets: coach full access" on public\.ig_snippets for all to authenticated\s+using \(public\.is_coach\(\)\) with check \(public\.is_coach\(\)\)/);
  const h = fs.readFileSync(path.join(ROOT, 'replies.html'), 'utf8');
  const links = /const LINKS = (\[[\s\S]*?\]\]);/.exec(h)[1];
  for (const m of links.matchAll(/https:\/\/beastcoach\.fit\/([a-z-]*)'/g)) {
    const page = m[1] || 'index';
    assert.ok(fs.existsSync(path.join(ROOT, page + '.html')), page + ' page exists');
  }
  for (const k of ["snipRow('keywords')", "snipRow('dm')", "snipRow('link')", "snipRow('replies')"]) assert.ok(h.includes(k), k);
});
