# GetSpace clip look (row A70)

A clip look record says that a named person looked at frames taken across one whole AI clip,
under the seven lines below, at a time; a clip with a place reference or a person to match is
looked beside those reference stills (an item of place `other` with no people has no reference).
It is a claim by that person: it does not prove a look.

The still look (`still:look`, `docs/getspace-still-look.md`) reads the start still alone. This
look reads the made clip: in video 1 the start still passed its door line and the door then
swung into the next car mid clip. The command that asks for the record is `clip:edit` (`apply`
and `check`), each with `--clip-look <dir>`; `film:cut` (ticket a69-film-cut) calls the same
verdict for each clip beat. A record of another checklist version refuses with
`clip-look-stale`; an AI clip with no passing record for its sha256 (missing `--clip-look`,
missing file, or a record that fails on content) refuses with `clip-not-looked`.

## The seven lines

| id | na | line |
| --- | --- | --- |
| C1 | car-only | No car door or other moving part touches another car, a pillar or a wall in any frame. |
| C2 | car-only | Each car keeps the colour and body the film spec gives it in every frame. |
| C3 | place | The place matches the place reference frame shown beside it: same floor, walls, light and bay layout. |
| C4 | none | No logo, badge, readable text or readable licence plate shows, and no real person is shown, in any frame. |
| C5 | car-only | Every car body stays whole in every frame: nothing shows through it and no part is missing. |
| C6 | people | Each person matches the character reference shown beside them: same face, hair, body shape and clothes. |
| C7 | bays | Every parking bay in view is taken by a car (no empty bay), and the pillars match the place reference frame (same count and paint). |

- checklist version `1d88e0e7d306`: the first 12 hex of the sha256 of the seven line texts
  joined by LF. `video/clipLook.ts` computes it from its own copy of the lines; this page holds
  the same seven lines, and a test holds the two together.
- A record of another checklist version reads as stale. `clip:edit` refuses it with
  `clip-look-stale`: look at the clip again and ack it under the current lines. The detail
  names the cause in one of two forms:
  - a record of the current schema (`clip-look/2`) of another checklist version names its
    version and the current one: `its clip look record holds checklist version <record version>, this code holds <current version>`;
  - a record of ticket 8a (`clip-look/1`) is named by its schema, with no version (one that
    holds the current version reads as stale the same way):
    `its clip look record is of the old schema clip-look/1, this code reads clip-look/2`.
  For a parent of an edited clip (`film:cut`) the same clause starts `the parent's clip look
  record`.
- C3, C6 and C7 hold the words of the still lines S7, S8 and S9. The reference stills they name
  are declared in the film spec (`docs/film-spec.md`): `place_refs` gives one still per place,
  `cast` one `ref_still` per made-up person.
- The "no real person" of C4 and of S6 means no likeness of a real person, living or dead; a made-up cast person is not a real person.

## The frames

The tool picks the frame times, not the person. D is the clip length (the format duration) and
f its fps (the frame rate of the first video stream), both read with the bundled ffprobe.

- L = D - 1/f, N = max(8, ceil(L / 0.5) + 1), and the times are i * L / (N - 1) for
  i = 0..N-1: the first frame, the last frame, and no gap above 0.5 s. MIN_FRAMES = 8 and
  MAX_GAP_S = 0.5, in the code and on this page.
- Each frame is the first frame at or after its time. A time less than one frame interval past
  the last frame of the clip takes that last frame (the format duration can run a little past
  the video track).
- A clip that ffprobe cannot read as video, that holds no video stream, whose fps is 0 or not a
  number, whose length is not above one frame, or that gives fewer than N frames refuses with
  `clip-unreadable`. Nothing of the run stays in `--out`.

## The sheet

```
npm run clip:look -- sheet --clip <mp4> --spec <film-spec> --item <clip id> --out <dir> [--still-look <dir>] [--place-ref <file>] [--cast-ref <person id>=<file>]...
```

- `--clip` is the AI clip; its sha256 names the outputs and the record.
- `--spec` is the film spec of the video and `--item` the `clips[]` id of the clip. The item's
  `cars` are read from the spec's `cars[]`, with colour and body, and its place, people and
  reference stills from the spec's `place_refs` and `cast`. A spec that `film:spec check`
  refuses gives `spec-invalid`; an `--item` that is not a `clips[]` id gives `usage`.
- `--out` is the look folder. It sits outside any repo, as the look folder of `still:look` does:
  a folder that holds a `.git` entry, or a package.json named content-pipeline, or that has
  such an entry in a parent, refuses with `out-inside-repo`.
