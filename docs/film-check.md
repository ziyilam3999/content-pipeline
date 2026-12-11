# film check: one free check of a finished film (A69)

`film:check` reads a finished film, the `film-spec/1` file it was made from and the cut folder
of `film:cut` (`docs/film-cut.md`), and holds the three to each other. It is the last gate
before the eye and the ear: a film it refuses with a FAIL line is not sent on. A beat of the
kind `two-shot` plays two clips, a top one (`source`) and a bottom one (`source_bottom`), and
the check reads both.

    npm run film:check -- --spec <file> --film <mp4> --cut <dir> [--spend <file>]... [--clip-edits <dir>] [--clips <dir>]

- `--spec <file>`: the `film-spec/1` file. `film:spec check` runs on it first.
- `--film <mp4>`: the finished film, the cut picture with its sound track. It is read only.
- `--cut <dir>`: the `--out` of a `film:cut` build or recut, with `seg/`, `<slug>.picture.mp4`
  and `<slug>.cut.json`.
- `--spend <file>`: an extra JSON-lines file of the spend record. It may be given more than once
  (older lines move to archive files). The spec names its own spend file, `budget.ledger`.
- `--clip-edits <dir>`: the folder of the edit records (`clip-free-edit/1`, `docs/film-cut.md`)
  the build of the cut read, when a clip of the cut is a free edit of paid clips. When given, it
  has to be a real folder (`edit-record-bad`), whether or not a clip of the cut is on the edit way.
- `--clips <dir>`: the folder of the clips, the `--clips` of the build. It is needed only when a
  clip of the cut went in by a mirror record (The mirror record of `docs/film-cut.md`): the check
  finds the clip of each mirror record met on the way of such a clip (the clip of the cut, or an
  edited clip of its chain of records) and its parent by their sha256 among the `*.mp4` files of
  the folder, and holds the clip of the record to the frames of the parent again. With no mirror
  record met, the option is not read, whatever it names.

The command reads files and runs the local ffmpeg and the bundled ffprobe. It makes no paid call
and no network request, it reads no key, and it writes no file. Output is held until the run
ends: nothing is printed from a run that stops half way.

Exit 0: each part passed, and the last line of stdout is `PASS film-check`. Exit 1: at least one
FAIL line, and no `PASS film-check`. Exit 2: a refusal of an input. A tool error exits 1 with one
stderr line.

## The inputs, in the order they are checked

The first fault refuses: exit 2, nothing on stdout, one stderr line with its code word first
(`spec-not-passed` prints the lines of `film:spec check` after it, one per fault).

1. The command line: `usage`.
2. The spec: a plain file of JSON (`spec-invalid`), then the `film:spec` check (`spec-not-passed`).
3. The cut folder: a real folder (`cut-bad`: missing, a file or a symlink), then its record
   (`record-bad`, the reader of `film:cut`).
4. The spend files. The spend file of the film is `budget.ledger` joined to the real folder of
   the spec. In turn: its lock file exists (`ledger-busy`); it is absent (`ledger-missing`: a
   finished film has spend lines, and an absent file is not read as 0 here); it is a symlink
   (a dangling one too), a folder or not a plain file (`ledger-unreadable`: it is not read
   through a symlink); its lines cannot be summed (`ledger-unreadable`: no final newline, a line
   that is not JSON, an unknown service, no `cost_usd`); it holds no non-blank line
   (`ledger-empty`: not read as 0 either); a line of a service of the AI video group holds no
   `attempt_id` string (`spend-line-bad`: the paid tools write one, and the report groups by it).
   Then each extra `--spend` file: a symlink or not a plain file, or a file `readSpend` of
   `video/clipEdit.ts` cannot read (`spend-unreadable`). An empty extra file reads as no lines.
   Last, the folder of `--clip-edits`, when it is given: a real folder, else `edit-record-bad`
   (missing, a file or a symlink), whether or not a clip of the cut is on the edit way.
5. The system ffmpeg (`ffmpeg-missing`).
6. The film (`film-bad`): missing, a folder, a symlink (a film is not read through a symlink),
   of 0 bytes, with no video stream, or whose first video stream does not decode in full: the
   frames ffmpeg decodes are fewer than the bundled ffprobe reads, or than the count the stream
   header names when it names one.

From here on no input refuses: a fault found inside the cut folder or in the film is a FAIL
line, and the run goes on to the next check.

## The parts, in order

A part with no fault prints one `PASS <part>` line, else one `FAIL <part> ...` line per fault.

