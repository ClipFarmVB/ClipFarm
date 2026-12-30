# ClipFarm design direction

The one design direction for the web app (`web/`). Every UI change is built
against it and every UI review checks against it (CF-576). Where it and the
code disagree, the code is out of date: change the code, or change this file
in the same PR on purpose, never silently.

It is decisive on purpose. Each decision has one answer, so five people (or five
agents) building five screens end up with one product.

---

## Tone and references

**Courtside broadcast.** The feel of a good sports broadcast graphic: calm
chrome, real footage, and numbers that matter set large and confident. The
product's job is to turn a full game into the plays worth watching, so the
footage and the ranking carry the screen and everything else steps back.

| Reference | What we take, exactly |
|---|---|
| **Veo** | A warm off-white canvas with one loud accent, and highlight markers on a game timeline. |
| **Hudl / Balltime** | The AI's work drawn *on* the footage and the timeline rather than described in copy; a clip list you can filter by facet chips. |
| **OpusClip** | One score per clip that the list sorts by, by default. |
| **Linear** | Inter configured rather than defaulted, dim navigation, few type sizes, and grouping by spacing instead of boxes. |

We do **not** take Hudl's Barlow or Pixellot's all-caps Oswald (both belong to
someone else), or Trace's orange CTA (Trace is already teal on cream; our
difference is type and the rally strip, not colour).

## Theme

**Light (cream) is the primary theme and the default** for every new visitor.
It is the brand (a teal line-art mark on cream), it is what the logo was drawn
on, and a permanent dark UI is one of the most-cited signs of a generated
product. Dark stays as a user choice: the tokens already carry it.

**Video never sits on cream.** Players, thumbnails and any frame of footage sit
on the media surface (`--cf-media`, near-black, the same in both themes), so
footage always reads as footage.

---

## Tokens

All values live in `web/src/app/globals.css`. Components use tokens only: no
raw hex, no Tailwind palette colours (`red-400`, `emerald-500`, `zinc-*`), no
arbitrary pixel sizes (`text-[11px]`, `h-[26px]`) outside the token
definitions themselves.

### Colour

The neutrals, brand and on-brand values are the ones CF-573 set; they stay.
This adds the roles that were missing, so nothing reaches for a palette class.

| Token | Light | Dark | Use |
|---|---|---|---|
| `--cf-bg` | `#faf7f1` | `#0b0f0f` | Page |
| `--cf-surface` | `#f3eee4` | `#101616` | Raised areas, inputs |
| `--cf-surface-high` | `#ebe4d7` | `#172020` | Selected, pressed |
| `--cf-surface-hover` | `#e3dbcc` | `#1d2828` | Hover |
| `--cf-border` | `#e5ded1` | `#1f2a2a` | Dividers in dense lists only |
| `--cf-border-strong` | `#d2c9b8` | `#2f3d3c` | Input outlines, focus-adjacent |
| `--cf-fg` | `#1c1b17` | `#eef3f2` | Primary text |
| `--cf-muted` | `#65604f` | `#7f8c8a` | Secondary text: **the lowest colour any information may use** |
| `--cf-subtle` | `#948c7b` | `#56625f` | Disabled and decorative only: **never information** (≈3:1) |
| `--cf-brand` | `#037170` | `#3cc2b3` | The one accent: primary action, selection, success |
| `--cf-brand-hover` | `#025f5e` | `#5fd3c5` | Hover/active of a brand fill (renames `--cf-brand-light`) |
| `--cf-brand-strong` | `#025f5e` | `#3cc2b3` | Brand-coloured text on a brand tint |
| `--cf-brand-dim` | brand at 9% | brand at 12% | Brand tint behind brand text |
| `--cf-on-brand` | `#ffffff` | `#0b0f0f` | Text/icons on a brand fill |
| `--cf-rank` | `#b4470f` | `#f0904f` | **Play score and Top plays only** (the warm accent) |
| `--cf-rank-strong` | `#943a0c` | `#f0904f` | Rank text on a rank tint |
| `--cf-rank-dim` | rank at 10% | rank at 12% | Rank tint |
| `--cf-on-rank` | `#ffffff` | `#0b0f0f` | Text on a rank fill (score pill) |
| `--cf-warning` | `#8a5300` | `#e3a53b` | Warnings (quota, expiring source) |
| `--cf-warning-strong` | `#7a4900` | `#e3a53b` | Warning text on its tint |
| `--cf-warning-dim` | warning at 10% | warning at 12% | Warning tint (quota banner) |
| `--cf-danger` | `#b42318` | `#f2786a` | Errors and destructive actions |
| `--cf-danger-strong` | `#9c1e14` | `#f2786a` | Danger text on its tint |
| `--cf-danger-dim` | danger at 8% | danger at 12% | Danger tint (error row, failed badge) |
| `--cf-media` | `#0b0b0b` | `#0b0b0b` | Behind all video and thumbnails |
| `--cf-on-media` | `#ffffff` | `#ffffff` | **The only text colour on `--cf-media`** |

