# film spec: the one file of a film and its check (A69, A70)

A `film-spec/1` file holds, for one video, the beats, the narration lines, the captions, the
stills, the clips, the screens, the cars, the car park, the place references, the cast, the
facts and the budget. `film:spec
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

A71 adds the references (ask A70, on video 1: an ending hall unlike the opening aisle, a second
made-up face, and a shot with an empty bay). From A71 on, each place a shot shows has one
reference still (`place_refs`) and each made-up person of the film has one (`cast`); a still or a
clip names the people it shows (`people`). The still look and the clip look set a shot beside those
references (`docs/getspace-still-look.md`, `docs/getspace-clip-look.md`). The check reads the lists,
not a picture.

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
`clips`, `screens`, `cars`, `car_park`, `place_refs`, `cast`, `facts`. Another top-level key refuses (`spec-invalid`).

- `schema` — `film-spec/1`.
- `film` — `slug` (lower-case letters, digits and dash), `width`, `height`, `fps`, `max_seconds`:
  numbers above 0. The `seconds` of the beats may sum to `max_seconds`, not above it.
- `budget` — see Budget.
- `beats[]` — one item per beat:
  - `n` — the number of the beat, used once.
  - `kind` — `card`, `clip`, `screen`, `clip-inset` or `two-shot`.
  - `seconds` — a number above 0.
  - `source` — the clips[] id of a `clip`, `clip-inset` or `two-shot` beat, the screens[] id
    of a `screen` beat; on a `two-shot` beat it is the top shot. A `card` beat has no `source`.
  - `source_bottom` — the clips[] id of the bottom shot, on a `two-shot` beat only. It differs
    from `source` (`two-shot-bad`).
  - `inset_screen` — a screens[] id, on a `clip-inset` beat only.
  - `line` — a lines[] id, if the beat has narration.
  - `caption` — a captions[] id, if the beat has a caption.
  - `watermark` — `film:screens build` reads it on `screen` beats (`docs/film-screens.md`); `film:spec check` does not.
- `lines[]` — `id`, `words`, `language`, `voice`. A line carries no price in `film-spec/1`.
- `captions[]` — `id`, `text`.
- `stills[]` — the stills whose prompt goes to an image model: `id`, `scene` (`car` or
  `no-car`), `prompt`, `price_usd`, `place`, `cars`, `people`, and for `scene` `car`: `driver_side`
  (`right`), `pillar_side` (`left` or `right`), `door_room` (`yes`). The three look fields are
  asked for a still whose `scene` is missing or outside the two as well: it may be a car still.
  A still made by hand has no entry here, so a clip that starts from one refuses with `ref-missing`
  (a named gap).
- `clips[]` — `id`, `start_still` (a stills[] id), `prompt`, `seconds`, `model`, `price_usd`,
  `place`, `cars`, `people`.
- `screens[]` — this check reads the `id` of each item and, when it holds `car_text`, that list
  (see App screen text). The other fields of an item (`steps`, `flicker_strip_y`) are read by
  `film:screens build` and `check`: `docs/film-screens.md`.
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
- `place_refs` (A71) — one entry per place a shot shows, `{ "<place>": { "still": "<stills[] id>" } }`;
  see Place and character references.
- `cast` (A71) — one item per made-up person the film shows; see Place and character references.
- `facts[]` — this check does not read it; a later ticket adds the facts timeline rule.

`place` of a still or a clip (A70) — `car-park` or `other`. `cars` of a still or a clip — the
cars[] ids of the cars the picture shows, each id once; `[]` when the picture shows none. A still
of `scene` `car` names at least one car; a still of `scene` `no-car` names none. `people` of a still
or a clip (A71) — the cast ids of the people the picture shows, each id once; `[]` when the picture
shows none.

`film:cut` does not build the `clip-inset` kind yet; the spec may hold it and this check passes it.

A `two-shot` beat (video 3) shows two shots at once, the top one and the bottom one: it names
two clips[] ids, `source` and `source_bottom`, and holds `seconds`, `line`, `caption` and
`watermark` as a `clip` beat does. This check asks that both ids are clips[] ids and that they
differ; the layout is in `docs/film-cut.md`.

## Budget

- `budget.ledger` — the name of the spend file: a file name or a relative path with no `..` part
  and no tilde at the start. It is read against the folder of the spec by the spec check of the
  paid tools and of `film:budget room` (`docs/film-budget.md`), so a home path cannot sit in a
  spec.
- `budget.cap_usd` — a number above 0, at most `PAID_SPEND_CAP_USD` of `adapters/videogen.ts`.
- `budget.reserve_usd` — a number from 0.
- `price_usd` of a still or a clip — a number from 0.

The still prices, the clip prices and `reserve_usd` are summed as whole micro-USD (through
`usdToMicro`); a sum above `cap_usd` refuses, a sum equal to it passes.

## The checks and their code words

| Code word | The fault |
| --- | --- |
| `spec-invalid` | another schema; an unknown top-level key; a list that is not a list; an item with no id or an id used twice; a beat kind outside the five; `film.max_seconds` or a beat `seconds` missing or not above 0; a `pillar_side` outside left and right; `reserve_usd` or a `price_usd` missing, not finite or below 0; a `place_refs` key that is `other` or outside the places, or a value that is not an object with the one key `still` (naming the key) |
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
| `ref-missing` | an id a beat, a clip, a still, a screen or a `place_refs` entry names that the spec does not hold (a `cars` id, a `car_text` car, the `still` of a place reference); a beat whose kind and source kind disagree; the `source` or the `source_bottom` of a `two-shot` beat that is absent, not a string or not a clips[] id (`ref-missing beat 2 source_bottom is missing`, `ref-missing beat 2 source_bottom home is not a clips[] id`) |
| `two-shot-bad` | the `source_bottom` of a `two-shot` beat equal to its `source` (`two-shot-bad <n> same`); a `source_bottom` on a beat of another kind (`two-shot-bad <n> kind`) |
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
| `place-ref-missing` | a still or clip of a place other than `other`, and `place_refs` holds no entry for that place (`place-ref-missing car-park`) |
| `place-ref-place` | the still an entry of `place_refs` names is of another place (`place-ref-place car-park still-3`) |
| `place-ref-people` | the still an entry of `place_refs` names shows a person (`place-ref-people car-park car-a`) |
| `cast-invalid` | `cast` present and not a list; a cast item that is not an object; a person whose `id` is missing or not lower-case letters, digits and dash; a `role` outside `giver`, `seeker`, `other`; a `name` that is not one or two words of letters with one space between; a `ref_still` that is not a string; a fifth key in a cast item |
| `cast-twice` | the same cast id twice; a second person of role `giver` or of role `seeker` |
| `cast-ref-missing` | a person whose `ref_still` is absent or is not a stills[] id |
| `cast-ref-people` | the reference still of a person does not show that person alone (`people` other than `[<that id>]`); the second of two people naming one reference still |
| `people-missing` | a still or clip with no `people`, a `people` that is not a list, an entry that is not a string, or an id twice in it (one line for the shot) |
| `cast-missing` | a shot that names a person `cast` does not hold, or names people while the spec holds no `cast` (`cast-missing still-3 p9`) |
| `plan-drift`, `plan-missing`, `price-low`, `plan-invalid` | see the tie below |

A caption text holds none of `(`, `)`, `[`, `]` and the full-width round brackets U+FF08 and
U+FF09: a bracket is the mark of a note to the viewer, not of caption words. A narration line
holds no digit and no number word of `NUMBER_WORDS` in `video/getspaceStoryboard.ts`: numbers go
on screen.

A `clip` beat takes a clips[] id as its `source`, a `screen` beat a screens[] id, and a `card`
beat none; the other way round refuses with `ref-missing`. A `two-shot` beat takes a clips[] id
as its `source` and another as its `source_bottom`; a screens[] id in either refuses with
`ref-missing`, and a `source_bottom` on a beat of another kind with `two-shot-bad <n> kind`.

## Place and character references (A71)

One reference still per place and one per made-up person. The still look and the clip look set
each still and clip beside the reference of its place and of each person it shows, so a shot is
matched to the film's first picture of that place or person, not to its own prompt alone.

`place_refs` is an object with one entry per place a still or a clip shows:

- The key is a `place` other than `other` (`car-park` today). A key `other`, or a key outside the
  places, refuses with `spec-invalid` naming the key.
- The value is `{ "still": "<stills[] id>" }` and holds no other key. A value of another shape
  refuses with `spec-invalid` naming the key; a `place_refs` that is not an object refuses with
  `spec-invalid place_refs is not an object`.
- The entry is required for each place a still or clip uses: a car-park shot with no entry gives
  `place-ref-missing car-park`, also with `place_refs: {}`. A spec whose shots are all of place
  `other` needs no `place_refs`, and a key for a place no shot uses passes.
- For a place a shot shows, the still of its entry is read: a stills[] id (`ref-missing <id>`
  else), of that place (`place-ref-place`), that shows no person, `people: []` (`place-ref-people`).
- A clip names a start still, but its place can differ from that still's place. A film whose only
  shots of a place are clips has no still of that place to name and refuses `place-ref-missing`:
  make a still of the place.
- The reference frame is that still as its passing still look record pins it (by sha256), so the
  spec is written before the still is made.

`cast` is a list with one item per made-up person the film shows, with exactly four keys:

- `id` — lower-case letters, digits and dash; the id the `people` of a shot names.
- `role` — `giver`, `seeker` or `other`, matched exactly (`Seeker` refuses). At most one person of
  role `giver` and one of role `seeker`.
- `name` — one or two words of letters, one space between (`Example Giver`); the sheets print it.
- `ref_still` — the stills[] id of the person's reference still.

A fault of shape gives `cast-invalid` naming the person's id, or `cast[i]` when the id itself is at
fault. The reference still is a stills[] id (`cast-ref-missing`), shows that person alone, `people`
equal to `[<that id>]` (`cast-ref-people`), and is named by one person: two people naming one
reference still give `cast-ref-people` for the second. A character reference still shows its own
person only, so two references do not wait on each other.

`people` is required on each still and clip, as the `cars` list is: the cast ids of the people the
picture shows, each id once; `[]` when it shows none. A still or clip with no `people`, a value
that is not a list, an entry that is not a string, or an id twice gives `people-missing <item id>`
(one line for the shot). A person the shot names whom `cast` does not hold gives
`cast-missing <item id> <person id>`; so does a shot with people while the spec holds no `cast`.
`cast` is required when a shot's `people` is not empty; a spec whose shots all have `people: []`
passes without it.

Not checked: that a reference still is the film's first picture of the place or the person (the doc
advises it), and what the picture shows. A person the picture shows but `people` leaves out gets no
reference row: the S8 or C6 answer of the look is the guard.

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
the app screen shows it>" }`. It is optional: nothing reads the words a screen shows (the screen
harness stays outside the repo), so no rule of the spec asks for it.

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
the checks of the screens[] items beyond `id` and `car_text` (they are in `film:screens`,
`docs/film-screens.md`); building `clip-inset` in `film:cut`;
reading or writing the spend file.
The cut of the beats to one picture, with the rules `film:cut` adds to them, is in `docs/film-cut.md`.

Not in A70: fixing video 1 (re-made stills or clips, a new ending shot); a pixel check of colour or
bays in a made still or clip; reading app screen text from the screen harness, an open gap with
no ticket; a clip refused for dropping a car its start still shows.

Not in A71: judging faces, bays or pillars by machine; checking that a reference still is the film's
first picture of a place or a person.

## An example (made-up values)

`fixtures/film-spec/good.json` is a complete spec: a white giver car and a red seeker car, a car
park of straight rows with `no-car-a` as its place reference, one made-up person (`example-giver`,
role giver, name `Example Giver`) whose reference still is `car-a`, two stills and two clips in that
car park, a screen whose `car_text` says
`Red` for the seeker's car, five beats that sum to `max_seconds`, a made-up ledger name and prices
under a made-up cap. `still-plan.json` and `tryout-plan.json` in the same folder are plan files
that match it, so this line passes:

    npm run film:spec -- check --spec fixtures/film-spec/good.json --still-plan fixtures/film-spec/still-plan.json --tryout-plan fixtures/film-spec/tryout-plan.json

`three-faults.json` holds three faults of three kinds and prints three lines. The prompts, the
ids, the models and the prices of the four files are made up.
