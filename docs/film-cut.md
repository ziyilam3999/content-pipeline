# film cut: the beats of a film spec to one picture (A69)

A `film-spec/1` file (`docs/film-spec.md`) holds the beats of one video. `film:cut build` turns
them into one silent picture file: one segment per beat, joined by stream copy, with a record of
the cut. `film:cut verify` decodes the picture and the segments and compares them frame by
frame. `film:cut recut` builds some beats again and keeps the other segments byte for byte, in a
new folder. The v2 film was cut by hand scripts whose beat table sat inside the code.

The commands read files and run the local ffmpeg and the bundled ffprobe. They make no paid call
and no network request, they read no key, and they write no spend file. No mp4 lands in the repo.

## The three verbs

    npm run film:cut -- build --spec <file> --clips <dir> --screens <dir> --out <dir> [--spend <file>]... [--clip-look <dir>] [--captions <dir>] [--card-logo <png>] [--watermark <png>] [--clip-edits <dir>]
    npm run film:cut -- verify --cut <dir>
    npm run film:cut -- recut --spec <file> --from <cut dir> --beats <n,n,..> --out <new dir> [--spend <file>]... [--clip-look <dir>] [--captions <dir>] [--card-logo <png>] [--watermark <png>] [--clip-edits <dir>]

build and recut take the same input flags:

- `--spec <file>`: the `film-spec/1` file. `film:spec check` runs on it first.
- `--clips <dir>`: the folder that holds `<clips[] id>.mp4`, the made clips.
- `--screens <dir>`: the folder that holds the `<screens[] id>.mp4` of `film:screens build`
  (`docs/film-screens.md`).
- `--out <dir>`: where the cut goes. A real folder outside any repo that holds no cut.
- `--spend <file>`: a JSON-lines file of the spend record. It may be given more than once
  (older lines move to archive files). A clip beat or a two-shot beat needs one.
- `--clip-look <dir>`: the folder of the clip look records (`docs/getspace-clip-look.md`). A
  clip beat or a two-shot beat needs a passing one.
- `--captions <dir>`: the folder that holds `<captions[] id>.png`. The local ffmpeg has no text
  filter, so a caption is a PNG made outside the repo.
- `--card-logo <png>`: the logo of each card beat.
- `--watermark <png>`: the pill of each clip, two-shot or card beat with `watermark: true`.
- `--clip-edits <dir>`: the folder of the edit records (`clip-free-edit/1`) of the clips that
  are free edits of paid clips (The edit way, below). When given, it has to be a real folder.
  The clip of each mirror record met on the way is checked against the frames of its parent; the
  clip of the record and the parent are found by their sha256 among the `*.mp4` files of `--clips`
  (The mirror record, below).

verify takes `--cut <dir>`, the `--out` of a build or a recut. recut also takes `--from <cut dir>`
(the cut whose other segments are kept) and `--beats <n,n,..>` (the beats to build again), and
its `--out` is a new folder, not the `--from` folder.

## What a build writes

- `seg/beat-<n>.mp4`: one segment per beat.
- `<slug>.picture.mp4`: the segments joined by stream copy, in the order of `beats[]`.
- `<slug>.cut.json`: the record (schema `film-cut/1`).

build exits 0 and prints, on stdout, one line per beat, then the picture line, then the last line:

    film-cut beat=<n> kind=<kind> frames=<f> sha256=<hex of the segment>
    film-cut picture frames=<sum of the frames> sha256=<hex of the picture>
    PASS film-cut

Exit 2 is a refusal: one stderr line, the code word first (except `spec-not-passed`, which prints
the first fault after the code word and each further fault on its own line). Exit 1 is an error of
the tool. On a refusal the out folder is as it was: each input is checked before the first encode,
and a fault found after the staging folder `.film-cut.part` exists removes it.

## The beats

The frames of a beat are the frames of its `seconds` at `film.fps` (`stepFrames` of
`video/filmScreens.ts`: seconds x fps rounded, a half up).

- `card`: a white frame with the `--card-logo` PNG in the centre.
- `clip`: `<clips>/<source>.mp4`, run at the film fps, scaled to cover the film size and
  centre-cropped. Its first frames are used: a clip longer than its beat is cut, a clip with
  fewer frames than its beat refuses (`clip-short`); it is not padded.
