/* Beast Coach email blocks: turns a list of blocks into one email (HTML and plain text).
   Used by the Emails page (/emails) for the live preview and by the server (api/_email-campaigns.js) for the real send,
   so what Stefan previews is exactly what is sent. No secrets here: this file is public.
   Email rules: tables for layout, inline styles only, web-safe fonts, every picture an absolute https URL. */
(function (root) {
  'use strict';
  var SITE = 'https://www.beastcoach.fit';
  var LOGO = SITE + '/beastcoach-email-logo.png';
  var STEFAN = SITE + '/email-stefan.jpg';
  var F = 'Arial,Helvetica,sans-serif';
  var INK = '#141511', SOFT = '#3A3D34', MUTED = '#5F6258', LINE = '#C4C7BB', RULE = '#E6E7E1', LIME = '#C6F432', OLIVE = '#6E8F0A', AMBER = '#FFC21F', PANEL = '#E8EBE1';
  // On the dark cards: borders and empty bars at least 3:1 so they read on a phone in sunlight; dividers softer.
  var CARD = '#141511', CINK = '#F4F5EE', CMUT = '#A3A69A', CLINE = '#666A5B', CDIV = '#3A3D33', CEMPTY = '#5E6254';
  var TYPES = {
    mindset: { name: 'Mindset', color: '#B79CFF' },
    identity: { name: 'Identity', color: AMBER },
    accountability: { name: 'Accountability', color: LIME },
    food: { name: 'Relationship with food', color: '#4ADE80' },
    custom: { name: '', color: LIME }
  };
  var PLANS = [['Essential', '$110'], ['Core', '$299'], ['The Beast', '$699']];
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  var WD = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

  // The kinds of block, in the order the "Add block" menu shows them, with a starting value for each.
  var KINDS = [
    { kind: 'heading', label: 'Heading', make: function () { return { text: '' }; } },
    { kind: 'text', label: 'Text', make: function () { return { text: '' }; } },
    { kind: 'calendar', label: 'Calendar', make: function () { return { date: '', note: 'Join any time before then' }; } },
    { kind: 'challenge', label: 'Challenge', make: function () { return { type: 'mindset', customType: '', title: '', days: 30, start: '', price: 'Free', button: 'Join the challenge', url: SITE + '/dashboard' }; } },
    { kind: 'thanks', label: 'Thank you', make: function () { return { heading: 'Thank you, {name}', text: '' }; } },
    { kind: 'quote', label: 'Quote', make: function () { return { text: '', name: 'Stefan Botha', role: 'Founder, Beast Coach', photo: STEFAN }; } },
    { kind: 'discipline', label: 'Discipline Path', make: function () { return { button: 'Start the path', url: SITE + '/program' }; } },
    { kind: 'coaching', label: 'Coaching', make: function () { return { spots: '', button: 'Work with me', url: SITE + '/work-with-me' }; } },
    { kind: 'recipe', label: 'Recipe', make: function () { return { id: '', title: '', image: '', kcal: '', button: 'Get the recipe' }; } },
    { kind: 'appscreen', label: 'App screen', make: function () { return { image: SITE + '/app-img/food-health-poster.jpg', bold: '', text: '' }; } },
    { kind: 'community', label: 'Community number', make: function () { return { number: '', unit: 'km, together', caption: '' }; } },
    { kind: 'picture', label: 'Picture', make: function () { return { image: '', alt: '' }; } },
    { kind: 'button', label: 'Button', make: function () { return { label: '', url: SITE }; } },
    { kind: 'signoff', label: 'Sign-off', make: function () { return {}; } }
  ];

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  // Only https links and pictures, or a path on the site. Anything else becomes the home page.
  function safeUrl(u) {
    u = String(u || '').trim();
    if (/^\//.test(u) && !/^\/\//.test(u)) return SITE + u;
    if (/^https:\/\/[^\s"'<>]+$/i.test(u)) return u;
    return SITE;
  }
  function safeImg(u) {
    u = String(u || '').trim();
    if (/^\//.test(u) && !/^\/\//.test(u)) return SITE + u;
    if (/^https:\/\/[^\s"'<>]+$/i.test(u)) return u;
    return '';
  }
  // {name} becomes the person's first name, or "there".
  function personal(s, first) { return String(s == null ? '' : s).replace(/\{name\}/gi, first || 'there'); }
  // Text with line breaks kept, escaped first.
  function lines(s, first) { return esc(personal(s, first)).replace(/\r?\n/g, '<br>'); }
  function parseDate(d) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(d || ''));
    if (!m) return null;
    var dt = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    return isNaN(dt) ? null : dt;
  }
  function longDate(dt) { return WD[dt.getUTCDay()] + ' ' + dt.getUTCDate() + ' ' + MONTHS[dt.getUTCMonth()]; }
  function shortDate(dt) { return WD[dt.getUTCDay()].slice(0, 3) + ' ' + dt.getUTCDate() + ' ' + MONTHS[dt.getUTCMonth()].slice(0, 3); }

  function button(label, url) {
    return '<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 0;"><tr><td style="border-radius:999px;background:' + LIME + ';">' +
      '<a href="' + esc(safeUrl(url)) + '" style="display:inline-block;padding:13px 24px;border-radius:999px;background:' + LIME + ';color:' + INK + ';font-family:' + F + ';font-size:15px;font-weight:700;line-height:1.2;text-decoration:none;">' + esc(label || 'Find out more') + '</a></td></tr></table>';
  }
  function card(inner) {
    return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="' + CARD + '" style="width:100%;background:' + CARD + ';border-radius:20px;"><tr><td style="padding:22px 20px;font-family:' + F + ';color:' + CINK + ';">' + inner + '</td></tr></table>';
  }
  function kicker(t, c) { return '<p style="margin:0 0 10px;font-family:' + F + ';font-size:11px;font-weight:700;letter-spacing:1.6px;text-transform:uppercase;color:' + c + ';">' + esc(t) + '</p>'; }
  function cardTitle(t) { return '<p style="margin:0 0 12px;font-family:' + F + ';font-size:23px;font-weight:700;line-height:1.15;color:' + CINK + ';">' + t + '</p>'; }
  function cardText(t) { return '<p style="margin:0 0 14px;font-family:' + F + ';font-size:15px;line-height:1.5;color:' + CMUT + ';">' + t + '</p>'; }
  function pill(t) { return '<td style="padding:0 6px 6px 0;"><span style="display:inline-block;padding:5px 10px;border:1px solid ' + CLINE + ';border-radius:999px;font-family:' + F + ';font-size:13px;color:' + CINK + ';white-space:nowrap;">' + esc(t) + '</span></td>'; }

  var R = {
    heading: function (b, p) {
      if (!String(b.text || '').trim()) return '';
      return '<h1 style="margin:0;font-family:' + F + ';font-size:30px;font-weight:700;line-height:1.12;color:' + INK + ';">' + lines(b.text, p.first) + '</h1>';
    },
    text: function (b, p) {
      if (!String(b.text || '').trim()) return '';
      return '<p style="margin:0;font-family:' + F + ';font-size:16px;line-height:1.6;color:' + SOFT + ';">' + lines(b.text, p.first) + '</p>';
    },
    calendar: function (b) {
      var dt = parseDate(b.date);
      if (!dt) return '';
      // Five equal columns (two days either side), so the ring fits even a narrow phone. The chosen day is a fixed 46px ring (border-box, px line heights) so phone mail apps
      // that enlarge small text cannot stretch it; the other days get the same height so the row stays level.
      var cells = '';
      for (var i = -2; i <= 2; i++) {
        var d = new Date(dt.getTime() + i * 86400000);
        var wd = WD[d.getUTCDay()].slice(0, 3).toUpperCase();
        var cell = i === 0
          ? '<div style="width:46px;height:46px;margin:0 auto;box-sizing:border-box;border:3px solid ' + LIME + ';border-radius:50%;text-align:center;">' +
            '<div style="padding-top:6px;font-size:9px;line-height:11px;font-weight:700;letter-spacing:.5px;color:' + LIME + ';">' + wd + '</div>' +
            '<div style="font-size:17px;line-height:19px;font-weight:700;color:' + CINK + ';">' + d.getUTCDate() + '</div></div>'
          : '<div style="height:46px;box-sizing:border-box;padding-top:9px;text-align:center;">' +
            '<div style="font-size:10px;line-height:12px;letter-spacing:.5px;color:' + CMUT + ';">' + wd + '</div>' +
            '<div style="font-size:15px;line-height:19px;font-weight:700;color:' + CINK + ';">' + d.getUTCDate() + '</div></div>';
        cells += '<td width="20%" align="center" valign="middle" style="width:20%;padding:0;font-family:' + F + ';">' + cell + '</td>';
      }
      return card(
        '<p style="margin:0 0 14px;font-family:' + F + ';font-size:12px;font-weight:700;letter-spacing:1.6px;color:' + CMUT + ';">' + MONTHS[dt.getUTCMonth()].toUpperCase() + ' ' + dt.getUTCFullYear() + '</p>' +
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;table-layout:fixed;"><tr>' + cells + '</tr></table>' +
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:14px;"><tr><td style="border-top:1px solid ' + CDIV + ';padding-top:14px;font-family:' + F + ';">' +
        '<p style="margin:0;font-size:17px;font-weight:700;color:' + CINK + ';">' + esc(longDate(dt)) + '</p>' +
        (String(b.note || '').trim() ? '<p style="margin:2px 0 0;font-size:14px;color:' + CMUT + ';">' + esc(b.note) + '</p>' : '') +
        '</td></tr></table>');
    },
    challenge: function (b) {
      var t = TYPES[b.type] || TYPES.mindset;
      var name = b.type === 'custom' ? String(b.customType || '').trim() : t.name;
      var start = parseDate(b.start);
      var pills = '';
      if (Number(b.days) > 0) pills += pill(Math.round(Number(b.days)) + ' days');
      if (start) pills += pill('Starts ' + shortDate(start));
      if (String(b.price || '').trim()) pills += pill(b.price);
      return card(
        (name ? kicker(name + ' challenge', t.color) : '') +
        (String(b.title || '').trim() ? cardTitle(esc(b.title)) : '') +
        (pills ? '<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 10px;"><tr>' + pills + '</tr></table>' : '') +
        button(b.button || 'Join the challenge', b.url));
    },
    thanks: function (b, p) {
      if (!String(b.heading || '').trim() && !String(b.text || '').trim()) return '';
      return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#F3FAD9" style="width:100%;background:#F3FAD9;border-radius:20px;"><tr><td style="padding:26px 22px;font-family:' + F + ';">' +
        '<div style="width:44px;height:5px;border-radius:999px;background:' + OLIVE + ';font-size:0;line-height:0;margin:0 0 16px;">&nbsp;</div>' +
        (String(b.heading || '').trim() ? '<p style="margin:0 0 10px;font-size:28px;font-weight:700;line-height:1.15;color:' + INK + ';">' + lines(b.heading, p.first) + '</p>' : '') +
        (String(b.text || '').trim() ? '<p style="margin:0;font-size:16px;line-height:1.6;color:' + SOFT + ';">' + lines(b.text, p.first) + '</p>' : '') +
        '</td></tr></table>';
    },
    quote: function (b) {
      if (!String(b.text || '').trim()) return '';
      var photo = safeImg(b.photo);
      return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border:1px solid ' + LINE + ';border-radius:20px;"><tr><td style="padding:22px;font-family:' + F + ';">' +
        '<p style="margin:0 0 6px;font-size:44px;line-height:1;font-weight:700;color:' + OLIVE + ';">&#8220;</p>' +
        '<p style="margin:0 0 16px;font-size:20px;line-height:1.4;font-weight:700;color:' + INK + ';">' + esc(b.text) + '</p>' +
        '<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>' +
        (photo ? '<td style="padding-right:12px;"><img src="' + esc(photo) + '" width="44" height="44" alt="" style="display:block;width:44px;height:44px;border-radius:999px;object-fit:cover;border:0;"></td>' : '') +
        '<td style="font-family:' + F + ';line-height:1.3;"><span style="font-size:15px;font-weight:700;color:' + INK + ';">' + esc(b.name) + '</span>' +
        (String(b.role || '').trim() ? '<br><span style="font-size:13px;color:' + MUTED + ';">' + esc(b.role) + '</span>' : '') + '</td></tr></table>' +
        '</td></tr></table>';
    },
    discipline: function (b) {
      var bar = '';
      for (var i = 0; i < 8; i++) bar += '<td style="padding-right:' + (i < 7 ? 5 : 0) + 'px;"><div style="height:6px;border-radius:999px;background:' + (i < 3 ? LIME : CEMPTY) + ';font-size:0;line-height:0;">&nbsp;</div></td>';
      return card(kicker('The Discipline Path', AMBER) + cardTitle('8 steps, built from a real 70kg transformation') +
        cardText('Your habits, your home, the situations that catch you, and a plan for a bad week. One-off $37 AUD, included with Core and The Beast.') +
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 16px;"><tr>' + bar + '</tr></table>' +
        button(b.button || 'Start the path', b.url));
    },
    coaching: function (b) {
      var cells = PLANS.map(function (pl, i) {
        var hot = i === 1;
        return '<td width="33%" valign="top" style="padding:0 ' + (i < 2 ? 8 : 0) + 'px 0 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid ' + (hot ? LIME : CLINE) + ';border-radius:14px;"><tr><td style="padding:12px 10px;font-family:' + F + ';line-height:1.25;">' +
          '<span style="font-size:12px;font-weight:700;color:' + (hot ? LIME : CMUT) + ';">' + pl[0] + '</span><br><span style="font-size:22px;font-weight:700;color:' + CINK + ';">' + pl[1] + '</span><br><span style="font-size:11px;color:' + CMUT + ';">AUD</span></td></tr></table></td>';
      }).join('');
      var spots = String(b.spots || '').trim();
      return card(kicker('Coaching with Stefan', LIME) + cardTitle('A 12-week plan, built for you') +
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 14px;"><tr>' + cells + '</tr></table>' +
        (spots ? '<p style="margin:0 0 14px;font-family:' + F + ';font-size:13px;font-weight:700;color:' + AMBER + ';">' + esc(spots) + (/^\d+$/.test(spots) ? (spots === '1' ? ' spot left' : ' spots left') : '') + '</p>' : '') +
        button(b.button || 'Work with me', b.url));
    },
    recipe: function (b) {
      if (!String(b.title || '').trim()) return '';
      var img = safeImg(b.image);
      var url = b.id ? SITE + '/recipes/' + encodeURIComponent(b.id) : SITE + '/recipes';
      return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border:1px solid ' + LINE + ';border-radius:20px;overflow:hidden;"><tr><td>' +
        (img ? '<img src="' + esc(img) + '" width="340" alt="' + esc(b.title) + '" style="display:block;width:100%;height:auto;border:0;border-radius:20px 20px 0 0;">' : '') +
        '</td></tr><tr><td style="padding:18px 20px 20px;font-family:' + F + ';">' +
        '<p style="margin:0 0 8px;font-size:11px;font-weight:700;letter-spacing:1.6px;color:' + MUTED + ';">NEW RECIPE</p>' +
        '<p style="margin:0 0 8px;font-size:22px;font-weight:700;line-height:1.15;color:' + INK + ';">' + esc(b.title) + '</p>' +
        (String(b.kcal || '').trim() ? '<p style="margin:0 0 12px;font-size:14px;color:' + MUTED + ';">' + esc(b.kcal) + '</p>' : '') +
        button(b.button || 'Get the recipe', url) + '</td></tr></table>';
    },
    appscreen: function (b) {
      var img = safeImg(b.image);
      if (!img) return '';
      var cap = (String(b.bold || '').trim() ? '<b style="color:' + INK + ';">' + esc(b.bold) + '</b> ' : '') + esc(b.text || '');
      return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="' + PANEL + '" style="width:100%;background:' + PANEL + ';border-radius:20px;"><tr><td align="center" style="padding:24px 0 0;">' +
        '<img src="' + esc(img) + '" width="180" alt="The Beast Coach app" style="display:block;width:180px;height:auto;border:0;border-radius:22px 22px 0 0;"></td></tr></table>' +
        (cap.trim() ? '<p style="margin:12px 0 0;font-family:' + F + ';font-size:15px;line-height:1.5;color:' + SOFT + ';">' + cap + '</p>' : '');
    },
    community: function (b) {
      if (!String(b.number || '').trim()) return '';
      return card('<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td align="center" style="padding:6px 0 16px;">' +
        '<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td align="center" valign="middle" width="156" height="156" style="width:156px;height:156px;border:7px solid ' + LIME + ';border-radius:999px;font-family:' + F + ';line-height:1.1;">' +
        '<span style="font-size:32px;font-weight:700;color:' + CINK + ';">' + esc(b.number) + '</span>' +
        (String(b.unit || '').trim() ? '<br><span style="font-size:13px;color:' + CMUT + ';">' + esc(b.unit) + '</span>' : '') + '</td></tr></table></td></tr></table>' +
        (String(b.caption || '').trim() ? '<p style="margin:0;text-align:center;font-family:' + F + ';font-size:15px;line-height:1.5;color:' + CMUT + ';">' + lines(b.caption) + '</p>' : ''));
    },
    picture: function (b) {
      var img = safeImg(b.image);
      if (!img) return '';
      return '<img src="' + esc(img) + '" width="342" alt="' + esc(b.alt || '') + '" style="display:block;width:100%;height:auto;border:0;border-radius:20px;">';
    },
    button: function (b) { return String(b.label || '').trim() ? button(b.label, b.url) : ''; },
    signoff: function () {
      return '<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>' +
        '<td style="padding-right:12px;"><img src="' + STEFAN + '" width="48" height="48" alt="" style="display:block;width:48px;height:48px;border-radius:999px;object-fit:cover;border:0;"></td>' +
        '<td style="font-family:' + F + ';line-height:1.35;"><span style="font-weight:700;color:' + INK + ';font-size:16px;">Stefan</span><br><span style="font-size:14px;color:' + MUTED + ';">Founder, Beast Coach</span></td></tr></table>';
    }
  };

  // Plain-text version of each block, for email apps that show text only.
  var T = {
    heading: function (b, p) { return personal(b.text, p.first).toUpperCase(); },
    text: function (b, p) { return personal(b.text, p.first); },
    calendar: function (b) { var d = parseDate(b.date); return d ? longDate(d) + (b.note ? '\n' + b.note : '') : ''; },
    challenge: function (b) {
      var t = TYPES[b.type] || TYPES.mindset, name = b.type === 'custom' ? b.customType : t.name, s = parseDate(b.start);
      return [(name ? name + ' challenge' : ''), b.title, [Number(b.days) > 0 ? Math.round(Number(b.days)) + ' days' : '', s ? 'starts ' + shortDate(s) : '', b.price].filter(Boolean).join(', '), (b.button || 'Join the challenge') + ': ' + safeUrl(b.url)].filter(Boolean).join('\n');
    },
    thanks: function (b, p) { return [personal(b.heading, p.first), personal(b.text, p.first)].filter(function (x) { return String(x).trim(); }).join('\n'); },
    quote: function (b) { return b.text ? '"' + b.text + '"\n' + [b.name, b.role].filter(Boolean).join(', ') : ''; },
    discipline: function (b) { return 'The Discipline Path: 8 steps, built from a real 70kg transformation. One-off $37 AUD, included with Core and The Beast.\n' + (b.button || 'Start the path') + ': ' + safeUrl(b.url); },
    coaching: function (b) { return 'Coaching with Stefan: a 12-week plan, built for you. Essential $110, Core $299, The Beast $699 (AUD).' + (b.spots ? '\n' + b.spots + (/^\d+$/.test(b.spots) ? ' spots left' : '') : '') + '\n' + (b.button || 'Work with me') + ': ' + safeUrl(b.url); },
    recipe: function (b) { return b.title ? 'New recipe: ' + b.title + (b.kcal ? ' (' + b.kcal + ')' : '') + '\n' + (b.button || 'Get the recipe') + ': ' + (b.id ? SITE + '/recipes/' + encodeURIComponent(b.id) : SITE + '/recipes') : ''; },
    appscreen: function (b) { return [b.bold, b.text].filter(Boolean).join(' '); },
    community: function (b) { return b.number ? b.number + ' ' + (b.unit || '') + (b.caption ? '\n' + b.caption : '') : ''; },
    picture: function () { return ''; },
    button: function (b) { return b.label ? b.label + ': ' + safeUrl(b.url) : ''; },
    signoff: function () { return 'Stefan\nFounder, Beast Coach'; }
  };

  var FOOT1 = "You're getting this because you signed up at beastcoach.fit. I only email when there's real news.";
  var FOOT2 = 'Rather not hear from me? Just reply "no thanks" and I\'ll take you off the list.';
  var FOOT3 = 'Stefan Botha, Beast Coach. Melbourne, Australia.';

  // render(blocks, { first, subject }) -> { html, text }
  function render(blocks, p) {
    p = p || {};
    var first = String(p.first || '').trim().split(/\s+/)[0] || '';
    var opts = { first: first };
    var parts = [], texts = [];
    (blocks || []).forEach(function (b) {
      if (!b || !R[b.kind]) return;
      var h = R[b.kind](b, opts);
      if (h) parts.push('<tr><td style="padding:0 0 22px 0;">' + h + '</td></tr>');
      var t = T[b.kind](b, opts);
      if (t && String(t).trim()) texts.push(String(t).trim());
    });
    var html = '<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light only"><meta name="format-detection" content="telephone=no,date=no,address=no,email=no,url=no">' +
      '<style>body,table,td,div,p,a,span{-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%}:root{color-scheme:light only;supported-color-schemes:light only}a[x-apple-data-detectors]{color:inherit!important;text-decoration:none!important;font-size:inherit!important;font-family:inherit!important;font-weight:inherit!important;line-height:inherit!important}u+#bc a,#MessageViewBody a.nolink{color:inherit;text-decoration:none}</style><title>' + esc(p.subject || 'Beast Coach') + '</title></head>' +
      '<body id="bc" style="margin:0;padding:0;background:#ffffff;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;text-size-adjust:100%;">' +
      '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" style="background:#ffffff;width:100%;"><tr><td align="center" style="padding:28px 24px;">' +
      '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:560px;">' +
      '<tr><td style="padding:0 0 24px 0;"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>' +
      '<td style="padding-right:10px;vertical-align:middle;"><img src="' + LOGO + '" width="36" height="36" alt="Beast Coach" style="display:block;width:36px;height:36px;border:0;"></td>' +
      '<td style="vertical-align:middle;font-family:' + F + ';font-weight:700;font-size:15px;letter-spacing:2.5px;color:' + INK + ';white-space:nowrap;">BEAST COACH</td></tr></table></td></tr>' +
      parts.join('') +
      '<tr><td style="border-top:1px solid ' + RULE + ';padding:20px 0 0;font-family:' + F + ';font-size:13px;line-height:1.55;color:' + MUTED + ';">' +
      '<p style="margin:0 0 8px;">' + esc(FOOT1) + '</p><p style="margin:0 0 8px;">' + esc(FOOT2) + '</p><p style="margin:0;">' + esc(FOOT3) + '</p></td></tr>' +
      '</table></td></tr></table></body></html>';
    var text = texts.join('\n\n') + '\n\n--\n' + FOOT1 + '\n' + FOOT2 + '\n' + FOOT3;
    return { html: html, text: text };
  }

  // Checks a block list from the browser before it is saved or sent. Returns the clean list, or throws.
  var LIMITS = { text: 4000, title: 200, short: 120, url: 600 };
  function clean(blocks) {
    if (!Array.isArray(blocks)) throw new Error('No blocks');
    if (blocks.length > 30) throw new Error('Too many blocks (30 at most)');
    var known = {}; KINDS.forEach(function (k) { known[k.kind] = k; });
    return blocks.map(function (b) {
      if (!b || !known[b.kind]) throw new Error('Unknown block');
      var base = known[b.kind].make(), out = { kind: b.kind };
      Object.keys(base).forEach(function (k) {
        var v = b[k] === undefined ? base[k] : b[k];
        if (typeof base[k] === 'number') { v = Math.max(0, Math.min(365, Math.round(Number(v) || 0))); }
        else {
          v = String(v == null ? '' : v);
          var lim = (k === 'text' || k === 'caption') ? LIMITS.text : (k === 'url' || k === 'image' || k === 'photo') ? LIMITS.url : (k === 'title') ? LIMITS.title : LIMITS.short;
          if (v.length > lim) throw new Error('Text too long in a ' + known[b.kind].label + ' block');
        }
        out[k] = v;
      });
      if (out.type !== undefined && !TYPES[out.type]) out.type = 'mindset';
      return out;
    });
  }

  var api = { render: render, clean: clean, KINDS: KINDS, TYPES: TYPES, SITE: SITE, STEFAN: STEFAN, esc: esc };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.EmailBlocks = api;
})(typeof window !== 'undefined' ? window : this);
