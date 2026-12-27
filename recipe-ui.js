// Shared recipe pieces: the same cards, numbers and recipe layout on the public pages, the page builder and the dashboard.
// Used by scripts/build-recipe-teasers.js (Node), recipe-page.js and dashboard.html (browser).
(function (root, make) { if (typeof module === 'object' && module.exports) module.exports = make(); else root.RecipeUI = make(); })(this, function () {
  const ICONS = {
    nourish: '<path d="M3 3 V7.5 C3 9 4 10 5 10 C6 10 7 9 7 7.5 V3" stroke="currentColor"/><path d="M5 10 V21" stroke="currentColor"/><circle cx="12.5" cy="12" r="3.6" stroke="currentColor"/><path d="M21 21 V3 C19 5 18.8 8 18.8 11.5 H21" stroke="currentColor"/>',
    bowl: '<path d="M3 12 H21 C21 17 17 21 12 21 C7 21 3 17 3 12 Z" stroke="currentColor"/><path d="M12.5 12 L17.5 5" stroke="currentColor"/><circle cx="18.5" cy="3.8" r="2" fill="currentColor" stroke="none"/>',
    build: '<path d="M3 12 H21 C21 17 17 21 12 21 C7 21 3 17 3 12 Z" stroke="currentColor"/><circle cx="8" cy="7.2" r="1.7" fill="currentColor" stroke="none"/><circle cx="12" cy="5" r="1.7" fill="currentColor" stroke="none"/><circle cx="16" cy="7.2" r="1.7" fill="currentColor" stroke="none"/>',
    apple: '<path d="M12 7.8 C10.5 6.2 7.5 6 5.8 8.2 C3.8 10.7 4.5 15 6.8 18.3 C8 20 9.8 20.8 12 19.8 C14.2 20.8 16 20 17.2 18.3 C19.5 15 20.2 10.7 18.2 8.2 C16.5 6 13.5 6.2 12 7.8 Z" stroke="currentColor"/><path d="M12 7.8 C12 5.6 12.9 4 14.6 3" stroke="currentColor"/><circle cx="8.6" cy="12" r="1.2" fill="currentColor" stroke="none"/>',
    dumbbell: '<rect x="3.5" y="7" width="3.5" height="10" rx="1.75" stroke="currentColor"/><rect x="17" y="7" width="3.5" height="10" rx="1.75" stroke="currentColor"/><path d="M7 12 H17" stroke="currentColor"/><circle cx="12" cy="12" r="2.4" fill="currentColor" stroke="none"/>',
    burn: '<path d="M12 21 C7.5 21 5 18 5 14.5 C5 11 7.5 9.5 8.5 6 C10.5 7 11.5 8.5 11.5 10 C13.5 8.5 14 6 13.5 3 C17 5 19 9.5 19 14 C19 18 16.5 21 12 21 Z" stroke="currentColor"/><circle cx="12" cy="16" r="2" fill="currentColor" stroke="none"/>',
    protein: '<path d="M7 3 C7 8 17 9 17 12 C17 15 7 16 7 21" stroke="currentColor"/><path d="M17 3 C17 8 7 9 7 12 C7 15 17 16 17 21" stroke="currentColor"/>',
    carbs: '<path d="M12 21 V7" stroke="currentColor"/><path d="M12 12 L8 8.5 M12 12 L16 8.5 M12 17 L8 13.5 M12 17 L16 13.5" stroke="currentColor"/><circle cx="12" cy="3.8" r="2" fill="currentColor" stroke="none"/>',
    fat: '<path d="M12 3 C12 3 5.5 10 5.5 14.7 A6.5 6.5 0 0 0 18.5 14.7 C18.5 10 12 3 12 3 Z" stroke="currentColor"/>',
    fibre: '<path d="M5 19 C5 10 10 5 20 4.5 C20 14 15 19 5 19 Z" stroke="currentColor"/><path d="M5 19 L13 11" stroke="currentColor"/>',
    timer: '<circle cx="12" cy="12" r="9.5" stroke="currentColor"/><path d="M12 6.5 V12 L15.5 14" stroke="currentColor"/><circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"/>',
    heart: '<path d="M12 20.5 C12 20.5 3 15 3 8.8 C3 6 5 4 7.5 4 C9.4 4 11 5 12 6.7 C13 5 14.6 4 16.5 4 C19 4 21 6 21 8.8 C21 15 12 20.5 12 20.5 Z" stroke="currentColor"/><path d="M7 11.5 H9.5 L11 9 L13 14 L14.5 11.5 H17" stroke="currentColor"/>',
    shield: '<path d="M12 21.5 C12 21.5 4.5 18 4.5 11 V5 L12 2.5 L19.5 5 V11 C19.5 18 12 21.5 12 21.5 Z" stroke="currentColor"/><circle cx="12" cy="10.5" r="2" fill="currentColor" stroke="none"/><path d="M12 12.5 V15.5" stroke="currentColor"/>',
    doc: '<path d="M14 3 H7 A2 2 0 0 0 5 5 V19 A2 2 0 0 0 7 21 H17 A2 2 0 0 0 19 19 V8 Z" stroke="currentColor"/><path d="M14 3 V8 H19 M9 13 H15 M9 17 H13" stroke="currentColor"/>',
    search: '<circle cx="10.5" cy="10.5" r="7" stroke="currentColor"/><path d="M15.8 15.8 L21 21" stroke="currentColor"/><circle cx="10.5" cy="10.5" r="1.8" fill="currentColor" stroke="none"/>',
    lock: '<rect x="4.5" y="11" width="15" height="9.5" rx="2" stroke="currentColor"/><path d="M8 11 V7.5 A4 4 0 0 1 16 7.5 V11" stroke="currentColor"/><circle cx="12" cy="15.7" r="1.4" fill="currentColor" stroke="none"/>',
    back: '<path d="M14.5 5 L7.5 12 L14.5 19" stroke="currentColor"/>',
    next: '<path d="M9.5 5 L16.5 12 L9.5 19" stroke="currentColor"/>'
  };
  const ic = k => '<svg class="ric" viewBox="0 0 24 24" aria-hidden="true" focusable="false">' + ICONS[k] + '</svg>';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // Long dashes never show: a range reads "4 to 5", anything else becomes a comma.
  const tidy = s => String(s == null ? '' : s).replace(/pasteurized/g, 'pasteurised').replace(/flavor/g, 'flavour').replace(/\b(F|f)iber\b/g, '$1ibre').replace(/(\d)\s*[–—]\s*(?=\d)/g, '$1 to ').replace(/\s*[–—]\s*/g, ', ');
  const num = n => { const r = Math.round(Number(n) * 10) / 10; return String(r); };
  const has = v => v !== null && v !== undefined && v !== '' && !isNaN(Number(v));
  const src = image => '/' + String(image).replace(/^\/+/, '');
  const thumb = image => src(image).replace('/recipe-img/', '/recipe-img/t/').replace(/\.\w+$/, '.webp');

  const NUTS = [['kcal', 'Calories', '', 'burn', 'orange'], ['protein', 'Protein', 'g', 'protein', 'lime'], ['carbs', 'Carbs', 'g', 'carbs', 'cyan'], ['fat', 'Fat', 'g', 'fat', 'amber'], ['fibre', 'Fibre', 'g', 'fibre', 'purple']];
  function numbers(r) {
    const cells = NUTS.filter(n => has(r[n[0]])).map(n => '<div class="rn c-' + n[4] + '">' + ic(n[3]) + '<b>' + (n[0] === 'kcal' ? Math.round(r.kcal) : num(r[n[0]])) + n[2] + '</b><span>' + n[1] + '</span></div>').join('');
    return cells ? '<div class="rnums">' + cells + '</div>' + (r.basis ? '<p class="rbasis">' + esc(r.basis.charAt(0).toUpperCase() + r.basis.slice(1)) + '</p>' : '') : '';
  }
  function photo(r, big) {
    if (!r.image) return '<span class="rph c-lime">' + ic('bowl') + '<i>Photo on its way</i></span>';
    return '<img src="' + esc(big ? src(r.image) : thumb(r.image)) + '" alt="" loading="lazy" decoding="async" width="480" height="480">';
  }
  // One line of facts under the name. Falls back to what the recipe is good for when its numbers are not public.
  function facts(r, tags) {
    if (has(r.kcal) && has(r.protein)) return Math.round(r.protein) + 'g protein, ' + Math.round(r.kcal) + ' cal' + (/batch/.test(r.basis || '') ? ' a batch' : '');
    const t = (r.tags || [])[0];
    return t && tags && tags[t] ? tags[t].label : '';
  }
  function card(r, o) {
    o = o || {};
    const inner = '<span class="rc-ph">' + photo(r) + (o.free ? '<em class="rc-tag peek">Sneak peek</em>' : r.label ? '<em class="rc-tag">' + esc(r.label) + '</em>' : '') + '</span><span class="rc-name">' + esc(r.title) + '</span><span class="rc-facts">' + esc(facts(r, o.tags)) + '</span>';
    const data = ' data-id="' + esc(r.id) + '" data-tags="' + esc((r.tags || []).join(',')) + '"';
    return o.pick
      ? '<div class="rc" data-recipe="' + esc(r.id) + '"' + data + '><a class="rc-go" href="#" role="button">' + inner + '</a><button type="button" class="rc-pick' + (o.picked ? ' on' : '') + '" data-select="' + esc(r.id) + '" aria-pressed="' + !!o.picked + '" aria-label="' + (o.picked ? 'Take ' : 'Add ') + esc(r.title) + (o.picked ? ' off' : ' to') + ' your shopping list">' + (o.picked ? '&check;' : '+') + '</button></div>'
      : '<a class="rc" href="/recipes/' + esc(r.id) + '"' + data + '>' + inner + '</a>';
  }
  function row(title, note, cards, key, tag) {
    return '<section class="rrow" data-row="' + esc(key) + '"><div class="rrow-h"><h2>' + (tag ? '<span class="rrow-ic c-' + tag.colour + '">' + ic(tag.icon) + '</span>' : '') + esc(title) + '</h2>' +
      (tag ? '<button type="button" class="rrow-all" data-show="' + esc(key) + '">See all</button>' : '') + '</div>' + (note ? '<p class="rrow-n">' + esc(note) + '</p>' : '') +
      '<div class="rrow-s" tabindex="0" role="group" aria-label="' + esc(title) + ', swipe for more">' + cards.join('') + '</div></section>';
  }
  const newest = list => list.slice().sort((a, b) => (a.image ? 0 : 1) - (b.image ? 0 : 1) || String(b.dateAdded || '').localeCompare(String(a.dateAdded || '')));
  // The swipe rows, in the order Stefan set. Recipes without a photo stay out of the rows (they are still in the full list).
  function rows(recipes, page, cardOpts) {
    const by = id => recipes.find(r => r.id === id), opt = r => Object.assign({ tags: page.tags, free: r.id === page.free }, cardOpts ? cardOpts(r) : {});
    return page.rows.map(k => {
      if (k === 'new') return row('New in my kitchen', '', newest(recipes).filter(r => r.image).slice(0, 8).map(r => card(r, opt(r))), 'new');
      const t = page.tags[k], list = (t.ids ? t.ids.map(by) : newest(recipes.filter(r => (r.tags || []).includes(k)))).filter(r => r && r.image);
      return row(t.label, t.note, list.map(r => card(r, opt(r))), k, t);
    }).join('');
  }
  const chips = tags => '<button type="button" class="chip on" data-chip="" aria-pressed="true">All</button>' + Object.keys(tags).map(k => '<button type="button" class="chip" data-chip="' + k + '" aria-pressed="false"><span class="c-' + tags[k].colour + '">' + ic(tags[k].icon) + '</span>' + esc(tags[k].label) + '</button>').join('');

  // "150g low-fat cottage cheese": the amount stands out, so it can be read from across the bench.
  function amount(s) {
    const m = /^((?:about |up to )?[~]?[\d½¼¾⅓⅔][\d½¼¾⅓⅔.,/]*(?: to [\d½¼¾⅓⅔./]+)?\s?(?:kg|g|grams?|ml|l|tbsp|tsp|tablespoons?|teaspoons?|cups?|scoops?|slices?|heaped tsp|heaped tbsp|serves?|portions?)?)(?=[\s(])(.*)$/i.exec(s);
    return m ? '<b>' + esc(m[1].trim()) + '</b> ' + esc(m[2].trim()) : esc(s);
  }
  // "Grind: Grind the cold seeds": the short name of the step stands out.
  function stepText(s) { const m = /^([^:.]{2,40}):\s+(\S.*)$/s.exec(s); return m ? '<b>' + esc(m[1]) + '.</b> ' + esc(m[2]) : esc(s); }
  const ingredients = r => '<section class="rsec"><h2>Ingredients</h2><p class="rhint">Tap each one as you get it out.</p><ul class="ring">' + (r.ingredients || []).map(i => '<li><label><input type="checkbox"><span class="rtick"></span><span>' + amount(tidy(i)) + '</span></label></li>').join('') + '</ul></section>';
  const method = r => '<section class="rsec"><h2>Method</h2><p class="rhint">Tap a step when it is done, so you never lose your place.</p><ol class="rsteps">' + (r.instructions || []).map((i, n) => '<li><label><input type="checkbox"><span class="rno">' + (n + 1) + '</span><span>' + stepText(tidy(i)) + '</span></label></li>').join('') + '</ol></section>';
  function extra(r) {
    let h = '';
    if (r.notes && r.notes.length) h += '<section class="rsec rnotes"><h2>Good to know</h2><ul>' + r.notes.map(n => '<li>' + esc(tidy(n)) + '</li>').join('') + '</ul></section>';
    if (r.nutrients) h += '<section class="rsec"><h2>Nutrients per scoop</h2><table class="nutrient-table"><thead><tr><th>Nutrient</th><th>Per scoop</th><th>% daily</th></tr></thead><tbody>' + r.nutrients.rows.map(x => '<tr>' + x.slice(0, 3).map(c => '<td>' + esc(tidy(c)) + '</td>').join('') + '</tr>').join('') + '</tbody></table><p class="nutrient-cap">' + esc(tidy(r.nutrients.caption || '')) + '</p></section>';
    return h;
  }
  const word = t => t ? '<div class="rword"><img src="/recipe-img/t/stefan.webp" alt="" width="48" height="48"><div><b>From Stefan</b><p>' + esc(tidy(t)) + '</p></div></div>' : '';
  // His word is left out when it only repeats the line already under the name.
  const same = r => { const k = x => String(x || '').toLowerCase().replace(/[^a-z0-9 ]/g, '').slice(0, 45); return !r.blurb || k(r.blurb) === k(r.teaser || r.desc); };
  const full = r => (same(r) ? '' : word(r.blurb)) + ingredients(r) + method(r) + extra(r);
  // The donation. It only shows under a recipe someone has already opened, never beside the sign-up.
  const shout = thanks => '<section class="rshout"><h2>' + (thanks ? 'Thank you, legend' : 'Shout me the ingredients?') + '</h2><p>' + (thanks ? 'Your $5 goes towards testing the next recipe. Stripe will email you a receipt, and you won\'t be charged again.' : 'Every recipe here is free, and always will be. If one of them has earned a spot in your kitchen, you can chip in $5 towards testing the next one. No pressure at all.') + '</p>' +
    (thanks ? '' : '<button type="button" class="btn-outline" data-shout>Chip in $5</button><p class="rshout-s" role="status">One $5 AUD payment through Stripe. It never repeats.</p>') + '</section>';
  async function startShout(btn, id, email) {
    const was = btn.textContent, note = btn.parentNode.querySelector('.rshout-s');
    btn.disabled = true; btn.textContent = 'Opening checkout…';
    try {
      const r = await fetch('/api/create-support-checkout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: email || undefined, from: 'recipe', recipe: id }) });
      const j = await r.json();
      if (!r.ok || !j.url) throw new Error('checkout');
      location.href = j.url;
    } catch (e) { note.textContent = 'Checkout did not open, and you have not been charged. Please try again in a moment.'; btn.disabled = false; btn.textContent = was; }
  }
  return { shout, startShout, ic, esc, tidy, num, src, thumb, numbers, photo, card, rows, chips, newest, ingredients, method, extra, word, full, facts };
});
