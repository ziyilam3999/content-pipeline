# GetSpace still look (row A70)

A look record says that a named person looked at one start still under the look lines below, at
a time; a still with a place reference or a person to match is looked beside those reference
stills (an item of place `other` with no people, or a reference still on its own role, has no
reference). It is a claim by that person: it does not prove a look.

The paid commands that ask for the record are `video:tryout` (`--still`, and `--last-still`)
and `video:gen` (`--first-frame`, `--ref`), each with `--look <dir>`. On a `--live` run, a
record of another checklist version refuses with `look-stale`; an image with no passing
record for its sha256 (missing `--look`, missing file, or a record that fails on content)
refuses with `still-not-looked`.

## The look lines

| id | na | line |
| --- | --- | --- |
| S1 | car-only | The driver sits on the right side of the car. |
| S2 | car-only | The car is parked in a full row of cars, not alone. |
| S3 | car-only | The car door has room to open: no pillar and no car right at it. |
| S4 | none | No logo, badge or readable text is in the picture. |
| S5 | car-only | The car body is whole: nothing shows through it and no part is missing. |
| S6 | none | No licence plate can be read and no real person is shown. |
| S7 | place | The place matches the place reference frame shown beside it: same floor, walls, light and bay layout. |
| S8 | people | Each person matches the character reference shown beside them: same face, hair, body shape and clothes. |
| S9 | bays | Every parking bay in view is taken by a car (no empty bay), and the pillars match the place reference frame (same count and paint). |

- checklist version `3a32bc30a2b0`: the first 12 hex of the sha256 of the line texts
  joined by LF. `adapters/stillLook.ts` computes it from its own copy of the lines; this
  page holds the same look lines, and a test holds the two together.
- A record of another checklist version reads as stale. The paid commands refuse it with
  `look-stale`: look at the still again and ack it under the current lines. A record of A69
  (`still-look/1`) reads as stale the same way. The refusal says which of the three it is: a
  record of another checklist version names its version and the current one
  (`its look record holds checklist version <record version>, this code holds <current version>`);
  a record of the old schema is named by its schema, with no version
  (`its look record is of the old schema still-look/1, this code reads still-look/2`);
  a `still-look/2` record with no checklist version that can be read (the field is missing,
  null, blank or not a string) reads as stale too and is named as such
  (`its look record has no checklist version (field missing, blank or not a string), this code holds <current version>`).
- S7, S8 and S9 hold the words of the clip lines C3, C6 and C7 (`docs/getspace-clip-look.md`).
  The reference stills they name are declared in the film spec (`docs/film-spec.md`):
  `place_refs` gives one still per place, `cast` one `ref_still` per made-up person.
- The "no real person" of C4 and of S6 means no likeness of a real person, living or dead; a made-up cast person is not a real person.

## The answers

Each line takes one of three answers.

- `yes`: the still passes the line.
- `na`: the line does not ask of this still. The table's na column says what lets na through:
  - `car-only`: the scene has no car (`--scene no-car`). On a line that is not car-only, or
    with `--scene car`, `na` refuses.
  - `none`: `na` refuses on S4 and S6, whatever the still shows.
  - `place` (S7): the still has no place reference: its place is `other`, or it is the place
    reference still itself. In the car park, beside a place reference, `na` refuses.
  - `people` (S8): the still has no person to match: it shows no person, or it is a person's
    own reference still. With a person beside a character reference, `na` refuses.
  - `bays` (S9): the still's place is `other`. On a car-park shot, the place reference still
    itself included, `na` refuses.
- `waived`: the person accepts a fault on the line in writing. The ack needs
  `--waive <line id> --reason <text>` for that line; the pair may repeat.

A `no`, a blank, a missing line, an unknown line id, a `waived` with no waive and reason for
it, or a waive on a line that is not answered `waived` refuses the ack with `look-not-passed`
and names the line. A `no` cannot pass: a fault the person accepts goes into the record as a
waiver, with a name and a reason.

## The sheet

```
npm run still:look -- sheet --still <file> --spec <film-spec> --item <still id> --still-look <dir> --out <dir> [--place-ref <file>] [--cast-ref <person id>=<file>]...
```

A still of a place, or one that shows a made-up person, is looked beside the film's reference
still of that place or person. `sheet` sets them side by side and ties each reference to its
one passing look record. A still that needs no reference (place `other`, no person to match)
has no sheet: `sheet` on it refuses with `usage`.

- `--still` is the still to look at (PNG or JPEG); `--spec` and `--item` name its film and its
  `stills[]` id. The place, the people and the reference stills are read from the spec. A spec
  that `film:spec check` refuses gives `spec-invalid`; a missing spec file gives
  `input-missing`; an `--item` that is not a `stills[]` id gives `usage`.
- `--still-look` is the look folder that holds the passing records of the reference stills.
- `--out` is the folder the sheet is written to. Name the look folder the ack will write to,
  which holds the records of the reference stills: the ack reads both from there. It sits
  outside any repo: a folder that holds a `.git` entry, or a package.json named
  content-pipeline, or that has such an entry in a parent, refuses with `out-inside-repo`.
- `--place-ref <file>` names the place reference still. Needed for a car-park still other than
  the place reference still itself; without it the run refuses with `place-ref-flag-missing`.
  On a still that needs none it refuses with `usage`.
- `--cast-ref <person id>=<file>` names the reference still of one person the still shows.
  One per person the still has to match; without it the run refuses with
  `cast-ref-flag-missing <person id>`. A person the still does not show, or a pair given
  twice, refuses with `usage`.