- `two-shot`: two clips at once, `<clips>/<source>.mp4` on top and `<clips>/<source_bottom>.mp4`
  below. The frame is cut into two windows of the film width and half the film height: the top
  window is rows 0 to `height / 2 - 1`, the bottom window the rest. Each clip is treated as a
  `clip` beat treats its clip, but into its window: it runs at the film fps, is scaled to cover
  the window and centre-cropped, and its first frames are used. Frame `k` of the beat shows
  frame `k` of the top clip and frame `k` of the bottom clip, each counted from the start of
  its clip at the film fps; there is no offset, no loop and no pad. Both clips go through the
  paid clip gate and the clip probe: each rule of a `clip` beat holds for each of them, and a
  clip of either window with fewer frames than the beat refuses `clip-short <its id>`. The tool
  draws no line and no label between the two shots.
- `screen`: the segment is a byte copy of `<screens>/<source>.mp4`, the mp4 `film:screens build`
  made, with the pill already on its step PNGs where that tool put it. It is not encoded again:
  a re-encode, and a held tail encoded apart, each moved flicker-strip pixels on one of four real
  screens of video 1 v2. So the screen mp4 has to hold exactly the frames of its beat at the film
  size and rate. A longer or a shorter one refuses; the story sets the last step of the screen to
  fill the beat and runs `film:screens build` again, which is free. The `watermark` key of a
  screen beat is not read here (`film:screens build` owns it), and the record writes `false` for
  it.
- `clip-inset` is refused (`kind-not-built`).

A two-shot beat needs a `film.height` that is a multiple of 4, so that its two windows are even
(the encode is yuv420p); another height refuses `two-shot-size <n>` before any file is read.

On a clip, a two-shot or a card beat:

- `caption` names a captions[] id: `<captions>/<id>.png`, of the film size, is laid over the
  frame at 0:0 with its alpha. On a two-shot beat the caption is laid over the joined frame,
  after the stack, so one full-frame PNG can carry words on both windows.
- `watermark: true`: the `--watermark` pill is laid on top, at `x = width - w - 28`, `y = 16`
  (the place of `film:screens build`), with the alpha of the PNG; on a two-shot beat that place
  lies in the top window.
- A `caption` on a screen beat refuses (`caption-on-screen`): words on a screen go into its step
  PNGs, as the pill does.

Known limits of a two-shot beat: the crop keeps the centre of each clip, so a subject near the
top or the bottom edge of a tall clip is cut off (a key per window to pick top, centre or bottom
is not in this ticket); the clip look sheet shows the whole clip, not its window, so the look is
asked for the clip as it was made and not for the part the film shows.

A beat `n` is a whole number from 1 to 9999 that makes at least one frame. An id a beat names
(a clips[] or a captions[] id, `source_bottom` too) is lower-case letters, digits and dash: the
id is joined to its input folder, so `../x` refuses (`id-bad`). The real path of a clip, a
screen or a caption file lies inside the real path of its folder: a symlink that points out of
it refuses.

## The encode

Each segment film:cut encodes uses one constant, `CUT_ENCODE` of `video/filmCut.ts`: the codec,
the args and the pixel format of `SCREENS_ENCODE` (the encode `film:screens build` kept from the
v2 script), plus no scene-cut key frame and no GOP key frame:

- libx264, `-qp 14` (a fixed QP), `-preset slow`, `-bf 0` (no B-frames), yuv420p.
- `-g 100000`, `-sc_threshold 0`: one key frame, the first of the segment.
- No colour tag option on the encode.

At QP 14 the card and clip segments carry the same stream header (`extradata_hash`, read by the
bundled ffprobe) as the screen mp4s; at QP 15 it differs. That is what lets the picture be joined
by stream copy.

**Colour tags.** Each encoded segment is given the colour tags of the film's screen mp4s by
`setparams`, as ffprobe reads them on those mp4s (they have to agree). A screen mp4 built by
`film:screens build` carries none, and then its segments carry none: another set would change the
stream header. A film with no screen beat uses this default, written as the named pairs
`setparams` takes: range=tv, colorspace=unknown, color_primaries=bt709,
color_trc=iec61966-2-1.

**The read after the encode (`seg-params`).** Once the segments exist the bundled ffprobe reads
each one: `codec_name`, `profile`, `level`, `pix_fmt`, `width`, `height`, `r_frame_rate`,
`has_b_frames`, `extradata_hash` and the four colour tags. The nine stream fields have to be
printed for each segment, also when no segment prints one of them. The size, the rate, the codec
and the frame order are the film's. Then each field is compared with the first segment's: one
that differs refuses, and so does a field the probe does not print for a segment. A colour tag
absent on one segment and present on another differs.

