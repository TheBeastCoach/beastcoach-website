# Beast Coach brand

Every page restyle follows these rules. The tokens live in `brand.css` at the site root. Use the variables, not raw colours.

## Colour (dark is the default)

| Token | Value | Use |
|---|---|---|
| `--ground` | #0B0C0A | page background (warm near-black) |
| `--ground-alt` | #0F100D | alternate section band |
| `--surface` | #141511 | cards |
| `--surface-raised` | #17180F | inside the highlighted card, table headers |
| `--line` | #26281F | 1px card borders |
| `--line-strong` | #3A3D30 | outline buttons, inputs |
| `--ink` | #F4F5EE | headlines and main text |
| `--ink-soft` | #C7C9BE | body text |
| `--muted` | #A3A69A | secondary text (the lightest text allowed) |
| `--lime` | #C6F432 | primary action: primary buttons, "Most popular", ticks |
| `--amber` | #FFC21F | spots-left counts |
| `--orange` | #FF8A2A | The Beast tier, and real urgency only (4 or fewer spots) |
| `--on-accent` | #0B0C0A | text on lime, amber or orange fills. Never white text on those. |

Focus ring: 2px solid `--lime`, 2px offset, on every interactive element.

## Gradient

`--brand-gradient: linear-gradient(90deg, #C6F432 0%, #FFC21F 55%, #FF8A2A 100%)`

Use it ONLY for:
- the logo,
- two or three key words in a headline (or one short sentence in the hero),
- the Core price,
- the 2px border of the highlighted Core card,
- big step numbers (01, 02, 03).

Never on backgrounds, buttons, body text, or in more than about three places on one screen.

## Type

- Headlines, plan names, prices and big numbers: **Big Shoulders Display**, weight 800 to 900, uppercase, line-height 0.88 to 1, never under 24px.
- Everything else: **Hanken Grotesk**, 400 to 700.
- Eyebrows: Hanken Grotesk 12px, 700, uppercase, letter-spacing 2px.
- Load: `family=Big+Shoulders+Display:wght@700;800;900&family=Hanken+Grotesk:wght@400;500;600;700`
- Bebas Neue and Manrope are retired. Do not load them on new or restyled pages.

## Shape and depth

- Buttons and badges: pills (999px radius).
- Cards: 20px radius. Large panels: 28px.
- No drop shadows. Depth comes from `--surface` on `--ground` plus 1px `--line` borders.
- Content max width 1200px, side padding 24px, sections padded about 88px top and bottom.

## Buttons

All buttons are pills, at least 52px tall, 16px 700 text, same padding and width rules.
- Primary: solid lime fill, `--on-accent` text. Main actions.
- Outline: transparent, 2px `--line-strong` border, ink text. Secondary actions.
- The Beast: solid orange (`--orange`) fill, `--on-accent` text, 2px orange border. The top tier only.

## Table and body text sizes

- Body text is 16px on desktop and at least 15px on mobile. Only eyebrows (12px) and small footnotes go smaller.
- Comparison table: feature names and cell values at least 15px mobile, 16px desktop. Rows have about 14px padding top and bottom.
- Plan names in table headers: Big Shoulders Display, about 24px. Prices under them: at least 15px.
- Section labels inside the table (The basics, Your plan, Coaching): eyebrows.

## Logo

An open ring (a "C") with a dot in the gap, inline SVG, viewBox `0 0 100 100`:
- path `M83.83 37.69 A36 36 0 1 1 56.25 14.55`, fill none, stroke-width 14, round caps,
- stroke is a `linearGradient` (userSpaceOnUse, x1 12 y1 88 x2 88 y2 12): #C6F432 at 0, #FFC21F at 0.55, #FF8A2A at 1,
- a circle at cx 73.14 cy 22.42 r 7, fill #FF8A2A.

Give every SVG instance its own gradient id (for example `logo-hdr`, `logo-ftr`, `logo-hero`).
Wordmark beside it: "BEAST COACH" in Big Shoulders Display 900, with "COACH" in the gradient.

## Shared classes (brand.css)

`.btn-primary`, `.btn-outline`, `.btn-beast`, `.plan-card`, `.plan-card--highlight`, `.tick-list`, `.eyebrow`, `.text-gradient`, `.site-nav` (the site header).

## Contrast

Body text at least 4.5:1 on its background. Display text 24px and up at least 3:1. The lightest text is `--muted`.
Check with `tests/brand.test.js` before shipping a page.

## Site header, footer and page layout (every public page)