**Success is the brand colour plus a check icon.** There is no separate green:
a second green beside the teal reads as the same colour (emerald-400 against the
dark brand is 1.14:1) and splits one meaning into two.

**Action types (spike, serve, dig, set, block) have no colour.** They are text,
in a neutral chip. Per-action colours collided with every semantic colour (red
meant spike, error and delete at once) and are what made the clip footer read
as decoration.

**Tints are fixed.** The only translucent brand/rank/warning/danger fills are
the `-dim` tokens. No `bg-brand/8`, `/10`, `/20`, `/25`, `/30`.

**Text on media is `on-media`.** In the light theme `fg`, `muted`, `brand`
and `rank` all fail text contrast on `--cf-media` (1.14, 3.13, 3.37 and
3.61:1), so nothing but `on-media` is set directly on it, in either theme. A
`rank` fill (the score pill) may sit on media: it carries its own `on-rank`
text, and as a shape it clears 3:1 (3.61 light, 8.25 dark).

Contrast, WCAG relative luminance (measured when set). A tint is composited at
its stated alpha over `bg` and over `surface`, the two places it can sit:

| Pair | Light | Dark |
|---|---|---|
| brand text on bg / surface | 5.46 / 5.04 | 8.77 / 8.32 |
| brand-strong on brand-dim, over bg / surface | 6.18 / 5.74 | 7.35 / 6.78 |
| on-brand on brand / brand-hover | 5.83 / 7.49 | 8.77 / 10.66 |
| rank text on bg / surface | 5.10 / 4.72 | 8.08 / 7.67 |
| rank-strong on rank-dim, over bg / surface | 5.93 / 5.52 | 6.88 / 6.36 |
| on-rank on rank | 5.46 | 8.08 |
| warning text on bg / surface | 5.92 / 5.47 | 8.91 / 8.46 |
| warning-strong on warning-dim, over bg / surface | 6.15 / 5.72 | 7.43 / 6.94 |
| danger text on bg / surface | 6.15 / 5.69 | 7.04 / 6.68 |
| danger-strong on danger-dim, over bg / surface | 6.61 / 6.14 | 6.05 / 5.67 |
| muted on bg / surface | 5.88 / 5.44 | 5.53 / 5.24 |
| on-media on media | 19.68 | 19.68 |
| rank fill on media (shape, 3:1 needed) | 3.61 | 8.25 |
| rally strip: muted / rank block on bg (shape, 3:1 needed) | 5.88 / 5.10 | 5.53 / 8.08 |
| rally strip: muted / rank block on surface (shape, 3:1 needed) | 5.44 / 4.72 | 5.24 / 7.67 |

### Type

Two families, each with one job.