**The join.** A list file (`ffconcat version 1.0`) names the segments in the order of `beats[]`,
and `ffmpeg -f concat -safe 0 -i <list> -map 0:v:0 -c copy` writes the picture. Before the record
is written, build holds its own output to the frame compare of verify.

Same input, same bytes: the record holds no path and no time stamp, so two builds of one spec
with the same files and the same options give a picture and a record of equal sha256 on one
machine with one ffmpeg.

## The paid clip gate

Before the first encode (and before the ffmpeg lookup) each clip beat shows two papers, in beat
order; a two-shot beat shows them for each of its two clips, the top one then the bottom one.
film-spec/1 holds no attempt id, so the rule reads by the sha256 of the clip file:

1. **The spend line.** Among the lines of the `--spend` files whose `file_sha256` is the sha256
   of the clip file, one has kind `outcome` and status `ok` (else `not-in-spend`), and one of
   those has a service of the AI video group (else `spend-not-video`). The files are read by
   `readSpend` of `video/clipEdit.ts`, which clip:edit uses too; they are read only. A reused clip
   passes when its older spend file is named too.
2. **The clip look.** The record of that sha256 in `--clip-look` passes: the one verdict of
   `video/clipLook.ts` that clip:edit asks for (`clip-not-looked`, `clip-look-stale`).

### The edit way

A free edit of paid clips (a clip reversed and joined after another one by the local ffmpeg) is
a new file, so it sits on no spend line, and rule 1 refuses it (`not-in-spend`). A spend line
written by hand for it is not the way: the spend file records paid calls only. The way in is an
edit record per edited clip, and it is tried only for a clip whose sha256 has no outcome line
of status ok in the `--spend` files. A clip with one is held to the two rules above as it stands,
and its beat holds no parent list, whatever lies in `--clip-edits`.

**The record file.** `--clip-edits` holds one file per edited clip, named
`<sha256 of the edited clip>.clipedit.json`:

- `schema`: `clip-free-edit/1`.
- `clip_sha256`: the sha256 of the edited clip, the one its file name carries.
- `parents`: the sha256 of one or more clips the edit was made from, each once, none the edited
  clip itself.
- `steps`: one or more steps, each with a `kind` of this closed list: reverse, trim, join, speed,
  scale, fps, pad, hold, mirror. A step may hold four more keys: `of` (the sha256 of the clip it
  acts on), `from` and `to` (two seconds), and `note` (a string). A step that holds a `service`,
  `attempt_id` or `cost_usd` key, of any value, is not free (`edit-step-not-free`), and a key of
  another name refuses `edit-record-bad`.
- `by`: who made the edit, a non-empty string, as the look record has `by`.

A record is read on content, and only when a clip needs it: a broken record of a clip no beat
plays and no chain reaches is not read. The folder of `--clip-edits` is read when the option is
given, whether or not a clip needs the edit way: a folder that is missing, a file or a symlink
refuses `edit-record-bad`.

**The parent rule.** Each parent passes the paid clip gate on its own sha256 as the clip of a
clip beat does: an ok outcome line of a service of the AI video group in a `--spend` file, then a
passing clip look record of that sha256. The look is kept for a parent too, so each paid frame
the film shows came from a clip a person looked at. A parent whose own look fails on a fault the
edit cut out passes by a waiver with a reason, which `clip:look ack` writes
(`--waive <line id> --reason <text>`). The edited clip the beat plays has a passing clip look of
its own sha256: the looks of its parents do not stand for it.

**The chain rule.** A parent with no ok outcome line may itself be an edited clip with a record
of its own; no look is asked of an edited clip that no beat plays. At most 3 edit records lie
between the clip a beat plays and a paid clip; a fourth refuses (`edit-chain`), and so does a
record that reaches a clip already read on its path.

**The mirror record.** A record with a step of the kind `mirror` says that the clip of the
record is the left-right flip of one parent, made by `ffmpeg -vf hflip`. It is the one kind of
edit that is checked against frames, so its shape is fixed: a mirror record holds one step and
one parent, and the `of` of its step is that parent. A second step (a mirror, then a trim), a
second parent, or a step whose `of` is not the parent of the record refuses `edit-record-bad`.
The record may sit at any place in the chain of records, and the clip checked is the clip of that
record (`clip_sha256`): for a record deeper in the chain an edited clip of the chain, not the
clip the beat plays.