- A clip of a place, or one that shows a made-up person, is set beside the film's reference
  still of that place or person. Such a clip needs three flags more:
  - `--still-look <dir>`: the look folder that holds the passing records of the reference
    stills. Without it the run refuses with `usage`, naming `--still-look`.
  - `--place-ref <file>`: the place reference still, for a clip of place `car-park`. Without it
    the run refuses with `place-ref-flag-missing`.
  - `--cast-ref <person id>=<file>`: the reference still of one person the clip shows. One per
    person the clip has to match; without it the run refuses with
    `cast-ref-flag-missing <person id>`. A person the clip does not show refuses with `usage`.
  - The tie is the one of the still look (`docs/getspace-still-look.md`): the reference still
    has one passing record of this film in `--still-look`, and the file named is of the bytes
    that record names. Else the run refuses with `place-ref-not-looked`,
    `place-ref-ambiguous`, `cast-ref-not-looked <person id>` or `cast-ref-ambiguous <person id>`.
  - A file named by `--clip`, `--place-ref` or `--cast-ref` that is a symlink refuses with
    `usage`.
- Without a system ffmpeg the run refuses with `ffmpeg-missing`. The filters the sheet runs are
  `select`, `scale` and `tile`; the reference pictures run `scale`, `split`, `hstack`, `vstack`
  and `pad`.
- `sheet-exists`: `--out` already holds `<clip sha256>.frames/`, `<clip sha256>.sheet.png`,
  `<clip sha256>.place.png`, `<clip sha256>.cast.png` or `<clip sha256>.clipsheet.json`. A
  half-old frames folder is a stale sheet; move the old one away to make a new one.

`sheet` writes its files in `--out`:

- `<clip sha256>.frames/` — the N frames as PNG, in time order.
- `<clip sha256>.sheet.png` — the frames tiled in time order, left to right and top to bottom.
- `<clip sha256>.place.png` — for a clip with a place reference: the reference still, then
  its first frame, a middle one and its last frame, side by side.
- `<clip sha256>.cast.png` — for each person to match, one row: the character reference, then
  the first frame, a middle one and the last frame.
- `<clip sha256>.clipsheet.json` — schema `clip-sheet/2`:

```
{
  "schema": "clip-sheet/2",
  "clip_sha256": "<sha256 of the clip file>",
  "duration_s": 4.0,
  "fps": 24,
  "frame_times": [0, 0.494792, "...", 3.958333],
  "frame_sha256": ["<sha256 of frame 0>", "..."],
  "item": "<the clips[] id>",
  "cars": [{ "id": "<cars[] id>", "colour": "<colour>", "body": "<body>" }],
  "film": "<film slug>",
  "place": "car-park",
  "place_ref_sha256": "<sha256 of the place reference still>",
  "people": ["<cast id>"],
  "cast_ref_sha256": {"<cast id>": "<sha256 of that person's reference still>"},
  "grid": { "cols": 3, "rows": 3 },
  "tile": { "width": 320, "height": 534 }
}
```

Tile i of the sheet picture is the frame of `frame_times[i]`. The times are the frames the tool
chose; the look reads all of them. The stdout holds, per person to match, one line
`cast row <n>: <person id> <name>`, then the `clip-look: wrote` line.

## The answers

Each line takes one of three answers.

- `yes`: the clip passes the line.
- `na`: the line does not ask of this clip. The table's na column says what lets na through:
  - `car-only`: the item shows no car (`cars: []`). On C1, C2 or C5 for an item with a car,
    `na` refuses.
  - `none`: `na` refuses on C4, whatever the clip shows.
  - `place` (C3): the clip's place is `other`. On a car-park clip, beside a place reference,
    `na` refuses.
  - `people` (C6): the clip shows no person. With a person beside a character reference, `na`
    refuses.
  - `bays` (C7): the clip's place is `other`. On a car-park clip `na` refuses.
- `waived`: the person accepts a fault on the line in writing. The ack needs
  `--waive <line id> --reason <text>` for that line; the pair may repeat.

A `no`, a blank, a missing line, an unknown line id, `na` where it does not apply, a
`waived` with no waive and reason for it, a `--waive` with no or a blank `--reason`, or a
`--waive` on a line that is not answered `waived` refuses the ack with `look-not-passed` and
names the line. A `no` cannot pass: a fault the person accepts goes into the record as a
waiver, with a name and a reason.

## The ack

```
npm run clip:look -- ack --clip <mp4> --spec <film-spec> --item <clip id> --answers <file> --by <name> --out <dir> [--still-look <dir>] [--waive <line id> --reason <text>]...
```

