/* Shared by the coach-only admin pages (/admin, /replies, /emails, /content, /analytics).
   Sign-in, the authenticator code and the session all live in the coaching portal (/coach): these pages reuse that
   session (same browser tab), and send you to /coach to sign in when there isn't one. */
(function () {
  const SUPABASE_URL = 'https://jgbcgbdbmqtsozwlllfj.supabase.co';
  const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_3AdpZhYhif9JeP3rvmY2-Q_MuhFMGiw';
  const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: { storage: window.sessionStorage, persistSession: true, autoRefreshToken: true, detectSessionInUrl: false }
  });

  const LOGO = '<svg class="brand-logo" viewBox="0 0 100 100" aria-hidden="true" focusable="false"><defs><linearGradient id="logo-admin" gradientUnits="userSpaceOnUse" x1="12" y1="88" x2="88" y2="12"><stop offset="0" stop-color="#C6F432"/><stop offset="0.55" stop-color="#FFC21F"/><stop offset="1" stop-color="#FF8A2A"/></linearGradient></defs><path d="M83.83 37.69 A36 36 0 1 1 56.25 14.55" fill="none" stroke="url(#logo-admin)" stroke-width="14" stroke-linecap="round"/><circle cx="73.14" cy="22.42" r="7" fill="#FF8A2A"/></svg>';

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  let toastTimer = null;
  function toast(msg) {
    const el = document.getElementById('toast'); if (!el) return;
    el.textContent = msg; el.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 3500);
  }
  async function session() { const { data } = await sb.auth.getSession(); return data.session; }

  // The switch between the admin areas. page: 'coach' | 'replies' | 'emails' | 'content' | 'analytics' | 'admin'
  function switchHtml(page) {
    const a = (p, href, label) => `<a href="${href}"${page === p ? ' aria-current="page"' : ''}>${label}</a>`;
    return `<nav class="admin-switch" aria-label="Admin areas">${a('coach', '/coach', 'Coaching<span class="lg"> portal</span>')}${a('replies', '/replies', '<span class="lg">Beast Coach </span>Replies')}${a('emails', '/emails', 'Emails')}${a('content', '/content', 'Content')}${a('analytics', '/analytics', 'Analytics')}</nav>`;
  }
  function bar(page, email) {
    const el = document.getElementById('bar'); if (!el) return;
    el.innerHTML = `<a class="brand-mark" href="/admin" aria-label="Admin home">${LOGO}<span class="brand-word">BEAST <span class="text-gradient">COACH</span></span></a>
      ${email ? switchHtml(page) : ''}
      <span class="admin-user">${email ? `<span class="note">${esc(email)}</span><button class="btn-ghost btn-sm" id="adminSignOut">Sign out</button>` : ''}</span>`;
    const so = document.getElementById('adminSignOut');
    if (so) so.onclick = async () => { await sb.auth.signOut(); location.href = '/coach'; };
  }

  async function start(opts) {
    const page = opts.page;
    const app = document.getElementById('app');
    const s = await session();
    let ok = false, email = s && s.user ? s.user.email : '';
    if (s) {
      const { data: aal } = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
      if (aal && aal.currentLevel === 'aal2') {
        const { data } = await sb.rpc('is_coach');
        ok = data === true;
      }
    }
    if (!ok) {
      bar(page, '');
      const next = encodeURIComponent(page);
      app.innerHTML = s
        ? `<div class="card"><h3>This page is for the coach only</h3><p class="muted">Sign in through the coaching portal with your authenticator code first.</p><a class="btn" href="/coach?next=${next}">Go to sign in</a></div>`
        : `<div class="card"><h3>Sign in first</h3><p class="muted">Use your coach login and authenticator code. You'll come straight back here.</p><a class="btn" href="/coach?next=${next}">Sign in</a></div>`;
      return;
    }
    bar(page, email);
    if (opts.onReady) opts.onReady();
  }

  window.AdminCommon = { sb, esc, toast, session, start, switchHtml };
})();