- Header: copy `docs/site-chrome/header.html` to the top of `<body>`. Ring logo, BEAST COACH wordmark, menu (Work With Me, The App, Discipline Path, Recipes, Dashboard), lime pill on the right, hamburger under 900px. Homepage pill says "See plans"; other pages say "Work With Me" and link to `/`.
- Footer: copy `docs/site-chrome/footer.html` before `</body>`. Dark ground, muted text, links to Terms, Privacy and Coaching terms.
- Remove any old page-specific header or footer. Every page matches.
- Every page loads `/brand.css` and the Big Shoulders Display and Hanken Grotesk fonts (see Type). No Bebas Neue, no Manrope, no old greens (#1B3022, #F59E0B, #C5D3C8, #b42318, #1B1200, #FF7A1A).
- Layout classes in brand.css: `.wrap` (1200px max, 24px side padding), `.section` (88px vertical), `.card` (20px radius), `.panel` (28px radius), `.h-display`, `.lede`, `.muted`.
- Body copy is at least 15px. Eyebrows (12px) and small footnotes are the only exceptions.
- Buttons are pills, at least 44px tall (the brand buttons are 52px).
- Forms: native inputs use the shared input style in brand.css (ground background, line-strong border, 48px tall).

## Errors

- Error colour: `--error` (#FF5C5C). It is used only for a small "!" icon in front of an error message and for the 1px border of a field in error (`.field-error`).
- Error text itself is ink (`--ink`), never coloured.
- Orange is never used for errors. Orange means The Beast and real urgency (4 or fewer spots).
- Shared pattern in brand.css: `.error-text`, or the `.form-msg--err`, `.msg` and `.buy-box .err` messages, all get the icon automatically. Empty messages show nothing.

## Logged-in side (portal, coach page, dashboard, programs)

- Header: logged-in pages use a simpler bar: the ring logo and BEAST COACH wordmark, a back or menu link, and the page's own Sign out button. Pages that are mostly public (discipline-path, program pages) keep the shared header and footer.
- Tabs: `.tabs` and `.tab`. The active tab has an ink label and a 3px lime underline (`aria-selected="true"` or `.is-active`).
- Tags: `.tag-pill` (line border, surface-raised), `.tag-pill--lime` for the one thing to notice.
- Progress bars: `.progress` with `.progress__fill` in lime when on target. Add `.is-off` (amber) when well over or under.
- Tiles: `.tile` is a surface card with a 1px line. `.tile--feature` is the dark surface with the 2px brand gradient border, used for "Hire me as your personal coach" and "My Coach". Its label uses `.tile-label` (lime).
- Inputs: raised surface (`.portal-field`), 1px line-strong border, lime focus ring.
- Day cards: `.card` with the same rules as other cards.
- Buttons: the three brand buttons, always pills, at least 44px tall.
- Errors: see the Errors section above. Never orange.

## Icons and nutrition colours (My Coach and /free)

From Stefan's own icon set (the designer handover, December 2026).

- Icons are outline only: a 24px grid, a 2px stroke, round ends, and the small solid dot from the logo. Do not mix in filled icons or emoji.
- They live in `ICONS` in `my-coach.html` and take their colour from the page, so one drawing works in any colour. The question pictures are `app-img/art-*.svg`.
- Each nutrient always has the same colour: protein `--lime`, carbs #38BDF8, fat #FBBF24, fibre #A78BFA. In My Coach these replace the lime and amber "on target" bars for nutrients. Steps keep lime and amber.
- Other tile colours: pink #F472B6 (meals, fruit), green #4ADE80 (Meal Builder, vegetables, lunch).
- The day's calories are the logo ring with the dot leading the line, in flat lime (amber when more than 10% over). The gradient stays for the logo, wordmark and loader.

## Beast Challenge (/beast-challenge)

- Same icon rules as My Coach. Each habit keeps one colour everywhere: steps and protein `--lime`, workout and water #38BDF8, meals #F472B6, sleep #A78BFA, alcohol-free #4ADE80. Streaks and badges are `--amber`.
- The road (`road()`) is the challenge's own signature: tarmac, a dashed line, lime for what has been walked, and a white dot for the person. Use it for the route only.
- Scores use the logo ring as a meter (`meter()`), and streak badges are the logo ring in amber (`medal()`).
- Three tabs in a fixed menu at the bottom. It is drawn once, outside the part of the page that redraws.

## The free tools (/calculator, /walking-study and the same two inside /dashboard)

- One stylesheet, `/tools.css`, scoped to `.tool`, so the public page and the dashboard version always match. Change it there, not in the pages.
- BMI is a half circle scale with the logo's dot as the marker: under #38BDF8, normal `--lime`, over `--amber`, obese #F472B6. Never orange or red.
- Nutrients use the same icons and colours as My Coach. The numbers are locked by `tests/tools-pages.test.js`.
