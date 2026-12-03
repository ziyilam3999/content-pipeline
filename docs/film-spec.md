# film spec: the one file of a film and its check (A69, A70)

A `film-spec/1` file holds, for one video, the beats, the narration lines, the captions, the
stills, the clips, the screens, the cars, the car park, the facts and the budget. `film:spec
check` reads that one file and refuses it while something in it would cost money for a shot that
cannot be used. The v2 story lived in a prose plan and four JSON files, so no one file could be
checked before the spend.

A70 adds the car and the bays (ask A70, on video 1: a car shown in three colours and a car park
whose bays change shape in the ending). The prompts of video 1 named the colour of a car shot by
shot in free words, so a paid still or clip could change the car or the bays and no check saw it.
From A70 on, each car of the film is declared once with its colour, and a `car-park` shot requires
a declared `car_park` layout; a prompt carries the clause of each car its shot shows, names no
other colour in a colour phrase (see Known limits), and when `car_park` is declared carries the
layout clause on a `car-park` shot and holds no clash word of the declared layout. The check reads
the words of a prompt, not a picture.

`still:edit` and `video:tryout` send the prompt of their OWN plan file, so a check of the spec
alone does not reach the paid prompt. Two optional flags tie the spec to those plan files.

## The run line

    npm run film:spec -- check --spec <file> [--still-plan <file>] [--tryout-plan <file>]

- `--spec <file>` the `film-spec/1` file.
- `--still-plan <file>` the plan file of `still:edit` (the file given to its `--plan`).
- `--tryout-plan <file>` the plan file of `video:tryout` (the file given to its `--plan`).

Exit 0: the last line of stdout is `PASS film-spec`. Exit 2: one stderr line per fault, each
starting with its code word and naming the id or the field; a spec with three faults prints three
lines. A spec that is not readable JSON, or whose `schema` is not `film-spec/1`, prints that one
line alone. There is no `PASS film-spec` line on exit 2. Exit 1 is an error of the tool itself.

On exit 0, and on exit 2 for a fault of the tie (`plan-drift`, `plan-missing`, `price-low`),
stdout holds this one line: `plan-tie still=<checked|not-checked> tryout=<checked|not-checked>`.
A spec with a fault of its own prints no `plan-tie` line: the tie did not run.

The check reads the spec and the plan files it is given. It writes no file, makes no call, reads
no key and does not open the spend file that `budget.ledger` names.

## The shape

The top-level keys are `schema`, `film`, `budget`, `beats`, `lines`, `captions`, `stills`,
`clips`, `screens`, `cars`, `car_park`, `facts`. Another top-level key refuses (`spec-invalid`).

- `schema` — `film-spec/1`.
- `film` — `slug` (lower-case letters, digits and dash), `width`, `height`, `fps`, `max_seconds`:
  numbers above 0. The `seconds` of the beats may sum to `max_seconds`, not above it.
- `budget` — see Budget.
- `beats[]` — one item per beat:
  - `n` — the number of the beat, used once.
  - `kind` — `card`, `clip`, `screen` or `clip-inset`.
  - `seconds` — a number above 0.
  - `source` — the clips[] id of a `clip` or `clip-inset` beat, the screens[] id of a `screen`
    beat. A `card` beat has no `source`.
  - `inset_screen` — a screens[] id, on a `clip-inset` beat only.
  - `line` — a lines[] id, if the beat has narration.
  - `caption` — a captions[] id, if the beat has a caption.
  - `watermark` — read by a later ticket; this check does not read it.
- `lines[]` — `id`, `words`, `language`, `voice`. A line carries no price in `film-spec/1`.
- `captions[]` — `id`, `text`.
- `stills[]` — the stills whose prompt goes to an image model: `id`, `scene` (`car` or
  `no-car`), `prompt`, `price_usd`, `place`, `cars`, and for `scene` `car`: `driver_side`
  (`right`), `pillar_side` (`left` or `right`), `door_room` (`yes`). The three look fields are
  asked for a still whose `scene` is missing or outside the two as well: it may be a car still.
  A still made by hand has no entry here, so a clip that starts from one refuses with `ref-missing`
  (a named gap).
- `clips[]` — `id`, `start_still` (a stills[] id), `prompt`, `seconds`, `model`, `price_usd`,
  `place`, `cars`.
- `screens[]` — this check reads the `id` of each item and, when it holds `car_text`, that list
  (see App screen text); a later ticket adds the rest.