**The mirror check.** The check is made for each mirror record met on the way of a clip that is
not on an ok outcome line, on the clip of that record: the clip the beat plays when the record
is its own, and for a record deeper in the chain the edited clip the record names as its own.
The clip of the record is the file of its beat when the beat plays it; a record deeper in the
chain has its clip looked for by its sha256 among the `*.mp4` files at the top of `--clips`, and
a folder that holds no file of that hash refuses `edit-mirror-clip-missing`: the check is not
skipped. The parent is found by its sha256 among the `*.mp4` files at the top of `--clips`,
whatever its file name: no flag is added to build or recut. A folder that holds no file of that
hash refuses `edit-mirror-parent-missing`; a file that is a symlink pointing out of the folder, a
folder of that name or a file that cannot be read is left out of the search and named by its
count on that line. Then the clip of the record and the parent are read by the bundled ffprobe:
they have to be of the same size and the same frame count, else `edit-mirror-mismatch`. Then
ffmpeg decodes both and compares the clip with the hflip of the parent, frame by frame, by its
`psnr` filter, run with no output file (`checkMirror` of `video/filmCut.ts`; `film:check` runs
the same function); here and below, the clip is the clip of the record, whoever the beat plays.
The filter prints one summary line once its frames are through, and its `min` is the lowest
per-frame PSNR: the lowest `psnr_avg` over the frames. That value has to be at least
`MIRROR_PSNR_FLOOR_DB`, 35 dB, else `edit-mirror-mismatch`, with the PSNR it measured. A clip
that is not the flip of the parent, as the parent encoded again with no flip or a clip of
another picture, sits low against the flipped parent. So the check proves that the clip is the
flip of this parent within a floor of 35 dB; it does not stop at telling that the clip differs
from the parent. A frame with no difference gives `inf`: a pair made losslessly
(`libx264 -qp 0` on both) gives `inf` on each frame, so the lowest value is `inf` too, which
counts as above the floor. A clip or a parent that cannot be read as video, a run that fails or
prints no summary line, or one whose per-frame lines (where the ffmpeg release prints them on
the log; ffmpeg 8.1 prints the summary alone) are fewer than the frames of the clip, refuses
`mp4-bad`.

The papers come first: the parent shows its spend line and its look as each parent does, the
mirror check runs after them, and the clip shows its own look after the mirror check. That holds
inside the chain too: a mirror record deeper in the chain is checked after the papers of its own
parent and before the next parent of the record above it is asked.

On a refusal the clip of the record is named after the code word: `clip <id>` when the record is
the clip the beat plays, and `a clip of the edit chain of clip <id>` when it is an edited clip of
the chain, with the sha256 of that clip next.

The edit way holds for the top or the bottom clip of a two-shot beat as well, as the gate is one
rule per clip.

**The order of the code words for one clip.** The walk goes record by record:

1. The record of the clip: `edit-record-bad`, then `edit-step-not-free`.
2. Its parents, in record order. A parent that is itself an edited clip is walked the same way
   before the next parent (its record, then its parents). A parent already on the path refuses
   `edit-chain` where the walk meets it, and so does a fourth record on the path. A paid parent
   shows its spend line, then its look (`edit-parent`).
3. The mirror check, for each mirror record of the way on the clip of that record, after the
   papers of its parent: `edit-mirror-clip-missing`, `edit-mirror-parent-missing`,
   `edit-mirror-mismatch`, `mp4-bad`.
4. The clip's own `clip-look-stale` or `clip-not-looked`.

Steps 2 and 3 hold at each record of the chain: a mirror record deeper in the chain is checked
where the walk meets it, on its own clip, before the next parent of the record above it. So in a
chain `edit-parent` for an earlier parent comes before the fault of a later parent's record, and
the mirror check of an earlier parent's record comes before `edit-parent` for a later parent.

**The clips[] entry of an edited clip.** An edited clip is a clips[] entry of the spec the way a
reused clip is: it names the cars, the people and the place of its parents, since the lines of
its look record come from that entry; its `price_usd` is 0. Under `--tryout-plan` it gives
`plan-missing`, as a reused clip does.

Known limits of the edit record:

- The record is a statement by the person named in `by`. The tool does not replay the steps and
  does not compare frames, so it does not prove that the clip came from the parents it names:
  any file is let in by a record that names paid, looked clips. What guards the picture is the
  clip look of the played clip. The mirror record is the exception: the clip of each mirror
  record of the chain is held to the frames of its parent (The mirror check, above).