- **Inter** for the interface, configured rather than defaulted: the optical
  size axis on (`opsz` 14–32, so large sizes get the Display cut),
  `font-feature-settings: "cv11", "ss03"`, and **tabular figures (`tnum`) on
  every time, count and score**.
- **Archivo**, condensed (`font-stretch: 75%`, weight 700 for display, 600 for
  stats), for two things only: **the landing page's display headlines** and
  **numbers that matter** (play scores, the game's clip count and length on its
  page). That condensed, broadcast-scoreboard number is the typographic voice.

Both load through `next/font/google` (preloaded, no layout shift), replacing the
`<link>` to Google Fonts in `layout.tsx`.

The scale is a set of named roles. A size that is not a role does not exist.

| Role | Family | Size / line height | Weight | Use |
|---|---|---|---|---|
| `display` | Archivo condensed | 56 / 56 | 700 | Landing hero headline only |
| `display-sm` | Archivo condensed | 32 / 36 | 700 | Landing section headlines only |
| `title` | Inter (Display cut) | 24 / 32 | 600 | One per page: the page title |
| `heading` | Inter | 16 / 24 | 600 | Section headings inside a page, card titles |
| `body` | Inter | 14 / 22 | 400 | Default text |
| `small` | Inter | 13 / 20 | 400 | Secondary text, help text |
| `caption` | Inter | 12 / 16 | 500 | Metadata, timestamps, chip labels: **the minimum size** |
| `stat` | Archivo condensed | 20 / 24 | 600 | Play score on a tile, numbers in headers |
| `stat-lg` | Archivo condensed | 40 / 40 | 600 | The game page's headline numbers |

Weights in use: 400, 500, 600 (and Archivo 700 for display). Nothing below 12px.
**No uppercase with wide tracking anywhere**: section labels are `heading` or
`small` in sentence case, column headers are `caption` in sentence case.

In Tailwind v4 these are `--text-<role>` and `--text-<role>--line-height` in
`@theme`, used as `text-body`, `text-caption` and so on.

### Space