- `cars[]` — one item per car the film shows (A70):
  - `id` — lower-case letters, digits and dash; the id the `cars` of a shot names.
  - `role` — `giver`, `seeker` or `other`, matched exactly (`Giver` refuses). At most one car of
    role `giver` and one of role `seeker`.
  - `colour` — one or two words of lower-case letters with one space between, the last word one of
    the colour words below: `red`, `dark grey`.
  - `body` — one word of lower-case letters that is not a colour word: `hatchback`.
- `car_park` — `{ "layout": "<one of the layouts below>" }` and no other key. The key is required
  when any still or clip has `place` `car-park`; whenever the key is present its `layout` is
  checked, car-park shot or none.
- `facts[]` — this check does not read it; a later ticket adds the facts timeline rule.

`place` of a still or a clip (A70) — `car-park` or `other`. `cars` of a still or a clip — the
cars[] ids of the cars the picture shows, each id once; `[]` when the picture shows none. A still
of `scene` `car` names at least one car; a still of `scene` `no-car` names none.

`film:cut` does not build the `clip-inset` kind yet; the spec may hold it and this check passes it.

## Budget

- `budget.ledger` — the name of the spend file: a file name or a relative path with no `..` part
  and no tilde at the start. It is read against the folder of the spec by a later ticket, so a
  home path cannot sit in a spec.
- `budget.cap_usd` — a number above 0, at most `PAID_SPEND_CAP_USD` of `adapters/videogen.ts`.
- `budget.reserve_usd` — a number from 0.
- `price_usd` of a still or a clip — a number from 0.

The still prices, the clip prices and `reserve_usd` are summed as whole micro-USD (through
`usdToMicro`); a sum above `cap_usd` refuses, a sum equal to it passes.

## The checks and their code words

| Code word | The fault |
| --- | --- |
| `spec-invalid` | another schema; an unknown top-level key; a list that is not a list; an item with no id or an id used twice; a beat kind outside the four; `film.max_seconds` or a beat `seconds` missing or not above 0; a `pillar_side` outside left and right; `reserve_usd` or a `price_usd` missing, not finite or below 0 |
| `too-long` | the beat seconds sum above `film.max_seconds` |
| `scene-missing` | a still with no `scene`, or a `scene` outside `car` and `no-car` |
| `look-field-missing` | a `car` still, or a still with no `scene` or an unknown one, with no `driver_side`, `pillar_side` or `door_room` |
| `driver-side` | `driver_side` other than `right` |
| `door-room` | `door_room` other than `yes` |
| `look-clause-missing` | the prompt of a car still lacks the clause of one of its three fields |
| `tail-clause-missing` | a still prompt that does not end with the tail clause |
| `clip-prompt` | a clip prompt without the clip words |
| `line-digit` | a narration line with a digit or a number word |
| `caption-note` | a caption text with one of the six bracket characters |
| `ui-over-footage` | `inset_screen` on a beat whose kind is not `clip-inset` |
| `budget-missing` | no `budget.ledger`, or a `budget.cap_usd` missing or not above 0 |
| `ledger-path` | a ledger that is absolute, holds a `..` part or starts with a tilde |
| `cap-above-engine` | `budget.cap_usd` above `PAID_SPEND_CAP_USD` |
| `over-budget` | the prices plus `reserve_usd` above `budget.cap_usd` |
| `ref-missing` | an id a beat, a clip, a still or a screen names that the spec does not hold (a `cars` id, a `car_text` car); a beat whose kind and source kind disagree |
| `car-invalid` | `cars` absent or not a list; a car whose `id` is missing or not lower-case letters, digits and dash; a `role` outside `giver`, `seeker`, `other`; a `colour` that is not one or two words of lower-case letters whose last word is a colour word; a `body` missing, not one word of lower-case letters, or a colour word |
| `car-twice` | the same cars[] id twice; a second car of role `giver` or of role `seeker` |
| `car-list-missing` | a still or clip with no `cars` or a `cars` that is not a list; a `car` still with `cars: []`; a `no-car` still with a car in `cars`; the same car id twice in one shot (one line) |
| `car-colour-clause-missing` | the prompt of a still or clip lacks the clause of a car its `cars` names |
| `car-colour-clash` | the prompt of a still or clip holds a colour phrase whose colour is not that of a car its `cars` names |
| `screen-colour` | a `car_text` of a screen whose `text` is missing, not a string, or not one or two words ending in the colour word of its car |
| `layout-missing` | a still or clip of `place` `car-park` and no `car_park`; a `car_park` whose `layout` is absent or outside the layouts |
| `place-missing` | a still or clip with no `place`, or a `place` outside `car-park` and `other` |
| `layout-clause-missing` | the prompt of a still or clip of `place` `car-park` lacks the clause of the declared layout |
| `layout-clash` | with `car_park` declared, the prompt of a still or clip (any `place`) holds a word of `LAYOUT_CLASH_WORDS` of the declared layout |
| `plan-drift`, `plan-missing`, `price-low`, `plan-invalid` | see the tie below |

