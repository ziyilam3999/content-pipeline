# GetSpace clip look (row A70)

A clip look record says that a named person looked at frames taken across one whole AI clip,
under the four lines below, at a time. It is a claim by that person: it does not prove a look.

The still look (`still:look`, `docs/getspace-still-look.md`) reads the start still alone. This
look reads the made clip: in video 1 the start still passed its door line and the door then
swung into the next car mid clip. The command that asks for the record is `clip:edit` (`apply`
and `check`), each with `--clip-look <dir>`; `film:cut` (ticket a69-film-cut) calls the same
verdict for each clip beat. A record of another checklist version refuses with
`clip-look-stale`; an AI clip with no passing record for its sha256 (missing `--clip-look`,
missing file, or a record that fails on content) refuses with `clip-not-looked`.

## The four lines

| id | car-only | line |
| --- | --- | --- |
| C1 | yes | No car door or other moving part touches another car, a pillar or a wall in any frame. |
| C2 | yes | Each car keeps the colour and body the film spec gives it in every frame. |
| C4 | no | No logo, badge, readable text or readable licence plate shows, and no real person is shown, in any frame. |
| C5 | yes | Every car body stays whole in every frame: nothing shows through it and no part is missing. |

Line id C3 is kept free for the place line of ticket a71-shot-refs.

- checklist version `b583f9a1dcea`: the first 12 hex of the sha256 of the four line texts
  joined by LF. `video/clipLook.ts` computes it from its own copy of the lines; this page holds
  the same four lines, and a test holds the two together.
- A record of another checklist version reads as stale. `clip:edit` refuses it with
  `clip-look-stale`: look at the clip again and ack it under the current lines.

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
npm run clip:look -- sheet --clip <mp4> --spec <film-spec> --item <clip id> --out <dir>
```

- `--clip` is the AI clip; its sha256 names the three outputs and the record.
- `--spec` is the film spec of the video and `--item` the `clips[]` id of the clip. The item's
  `cars` are read from the spec's `cars[]`, with colour and body. A spec that `film:spec check`
  refuses gives `spec-invalid`; an `--item` that is not a `clips[]` id gives `usage`.
- `--out` is the look folder. It sits outside any repo, as the look folder of `still:look` does:
  a folder that holds a `.git` entry, or a package.json named content-pipeline, or that has
  such an entry in a parent, refuses with `out-inside-repo`.
- Without a system ffmpeg the run refuses with `ffmpeg-missing`. The filters the sheet runs are
  `select`, `scale` and `tile`.
- `sheet-exists`: `--out` already holds `<clip sha256>.frames/`, `<clip sha256>.sheet.png` or
  `<clip sha256>.clipsheet.json`. A half-old frames folder is a stale sheet; move the old one
  away to make a new one.

`sheet` writes three files in `--out`:

- `<clip sha256>.frames/` — the N frames as PNG, in time order.
- `<clip sha256>.sheet.png` — the frames tiled in time order, left to right and top to bottom.
- `<clip sha256>.clipsheet.json` — schema `clip-sheet/1`:

```
{
  "schema": "clip-sheet/1",
  "clip_sha256": "<sha256 of the clip file>",
  "duration_s": 4.0,
  "fps": 24,
  "frame_times": [0, 0.494792, "...", 3.958333],
  "frame_sha256": ["<sha256 of frame 0>", "..."],
  "item": "<the clips[] id>",
  "cars": [{ "id": "<cars[] id>", "colour": "<colour>", "body": "<body>" }],
  "grid": { "cols": 3, "rows": 3 },
  "tile": { "width": 320, "height": 534 }
}
```

Tile i of the sheet picture is the frame of `frame_times[i]`. The times are the frames the tool
chose; the look reads all of them.

## The answers

Each line takes one of three answers.

- `yes`: the clip passes the line.
- `na`: the line is car-only and the item shows no car (`cars: []`). On C4, and on C1, C2 or
  C5 for an item with a car, `na` refuses.
- `waived`: the person accepts a fault on the line in writing. The ack needs
  `--waive <line id> --reason <text>` for that line; the pair may repeat.

A `no`, a blank, a missing line, an unknown line id (C3 today), `na` where it does not apply, a
`waived` with no waive and reason for it, a `--waive` with no or a blank `--reason`, or a
`--waive` on a line that is not answered `waived` refuses the ack with `look-not-passed` and
names the line. A `no` cannot pass: a fault the person accepts goes into the record as a
waiver, with a name and a reason.

## The ack

```
npm run clip:look -- ack --clip <mp4> --spec <film-spec> --item <clip id> --answers <file> --by <name> --out <dir> [--waive <line id> --reason <text>]...
```

- `--answers` is JSON of line id to answer, for example
  `{"C1": "yes", "C2": "yes", "C4": "yes", "C5": "yes"}`. A file that is not JSON, is not an
  object, or holds a value that is not a string refuses with `usage`.
- `--by` names the person who looked. A missing or blank name refuses with `usage`.
- `--out` is the folder the sheet was written to. The ack needs
  `<clip sha256>.clipsheet.json` there, made for `--item` with the cars the spec gives that item
  now; without it, or for another item or other cars, the ack refuses with `sheet-missing`.

The record is one file `<clip sha256>.cliplook.json` in the look folder:

```
{
  "schema": "clip-look/1",
  "clip_sha256": "<sha256 of the clip file>",
  "duration_s": 4.0,
  "fps": 24,
  "frame_times": [0, 0.494792, "...", 3.958333],
  "frame_sha256": ["<sha256 of frame 0>", "..."],
  "item": "<the clips[] id>",
  "cars": [{ "id": "<cars[] id>", "colour": "<colour>", "body": "<body>" }],
  "checklist_version": "<the checklist version above>",
  "answers": {"C1": "yes", "C2": "yes", "C4": "waived", "C5": "yes"},
  "waived": [{"line": "C4", "by": "<name>", "reason": "<text>"}],
  "by": "<name>",
  "time": "<UTC ISO time>"
}
```

The fields from `clip_sha256` to `cars` are the ones of the sheet. To ack the same clip again
is to replace its record.

## What clip:edit asks

- `apply` and `check` take `--clip-look <dir>`, the look folder. Each `ai-clip` source of the
  spec needs a passing record of its sha256, in spec order, also a source that `--only` leaves
  unused. Two sources with one sha256 are held to the one record.
- A record passes when it is read on content, not on its file name: its schema and its clip
  sha256 are right; its checklist version is the current one; its frame times are the ones the
  rule above gives for the record's own `duration_s` and `fps`; it holds one frame sha256 per
  frame time; `by` and `time` are non-blank; its answers follow the rules above against the
  record's own `cars`; and each waived entry holds a by name and a reason.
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
- `clip:edit` holds no film spec, so it takes the `duration_s`, `fps` and `cars` of a record as
  they are written: a hand-written record can lie. The sheet and the ack are the record's way in.