- `reached=edit` in the spend report of `film:check` rests on that statement too. A parent the
  edit trimmed away, or whose frames lie past the frames the beat plays, counts.
- A recut does not ask the edit way again for a beat that is not named, as it asks no clip rule
  again there: the parent list of such a beat is carried from the old record.

## The record (film-cut/1)

`<slug>.cut.json` holds no time stamp:

- `schema`: `film-cut/1`. `film`: the slug. `spec_sha256`: the sha256 of the spec file.
  `width`, `height`, `fps`.
- `stream`: `profile`, `level`, `pix_fmt`, `color_range`, `color_space`, `color_transfer`,
  `color_primaries` (null where the first segment carries no tag) and `extradata_sha256`, as
  read on the first segment.
- `beats[]`, in cut order. Each beat: `n`, `kind`, `seconds`, `frames`, `start_frame` (0-based,
  in the picture), `source` (id or null; on a `two-shot` beat the top shot), `source_bottom`
  (the clips[] id of the bottom shot; a two-shot beat holds this key and no other kind does, so
  the record of a cut with no two-shot beat holds no `source_bottom`), `caption` (id or null),
  `watermark` (boolean; false on a screen beat), `inputs` (the sha256 of each input file that
  applies: `clip_sha256`, `clip_bottom_sha256` (the bottom clip of a two-shot beat),
  `screen_sha256`, `caption_sha256`, `card_logo_sha256`, `watermark_sha256`), `segment`
  (`beat-<n>.mp4`, under `seg/`) and `segment_sha256`. The schema stays `film-cut/1`.
- `clip_parents` (the edit way, above): the sha256 of each paid clip the clip of the beat is a
  free edit of, ascending, each once. A beat whose clip is an edited clip holds this key and no
  other beat does, so the record of a cut with no edited clip holds none. It sits on the beat
  and not in `inputs`.
- `clip_bottom_parents`: the same for the bottom clip of a two-shot beat; a two-shot beat whose
  bottom clip is an edited clip holds it and no other beat does.
- `picture`: `file` (`<slug>.picture.mp4`), `sha256` and `frames`.
- A recut only: `recut_of` (the sha256 of the record file of the cut it was cut from) and
  `recut_beats` (the beats that were built again).

`readCutRecord(dir)` and `verifyCut(dir)` of `video/filmCut.ts` are exported for the film check.

## verify

`film:cut verify --cut <dir>` reads the record, then:

1. Compares the sha256 of each segment and of the picture with the record. A segment or the
   picture that is missing, is a symlink or is not a plain file reads as missing.
2. Decodes the picture and the segments, in beat order (`ffmpeg -f framemd5`, one md5 per frame),
   and compares them frame by frame. This step runs also when the hashes agree, so a record
   edited to match a changed file still fails.

Exit 0 prints one stdout line: `FRAMES-IDENTICAL frames=<n>`. Exit 1 prints one line, the first
fault found:

| Line | The fault |
| --- | --- |
| `FRAMES-DIFFER file=<name> why=missing` | a segment or the picture is missing, a symlink or not a plain file |
| `FRAMES-DIFFER file=<name> why=sha256` | its sha256 is not the one in the record |
| `FRAMES-DIFFER frames picture=<p> segments=<s> record=<r>` | the three frame counts do not agree |
| `FRAMES-DIFFER frame=<k> beat=<n> picture=<md5> segment=<md5>` | frame `k` (0-based in the picture) differs |

## recut

`recut` reads the cut in `--from` first: its record (the rules of verify), then the sha256 of
each segment and of the picture against that record (`from-changed`). The spec has to be the
same film: slug, size, fps and the beat numbers in their order (`film-changed`).

- A beat named in `--beats` is built again with each check of a build and the paid clip gate,
  also when nothing changed; on a two-shot beat the gate reads both its clips. A number the
  spec does not hold refuses (`beat-unknown`). The edit way runs for a named beat too, with the
  `--clip-edits` of the run.
- A beat not named is kept byte for byte when its kind, seconds, frames, source, source_bottom,
  caption and watermark, and the sha256 of each of its input files read now from the input
  flags, equal the old record; else `beat-changed <n>`. The watermark is read normalized as the
  record writes it: false on a screen beat, whatever the spec holds there.