A caption text holds none of `(`, `)`, `[`, `]` and the full-width round brackets U+FF08 and
U+FF09: a bracket is the mark of a note to the viewer, not of caption words. A narration line
holds no digit and no number word of `NUMBER_WORDS` in `video/getspaceStoryboard.ts`: numbers go
on screen.

A `clip` beat takes a clips[] id as its `source`, a `screen` beat a screens[] id, and a `card`
beat none; the other way round refuses with `ref-missing`.

## Fixed texts

The constants are in `video/filmSpec.ts`; the spec, the plan files and this page hold the same
words.

- The tail clause, the end of each still prompt (letter case, trailing white space and one
  closing full stop are ignored): `no licence plate is visible on any car; no brand logos, badges or readable text anywhere`
- The clip words, in each clip prompt: `one continuous shot`
- The clauses of a `car` still's prompt, one per look field (letter case is ignored):
  - `driver_side` `right`: `the driver sits on the right side of the car`
  - `pillar_side` `left`: `the pillar is on the left side of the car`
  - `pillar_side` `right`: `the pillar is on the right side of the car`
  - `door_room` `yes`: `the car door has room to open`
- The clause of each car a still or clip shows, one per id in its `cars` (letter case is ignored,
  and U+2019 in the prompt reads as `'`): by role, with `<a>` reading `an` before a colour that
  starts with a, e, i, o or u (`the seeker's car is an orange hatchback`):
  - `giver`: `the giver's car is <a> <colour> <body>`
  - `seeker`: `the seeker's car is <a> <colour> <body>`
  - `other`: `<a> <colour> <body>`
- The clause of the bay layout, in the prompt of each still or clip of `place` `car-park` (letter
  case is ignored):
  - `straight-rows`: `the parking bays are in straight rows side by side`

## The car and the bays (A70)

Word form: a prompt is read in lower case, its U+2019 as `'`, and split into words at each
character that is not a letter, so `u-shape` reads as `u shape` and `car-park` as `car park`. The
matches below are on whole words.

Colour words (`COLOUR_WORDS`; `gray` counts as `grey`): white, black, grey, gray, silver, red,
blue, green, yellow, orange, brown, beige, gold, purple, pink, navy, maroon, burgundy, teal,
cream, bronze, charcoal, tan, turquoise.

Car words (`CAR_WORDS`, each one also with an `s` added, and the `body` of each cars[] item): car,
hatchback, sedan, saloon, suv, mpv, van, estate, coupe, vehicle, truck, pickup, taxi, minivan,
wagon.

A colour phrase is two words next to each other: a colour word, then a car word that is not
followed by `park`, `parks` or `parking`. `grey floor`, `white arrow`, `grey car park` and
`whitewashed car` are not colour phrases; `red car-park` is not one; `red car parked` is one.

- Colour clause: for each cars[] id in the `cars` of a still or clip, its prompt holds that car's
  clause. A prompt without it refuses with `car-colour-clause-missing <id> <car id>`.
- No second colour: a colour phrase in the prompt whose colour word (`gray` as `grey`) is not the
  last colour word of the `colour` of a car in that shot's `cars` refuses with
  `car-colour-clash <id> <phrase>`; the phrase is printed as the check reads it, JSON-quoted: a
  seeker-only still that also says `a white hatchback` gives
  `car-colour-clash still-3 "white hatchback"`. A shot with `cars: []` may hold no colour phrase.
- Bay layout: the `layout` of `car_park` is one of the layouts (`straight-rows` in this ticket).
  A still or clip of `place` `car-park` whose prompt lacks the layout clause refuses with
  `layout-clause-missing <id>`.
