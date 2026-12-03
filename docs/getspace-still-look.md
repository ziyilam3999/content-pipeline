# GetSpace still look (row A69)

A look record says that a named person looked at one start still under the six lines below,
at a time. It is a claim by that person: it does not prove a look.

The paid commands that ask for the record are `video:tryout` (`--still`, and `--last-still`)
and `video:gen` (`--first-frame`, `--ref`), each with `--look <dir>`. On a `--live` run, a
record of another checklist version refuses with `look-stale`; an image with no passing
record for its sha256 (missing `--look`, missing file, or a record that fails on content)
refuses with `still-not-looked`.

## The six lines

| id | car-only | line |
| --- | --- | --- |
| S1 | yes | The driver sits on the right side of the car. |
| S2 | yes | The car is parked in a full row of cars, not alone. |
| S3 | yes | The car door has room to open: no pillar and no car right at it. |
| S4 | no | No logo, badge or readable text is in the picture. |
| S5 | yes | The car body is whole: nothing shows through it and no part is missing. |
| S6 | no | No licence plate can be read and no real person is shown. |

- checklist version `36b0a4f49d9b`: the first 12 hex of the sha256 of the six line texts
  joined by LF. `adapters/stillLook.ts` computes it from its own copy of the lines; this
  page holds the same six lines, and a test holds the two together.
- A record of another checklist version reads as stale. The paid commands refuse it with
  `look-stale`: look at the still again and ack it under the current lines.

## The answers

Each line takes one of three answers.

- `yes`: the still passes the line.
- `na`: the line is car-only and the scene has no car (`--scene no-car`). On a line that is
  not car-only, or with `--scene car`, `na` refuses.
- `waived`: the person accepts a fault on the line in writing. The ack needs
  `--waive <line id> --reason <text>` for that line; the pair may repeat.

A `no`, a blank, a missing line, an unknown line id, a `waived` with no waive and reason for
it, or a waive on a line that is not answered `waived` refuses the ack with `look-not-passed`
and names the line. A `no` cannot pass: a fault the person accepts goes into the record as a
waiver, with a name and a reason.

## The ack

```
npm run still:look -- ack --still <file> --scene <car|no-car> --answers <file> --by <name> --out <dir> [--waive <line id> --reason <text>]...
```

- `--answers` is JSON of line id to answer, for example
  `{"S1": "yes", "S2": "yes", "S3": "yes", "S4": "yes", "S5": "yes", "S6": "yes"}`.
- `--scene` is `car` or `no-car`. Another value, or none, refuses with `usage`.
- `--by` names the person who looked. A missing or blank name refuses with `usage`.
- `--out` is the look folder. It sits outside any repo: a folder that holds a `.git` entry,
  or a package.json named content-pipeline, or that has such an entry in a parent, refuses
  with `out-inside-repo`. The look record, the still and the answers file stay out of the
  repo.
- The still is a PNG or JPEG file. Its sha256 is of the whole file, as a paid call sends it.

The record is one file `<still sha256>.look.json` in the look folder:

```
{
  "schema": "still-look/1",
  "still_sha256": "<sha256 of the still file>",
  "checklist_version": "<the checklist version above>",
  "scene": "car",
  "answers": {"S1": "yes", "S2": "yes", "S3": "yes", "S4": "waived", "S5": "yes", "S6": "yes"},
  "waived": [{"line": "S4", "by": "<name>", "reason": "<text>"}],
  "by": "<name>",
  "time": "<UTC ISO time>"
}
```

The record is tied to the bytes of the still: it passes that still and no other, so a still
that changed by one byte needs a new ack. To ack the same still again is to replace its
record.

## What the paid commands ask

- `video:tryout`: `--look <dir>` names the look folder. A `--live` run from `--still` needs a
  passing record of the still, and with `--last-still` a passing record of the last still
  too. A clip with no still (`text_to_video`) needs none.
- `video:gen`: `--look <dir>` names the look folder. A `--live` run needs a passing record
  of each image it sends (`--first-frame`, `--ref`).
- A record passes when its schema, its still sha256 and its checklist version are right,
  `by` and `time` are non-blank, and its answers follow the rules above. The commands read
  the content of the file, not its name.
- The refusal comes before the key is read: no attempt line, no call, the spend record as it
  was. The text names the sha256 of the image.
- The dry run of `video:tryout` prints one line per still,
  `runway: look still-sha256=<sha> ok|missing|stale` (with `--last-still` a second line
  `runway: look last-still-sha256=<sha> ...`). `missing` covers no `--look`, no record file
  and a record that does not pass on content. The dry run of `video:gen` prints
  `video-gen: look role=<role> still-sha256=<sha> ok|missing|stale` for each image. Both dry
  runs exit 0, read no key and write nothing.
- The attempt line of `video:tryout` holds `sent.look_version`, the checklist version of the
  record that let the still through, beside `sent.image_sha256`.