### shape

The film's width, height and rate are the spec's, and its frame count is the sum of
`stepFrames(seconds, film.fps)` over the spec's beats.

| Line | The fault |
| --- | --- |
| `PASS shape` | the size, the rate and the frame count are the spec's |
| `FAIL shape width film <x> spec <y>` | another width |
| `FAIL shape height film <x> spec <y>` | another height |
| `FAIL shape fps film <x> spec <y>` | another rate; `x` is the rate as ffprobe prints it (`24/1`) |
| `FAIL shape frames film <x> spec <y>` | another frame count |

The length against `film.max_seconds` is left to the `too-long` fault of `film:spec check`:
`stepFrames` rounds, and the rounding can add at most half a frame per beat.

### beats

The cut record against the spec, beat by beat in the order of the spec's `beats[]`. This is the
check `film:cut verify` does not make: verify compares the picture with the segments and the
record with itself, so a record whose per-beat frames were moved between beats (the total kept)
passes verify and fails here. `film:check` reads that record for its flicker windows, so it
closes the hole for itself.

| Line | The fault |
| --- | --- |
| `PASS beats` | none of the faults below |
| `FAIL beats spec_sha256` | the `spec_sha256` of the record is not the sha256 of the `--spec` file |
| `FAIL beats count <record> spec <spec>` | the record holds another number of beats than the spec |
| `FAIL beats beat <n> <field> <record> spec <spec>` | a beat whose `n`, `kind`, `source`, `source_bottom` or `seconds` is not the spec's; `<n>` is the spec's beat number at that place, and a missing source or `source_bottom` prints `null` |
| `FAIL beats beat <n> frames <record> segment <decoded> spec <stepFrames>` | the `frames` of a beat are not `stepFrames` of its spec seconds, or are not the frames its segment `seg/beat-<n>.mp4` decodes to; `<n>` is the record's beat number |
| `FAIL beats seg missing` | `seg/` is missing, a symlink or not a folder; no segment line follows (the rule of verify) |
| `FAIL beats beat <n> segment missing` | the segment of beat `n` is missing, a symlink or not a plain file (the rule of verify) |
| `FAIL beats beat <n> segment undecodable` | the segment is a plain file ffmpeg cannot decode |

### picture

Three checks, whose lines stand next to each other: `film:cut verify` of `--cut` (the sha256 of
each segment and of the picture against the record, then the picture against the segments,
frame by frame); then the film against the cut picture `<slug>.picture.mp4`, frame by frame,
by the md5 of each decoded frame (`ffmpeg -f framemd5`). One changed pixel fails.

| Line | The fault |
| --- | --- |
| `PASS picture` | verify passes and the film holds the frames of the cut picture |
| `FAIL picture <the FRAMES-DIFFER line of verify>` | verify failed (`docs/film-cut.md` lists its four forms) |
| `FAIL picture mp4-bad <detail>` | verify threw `mp4-bad`: a segment or the picture that ffmpeg cannot decode |
| `FAIL picture film picture-missing` | `<slug>.picture.mp4` is missing, a symlink or not a plain file |
| `FAIL picture film picture-undecodable` | the picture is a plain file ffmpeg cannot decode |
| `FAIL picture film frames film=<f> picture=<p>` | the film holds another number of frames than the picture |
| `FAIL picture film frame=<k>` | frame `k` (0-based) of the film differs from that of the picture; the first such frame |

The sound step copies the picture stream (`-c:v copy`), so a finished film holds the frames of
the cut picture and this compare holds on the film with its sound.

### flicker

One part per screen beat of the spec: `flicker <n>`, with `n` the beat number. The window of
the beat is taken from the spec (its start is the sum of the frames of the spec beats before it,
its length the frames of its seconds), not from `start_frame` and `frames` of the record.

1. The steps of the screen must fill the beat: the sum of `stepFrames` of its steps equals the
   frames of the beat, so there is no held tail. Else `FAIL flicker <n> steps <sum> beat
   <frames>`, and rule 1 is not run on that beat.
2. Rule 1 of `film:screens` (`docs/film-screens.md`) on the film's own frames of the window: the
   strip of rows `flicker_strip_y` to `flicker_strip_y + 59`, read as luma. In each hold (a step
   of at least 0.3 s), each frame after the first has 0 changed luma pixels against the first
   frame of the hold.

