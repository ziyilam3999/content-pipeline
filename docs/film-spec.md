# film spec: the one file of a film and its check (A69)

A `film-spec/1` file holds, for one video, the beats, the narration lines, the captions, the
stills, the clips, the screens, the facts and the budget. `film:spec check` reads that one file
and refuses it while something in it would cost money for a shot that cannot be used. The v2
story lived in a prose plan and four JSON files, so no one file could be checked before the spend.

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
`clips`, `screens`, `facts`. Another top-level key refuses (`spec-invalid`).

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
  `no-car`), `prompt`, `price_usd`, and for `scene` `car`: `driver_side` (`right`),
  `pillar_side` (`left` or `right`), `door_room` (`yes`). The three look fields are asked for
  a still whose `scene` is missing or outside the two as well: it may be a car still. A still
  made by hand has no entry here, so a clip that starts from one refuses with `ref-missing`
  (a named gap).
- `clips[]` — `id`, `start_still` (a stills[] id), `prompt`, `seconds`, `model`, `price_usd`.
- `screens[]` — this check reads the `id` of each item only; a later ticket adds the rest.
- `facts[]` — this check does not read it; a later ticket adds the facts timeline rule.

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
| `ref-missing` | an id a beat, a clip or a still names that the spec does not hold; a beat whose kind and source kind disagree |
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
the checks of the screens[] items; building `clip-inset` in `film:cut`; reading or writing the
spend file.

## An example (made-up values)

`fixtures/film-spec/good.json` is a complete spec: two stills, two clips, five beats that sum to
`max_seconds`, a made-up ledger name and prices under a made-up cap. `still-plan.json` and
`tryout-plan.json` in the same folder are plan files that match it, so this line passes:

    npm run film:spec -- check --spec fixtures/film-spec/good.json --still-plan fixtures/film-spec/still-plan.json --tryout-plan fixtures/film-spec/tryout-plan.json

`three-faults.json` holds three faults of three kinds and prints three lines. The prompts, the
ids, the models and the prices of the four files are made up.