- A beat not named keeps its `clip_parents` and `clip_bottom_parents` from the old record.
- The new record holds `recut_of` and `recut_beats`. The `--from` folder is not touched.

Known limit: the paid clip gate runs on the named beats alone. An unchanged clip beat is held to
the old cut by the hash of its file: a passing look at the time of the old build is not asked
for again.

Known limit: a segment built again on another machine, or by another x264 than the one that built
the kept segments, can refuse with `seg-params`. Then build the whole film again.

## The check order of build and recut

The first refusal wins, and nothing is written in the out folder outside `.film-cut.part/` before
the last check passes (and `.film-cut.part/` is removed on a fault).

1. The command line (`usage`).
2. The out folder: `out-inside-repo`, `out-bad`, `out-exists`.
3. The spec: `spec-invalid`, `spec-not-passed`.
4. The film and the beats: `size-bad`, `fps-bad`, `beat-bad`, `kind-not-built`,
   `two-shot-size`, `id-bad`, `caption-on-screen`.
5. The flags a beat needs: `card-logo-missing`, `watermark-missing`, `caption-bad` (no
   `--captions`).
6. The files and their hashes: `clip-path`, `screen-path`, `clip-missing`, `screen-missing`,
   `caption-bad`, `card-logo-bad`, `watermark-bad`.
7. The paid clip gate, per clip of a clip beat and of a two-shot beat: `spend-missing`,
   `spend-unreadable`, `not-in-spend`, `spend-not-video`, `clip-not-looked`, `clip-look-stale`;
   then the edit way for a clip on no ok outcome line: `edit-record-bad`, `edit-step-not-free`,
   `edit-chain`, `edit-parent`, then the mirror check of each mirror record of the way, on the
   clip of that record (`edit-mirror-clip-missing`, `edit-mirror-parent-missing`,
   `edit-mirror-mismatch`, `mp4-bad`; for that check alone the system ffmpeg is looked up inside
   the gate, so `ffmpeg-missing` sits there too), and the clip's own `clip-look-stale` or
   `clip-not-looked`.
   A given `--clip-edits` is read first, before the spend files and whether or not the spec holds
   a clip beat: a folder that is not real refuses `edit-record-bad` there.
8. ffmpeg and the probes: `ffmpeg-missing`, `clip-bad`, `clip-short`, `screen-shape`,
   `screen-long`, `screen-short`.
9. The encode into `.film-cut.part/`, the read of the segments, the join, the frame compare, and
   the renames: `seg/`, the picture and last the record.

A recut reads `--from` after its out folder and its spec, and names `beat-unknown` and
`beat-changed` between steps 5 and 6.

## The code words

Each is the first word of a stderr line. `<n>` is a beat number, `<id>` an id.