| Line | The fault |
| --- | --- |
| `PASS flicker <n>` | the steps fill the beat and each hold of the screen is still in the strip |
| `FAIL flicker <n> steps <sum> beat <frames>` | the steps of the screen sum to other frames than the beat |
| `FAIL flicker <n> step <k> frame <f> changed <c>` | rule 1: frame `f` of hold `k` differs from the first frame of the hold inside the strip, by `c` pixels; `k` and `f` are counted from 0 |
| `FAIL flicker <n> strip-bad y <y>` | `flicker_strip_y` is not a whole number from 0 to `height - 60` |
| `FAIL flicker <n> film-short film <f> want <e>` | the film holds fewer frames than the window needs (`e` is the first frame after it) |

Rule 2 of `film:screens` (the PNG pairs) is not run here.

### spend

The total of the spec's spend file (`readLedgerTotal` of `adapters/videogen.ts`, whole
micro-USD) against `budget.cap_usd`, then each clip of the record: the `inputs.clip_sha256` of
each clip beat, and of each two-shot beat its `clip_sha256` (the top clip) and its
`clip_bottom_sha256` (the bottom clip).

| Line | The fault |
| --- | --- |
| `PASS spend total usd=<x> cap usd=<cap>` | the total is at most the cap |
| `FAIL spend total usd=<x> cap usd=<cap>` | the total is above the cap, by one micro-USD or more |
| `FAIL spend clip <n> not-in-spend sha256=<first 12 hex>` | a clip of beat `n` (`inputs.clip_sha256` of a clip beat, or `clip_sha256` or `clip_bottom_sha256` of a two-shot beat) is on no line of kind `outcome`, status `ok` and a service of the AI video group, in the spec's spend file or in an extra `--spend` file, and the edit way does not take it; or a paid parent of an edited clip is on no such line. One line per clip that is not found |
| `FAIL spend clip <n> edit-record-bad ...` | the edit way of the clip of beat `n` refuses with a code word of `film:cut` (`edit-record-bad`, `edit-step-not-free`, `edit-chain`; `docs/film-cut.md`); on a two-shot beat the line names the shot: `FAIL spend clip <n> top ...` or `FAIL spend clip <n> bottom ...` |
| `FAIL spend clip <n> edit-parents-differ record=<12 hex,...> edits=<12 hex,...>` | the `clip_parents` (or `clip_bottom_parents`) of beat `n` is not the list the edit records give: it holds other sha256s, it was removed, or it was added by hand to a beat whose clip is a paid clip; `record` is the list of the cut record and `edits` the list of the edit records (empty prints as nothing); on a two-shot beat the line names the shot after the beat number: `FAIL spend clip <n> top edit-parents-differ ...` or `FAIL spend clip <n> bottom edit-parents-differ ...` |
| `FAIL spend clip <n> edit-mirror-parent-missing ...` | the way of the clip of beat `n` holds a mirror record (of that clip, or of an edited clip of its chain of records) and its parent cannot be looked for: `--clips` is not given, it names no real folder (missing, a file or a symlink), or no `*.mp4` file at the top of it has the sha256 of the parent; on a two-shot beat the line names the shot |
| `FAIL spend clip <n> edit-mirror-clip-missing ...` | the way of the clip of beat `n` holds a mirror record whose clip is in no `*.mp4` file at the top of `--clips`: the clip of the beat itself, of the sha256 the cut record holds for it (`edit-mirror-clip-missing clip <id> sha256=<hex> is in no *.mp4 file of --clips`), or an edited clip of its chain of records, which the line names `a clip of the edit chain of clip <id>` in place of `clip <id>` |
| `FAIL spend clip <n> edit-mirror-mismatch ...` | the way of the clip of beat `n` holds a mirror record (of that clip, or of an edited clip of its chain of records) whose clip is not the flip of its parent within the floor of 35 dB: another size, another frame count, or a lowest per-frame PSNR under 35, as `film:cut` refuses it (`edit-mirror-mismatch clip <id> sha256=<hex> parent sha256=<hex> ...`; for an edited clip of the chain `a clip of the edit chain of clip <id>` stands in place of `clip <id>`; `docs/film-cut.md`, The mirror check); on a two-shot beat the line names the shot |

A hash found only on a line of status `failed`, only on a line of a service outside the AI video
group (a still of `gemini-image`), or only on an attempt line is not in the spend. `film:cut`
refuses such a clip with `not-in-spend` or `spend-not-video`; `film:check` folds both into one
FAIL line, because it reports and goes on.