- No other layout: when `car_park` is declared, a still or clip prompt of any `place` that holds
  an entry of `LAYOUT_CLASH_WORDS` of the declared layout refuses with
  `layout-clash <id> <entry>`, the entry in lower case, JSON-quoted: `layout-clash clip-end "end bay"`.
  The entries of `straight-rows` are the phrases `u shape`, `u shaped`, `u shapes`, `herringbone`,
  `end bay`, `end bays`; and `corner`, `angled`, `diagonal`, `slanted` only when the next word is
  one of `bay`, `bays`, `space`, `spaces`, `parking`, `row`, `rows`, that is:
  `corner bay`, `corner bays`, `corner space`, `corner spaces`, `corner parking`, `corner row`,
  `corner rows`, `angled bay`, `angled bays`, `angled space`, `angled spaces`, `angled parking`,
  `angled row`, `angled rows`, `diagonal bay`, `diagonal bays`, `diagonal space`, `diagonal spaces`,
  `diagonal parking`, `diagonal row`, `diagonal rows`, `slanted bay`, `slanted bays`, `slanted space`,
  `slanted spaces`, `slanted parking`, `slanted row`, `slanted rows`.
  So `angled rows` and `corner bay` refuse; `a low angled view` and `the corner of the frame` pass.

### App screen text

A screens[] item may hold `car_text`: a list of `{ "car": "<cars[] id>", "text": "<the colour as
the app screen shows it>" }`. It is optional in this ticket; a later ticket (a69-film-screens) may
make it required.

- `car` names a cars[] id, else `ref-missing <car id>`.
- `text` is a non-empty string of at most two words whose last word (trimmed, letter case
  ignored, `gray` as `grey`) is the last colour word of that car's `colour`. `Red`, `RED` and
  `Dark Grey` (for a car of colour `dark grey`) pass; `Grey` for a red car, or a `text` that is
  missing, not a string, empty or over two words, refuses with `screen-colour <screen id> <car id>`.
- A `car_text` that is not a list, or holds an item whose `car` is missing or not a non-empty
  string, refuses with `spec-invalid` naming the screen.

### Known limits

These are not caught by the clash rule; the clause per car is the guard for each.

- A word between the colour and the car word: `a white parked hatchback`, `a red compact car`.
- A colour after the car word: `the car is white`.
- A modifier that differs: `dark grey` in a prompt for a car of colour `light grey`; the clash rule
  compares the last colour word only.
- A car word with no colour word for a car not in `cars`: `another car parked beside it`; the
  model paints any colour.
- A car-park shot labelled `place` `other` gets no layout clause test; the clash words still run
  on each prompt when `car_park` is declared.

## The tie to the paid plan files

With `--still-plan`, for each stills[] id the plan (read by `loadPlan` of
`adapters/stillEdit.ts`) holds an item of the same id:

- no such item: `plan-missing <id>`;
- another prompt (the sha256 of the prompt text differs): `plan-drift <id>`;
- a spec `price_usd` below the `price_usd_per_call` of the plan: `price-low <id>`.

With `--tryout-plan`, for each clips[] id the plan (read by `loadPlan` of `adapters/runway.ts`)
holds a clip of the same id:

- no such clip: `plan-missing <id>`;
- another prompt, another `seconds` or another `model`: `plan-drift <id>`;
- a spec `price_usd` below the estimate the plan computes for that clip: `price-low <id>`.

Each of these exits 2. A plan file that is given and does not load exits 2 with `plan-invalid`:
a missing plan file is not skipped. The tie runs on a spec that passes its own checks, so its
lines name plan faults only.

Writing the plan files from the spec is a later ticket: until then the three files are kept in
step by hand, and this tie is what shows that they are.

## Not in this check

Writing the plan files from the spec; reading the storyboard markdown; the facts timeline rule;
the checks of the screens[] items beyond `id` and `car_text`; building `clip-inset` in `film:cut`;
reading or writing the spend file.

Not in A70: fixing video 1 (re-made stills or clips, a new ending shot); a pixel check of colour or
bays in a made still or clip; reading app screen text from the screen harness
(a69-film-screens); a clip refused for dropping a car its start still shows.

## An example (made-up values)

`fixtures/film-spec/good.json` is a complete spec: a white giver car and a red seeker car, a car
park of straight rows, two stills and two clips in that car park, a screen whose `car_text` says
`Red` for the seeker's car, five beats that sum to `max_seconds`, a made-up ledger name and prices
under a made-up cap. `still-plan.json` and `tryout-plan.json` in the same folder are plan files
that match it, so this line passes:

    npm run film:spec -- check --spec fixtures/film-spec/good.json --still-plan fixtures/film-spec/still-plan.json --tryout-plan fixtures/film-spec/tryout-plan.json

`three-faults.json` holds three faults of three kinds and prints three lines. The prompts, the
ids, the models and the prices of the four files are made up.
