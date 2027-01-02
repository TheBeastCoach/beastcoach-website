// The public recipe pages: swiping the big three, search and filters, and the free sign-up that unlocks a recipe on the spot.
// Full recipes never sit in these pages (except the one free recipe). They come from /api/recipes with the signed-in token.
(function () {
  const U = window.RecipeUI, $ = (s, el) => (el || document).querySelector(s), $$ = (s, el) => Array.from((el || document).querySelectorAll(s));
  const still = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------- The big three ---------- */
  const hero = $('.rhero-s');
  if (hero) {
    const cards = $$('.hcard', hero), dots = $$('.hdots button'), arrows = $$('.harr');
    const at = () => { const mid = hero.scrollLeft + hero.clientWidth / 2; let best = 0, d = 1e9; cards.forEach((c, i) => { const x = Math.abs(c.offsetLeft + c.offsetWidth / 2 - mid); if (x < d) { d = x; best = i; } }); return best; };
    const go = (i, quick) => { const c = cards[i]; if (c) hero.scrollTo({ left: c.offsetLeft + c.offsetWidth / 2 - hero.clientWidth / 2, behavior: quick || still ? 'auto' : 'smooth' }); };
    const mark = () => { const n = at(); cards.forEach((c, i) => c.classList.toggle('on', i === n)); dots.forEach((d, i) => d.setAttribute('aria-current', i === n ? 'true' : 'false')); arrows.forEach(a => { a.hidden = !cards[n + Number(a.dataset.step)]; }); };
    go(1, true); mark();
    hero.addEventListener('scroll', mark, { passive: true });
    dots.forEach((d, i) => d.addEventListener('click', () => go(i)));
    arrows.forEach(a => a.addEventListener('click', () => go(at() + Number(a.dataset.step))));
    // Tapping a card at the side brings it to the middle first, so nobody opens one they can't read yet.
    cards.forEach((c, i) => c.addEventListener('click', e => { if (hero.scrollWidth > hero.clientWidth + 4 && i !== at()) { e.preventDefault(); go(i); } }));
    window.addEventListener('resize', () => { go(at(), true); mark(); });
  }

  /* ---------- Search and filters ---------- */
  const grid = $('#recipe-grid');
  if (grid) {
    const cards = $$('.rc', grid), chips = $$('.chip'), box = $('#recipe-search'), bar = $('.rbar'), rows = $('#recipe-rows');
    const title = $('#recipe-all-title'), note = $('#recipe-all-note'), count = $('#recipe-count'), empty = $('#recipe-empty');
    let tag = '';
    // The bar sticks, so its own position moves with the page. The marker above it does not.
    const barTop = () => Math.round($('.rbar-top').getBoundingClientRect().top + window.scrollY) - 64;
    const words = cards.map(c => (c.textContent + ' ' + c.dataset.tags.split(',').map(t => (RECIPE_PAGE.tags[t] || {}).label || '').join(' ') + ' ' + ((RECIPES.find(r => r.id === c.dataset.id) || {}).line || '')).toLowerCase());
    const draw = jump => {
      const q = box.value.trim().toLowerCase(), on = !!(tag || q); let n = 0;
      cards.forEach((c, i) => { const show = (!tag || c.dataset.tags.split(',').includes(tag)) && (!q || q.split(/\s+/).every(w => words[i].includes(w))); c.hidden = !show; if (show) n++; });
      rows.hidden = on;
      const t = RECIPE_PAGE.tags[tag];
      title.textContent = t ? t.label : q ? 'Search' : 'All recipes';
      note.textContent = t ? t.note : ''; note.hidden = !(t && t.note);
      count.textContent = n + (n === 1 ? ' recipe' : ' recipes'); empty.hidden = n > 0;
      chips.forEach(c => { const hit = c.dataset.chip === tag; c.classList.toggle('on', hit); c.setAttribute('aria-pressed', String(hit)); });
      if (jump && window.scrollY > barTop()) window.scrollTo(0, barTop());
    };
    const pick = k => {
      tag = RECIPE_PAGE.tags[k] ? k : ''; draw(true);
      const c = chips.find(x => x.dataset.chip === tag); if (c) c.parentNode.scrollTo({ left: c.offsetLeft - c.parentNode.offsetLeft - 60, behavior: still ? 'auto' : 'smooth' });
      try { const u = new URL(location.href); if (tag) u.searchParams.set('for', tag); else u.searchParams.delete('for'); history.replaceState(history.state, '', u); } catch (e) {}
    };
    chips.forEach(c => c.addEventListener('click', () => pick(c.dataset.chip)));
    $$('[data-show]').forEach(b => b.addEventListener('click', () => { pick(b.dataset.show); window.scrollTo(0, barTop()); }));
    const find = $('.rbar-s');
    find.addEventListener('click', () => { const open = bar.classList.toggle('finding'); find.setAttribute('aria-expanded', String(open)); if (open) box.focus(); else { box.value = ''; draw(); } });
    box.addEventListener('input', () => draw(true));
    // beastcoach.fit/recipes?for=magnesium opens straight on that filter.
    const want = new URLSearchParams(location.search).get('for');
    if (want && RECIPE_PAGE.tags[want]) { pick(want); requestAnimationFrame(() => window.scrollTo(0, barTop())); }
  }

  /* ---------- Sign up, log in, unlock ---------- */
  const join = $('.rjoin'), lock = $('#recipe-lock'), stick = $('.rstick'), id = document.body.dataset.recipe || '';
  if (stick && join && 'IntersectionObserver' in window) new IntersectionObserver(e => stick.classList.toggle('away', e[0].isIntersecting || e[0].boundingClientRect.top < 0), { threshold: 0 }).observe(join);
  // Back from Stripe after chipping in: say thanks, once, where they left off.
  const q = new URLSearchParams(location.search);
  if (q.get('donation') === 'thanks' && $('#recipe-shout')) {
    const s = $('#recipe-shout'); s.innerHTML = U.shout(true); s.classList.remove('only-in'); $('.rpage-l').after(s);
    try { history.replaceState(null, '', location.pathname); } catch (e) {}
  }
  let sb = null;
  try { sb = window.supabase.createClient('https://jgbcgbdbmqtsozwlllfj.supabase.co', 'sb_publishable_3AdpZhYhif9JeP3rvmY2-Q_MuhFMGiw'); } catch (e) {}
  const msg = (t, bad) => { const m = $('#join-msg'); if (!m) return; m.textContent = t || ''; m.classList.toggle('form-msg--err', !!bad); };
  const mode = login => { $('#join-up').hidden = login; $('#join-in').hidden = !login; $('#join-switch').textContent = login ? 'New here? Sign up free' : 'Already signed up? Log in'; msg(''); };

  async function unlock(session, justNow) {
    document.body.classList.add('signed-in');
    const give = $('#recipe-shout [data-shout]');
    if (give) give.onclick = () => U.startShout(give, id, session.user && session.user.email);
    if (justNow) { const d = $('#recipe-done'); if (d) d.hidden = false; }
    if (!lock) return;
    const box = $('#recipe-full');
    box.hidden = false; lock.hidden = true;
    box.innerHTML = '<p class="rempty">Getting the full recipe…</p>';
    if (justNow) $('.rpage-l').scrollIntoView({ block: 'start', behavior: still ? 'auto' : 'smooth' });
    try {
      const r = await fetch('/api/recipes?id=' + encodeURIComponent(id), { headers: { Authorization: 'Bearer ' + session.access_token }, cache: 'no-store' });
      if (r.status === 401) { document.body.classList.remove('signed-in'); box.hidden = true; lock.hidden = false; mode(true); msg('Please log in again to open this one.', true); return; }
      const j = r.ok ? await r.json() : null;
      if (!j || !j.recipe) throw new Error('no recipe');
      $('#recipe-numbers').innerHTML = U.numbers(j.recipe);
      box.innerHTML = U.full(j.recipe);
    } catch (e) {
      box.innerHTML = '<div class="rdone">That recipe did not load. Check your connection and try again.<div class="ractions"><button type="button" class="btn-primary" id="recipe-retry">Try again</button></div></div>';
      $('#recipe-retry').addEventListener('click', () => unlock(session));
    }
  }

  if (join) {
    $('#join-switch').addEventListener('click', () => mode(!$('#join-up').hidden));
    const run = async (form, work) => {
      const b = $('button[type=submit]', form), was = b.textContent; b.disabled = true; b.textContent = 'One second…'; msg('');
      try { await work(); } catch (e) { msg('Something went wrong. Check your connection and try again.', true); }
      b.disabled = false; b.textContent = was;
    };
    $('#join-up').addEventListener('submit', async e => {
      e.preventDefault();
      if (window.EmailCheck && !(await EmailCheck.ok($('#join-email'), $('button[type=submit]', $('#join-up'))))) return;
      const email = $('#join-email').value.trim(), password = $('#join-password').value, name = $('#join-name').value.trim();
      run($('#join-up'), async () => {
        const { data, error } = await sb.auth.signUp({ email, password, options: { data: { full_name: name }, emailRedirectTo: 'https://www.beastcoach.fit/dashboard' } });
        const known = error ? /already/i.test(error.message || '') : !!(data && data.user && !data.session && data.user.identities && !data.user.identities.length);
        if (known) { mode(true); $('#login-email').value = email; $('#login-password').focus(); msg('You already have an account with that email. Put your password in to open the recipe.'); return; }
        if (error) { msg(error.message || 'Something went wrong. Try again.', true); return; }
        if (data.session) { await unlock(data.session, true); return; }
        // They have to confirm by email first: remember the recipe, so the dashboard can open it when they come back.
        try { localStorage.setItem('bc_open_recipe', JSON.stringify({ id, at: Date.now() })); } catch (x) {}
        $('#join-up').hidden = true; $('#join-switch').hidden = true;
        msg('Nearly there. I have sent you an email: tap the link in it to finish. If you can\'t see it, check your spam or junk folder.');
      });
    });
    $('#join-in').addEventListener('submit', e => {
      e.preventDefault();
      run(e.target, async () => {
        const { data, error } = await sb.auth.signInWithPassword({ email: $('#login-email').value.trim(), password: $('#login-password').value });
        if (error || !data.session) { msg(error && /confirm/i.test(error.message || '') ? 'Confirm your email first: the link is in your inbox, or your spam folder.' : 'That email and password don\'t match. Try again.', true); return; }
        await unlock(data.session, true);
      });
    });
  }
  if (sb) sb.auth.getSession().then(({ data }) => { if (data && data.session && data.session.user) unlock(data.session); }).catch(() => {});
})();