**The parent rule.** A clip of the cut that is on no ok outcome line is a free edit of paid
clips, and goes in by its edit record (`--clip-edits`, The edit way of `docs/film-cut.md`): the
check reads the record again as the build did and asks the ok clip outcome line of each paid
parent, along the chain of records to the paid clips. It reads no clip look: that paper was asked
by `film:cut` at the build. The check holds the lists of the cut record (`clip_parents`,
`clip_bottom_parents`) to the lists the edit records give, and fails with `edit-parents-differ`
when they are not the same. That compare runs when the edit way of the clip passes; when the way
refuses, its FAIL line stands and the lists are not compared.

**The mirror record.** An edited clip whose record holds a mirror step (the flip of one parent,
`docs/film-cut.md`) is the one clip the check holds to frames, as the build held it. The check is
made for each mirror record met on the way of a clip of the cut, on the clip of that record: the
clip of the beat when the record is its own, and for a record deeper in the chain of records the
edited clip the record names as its own, not the clip of the beat. The check runs `checkMirror` of
`video/filmCut.ts`: the clip of the record and its parent are found by their sha256 among the
`*.mp4` files of `--clips`, and the lowest per-frame PSNR of the clip of the record against the
hflip of the parent has to be at least 35 dB, with the same size and the same frame count. A
fault is a FAIL line of the spend part with a code word of `film:cut`
(`edit-mirror-parent-missing`, `edit-mirror-mismatch`), or `edit-mirror-clip-missing` where it is
the clip of the record that is in no file of the folder; the exit code is 1, not 2, as `--clips`
is an input the spend part reads. On the line, a clip deeper in the chain is named
`a clip of the edit chain of clip <id>`, where `<id>` is the clip of the beat. The order of the
code words is the one of `film:cut`: the record, the papers of the parent, then the mirror check,
at each record of the chain.

## The spend report

After the parts come the report lines. They change no exit code.

    spend-report clips paid=<m> reached=<k> not-reached=<m-k> not-reached usd=<x> clips usd=<y> other usd=<z>
    spend-item attempt=<attempt_id> usd=<x> reached=no
    spend-item attempt=<attempt_id> reached=edit

- A **paid clip** is an `attempt_id` of the spec's spend file with at least one line of a service
  of the AI video group (`runway`, `gemini-omni`), except a sound swap: an `attempt_id` whose
  attempt line holds `sent.media_type` "audio" (the line `runway:audio` writes). A sound swap is
  not a paid clip, and its lines count in `other usd`.
- The **cost** of a paid clip is the sum of `cost_usd` over the lines of that `attempt_id`.
- A paid clip **reached the film** when one of its lines has kind `outcome`, status `ok`, a
  service of the AI video group and a `file_sha256` equal to one of the clips of the record:
  the `beats[].inputs.clip_sha256` of a clip beat or of a two-shot beat, or the
  `beats[].inputs.clip_bottom_sha256` of a two-shot beat.
- A paid clip no beat plays **reached the film by an edit record** when one of its clip outcome
  lines holds the sha256 of a paid parent that the edit records name for an edited clip of the
  cut. Which parents count depends on how the edit way of that clip ends:
  - When it passes, the parents count when the lists of the cut record (`clip_parents`,
    `clip_bottom_parents`) are the ones the edit records give; when they differ, the clip fails
    with `edit-parents-differ` and its parents add none.
  - When it refuses (`edit-record-bad`, `edit-step-not-free`, `edit-chain`), the paid parents
    of the records that pass the record checks count whatever the cut record holds: their
    `reached=edit` lines stand next to the FAIL line of the clip, and no `edit-parents-differ`
    line is printed. A record refused `edit-record-bad` adds none of the parents it names, and
    neither do the records past it on its path. A record past the first 3 on a path is not read
    (`edit-chain` names that fault), so for `edit-chain` only the paid parents of the first 3
    records on a path count. The same holds for a refused mirror check (`edit-mirror-mismatch`,
    `edit-mirror-parent-missing`, `edit-mirror-clip-missing`), of the clip of the beat or of an
    edited clip deeper in its chain: the parent that record names passed the record checks and
    the spend line, so it counts.
  - A parent that is on no ok clip outcome line is not reached, and the other paid parents the
    records name still count.

  It counts in `reached` and prints one `spend-item attempt=<attempt_id> reached=edit` line, so
  the reader of the plan's money measure sees which clips reached the film by an edit record and
  not by their own frames. A paid parent found on an extra `--spend` file only prints
  `spend-item sha256=<12 hex> reused=yes` and adds nothing to the totals, as a reused clip of a
  beat does. The shape of the `spend-report` line does not change.