| Code word | The fault |
| --- | --- |
| `usage` | no verb, a verb other than build, verify or recut, an unknown option, an option without a value or given twice (`--spend` may be given more than once), a missing required option, a `--beats` that is not a list of beat numbers used once |
| `spec-invalid` | a spec file that is missing or not JSON; a `watermark` on a clip, two-shot or card beat that is not a boolean |
| `spec-not-passed` | the spec does not pass `film:spec check`; the lines of that check follow on stderr |
| `size-bad` | `film.width` or `film.height` odd or not whole |
| `fps-bad` | `film.fps` not a whole number from 1 to 60 |
| `beat-bad` | a beat `n` that is not a whole number from 1 to 9999 (1.5 passes the spec check and refuses here); a `seconds` that makes no frame; a spec with no beat |
| `kind-not-built` | a beat of the `clip-inset` kind (`kind-not-built <n>`) |
| `two-shot-size` | a `two-shot` beat and a `film.height` that is not a multiple of 4, so its two windows would not both be even (`two-shot-size <n>`) |
| `id-bad` | a clips[] or captions[] id a beat names (`source`, `source_bottom`, `caption`) that is not lower-case letters, digits and dash (`../x`) |
| `caption-on-screen` | a `caption` on a screen beat (`caption-on-screen <n>`) |
| `card-logo-missing` | a card beat and no `--card-logo` |
| `watermark-missing` | `watermark: true` on a clip, two-shot or card beat and no `--watermark` (`watermark-missing <n>`) |
| `caption-bad` | a beat with a caption and no `--captions`; a caption PNG missing, not an 8-bit non-interlaced RGB or RGBA PNG, of another size than the film, or a symlink pointing out of `--captions` |
| `card-logo-bad` | the `--card-logo` file is not a PNG the reader takes, or is larger than the film |
| `watermark-bad` | the `--watermark` file is not a PNG the reader takes, or is wider than `width - 28` or taller than `height - 16` |
| `clip-path` | a clip file that is not a regular file, or whose real path lies outside `--clips` (a symlink pointing out of it) |
| `clip-missing` | `<source>.mp4` or `<source_bottom>.mp4` is not in `--clips` |
| `screen-path` | a screen file that is not a regular file, or whose real path lies outside `--screens` |
| `screen-missing` | `<source>.mp4` is not in `--screens` |
| `spend-missing` | a clip beat or a two-shot beat and `--spend` names no file |
| `spend-unreadable` | a named spend file that is absent, has no final newline, or holds a line that is not a JSON object |
| `not-in-spend` | no line of the `--spend` files with the sha256 of the clip file has kind `outcome` and status `ok` |
| `spend-not-video` | no such line has a service of the AI video group |
| `clip-not-looked` | no passing clip look record for the sha256 of the clip in `--clip-look`, or no `--clip-look` at all |
| `clip-look-stale` | the clip look record is of another checklist version, or of the four lines (`clip-look/1`) |
| `edit-record-bad` | `--clip-edits` does not name a real folder (missing, a symlink or a file); a record that is not a plain file (a symlink), that cannot be read, that is not JSON, is of another schema than `clip-free-edit/1`, whose `clip_sha256` is not the sha256 of its file name, whose `parents` is empty, holds an entry that is not 64 hex, the edited clip itself or a parent named twice, whose `steps` is empty or holds a step with no kind or a key of another name, or whose `by` is not a non-empty string; a mirror record that holds a second step, a second parent, or a step whose `of` is not the parent of the record (`edit-record-bad <sha256>.clipedit.json: ...`) |
| `edit-step-not-free` | a step of a kind outside the closed list, or one that holds a `service`, `attempt_id` or `cost_usd` key (`edit-step-not-free clip <id> sha256=<hex> step <k> ...`; steps are counted from 1) |
| `edit-parent` | a parent of an edit record that shows no ok outcome line of a video service (`edit-parent clip <id> parent sha256=<hex> not-in-spend` or `... spend-not-video`) or no passing clip look (`... clip-not-looked` or `... clip-look-stale`) |
| `edit-chain` | more than 3 edit records between the clip a beat plays and a paid clip, or a record that reaches a clip already read on its path (`edit-chain clip <id> sha256=<hex> ...`) |
| `edit-mirror-clip-missing` | no `*.mp4` file at the top of `--clips` has the sha256 of the clip of a mirror record deeper in the chain of records of the clip a beat plays (an edited clip, not the clip the beat plays): the check is refused, not skipped (`edit-mirror-clip-missing a clip of the edit chain of clip <id> sha256=<hex> is in no *.mp4 file of --clips`) |
| `edit-mirror-parent-missing` | no `*.mp4` file at the top of `--clips` has the sha256 of the parent of a mirror record (`edit-mirror-parent-missing clip <id> sha256=<hex> parent sha256=<hex> is in no *.mp4 file of --clips`); for a mirror record deeper in the chain of the played clip, `a clip of the edit chain of clip <id>` stands in place of `clip <id>` |
| `edit-mirror-mismatch` | the clip of a mirror record is not the flip of its parent within the floor: another size (`edit-mirror-mismatch clip <id> sha256=<hex> parent sha256=<hex> size=<w>x<h> parent_size=<w>x<h>`), another frame count (`... frames=<f> parent_frames=<f>`), or a lowest per-frame PSNR under 35 (`... psnr=<x> is under the floor 35`); the clip is the one the beat plays or, for a mirror record deeper in its chain of records, an edited clip of the chain, named `a clip of the edit chain of clip <id>` in place of `clip <id>` |
| `ffmpeg-missing` | no system ffmpeg on the machine |
| `clip-bad` | a clip ffprobe cannot read as video of whole frames (a file of text bytes), or one turned by a display matrix; the bottom clip of a two-shot beat is named by its own id |
| `clip-short` | a clip with fewer frames than its beat once its frames run at the film fps (`clip-short <source>` or `clip-short <source_bottom>`) |
| `screen-shape` | a screen mp4 ffprobe cannot read, of another size or rate than the film, or with other colour tags than the screen mp4 before it (`screen-shape screen <source> of beat <n> ...`) |
| `screen-long` | a screen mp4 with more frames than its beat (`screen-long <n>`) |
| `screen-short` | a screen mp4 with fewer frames than its beat (`screen-short <n>`) |
| `out-inside-repo` | the out folder is inside a repo checkout |
| `out-bad` | the out folder is missing, a symlink or a file |
| `out-exists` | the out folder already holds a record, a picture, a `seg/` or a staging folder; its bytes stay |
| `seg-params` | a segment whose stream fields differ from the first segment's, a field the probe does not print, or a size or rate that is not the film's (`seg-params <n> <field>`) |
| `encode-failed` | ffmpeg did not write a segment or the picture; a segment of another frame count than its beat; the picture does not decode to the frames of the segments; the staging folder is removed |
| `mp4-bad` | a segment or the picture that ffmpeg cannot decode in verify; the clip or the parent of a mirror record that cannot be read as video by ffprobe, or a psnr run that fails or prints no summary line |
| `record-bad` | a cut folder without exactly one `*.cut.json`, one that is not JSON of the schema `film-cut/1`, a `segment` other than `beat-<n>.mp4` (one with `..`, a slash or a backslash), a `picture.file` other than `<slug>.picture.mp4`, a sha256 that is not 64 hex, a beat of 0 frames, a beat `n` used twice, an `inputs` list or a `start_frame` that does not match; a `two-shot` beat with no `source_bottom` id or with no `clip_bottom_sha256` among its `inputs`; a `source_bottom` on a beat of another kind; a `clip_parents` or a `clip_bottom_parents` that is empty or holds an entry that is not 64 hex, a `clip_parents` on a card or a screen beat, or a `clip_bottom_parents` on a beat that is no two-shot |
| `from-changed` | a segment or the picture of `--from` whose sha256 is not the one in its record (`from-changed <name>`) |
| `film-changed` | the spec of a recut is not the film of the old cut: slug, size, fps or the beat numbers in order |
| `beat-unknown` | a number in `--beats` the spec does not hold (`beat-unknown <n>`) |
| `beat-changed` | a beat not named in `--beats` whose kind, seconds, frames, source, source_bottom, caption, watermark or input hashes differ from the old record (`beat-changed <n>`) |