4px base. Steps in use: **4, 8, 12, 16, 24, 32, 48, 64**. No 2/6/10/14px
half-steps (about a quarter of today's spacing utilities are), except a 2px gap
inside a chip or between stacked metadata lines.

Group with space, not boxes: related items sit 8–12px apart, groups 24–32px
apart, page sections 48–64px apart.

### Radius

Two values: **6px** (`--radius-control`: buttons, inputs, chips, menus) and
**10px** (`--radius-surface`: surfaces, media tiles, dialogs, the player). Full
round only for avatars and the score pill.

### Elevation

Two shadows: `--shadow-raised` (a media tile on hover, a dragged item) and
`--shadow-overlay` (dialogs, popovers, menus, toasts). Nothing else casts a
shadow.

### Borders

A border is for separating rows in a dense list and for outlining inputs. **A
surface is a fill (`surface`) or nothing; it is not also a border.** Never a
card inside a card.

### Motion

| Token | Value | Use |
|---|---|---|
| `--duration-fast` | 150ms | Hover, press, focus |
| `--duration-base` | 200ms | Enter/exit, expand/collapse, toasts |
| `--duration-slow` | 300ms | The rally strip drawing in once (below) |
| `--ease-out` | `cubic-bezier(0.2, 0, 0, 1)` | Everything |

Motion explains a change: something appeared, moved, finished or was selected.
**No infinite loops** except a progress indicator. No page-entrance animation
(the `fade-up` on every page root goes). Never `transition: all`; name the
property. Everything respects `prefers-reduced-motion`.

### Breakpoints

Tailwind's defaults: `sm` 640, `md` 768, `lg` 1024, `xl` 1280. The app's left
rail appears at `lg`, as today.

---

## Layout

- **Signed-in app:** the left rail (220px from `lg`, a drawer below it) holds
  Upload, Library and Collections, the five most recent games, and the account
  menu at the bottom (theme and sign out live in it). Upload is a brand-filled
  button above the nav, since it is where every game starts; on `/upload` it
  steps back to a `brand-dim` tint (CF-73). Navigation is dimmer than content:
  `muted` text, and exactly one highlighted row, in `fg` on `surface-high` with
  a 2px brand bar on the rail's edge.
- **Signed-out visitors are not in the app shell**, on any page. They get a
  top bar: the logo on the left; the theme toggle, *Log in* (ghost) and *Sign
  up* (brand-filled, a `brand-dim` tint on `/signup` itself) on the right, at
  every width, with no drawer (CF-73). Signed-in visitors keep the rail on the
  landing too. A rail holding only "Log in" and "Sign up" reads as an
  unfinished app.
- **Two things on the landing leave that column** (CF-73): the action strip
  runs edge to edge, and on a wide screen the hero's card stack grows up to
  200px into the right margin. Text always keeps the column's left edge.
- **Content width: the app's shared wrapper, `max-w-5xl`, for every page**,
  the game page and the landing included. `web/src/app/layout.tsx` wraps every
  page in `mx-auto max-w-5xl px-4 sm:px-6 lg:px-8`, and no card below scopes
  changing that shared wrapper, so this takes the width the app has rather
  than asking for 1200px / 1120px it cannot deliver (decided on #599; the
  signed-out shell CF-582 builds keeps the same wrapper, padding included).
  The numbers, for anything sized to it: `max-w-5xl` is a 1024px box, and
  Tailwind's preflight makes every element border-box, so the side padding
  comes out of that box rather than adding to it. From `lg` the padding is
  32px a side, so the **content column is 960px**, and only once the viewport
  clears the 220px rail plus the box, 1244px; at exactly `lg` (1024px) the
  box is 804px and the column 740px. Below `lg` there is no rail, and the
  padding is 24px (`sm`) or 16px a side. "1024" in this file means the box,
  never the column; widening the column means changing the wrapper or its
  padding, a layout change to every page, which a later card makes once a
  screen actually needs it. The 16:9 player across the 960px column is 540px
  tall, which is enough.
- **One primary action per screen** (the rail's Upload aside), a brand-filled `Button` at the right of the
  page header: *Upload* on the Library, *Play top plays* on a game, *Upload* in
  an empty state. On the signed-out pages the primary sits in the page, not in
  the top bar: the hero's *Get started* on the landing (see The landing page),
  the form's submit on sign in and sign up. The top bar's *Sign up* is the one
  exception. Everything else is secondary or ghost.

## Components

`web/src/components/ui/` is the library, and screens use it rather than inline
class strings. It grows to:

- `Button` (primary, secondary, ghost, danger) and `IconButton` (40px hit
  target, a label for screen readers);
- `Input`, `Select`, `Checkbox`;
- `Surface` (replaces the unused `Card`): a `surface` fill, `--radius-surface`,
  no border;
- `Chip`, for filters and action types;
- `Badge`, for status (Ready, Processing, Failed, Demo);
- `Dialog`, `ConfirmDialog` and `Toast`. These replace every `alert()` and
  `confirm()` call; native dialogs are not used;
- `Skeleton`, shaped like the final layout;
- `MediaTile`: a 16:9 thumbnail on `--cf-media`, the duration bottom-right in
  `caption`, and the play score top-left as a `stat` on a rank pill for Top
  plays (a plain `stat` otherwise; nothing for an unscored clip). The duration
  and a plain score are `on-media` text on a small solid `--cf-media` chip, not
  on the frame itself. The action type and timestamp go below it, in `caption`;
- `RallyStrip`, the signature element (below).

**Icons:** lucide only, at three sizes: **16** (default), **14** (inline with
`small`/`caption` text) and **20** (empty states, page headers). Stroke 1.75.
No decorative icons (no `Sparkles`). No emoji anywhere in the UI.

## The signature element: the rally strip

A horizontal bar the length of the whole game, with every kept rally drawn
where it happened. It is the product's core mechanic, a full game turned into
its plays, made visible at a glance. It appears wherever a game does.

- **Data:** each clip's `start_time` and `end_time` against the game's
  `original_duration` (or the last clip's end when that is missing), and its
  `highlight_score` (0–1, or null: when scoring fails the worker keeps every
  rally unscored, `api/app/workers/tasks.py`).
- **Drawing:** each rally is a block at its position, its width its length
  (minimum 2px), and its height its score: the game's lowest score draws at
  35% of the bar and its highest at 100%, linearly between (so a game whose
  scores are all equal, or that has one scored rally, draws at 100%). Both
  ends of the scale come from the game's own scores: the floor is not fixed,
  because the keep threshold (`highlight_score_threshold`, 0.50 by default) is
  an env setting, and the top is not 1.0, because a game whose best play
  scores 0.70 should still show its best play at full height (decided on
  #599, round 5). An unscored rally draws at 35% as an ordinary rally.
  Ordinary rallies are solid `muted`; Top plays are solid `rank`, and nothing
  in the strip is translucent. The baseline is a 1px `border` line across the
  full game.
- **Sizes:**
  - game page: 48px tall, full content width, under the player;
  - Library row: 20px tall and 160px wide;
  - landing hero: 64px.
- **Interaction (game page):** hovering a block shows a tooltip, `Spike · 14:23
  · Score 94` (`caption`, tabular; `Spike · 14:23` for an unscored rally).
  Clicking plays that clip. While a clip plays, a 2px `fg` playhead marks its
  position. Arrow keys move between rallies, and Enter plays the focused one.
- **The one deliberate animation:** when a game finishes processing, its
  rallies draw in left to right over `--duration-slow`, once. That is the moment
  the product delivered, so it is the moment that moves.

**Play score** is `round(highlight_score × 100)`. With the default threshold
kept rallies run roughly 50–100, but nothing assumes that floor. A clip with no
score shows no score anywhere (never "Score 0"), sorts after the scored clips
in time order, and is never a Top play. **Top plays** are a game's five
highest-scored clips, fewer when it has fewer scored clips, ties going to the
earlier one; a game with no scored clips has no Top plays and no *Play top
plays*. Classifier confidence is not a headline number: it appears only in the
clip viewer, labelled as label confidence.

## The hero screen: a game

The primary path is **upload → processing → the game → a clip → download or
share**. The game page is where the product proves itself, so it is the hero.

```
← Library
Varsity vs Lincoln                                   [ Play top plays ]
Sat 21 Sep · Ready ✓

  42          31:04        5
  clips       game length  top plays            ← stat-lg numbers, caption labels

┌──────────────────────────────── player (16:9, media) ─────────────────────────┐
│                                                                               │
└───────────────────────────────────────────────────────────────────────────────┘
 ▁ ▂▅ ▁  █ ▃ ▁▁ ▆  ▂ ▁ █▃ ▁ ▂ ▇ ▁ ▃ ▁▁ ▂ ▅█ ▁   ← rally strip, top plays in rank
───────────────────────────────────────────────

[All] [Spike] [Serve] [Dig] [Set] [Block]   [Player ▾]          Sort: Play score ▾
┌──────┐ ┌──────┐ ┌──────┐ ┌──────┐
│94    │ │91    │ │88    │ │85    │   ← MediaTiles, score top-left, duration bottom-right
│  0:07│ │  0:05│ │  0:09│ │  0:06│
└──────┘ └──────┘ └──────┘ └──────┘
Spike · 14:23  Block · 21:07  …
```

- **Processing:** the strip's place shows the stage name and the ETA (the
  stage labels and ETA we already have), with a thin progress line. Nothing else
  on the page pretends to be ready.
- **Ready:** the rallies draw in (above), the grid fills sorted by play score,
  and *Play top plays* opens the clip viewer on the top play, stepping through
  the rest of the Top plays with next/previous.
- **A clip** opens in the viewer on `--cf-media`, with the strip's playhead
  following it. Download and share live there; a demo clip shows its Demo badge
  instead (CF-565).

## The landing page

Show the product, not a description of it. CF-571 (#581) closed on the
maintainer's decision to show the demo game's footage in the app with credit
(`SAMPLE_GAME_CREDIT`); no permission from the club or players is recorded, and
that decision does not say whether the public landing page may show the footage
too. Until the maintainer records that on CF-582 (#597), the landing shows
**real data from the demo game** (its rally strip and its clip list with play
scores and timestamps) and no thumbnails, rather than mock media.

That data comes from a small public endpoint CF-582 adds. **It is a deliberate
public exposure of one private game's non-media data** (D-0041, pending;
answering it overturns this): a fixed path with no game id in the URL, which
returns the demo source game's rally marks (start, end, play score) and its
top plays, and nothing else: no media URLs, no player names, no other game.
The demo game exists only as a copy made per signup (CF-220), so the endpoint
reads the source game `SAMPLE_GAME_ID` names; when that is unset, the hero
shows the headline and *Get started* only, never invented data.

What it shares with the app's existing anonymous reads (`GET /games/{id}`,
CF-186): the per-caller throttle (`rate_limit(POLICIES["game"])`) and the
optional-user resolution (`get_optional_user_id`), so a signed-in caller
counts against their own bucket. What it does not share: their visibility
gate. Those reads are UUID-keyed and go through `assert_can_view_game`
(`api/app/services/access.py`), which answers 404 for a private game to a
signed-out caller, and the source game is private: `public` is off by
default, and every demo copy stays private because the footage is not the
owner's to publish (`api/app/services/sample_game.py`). So a builder who
routes this endpoint through `assert_can_view_game` gets a 404 and an empty
hero. The endpoint reads the source game directly and applies no visibility
check; that bypass is the thing the security review for CF-582 has to look
at, and the reason the data it returns is listed exhaustively above. Two
alternatives were not taken: making the source game public so it passes the
gate, which would also publish its footage through `GET /games/{id}` and the
clip listings; and a snapshot of the data committed to `web/`, which goes
stale and publishes a copy in the repo (decided on #599).

- **Top bar** (see Layout): *Log in* ghost, *Sign up* primary. No rail.
- **Hero:** a `display` headline that only ClipFarm could say, one `body`
  sentence, and *Get started*, the page's own primary (a brand fill). Beside it, the
  demo game's rally strip at 64px
  with its top plays listed under it (`stat` score, action, timestamp), and
  with footage once cleared.
- **Below the hero, two sections.** First, the game page itself (the hero
  screen above) at reduced scale, as a real screenshot once footage is
  cleared, or the clip list until then.
- **How it works:** three short lines in `body`, not numbered cards.
- **No** ticker, word-by-word reveal, floating cards, drifting dot grid or
  uppercase section labels.

## Data and copy voice

**Fixtures look like real volleyball:** team names (`Varsity vs Lincoln`,
`Club 16U · Saturday pool play`), game lengths of 25–90 minutes, 20–60 clips per
game, scores between 52 and 97, clip lengths of 4–12 seconds, and timestamps
spread across the game. Never "Test game", lorem ipsum or round numbers.

**Voice: courtside and plain.** Short, specific, in the second person, with no
hype and no exclamation marks.

- **One verb per action:** *Upload* (never "New game", "Upload now", "Upload &
  process"); *Sign in* / *Sign up* / *Sign out* (never "Log in").
- **Sentence case everywhere**, including buttons, labels and headers.
- **Numbers carry their noun:** *Score 94*, *42 clips*, *31 min*, *Label
  confidence 94%*. Never a bare "94%".
- **Headlines say what only ClipFarm does** (every rally found and ranked), not
  what any tool does ("automatically", "AI-powered", "highlight reel").
- **Errors say what happened and what to do:** *The upload stopped at 62%.
  Check your connection and try again; the part already sent is kept.*
- **Confirmations name the thing:** *Delete "Varsity vs Lincoln" and its 42
  clips?*
- Toggles show the choice, not the current state.

## Don'ts for ClipFarm

- **No mock or illustrative media.** If there is no footage to show, show the
  data (the strip, the scores), never gradient placeholder cards.
- **No decorative motion:** no tickers, floating cards, drifting grids or
  staggered reveals.
  The signed-out home page is the one exception (CF-73): its honeycomb rises
  under the cursor and its cards lean towards it. Both answer the visitor,
  stop when they do, and are off for touch and `prefers-reduced-motion`.
- **No text under 12px, and no uppercase tracked labels.**
- **No information in `subtle`.**
- **No colour outside the tokens**, and no per-action colours.
- **Don't lead a clip with classifier confidence.** The play score leads.
- **No native `alert()` or `confirm()`.**
- **No borders around surfaces, no cards inside cards, no mixed radii.**
- **Video never sits on cream.**
- **No signed-out page inside the app shell.**
- **No second display face**, no Barlow, no Oswald, and no italic serif accent
  word.

---

## Getting from here to there

The current screens predate this file. These cards implement it, in order;
each stands alone and leaves the app shippable.

**Where a card's body and this file disagree, this file wins, and the builder
follows this file.** The cards were filed from the first draft of this file
(2026-10-05) and have not been edited since; the review rounds on #599 changed
the spec under them. The points each card still gets wrong, so a builder sees
them before starting:

- **#592 (CF-577)** lists the colour roles without `warning-dim`, `danger-dim`
  and `on-media`; all three are in the table above, and `MediaTile` depends on
  `on-media`. It also names two hard-coded colours to remove; `#6366f1` in
  `UploadZone` went in CF-385 (#625), so the card should drop it and keep only
  `#0c0c0e`.
- **#594 (CF-579)** says "Top plays = the game's five highest scores" and no
  more. The rules above also cover a clip with no score (no score shown, sorts
  after the scored clips in time order, never a Top play), ties (the earlier
  clip), a game with fewer than five scored clips, and a game with none (no
  Top plays, no *Play top plays*). Its `MediaTile` puts the score and duration
  on the frame; here they sit on a small solid `--cf-media` chip in `on-media`.
- **#595 (CF-580)** maps a fixed 0.5–1.0 to 35–100% and draws ordinary rallies
  as `brand` at 45%. The strip scales from the game's own lowest and highest
  scores, ordinary rallies are solid `muted`, nothing in the strip is
  translucent, and an unscored rally draws at 35% with a tooltip that carries
  no score.
- **#597 (CF-582)** gates media URLs on CF-571 (#581). #581 is closed
  without deciding the landing page; the gate is the maintainer's record on
  #597 itself (see The landing page).

1. **Tokens** (CF-577, #592): the colour roles, type roles, display face, radius,
   elevation and motion tokens; light by default; the one hard-coded colour
   that still bypasses the tokens, `text-[#0c0c0e]` on the brand fill in
   `web/src/components/OnboardingPanel.tsx` (the `UploadZone` one went in
   CF-385, #625).
2. **Components** (CF-578, #593): `Surface`, `Input`, `Chip`, `IconButton`,
   `Dialog`/`ConfirmDialog`/`Toast`, replacing all native dialogs.
3. **Clips lead with the play score** (CF-579, #594): `MediaTile`, neutral action
   chips, sort by score, Top plays, and confidence demoted.
4. **The rally strip** (CF-580, #595) on the game page, with the hero layout and
   *Play top plays*.
5. **Library rows** (CF-581, #596): a thumbnail and a mini rally strip per game.
6. **Landing and auth pages** (CF-582, #597): out of the app shell, rebuilt as above.
7. **Every other screen** (CF-583, #598): moved onto the type roles and tokens, plus
   the copy pass.