- `clips usd` is the sum of the paid clips' costs and `other usd` the total less that sum.
- One `spend-item attempt=<attempt_id> usd=<x> reached=no` line per paid clip that did not reach
  the film; `not-reached usd` is their sum.
- A clip of the cut whose hash is on a clip outcome of an extra `--spend` file only prints
  `spend-item sha256=<12 hex> reused=yes` and adds nothing to the totals.

Sums are whole micro-USD (`usdToMicro`), printed as plain decimals.

## The code words

Each is the first word of a stderr line, and the run exits 2, except the two code words of the
mirror check, which are FAIL lines of stdout (exit 1) and sit in this table so that each code
word of the edit way is named here.

| Code word | The fault |
| --- | --- |
| `usage` | no `--spec`, `--film` or `--cut`, an unknown flag, a flag without a value, or a flag given twice other than `--spend` |
| `spec-invalid` | a `--spec` that is missing, a folder, a symlink or not JSON |
| `spec-not-passed` | the spec does not pass `film:spec check`; the lines of that check follow on stderr |
| `cut-bad` | a `--cut` that is missing, a file or a symlink |
| `record-bad` | the cut folder holds no record `film-cut/1` the reader of `film:cut` takes (`docs/film-cut.md`) |
| `ledger-busy` | the lock file `<spend file>.lock` exists: a paid tool is writing the spend file |
| `ledger-missing` | the spend file the spec names is absent |
| `ledger-unreadable` | the spend file is a symlink, a folder or not a plain file; or a line has no final newline, is not JSON, has an unknown service or no `cost_usd` |
| `ledger-empty` | the spend file holds no non-blank line |
| `spend-line-bad` | a line of a service of the AI video group in the spec's spend file holds no `attempt_id` string |
| `spend-unreadable` | an extra `--spend` file that is absent, a symlink, not a plain file, has no final newline, or holds a line that is not a JSON object |
| `edit-record-bad` | a `--clip-edits` that is missing, a file or a symlink |
| `edit-mirror-parent-missing` | a FAIL line of the spend part, not a refusal of an input (exit 1, not 2): a mirror record met on the way of a clip of the cut (of that clip, or of an edited clip of its chain of records) whose parent is in no `*.mp4` file of `--clips`, or no `--clips` to look in (`FAIL spend clip <n> edit-mirror-parent-missing ...`) |
| `edit-mirror-mismatch` | a FAIL line of the spend part, not a refusal of an input (exit 1, not 2): a mirror record met on the way of a clip of the cut (of that clip, or of an edited clip of its chain of records) whose clip is not the flip of its parent within the floor of 35 dB (`FAIL spend clip <n> edit-mirror-mismatch ...`) |
| `ffmpeg-missing` | no system ffmpeg on the machine |
| `film-bad` | a `--film` that is missing, a folder, a symlink, of 0 bytes, with no video stream, or whose first video stream does not decode in full |

## Known limits

- A change outside the strip passes the flicker part. The strip is where the buttons of the app
  screen sit; what moves above it is for the eye. The picture part fails the same film when the
  film differs from the cut picture (`FAIL picture film frame=<k>`), so the run still exits 1.
- Sound is not read. A film with no audio stream, the cut picture itself, passes; loudness and
  each line inside its beat are not checked.
- The length of the film against `film.max_seconds` is left to the spec check.
- Stills are not in the reached count: a still reaches the film through its clip.
- A spend line written outside the paid tools is summed as it is, and an `attempt_id` is taken
  as the lines give it.
- `reached=edit` rests on the statement of the edit record: `film:check` does not replay the
  steps and does not compare frames, so a parent the edit trimmed away counts as reached. A
  mirror record is the exception: the clip of each mirror record of the chain is held to the
  frames of its parent (The mirror record, above).
- A film of another size or rate fails the shape part, and its flicker windows are then read on
  frames that may not line up; the FAIL line of shape says so first, and a film of another size
  also fails picture (its frames differ from the cut picture's). The beats part does not read the
  film.

## Not in this ticket

Sound (an audio stream is not read: a film with no audio stream, the cut picture itself, passes;
loudness; each line inside its beat); the facts timeline rule; rule 2 of `film:screens` (the PNG
pairs); a pixel look of the film (the eye and the ear of the operator); a privacy scan; stills in
the reached count; writing or moving spend lines; changing `film:cut` (the same frames hole in
`film:cut verify` itself is left to its own ticket), `film:screens`, `film:budget` or the fixtures.