- `--answers` is JSON of line id to answer, for example
  `{"C1": "yes", "C2": "yes", "C3": "yes", "C4": "waived", "C5": "yes", "C6": "yes", "C7": "yes"}`.
  A file that is not JSON, is not an object, or holds a value that is not a string refuses
  with `usage`.
- `--by` names the person who looked. A missing or blank name refuses with `usage`.
- `--out` is the folder the sheet was written to. The ack needs
  `<clip sha256>.clipsheet.json` there, made for `--item` with the film, the cars and the people
  the spec gives that item now; without it, or for another item, the ack refuses with
  `sheet-missing`.
- A clip with a place reference or a person to match needs `--still-look <dir>` at the ack too:
  each tie runs again on the records that are there now. A missing `--still-look` refuses with
  `usage`; a reference still that no longer has its one passing record there, or not the one the
  sheet names, refuses with `sheet-missing`. The ack takes no `--place-ref` or `--cast-ref`: it
  reads the references from the sheet.

The record is one file `<clip sha256>.cliplook.json` in the look folder:

```
{
  "schema": "clip-look/2",
  "clip_sha256": "<sha256 of the clip file>",
  "duration_s": 4.0,
  "fps": 24,
  "frame_times": [0, 0.494792, "...", 3.958333],
  "frame_sha256": ["<sha256 of frame 0>", "..."],
  "item": "<the clips[] id>",
  "cars": [{ "id": "<cars[] id>", "colour": "<colour>", "body": "<body>" }],
  "film": "<film slug>",
  "place": "car-park",
  "place_ref_sha256": "<sha256 of the place reference still>",
  "people": ["<cast id>"],
  "cast_ref_sha256": {"<cast id>": "<sha256 of that person's reference still>"},
  "checklist_version": "<the checklist version above>",
  "answers": {"C1": "yes", "C2": "yes", "C3": "yes", "C4": "waived", "C5": "yes", "C6": "yes", "C7": "yes"},
  "waived": [{"line": "C4", "by": "<name>", "reason": "<text>"}],
  "by": "<name>",
  "time": "<UTC ISO time>"
}
```

The fields from `clip_sha256` to `cast_ref_sha256` are the ones of the sheet. To ack the same
clip again is to replace its record.

## What clip:edit asks

- `apply` and `check` take `--clip-look <dir>`, the look folder. Each `ai-clip` source of the
  spec needs a passing record of its sha256, in spec order, also a source that `--only` leaves
  unused. Two sources with one sha256 are held to the one record.
- A record passes when it is read on content, not on its file name: its schema and its clip
  sha256 are right; its checklist version is the current one; its frame times are the ones the
  rule above gives for the record's own `duration_s` and `fps`; it holds one frame sha256 per
  frame time; it names a film and an item; its place, place reference, people and character
  references hold together (a car-park shot holds a place reference; the character references
  hold one sha256 per person); `by` and `time` are non-blank; its answers follow the rules above
  against the record's own `cars`, place and people; and each waived entry holds a by name and
  a reason.
- The codes come after the spend codes of the same sources (`spend-missing`, `spend-unreadable`,
  `not-in-spend`, `spend-not-video`, `spend-hash-mismatch`) and before the ffmpeg check. `clip-look-stale` is given for the first
  source in spec order with a stale record, else `clip-not-looked` for the first source with no
  passing record. Each is exit 2 with one line that names the source and its sha256; in `apply`
  nothing is written in `--out`, in `check` no part line is printed.
- A spec with no `ai-clip` source is not asked: `--clip-look` is not read.

## Known limits

- The look is tied to the exact bytes named in the clip:edit spec. A re-encoded clip has
  another sha256 and needs a new sheet and a new ack.
- A touch shorter than 0.5 s can fall between two frames and not show on the sheet.
- The look is by a person, from pictures: nothing here judges a face, a bay or a pillar by
  machine. The reference pictures on the sheet are what C3, C6 and C7 are answered against.
- `video:tryout` and `video:gen` take the film spec for the spend check only
  (`docs/film-budget.md`) and still do not compare a record's `place_ref_sha256` or
  `cast_ref_sha256` with the current reference: a re-made reference still means each still and
  clip of that place or person is looked again. `clip:edit` holds no film spec.
- The sheets follow the spec's lists, not faces: a person the picture shows but `people` leaves
  out gets no row on the cast sheet (the S8 or C6 answer is the guard).
- `clip:edit` holds no film spec, so it takes the `duration_s`, `fps`, `cars`, place and people
  of a record as they are written: a hand-written record can lie about place and people. The
  sheet and the ack are the record's way in.