The lines of build and recut, on stdout:

| Line | The statement |
| --- | --- |
| `film-cut beat=<n> kind=<kind> frames=<f> sha256=<hex>` | the segment of the beat was made or copied, with its frames and its sha256; `<kind>` is `card`, `clip`, `screen` or `two-shot` |
| `film-cut picture frames=<sum> sha256=<hex>` | the picture was joined, with the sum of the frames and its sha256 |
| `PASS film-cut` | the last line of a build or a recut that passed |

The lines of verify, on stdout:

| Line | The statement |
| --- | --- |
| `FRAMES-IDENTICAL frames=<n>` | each sha256 agrees and each of the `n` frames of the picture equals the frame of its segment |
| `FRAMES-DIFFER ...` | the first fault, in one of the four forms above |

## Not in this ticket

The `clip-inset` kind (refused); slow motion or a loop to stretch a short clip or a screen; a
held last frame on a screen beat; a caption on a screen beat; a fade on a card; sound
(`tools/clipSound.ts` stays the mix step); drawing captions or the logo; the flicker test of the
final film and the spend report (ticket a69-film-check); tying a clip to its spend line by
attempt id; changes to clip:edit, clip:look, film:spec, film:screens or film:budget.

Not in the edited-clip ticket: making the edit (clip:edit has no reverse step, and no command
makes such an edit: the edit record is written beside the edit by whoever made it); a replay of
the steps of a record; a frame compare of an edited clip with its parents outside the mirror
record; film:spec changes
(an edited clip is a clips[] entry the way a reused clip is); clip:look and clip:edit changes
(clip:edit does not know the edit record and takes an edited clip, which is on no spend line, as
a recorded clip); sound.

Not in the two-shot ticket: side-by-side (left and right) windows; windows of unequal height;
more than two shots; a screen or a card in a window; a crop place other than the centre; a start
offset, slow motion or a loop per clip; a drawn divider line or a label made by the tool; the
`clip-inset` kind; sound; the video 3 film spec itself.

Not in the mirror ticket: a flip about the horizontal axis; a mirror with a second step (a trim,
a scale: the shape rule of the mirror record refuses it); a frame check of the other step kinds;
making the flip (the edit record is written beside the flipped clip by whoever made it).
