/* The cards on the Dashboard. Visitors and free accounts see an example of each program, with Read more.
   People who bought one see their own days and their own calories. dashboard.html loads the data and calls these. */
(function () {
  'use strict';
  var STEPS = [[1, 30, 'Identity reset'], [31, 44, 'Environment reset'], [45, 54, 'Social playbook'], [55, 64, 'Taste reset'], [65, 76, 'Your week'], [77, 82, 'Your bad day plan'], [83, 90, 'Live it']];
  var EXAMPLE = { day: 38, done: function (d) { return d < 38 && [9, 22, 33, 36].indexOf(d) < 0; } };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var num = function (n) { return Math.round(n).toLocaleString('en-AU'); };
  var D = "'Big Shoulders Display', sans-serif";
  var stepOf = function (d) { for (var i = 0; i < 7; i++) if (d <= STEPS[i][1]) return i; return 6; };

  /* ---- free tools ---- */
  function arc(a, b, c) { var f = function (t) { return (85 + 52 * Math.cos(Math.PI * (1 - t))).toFixed(1) + ' ' + (78 - 52 * Math.sin(Math.PI * (1 - t))).toFixed(1); }; return '<path d="M' + f(a) + ' A52 52 0 0 1 ' + f(b) + '" fill="none" stroke="' + c + '" stroke-width="15"/>'; }
  var svg = function (x) { return '<svg viewBox="0 0 170 104" aria-hidden="true" focusable="false">' + x + '</svg>'; };
  var R = 'M-6 92 C40 92 30 52 76 54', PICS = {
    road: svg('<path d="' + R + ' S116 22 178 20" fill="none" stroke="#2C2F24" stroke-width="24"/><path d="' + R + ' C92 54.5 101 50 109 44" fill="none" stroke="#C6F432" stroke-width="24"/><path d="' + R + ' S116 22 178 20" fill="none" stroke="#0B0C0A" stroke-width="2.5" stroke-dasharray="9 8"/><circle cx="109" cy="44" r="11" fill="#F4F5EE" stroke="#0B0C0A" stroke-width="4"/>'),
    bmi: svg('<g transform="translate(9 12) scale(.9)">' + arc(0, .19, '#38BDF8') + arc(.21, .49, '#C6F432') + arc(.51, .74, '#FFC21F') + arc(.76, 1, '#F472B6') + '<circle cx="65.9" cy="29.6" r="11" fill="#F4F5EE" stroke="#0B0C0A" stroke-width="4"/><text x="85" y="86" text-anchor="middle" fill="#F4F5EE" style="font:900 36px ' + D + '">23.1</text></g>'),
    walk: svg([[20, 84, .4], [46, 56, .6], [74, 72, .8], [100, 42, 1]].map(function (p) { return '<g transform="translate(' + p[0] + ' ' + p[1] + ') rotate(62)" fill="#A78BFA" opacity="' + p[2] + '"><ellipse cy="-7" rx="7.5" ry="11"/><circle cy="11" r="5"/></g>'; }).join('') + '<g transform="translate(124 50) scale(1.6)" fill="none" stroke="#FFC21F" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21 C7.5 21 5 18 5 14.5 C5 11 7.5 9.5 8.5 6 C10.5 7 11.5 8.5 11.5 10 C13.5 8.5 14 6 13.5 3 C17 5 19 9.5 19 14 C19 18 16.5 21 12 21 Z"/><circle cx="12" cy="16" r="2" fill="#FFC21F" stroke="none"/></g>')
  };
  function tools(el, guest) {
    var dot = guest ? '<span class="dc-free">Free</span>' : '';
    el.innerHTML = '<a class="dc-tool photo" href="' + (guest ? '/recipes' : '#recipes') + '"' + (guest ? '' : ' data-go="recipes"') + '><img src="/dash-img/tool-recipes.webp" alt="" width="560" height="504"><b>Recipe hub</b>' + dot + '</a>' +
      '<a class="dc-tool" href="/beast-challenge"><span class="pic">' + PICS.road + '</span><b>Beast Challenge</b>' + dot + '</a>' +
      '<a class="dc-tool" href="#calculator" data-go="calculator"><span class="pic">' + PICS.bmi + '</span><b>BMI calculator</b>' + dot + '</a>' +
      '<a class="dc-tool" href="' + (guest ? '/walking-study' : '#study') + '"' + (guest ? '' : ' data-go="study"') + '><span class="pic">' + PICS.walk + '</span><b>Walking study</b>' + dot + '</a>';
  }

  /* The whole card opens the program, the same as its button. The small buttons inside it still do their own thing. */
  function opens(el, e) {
    var link = el.querySelector('.dc-foot a');
    if (link && !e.target.closest('a, button') && !String(window.getSelection && window.getSelection())) link.click();
  }

  /* ---- The Discipline Path. me: null for the example, or { day, done(d) } for someone who bought it ---- */
  function path(el, me) {
    var x = me || EXAMPLE, day = Math.max(1, x.day), now = stepOf(day), s = now, page = Math.floor((day - 1) / 30);
    el.className = 'dc-card'; el.id = me ? 'disciplineTile' : el.id;
    var href = me ? '/program' : '/discipline-path';
    var cta = !me ? 'Read more' : x.day < 1 ? 'Start day 1' : x.done(x.day) ? 'Open day ' + x.day : 'Do day ' + x.day;
    var arrow = function (n, d, t) { return '<button type="button" data-page="' + n + '" aria-label="' + t + '"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + d + '"/></svg></button>'; };
    el.innerHTML = '<h3>The Discipline Path</h3><p class="sub">90 days. One thing to do each day.</p><div class="dc-cal"><div class="dc-calbar">' + arrow(-1, 'M15 5l-7 7 7 7', 'Earlier days') + '<span aria-live="polite"></span>' + arrow(1, 'M9 5l7 7-7 7', 'Later days') + '</div><ol class="dc-days"></ol></div>' +
      '<div class="dc-steps"><i style="right:7.14%"></i><i class="on" style="width:' + (Math.min(6, now + (day - STEPS[now][0]) / (STEPS[now][1] - STEPS[now][0] + 1)) / 7 * 100).toFixed(1) + '%"></i><div>' + STEPS.map(function (t, i) { return '<button type="button" data-step="' + i + '" class="' + (t[1] < day ? 'past' : i === now ? 'cur' : '') + '" aria-label="Step ' + (i + 1) + ', ' + t[2] + '"><span>' + (i + 1) + '</span></button>'; }).join('') + '</div></div>' +
      '<div class="dc-foot"><p aria-live="polite"></p><a class="btn-primary" href="' + href + '"' + (me ? '' : ' aria-label="Read more about The Discipline Path"') + '>' + cta + '</a></div>';
    function draw() {
      var a = page * 30 + 1, t = STEPS[s], h = '';
      for (var d = a; d < a + 30; d++) {
        var c = [], dn = x.done(d), w = dn ? 'done' : d < x.day ? 'not done' : '';
        if (d >= t[0] && d <= t[1]) c.push('in'); if (dn) c.push('done'); else if (d < x.day) c.push('miss'); if (d === x.day) { c.push('now'); w = 'today' + (dn ? ', done' : ''); }
        h += '<li class="' + c.join(' ') + '"' + (w ? ' aria-label="Day ' + d + ', ' + w + '"' : '') + '>' + d + '</li>';
      }
      el.querySelector('.dc-days').innerHTML = h; el.querySelector('.dc-calbar span').textContent = 'Days ' + a + ' to ' + (a + 29);
      el.querySelector('[data-page="-1"]').disabled = page === 0; el.querySelector('[data-page="1"]').disabled = page === 2;
      el.querySelectorAll('[data-step]').forEach(function (b, i) { b.setAttribute('aria-pressed', i === s); });
      el.querySelector('.dc-foot p').innerHTML = '<b>' + t[2] + '</b><br>Days ' + t[0] + ' to ' + t[1];
    }
    el.onclick = function (e) {
      var b = e.target.closest('button'); if (!b) return opens(el, e);
      if (b.dataset.step) { s = +b.dataset.step; page = Math.floor((STEPS[s][0] - 1) / 30); if (s === now) page = Math.floor((day - 1) / 30); }
      else { page = Math.max(0, Math.min(2, page + Number(b.dataset.page))); if (STEPS[s][1] < page * 30 + 1 || STEPS[s][0] > page * 30 + 30) s = stepOf(page * 30 + 1); }
      draw();
    };
    draw();
  }

  /* ---- Basic Beast. o: null for the example, or { title, sub, eaten, target, note, href, cta } ---- */
  var MEALS = [['Breakfast', 420], ['Lunch', 610], ['Snack', 210], ['Dinner', 640]];
  function bar(eaten, target) {
    var left = target - eaten;
    return '<div class="dc-kcal"><span><b>' + num(eaten) + '</b> of ' + num(target) + ' kcal</span><b>' + num(Math.abs(left)) + (left < 0 ? ' over' : ' left') + '</b></div><div class="dc-track"><i style="width:' + Math.max(0, Math.min(100, Math.round(eaten / target * 100))) + '%"></i></div>';
  }
  function basic(el, o) {
    var demo = !o || o.example, on = [1, 1, 1, 0]; o = o || {};
    el.className = 'dc-card';
    var eaten = function () { return MEALS.reduce(function (t, m, i) { return t + (on[i] ? m[1] : 0); }, 0); };
    var body = demo ? '<div class="dc-bar"><div aria-live="polite">' + bar(eaten(), 2124) + '</div><div class="dc-meals">' + MEALS.map(function (m, i) { return '<button type="button" data-meal="' + i + '" aria-pressed="' + !!on[i] + '">' + m[0] + '</button>'; }).join('') + '</div></div>'
      : o.target ? '<div class="dc-bar">' + bar(o.eaten || 0, o.target) + '</div>' : '';
    el.innerHTML = '<h3>' + esc(o.title || 'Basic Beast') + '</h3><p class="sub">' + esc(o.sub || '12 weeks of meals, training, logging and more.') + '</p>' + body +
      '<div class="dc-foot"><p>' + esc(o.note || (demo ? 'Tap a meal to add it' : '')) + '</p>' + (o.cta === '' ? '' : '<a class="btn-primary" href="' + (o.href || '/basic-beast') + '"' + (o.cta ? '' : ' aria-label="Read more about Basic Beast"') + '>' + esc(o.cta || 'Read more') + '</a>') + '</div>';
    el.classList.toggle('still', o.cta === '');
    el.onclick = function (e) {
      var b = e.target.closest('[data-meal]'); if (!b) return opens(el, e);
      var i = +b.dataset.meal; on[i] = on[i] ? 0 : 1; b.setAttribute('aria-pressed', !!on[i]);
      var n = eaten(), w = el.querySelector('.dc-track i');
      el.querySelector('.dc-kcal span b').textContent = num(n); el.querySelector('.dc-kcal > b').textContent = num(2124 - n) + ' left'; w.style.width = Math.round(n / 2124 * 100) + '%';
    };
  }

  /* What day someone is on, from what the program saved (discipline_path_progress.data.path90). Read only: opening the
     program is what moves them on. A day runs until 4 am, the same as in program.html. */
  function progress(p, at) {
    var done = (p && p.done) || {}, day = p ? Number(p.real || p.day) || 0 : 0, t = new Date((at || Date.now()) - 4 * 3600000);
    var today = t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0') + '-' + String(t.getDate()).padStart(2, '0');
    if (day > 0 && day < 90 && p.last && today > p.last) day++;
    return { day: Math.min(90, day), done: function (d) { return !!done[d]; } };
  }
  function hello(name, hour) {
    var first = String(name || '').trim().split(/\s+/)[0] || '';
    if (/[@\d]/.test(first) || first.length > 16) first = '';
    return (hour < 4 || hour >= 17 ? 'Evening' : hour < 12 ? 'Morning' : 'Afternoon') + (first ? ', ' + first : '');
  }
  window.DashCards = { tools: tools, path: path, basic: basic, progress: progress, hello: hello, STEPS: STEPS };
})();