- A file named by `--still`, `--place-ref` or `--cast-ref` that is a symlink refuses with
  `usage`.
- Without a system ffmpeg the run refuses with `ffmpeg-missing`. The filters the reference
  pictures run are `scale`, `split`, `hstack`, `vstack` and `pad`.
- `sheet-exists`: `--out` already holds `<still sha256>.place.png`, `<still sha256>.cast.png`
  or `<still sha256>.refsheet.json`. Move the old sheet away to make a new one.

The tie, for the place reference and for each person: the look folder holds passing records
(by content, under the current lines) of the reference still, of this film, fitting its role (a
place reference shows no person; a character reference shows that person alone), and the file
named is of the bytes the record names.

- `place-ref-not-looked`: no passing record of the place reference still of this film, or the
  file given is not the still of that record. `cast-ref-not-looked <person id>`: the same for
  a person. Look at the reference still first and ack it.
- `place-ref-ambiguous`, `cast-ref-ambiguous <person id>`: two or more passing records of the
  reference still. The reference frame has to be one picture: remove the records of the others.

`sheet` writes its files in `--out`:

- `<still sha256>.place.png`: the place reference still left, the still right.
- `<still sha256>.cast.png`: one row per person to match, the character reference left and the
  still right.
- `<still sha256>.refsheet.json`: schema `still-refsheet/1`:

```
{
  "schema": "still-refsheet/1",
  "film": "<film slug>",
  "item": "<the stills[] id>",
  "still_sha256": "<sha256 of the still file>",
  "place": "car-park",
  "place_ref_sha256": "<sha256 of the place reference still>",
  "people": ["<cast id>"],
  "cast_ref_sha256": {"<cast id>": "<sha256 of that person's reference still>"},
  "cast_rows": [{"id": "<cast id>", "name": "<Example Name>"}]
}
```

In each sheet picture, all pictures in it are scaled to one height, the least height among them
(an even number of pixels). The stdout
holds one line per person to match, `cast row <n>: <person id> <name>`, then
`still-look: wrote <refsheet> still-sha256=<sha>`.

## The ack

```
npm run still:look -- ack --still <file> --spec <film-spec> --item <still id> --scene <car|no-car> --answers <file> --by <name> --out <dir> [--waive <line id> --reason <text>]...
```

- `--answers` is JSON of line id to answer, for example
  `{"S1": "yes", "S2": "yes", "S3": "yes", "S4": "yes", "S5": "yes", "S6": "yes", "S7": "yes", "S8": "yes", "S9": "yes"}`.
- `--spec` and `--item` name the film and the `stills[]` id of the still: the record holds the
  film, the place, the people and the references the spec gives the item.
- `--scene` is `car` or `no-car`, and is the scene the spec gives the item. Another value, none,
  or one that differs from the spec refuses with `usage`.
- `--by` names the person who looked. A missing or blank name refuses with `usage`.
- `--out` is the look folder, outside any repo as above. The look record, the still, the
  reference pictures and the answers file stay out of the repo.
- A still with a place reference or a person to match needs its sheet in `--out` first: no
  `<still sha256>.refsheet.json` there, one made for another film or item, or one whose
  reference stills no longer have their one passing record in the folder, refuses with
  `sheet-missing`. A still that needs no reference is acked without a sheet.
- `look-item-clash`: `--out` holds a record of this still's sha256 for another film or item.
  One still file is one item of one film.
- The still is a PNG or JPEG file. Its sha256 is of the whole file, as a paid call sends it.

The record is one file `<still sha256>.look.json` in the look folder:

```
{
  "schema": "still-look/2",
  "film": "<film slug>",
  "item": "<the stills[] id>",
  "still_sha256": "<sha256 of the still file>",
  "checklist_version": "<the checklist version above>",
  "scene": "car",
  "place": "other",
  "place_ref_sha256": null,
  "people": [],
  "cast_ref_sha256": {},
  "answers": {"S1": "yes", "S2": "yes", "S3": "yes", "S4": "waived", "S5": "yes", "S6": "yes", "S7": "na", "S8": "na", "S9": "na"},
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
- A record passes when its schema, its still sha256 and its checklist version are right, it
  names a film and an item, its references hold together, `by` and `time` are non-blank, and
  its answers follow the rules above against the record's own place and people. The commands
  read the content of the file, not its name.
- The references hold together when the place is one of the places in the code's place list; the place reference
  is `null` or a sha256, and `null` for place `other`; the people are distinct ids; and the
  character references hold one sha256 per person, or none for a person's own reference still.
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

## Known limits

- The look is by a person, from pictures: nothing here judges a face, a bay or a pillar by
  machine. The reference pictures on the sheet are what S7, S8 and S9 are answered against.
- `clip:edit` and the look tools read no film spec. The place and the people of a record are
  taken as they are written, also by `video:tryout` and `video:gen`, which read the spec for
  the spend check only: a hand-written record can lie about place and people. The sheet and
  the ack are the record's way in.
- `video:tryout` and `video:gen` take the film spec for the spend check only
  (`docs/film-budget.md`) and still do not compare a record's `place_ref_sha256` or
  `cast_ref_sha256` with the current reference: a re-made reference still means each still and
  clip of that place or person is looked again. `clip:edit` holds no film spec.
- The sheets follow the spec's lists, not faces: a person the picture shows but `people` leaves
  out gets no row on the cast sheet (the S8 or C6 answer is the guard).
- A reference still is tied by the sha256 of its one passing record. Ack the reference still
  again from other bytes and the sheets made from the old one refuse at the ack with
  `sheet-missing`: make them again.
