# film budget: the spec check of the paid tools, and film:budget room (A69)

The four paid tools (`still:edit`, `video:tryout`, `runway:audio` and `video:gen`) obey the film
spec (`docs/film-spec.md`) for two things: which spend file they write, and how high a ceiling
they take. A `--live` run names its spec with `--spec <file>`. One shared check
(`adapters/filmBudget.ts`) runs in each tool and in the free verb `film:budget room`.

## The spec check

1. The spec is read as JSON. A file that is missing or not JSON refuses `spec-invalid <file>`.
2. `checkFilmSpec` runs on it with no plan tie. A fault refuses
   `spec-not-passed <spec file>: <n> faults; first: <the first fault line>`, before the spend
   file is read.
3. The spec's spend file is `budget.ledger` joined to the real folder of the spec. Its folder
   goes through `checkFolder` of `adapters/videogen.ts`: a missing folder, a symlink, or a
   folder of this repo outside `out/` refuses `out-bad`.
4. `--ledger` is resolved against the current folder, the way the paid tools resolve it. When
   the two paths differ, the run refuses `wrong-ledger`, naming both.
5. When `--ceiling-usd` in whole micro-USD is above `budget.cap_usd`, the run refuses
   `over-spec-cap`, naming both numbers and the spec. A ceiling below the cap passes.

## The --spec rule of the four paid tools

- A `--live` run without `--spec` refuses `spec-missing`. A live command from before this
  ticket is refused from now on; no switch skips the check.
- A dry run without `--spec` is allowed and its output is unchanged: it sends nothing and
  writes nothing.
- A dry run with `--spec` runs the spec check and refuses as a live run would. On a pass its
  last stdout line is
  `<prefix>: film-spec file=<real path of the spec> cap usd=<cap> ledger=<resolved spend file>`,
  with the prefix of the tool's own dry-run lines (`still`, `runway`, `runway-audio`,
  `video-gen`). A live run prints no such line.
- Order: the tool's argument parse runs first, so the `PAID_SPEND_CAP_USD` bound and the
  `usage` lines stay as they were; the spec check comes next; then the tool's build step. So
  the spec check comes before the plan, input and spend file reads, before the key read, and
  before a file write or a network call.
- `--ledger` and `--ceiling-usd` stay required. The tool's own over-ceiling check, its lock and
  its estimate stay the gate on the price: the tool prices from its own plan file, and `room`
  of the verb is an estimate from the spec.

## film:budget room

    npm run film:budget -- room --spec <file> (--item <id> | --price <usd>)

A free pre-check, run before a paid step. It runs steps 1 to 3 of the spec check, reads the
total of the spend file with `readLedgerTotal`, adds the price and compares the sum with
`budget.cap_usd`. The sums are whole micro-USD. The price is the `price_usd` of the `stills[]`
or `clips[]` item that `--item` names, or `--price` for a paid step the spec does not list (a
voice swap). The verb takes no `--ledger`: the paid tools make the compare of step 4. It sends
nothing, reads no key and writes no file.

An example: a copy of `fixtures/film-spec/good.json` (cap 1, reserve 0.1) in a temp folder,
with a spend file of three made-up lines that sum 0.30 under the name the spec gives.

    $ npm run film:budget -- room --spec <temp>/film-spec.json --item clip-a
    film-budget ledger=present spent usd=0.300 price usd=0.250 cap usd=1 room-after usd=0.450 reserve usd=0.100 item=clip-a
    paid-flags --spec <temp>/film-spec.json --ledger <temp>/example-spend.jsonl --ceiling-usd 1
    PASS film-budget

Exit 0 prints these three stdout lines:

- `film-budget ledger=<present|absent> spent usd=<x> price usd=<p> cap usd=<cap> room-after usd=<r> reserve usd=<res> item=<id|price-flag>`.
  `absent` means the spend file does not exist yet and reads as 0 spent. `spent`, `price` and
  `reserve` print with three decimals, rounded up; `room-after` prints with three decimals,
  rounded down, so the room left is not overstated.
- `paid-flags --spec <absolute real path of the spec> --ledger <absolute resolved spend file> --ceiling-usd <cap>`:
  the three flags a paid call on this spec takes.
- `PASS film-budget`.

The cap print rule (`cap usd=` and `--ceiling-usd`): the cap in whole micro-USD, printed as
plain decimals with no exponent and no trailing zeros. 1 prints `1`, 0.25 prints `0.25`, 1e-7
prints `0.000001` and 1.23456789 prints `1.234568`. So the printed text has the plain-number
shape that `--ceiling-usd` takes, and its micro-USD value is not below the spec cap's.

A refusal is exit 2, with stderr lines that start with a code word. No `paid-flags` line and no
`PASS` line go out on exit 2. Exit 1 is an error of the tool itself.

## Code words

| Code word | Given by | The fault |
| --- | --- | --- |
| `spec-invalid` | the four tools, `room` | `--spec` names no file, or a file that is not JSON |
| `spec-not-passed` | the four tools, `room` | the spec has a fault of `film:spec check`; the line gives the count and the first fault line |
| `wrong-ledger` | the four tools | `--ledger` is not the spend file the spec's `budget.ledger` names; the line names both paths |
| `over-spec-cap` | the four tools | `--ceiling-usd` is above the spec's `budget.cap_usd`; the line names both numbers and the spec |
| `spec-missing` | the four tools | a `--live` run with no `--spec` |
| `over-cap` | `room` | spent plus price is above `budget.cap_usd`; the line names spent, price and cap |
| `item-missing` | `room` | `--item` names no `stills[]` or `clips[]` id |
| `item-ambiguous` | `room` | `--item` names an id that is in `stills[]` and in `clips[]` |

`room` gives three codes of its own folder and file checks: `out-bad` (the folder of the
spec's spend file), `ledger-busy` (a `.lock` file beside the spend file, as the paid tools
refuse) and `ledger-unreadable` (a spend path that is a folder, or a line `readLedgerTotal`
refuses: not JSON, an unknown service, no final newline). `usage` covers another verb, a
missing `--spec`, `--item` and `--price` together or neither, a `--price` that is not a plain
number (no sign, exponent or separator), and an unknown flag.

## Readings and named gaps

- Decision: the hard limit is the cap. `reserve_usd` is printed, not held back.
- Reading: a spend file that does not exist yet reads as 0 spent, which is a new video. Named
  gap: a typo in `budget.ledger` after money is spent reads as a fresh file too; `room` prints
  `ledger=absent` and the paid tools then write to the typo file.
- Reading: `wrong-ledger` compares the file of the paid call with the file of its spec. Named
  gaps: two specs that name one spend file are not detected, and a new spec with a new spend
  file starts a new cap.
- Reading: the paid tools do not tie their plan item to a `stills[]` or `clips[]` item of the
  spec. The prompts are tied by `film:spec check --still-plan` and `--tryout-plan`.

Not in this check:

- A spec made before the `cars` list (video 1's old spec) fails `checkFilmSpec` with
  `car-invalid`, so a paid run on it refuses `spec-not-passed`: such a step needs a spec of its
  own first.
- Raising `budget.cap_usd` in the same spec raises the wall, and the attempt lines keep no
  trace of the spec or of its cap.
- `runway:audio` refuses a spend file folder inside a git work tree (`inside-repo`), so a spec
  whose spend file sits in the repo `out/` passes `still:edit`, `video:tryout` and `video:gen`
  and not `runway:audio`. A spec and its spend file sit outside the repo.
- The ElevenLabs calls of `adapters/voice.ts` write no spend line and pass no spec check.
