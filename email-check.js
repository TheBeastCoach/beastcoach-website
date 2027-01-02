// Checks an email address before it is used: does it look right, is it a likely typo, and can the part after the @ get email.
// Use: if (!(await EmailCheck.ok(input, button))) return;   It shows its own message, and presses the button again after a fix.
// Nothing is emailed. Only the part after the @ leaves the page. If the check is slow or broken, the person goes straight in.
(function () {
  var KNOWN = ('gmail.com googlemail.com hotmail.com outlook.com live.com msn.com yahoo.com ymail.com rocketmail.com icloud.com me.com mac.com aol.com ' +
    'proton.me protonmail.com pm.me gmx.com gmx.net gmx.de mail.com email.com duck.com fastmail.com zoho.com hey.com web.de ' +
    'bigpond.com bigpond.net.au optusnet.com.au iinet.net.au tpg.com.au xtra.co.nz comcast.net verizon.net att.net btinternet.com sky.com').split(' ');
  var THROWAWAY = ['yopmail.com', 'mailinator.com', 'guerrillamail.com', '10minutemail.com', 'tempmail.com', 'temp-mail.org', 'sharklasers.com', 'trashmail.com', 'getnada.com', 'maildrop.cc', 'dispostable.com'];
  var BRANDS = ['gmail', 'hotmail', 'outlook', 'yahoo', 'icloud', 'bigpond', 'protonmail'];
  var REAL = ['ymail', 'mail', 'email', 'gmx', 'live', 'aol', 'fmail', 'hmail', 'zmail', 'tmail', 'vmail', 'rmail'];   // real names that sit one letter away
  var NOT_COM = ['con', 'cmo', 'comm', 'comk', 'comn', 'comj', 'coml', 'coom', 'ccom', 'vom', 'xom', 'dom', 'cpm', 'clm', 'ocm', 'cim', 'como', 'coma'];
  var MAYBE_COM = ['co', 'cm', 'om', 'c', 'net', 'org'];   // these are real endings, so they are only questioned after a big email name
  var keep = {};

  // How many slips apart two words are: a missing, extra, wrong or swapped letter.
  function apart(a, b) {
    var d = [], i, j;
    for (i = 0; i <= a.length; i++) { d[i] = [i]; for (j = 1; j <= b.length; j++) d[i][j] = i ? Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)) : j;
      if (i > 1) for (j = 2; j <= b.length; j++) if (a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1); }
    return d[a.length][b.length];
  }
  function brand(w) {
    if (BRANDS.indexOf(w) > -1) return w;
    if (REAL.indexOf(w) > -1) return '';
    return BRANDS.filter(function (b) { return apart(w, b) === 1; })[0] || '';
  }
  // The domain they probably meant, or '' when it looks fine.
  function meant(domain) {
    var d = domain.replace(/,/g, '.').replace(/\.{2,}/g, '.').replace(/^\.|\.$/g, '');
    if (KNOWN.indexOf(d) > -1) return d === domain ? '' : d;
    var dot = d.indexOf('.'), name = dot < 0 ? d : d.slice(0, dot), end = dot < 0 ? '' : d.slice(dot + 1), b = brand(name);
    if (!end) { var joined = brand(name.replace(/com$/, '')); return b ? b + '.com' : joined ? joined + '.com' : ''; }
    if (b === 'gmail' || b === 'icloud') end = 'com';
    else if (NOT_COM.indexOf(end) > -1 || (b && MAYBE_COM.indexOf(end) > -1)) end = 'com';
    else if (/^(con|cmo|comm|vom)\.au$/.test(end)) end = 'com.au';
    var out = (b || name) + '.' + end;
    return out === domain ? '' : out;
  }
  function look(raw) {
    var email = String(raw || '').trim(), at = email.lastIndexOf('@');
    if (!email) return { bad: 'Put your email in first.' };
    var who = email.slice(0, at), domain = email.slice(at + 1).toLowerCase(), fix = at > 0 ? meant(domain) : '';
    var whoOk = at > 0 && /^[^\s@,;<>()"]{1,64}$/.test(who) && !/^\.|\.$|\.\./.test(who);
    if (!whoOk) return { bad: at < 0 ? 'That email is missing the @ part, like @gmail.com.' : 'That email doesn\'t look right. Check the part before the @.' };
    var ascii = ''; try { ascii = new URL('http://' + domain).hostname; } catch (e) {}
    var shape = /^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+([a-z]{2,}|xn--[a-z0-9-]+)$/.test(ascii);
    if (THROWAWAY.indexOf(domain) > -1) return { bad: 'Please use your own email. That one is a throwaway inbox.' };
    return { email: email, who: who, domain: ascii, never: NOT_COM.indexOf(domain.slice(domain.lastIndexOf('.') + 1)) > -1, fix: fix ? who + '@' + fix : '', shape: shape };
  }
  function ask(domain) {
    if (KNOWN.indexOf(domain) > -1) return Promise.resolve('yes');
    var late = new Promise(function (r) { setTimeout(r, 3000, 'unknown'); });
    var call = fetch('/api/check-email?domain=' + encodeURIComponent(domain)).then(function (r) { return r.ok ? r.json() : {}; }).then(function (d) { return d.email || 'unknown'; }).catch(function () { return 'unknown'; });
    return Promise.race([call, late]);
  }

  function box(input) {
    var id = input.id + '-check', el = document.getElementById(id);
    if (!el) {
      el = document.createElement('div'); el.id = id; el.className = 'email-check'; el.setAttribute('role', 'alert');
      var after = input.closest('label') || input, next = after.nextElementSibling; if (next && next.classList.contains('email-hint')) after = next;
      after.insertAdjacentElement('afterend', el);
      input.addEventListener('input', function () { clear(input); });
    }
    return el;
  }
  function clear(input) { var el = document.getElementById(input.id + '-check'); if (el) { el.innerHTML = ''; el.hidden = true; } input.removeAttribute('aria-invalid'); }
  function show(input, text, button, fix, canKeep) {
    var el = box(input), p = document.createElement('p'); el.innerHTML = ''; el.hidden = false; p.textContent = text; el.appendChild(p); input.setAttribute('aria-invalid', 'true');
    function add(label, main, work) { var b = document.createElement('button'); b.type = 'button'; b.textContent = label; if (main) b.className = 'yes'; b.addEventListener('click', function () { work(); clear(input); button.click(); }); el.appendChild(b); }
    if (fix) { var s = document.createElement('strong'); s.textContent = fix; p.appendChild(document.createElement('br')); p.appendChild(s); p.appendChild(document.createTextNode('?')); add('Yes, fix it', true, function () { input.value = fix; input.dispatchEvent(new Event('input', { bubbles: true })); }); }
    if (canKeep) add('No, mine is right', false, function () { keep[input.value.trim().toLowerCase()] = true; });
    if (!fix) input.focus();
    el.scrollIntoView({ block: 'center' });
  }

  function ok(input, button) {
    clear(input);
    var r = look(input.value);
    if (r.bad) { show(input, r.bad, button); return Promise.resolve(false); }
    if (!r.shape && !r.fix) { show(input, 'That email doesn\'t look right. Check the part after the @. It should end in something like .com', button); return Promise.resolve(false); }
    var was = button.textContent; button.disabled = true; button.textContent = 'Checking your email...';
    // Half a second at least, so they can read that it is being checked.
    return Promise.all([r.shape && !r.never ? ask(r.domain) : 'no', new Promise(function (d) { setTimeout(d, 500); })]).then(function (a) {
      button.disabled = false; button.textContent = was;
      if (r.fix && a[0] === 'no') { show(input, 'That email won\'t work. Did you mean', button, r.fix); return false; }
      if (r.fix && !keep[r.email.toLowerCase()]) { show(input, 'Did you mean', button, r.fix, true); return false; }
      if (a[0] === 'no') { show(input, 'We can\'t find "' + r.domain + '". Check the part after the @.', button); return false; }
      return true;
    });
  }
  window.EmailCheck = { ok: ok, look: look, meant: meant };

  var css = document.createElement('style');
  css.textContent = '.email-hint{margin:0;font:400 15px/1.5 var(--body,sans-serif);color:var(--ink-soft,#C7C9BE);text-align:left}' +
    '#buyForm .email-hint{margin:10px 0 14px}.field .email-check,#buyForm .email-check,#wait .email-check{margin:12px 0 16px}#signup-form .email-check{margin:10px 0 12px}' +
    '.email-check{margin:0;padding:14px 16px;border:2px solid var(--amber,#FFC21F);border-radius:16px;background:#1C1808;text-align:left}.email-check[hidden]{display:none}' +
    '.email-check p{margin:0;font:600 16px/1.45 var(--body,sans-serif);color:#F4F5EE;overflow-wrap:anywhere}.email-check strong{color:var(--amber,#FFC21F);font-size:18px}' +
    '.email-check button{display:block;width:100%;min-height:48px;margin:10px 0 0;padding:10px 16px;border-radius:999px;border:2px solid #54584A;background:none;color:#F4F5EE;font:700 16px/1.2 var(--body,sans-serif);cursor:pointer}' +
    '.email-check button.yes{background:var(--lime,#C6F432);border-color:var(--lime,#C6F432);color:#0B0C0A}input[aria-invalid=true]{border-color:var(--amber,#FFC21F)!important}';
  document.head.appendChild(css);
})();
