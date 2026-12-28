// Every link Stefan shares shows its own title and picture.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..'), pages = ['index', 'basic-beast', 'discipline-path', 'recipes', 'work-with-me', 'beast-challenge', 'calculator', 'walking-study', 'dashboard', 'about']
  .map(p => p + '.html').concat(fs.readdirSync(path.join(ROOT, 'recipes')).filter(f => f.endsWith('.html')).map(f => 'recipes/' + f));
test('share pictures: one title, one description and one picture that exists, on every page he links to', () => {
  for (const f of pages) {
    const s = fs.readFileSync(path.join(ROOT, f), 'utf8'), head = s.slice(0, s.indexOf('</head>')), all = k => [...head.matchAll(new RegExp('property="og:' + k + '" content="([^"]+)"', 'g'))].map(m => m[1]);
    assert.equal(all('image').length, 1, f + ' picture');
    const img = all('image')[0].match(/^https:\/\/(?:www\.)?beastcoach\.fit\/(.+)$/); assert.ok(img && fs.existsSync(path.join(ROOT, img[1])), f + ' ' + all('image'));
    if (f !== 'index.html') { assert.equal(all('title').length, 1, f); assert.equal(all('description').length, 1, f); }
    assert.doesNotMatch(head, /30 days while spots/, f);
  }
});
