# film screens: PNG steps to mp4, and the flicker check (A69)

A screens[] item of a film spec names the app screens of a beat as a list of PNG steps. The v2
screens were turned into video by hand scripts whose tables were code: the beat table of PNG steps
and the strip table of the flicker check. `film:screens build` makes one mp4 per screen from its
steps; `film:screens check` reads those mp4s and holds each still hold to the flicker rule of the
v2 script `t6_flicker.py`. In video 1 a scroll glow flickered above the buttons of a held screen.

The rules of a screens[] item beyond `id` and `car_text` live in this tool. `film:spec check`
(`docs/film-spec.md`) is unchanged: a spec can pass it and then be refused here.

The commands read files and run the local ffmpeg and the bundled ffprobe. They make no paid call
and no network request, and no PNG or mp4 lands in the repo.

## The two verbs

    npm run film:screens -- build --spec <file> --png <dir> --out <dir> [--watermark <png>]
    npm run film:screens -- check --spec <file> --png <dir> --mp4 <dir>

- `--spec <file>`: the `film-spec/1` file. Both verbs run `film:spec check` on it first.
- `--png <dir>`: the folder that holds the step PNGs. Each `png` path of a step is read under it.
- `--out <dir>` (build): where the mp4s go. A real folder outside any repo.
- `--watermark <png>` (build, optional): the pill put on each step PNG before the encode.
- `--mp4 <dir>` (check): the folder that holds the `<id>.mp4` of each screen, the `--out` of a build.

build exits 0 and prints one stdout line per screen:

    film-screens <id> frames=<sum of the frames of its steps> sha256=<hex of the mp4>

It writes `<id>.mp4` for each screens[] item and no other file. check exits 0 when each line is
`PASS flicker <id>`, 1 when a line is `FAIL`, and writes nothing.

A refusal exits 2 with one stderr line, the code word first. A spec that `film:spec check`
refuses prints `spec-not-passed` and the lines of that check, one per fault. On a refusal of
build the out folder is as it was: each input is checked before the first encode, an mp4 is
written under a staging name and renamed, and a failed encode removes what it wrote.

## A screens[] item

- `id`: lower-case letters, digits and dash. It names the output file `<id>.mp4`.
- `steps`: a list with at least one item, in time order. Each step is an object:
  - `png`: the step picture, a path under `--png`.
  - `seconds`: a number above 0 that makes at least one frame.
  - `moves`: optional, `true` when the screen moves in this step (a scroll, a sheet closing).
    Rule 2 below reads it, on a step that sits between two holds.
- `flicker_strip_y`: a whole number. The strip is the rows `y` to `y + 59` of the frame.
- `car_text`: as in `docs/film-spec.md`. This tool does not read it.

A `png` path is relative and ends `.png`. Its parts are joined by `/`, and each part holds
letters, digits, `.`, `_` and `-` only, with no `..` part: `home/scroll-up_2.png` passes. An
absolute path, a drive letter, a backslash, an empty part, a quote, a newline or a control
character refuses. The real path of the file (symlinks followed) lies inside the real path of
`--png`; a symlink that points out of it refuses.

Other keys of a screens[] item or of a step are not read.

## Frames

- `film.width` and `film.height` are even whole numbers: the encode is yuv420p.
- `film.fps` is a whole number from 1 to 60.
- The frames of a step are `seconds x fps` rounded; a half rounds up. At 30 fps, 0.05 s is 2
  frames and 0.15 s is 5. A step that rounds to no frame refuses (0.01 s at 30 fps); it is not
  stretched to one frame, as the v2 script did. The v2 script rounded a half to even.
- A step PNG has the width and height of the film. One of another size refuses; it is not scaled.

## The PNG reader

Each step PNG is read with `decodePng` of `video/pngProbe.ts`, by build and by check, before the
first encode. The read gives the size and the strip pixels of the PNG rule. The reader takes an
8-bit, non-interlaced PNG of colour type 2 (RGB) or 6 (RGBA) only. A file that is not a PNG by its
first bytes, a PNG cut short, a palette (colour type 3) PNG, a 16-bit PNG and an interlaced PNG
refuse with `png-bad`.

## The flicker rule

A held screen must decode to the same pixels each frame. Two constants, in the code and here:

- STRIP_H = 60: the height of the strip, the rows `flicker_strip_y` to `flicker_strip_y + 59`.
- HOLD_MIN_S = 0.3: a step of at least this many seconds is a hold.

check reads the size, the frame rate and the frame count of each mp4 with the bundled ffprobe,
then takes the strip of each decoded frame as luma (`crop=<width>:60:0:<y>,format=gray`, with the
system ffmpeg). The rule is one function over luma strips, `flickerFaults` of
`video/filmScreens.ts`, so it runs without ffmpeg on strips given to it.

1. In a hold, each frame after the first has 0 changed luma pixels against the first frame of the
   hold. One changed pixel fails: `FAIL flicker <id> step <k> frame <n> changed <px>`. The step
   `k` is counted from 0, and `n` is the first changed frame of the hold, counted from 0.
2. Two holds in a row are compared by the strips of their source PNGs: 0 changed pixels. A
   difference fails even when each mp4 hold passes: `FAIL flicker <id> png-pair <k1>-<k2> changed <px>`.
   Only a step marked `moves` that sits between the two holds ends the run: the holds on each
   side of it are not a pair. A short step not marked `moves` (a tap ring of 0.2 s) keeps the run.

A step of exactly 0.3 s at 30 fps (9 frames) is a hold. A step marked `moves` that is 0.3 s or
longer is a hold too: rule 1 holds for it, and by rule 2 it is a pair with the hold before it and
with the hold after it. The mark on a hold itself ends no run, as in the v2 script, where the
moving-name reset sits in the not-a-hold branch alone.

Known limit: a change outside the strip passes. The strip is where the buttons of the app screen
sit; what moves above it is for the eye.

## The encode

The settings are one exported constant, `SCREENS_ENCODE` of `video/filmScreens.ts`, kept from the
v2 script `make_mp4s.py`:

- libx264, `-qp 14` (a fixed QP), `-preset slow`, `-bf 0` (no B-frames), yuv420p.
- `-force_key_frames` names the first frame of each step, so a cut can start at a step.
- No `-crf` and no colour tag (`-colorspace`, `-color_primaries`, `-color_trc`,
  `-color_range`): with them held frames moved.

x264 writes its settings into the stream (`rc=cqp`, `qp=14`, `bframes=0`), and a test reads them
back from the mp4. The filters build runs are `trim`, `setpts`, `setsar`, `concat` and `format`,
and `overlay` when a pill is given. check runs `crop` and `format`.

Same input, same bytes: two builds of one spec, the same PNGs and the same options give mp4s of
equal sha256 on one machine with one ffmpeg. The mp4 holds no time stamp. Another x264 thread
count gives other bytes with equal frames, so across machines the check is the statement, not the
sha256.

## The watermark

With `--watermark <png>` the pill is put on each step PNG before the encode, not laid over a made
mp4: at `x = width - w - 28`, `y = 16`, with the alpha of the PNG. An opaque pill covers the
picture; a pill of half alpha blends the two colours. The mp4s are the only files in the out
folder; no watermarked PNG is written.

- The pill is an 8-bit, non-interlaced RGB or RGBA PNG that `decodePng` reads, at most
  `width - 28` px wide and `height - 16` px tall. Else `watermark-bad`.
- The `watermark` key is read on the `screen` beats of each screen, and only there. A beat with
  no key reads as false. A value that is not a boolean refuses with `spec-invalid`.
- Screen beats of one screen whose flags differ (one true, one false or with no key) refuse with
  `watermark-mixed <id>`, with or without `--watermark`.
- With `--watermark`: a screen beat with `watermark: false`, or with no key, refuses with
  `watermark-clash <id>`.
- Without `--watermark`: a screen beat with `watermark: true` refuses with `watermark-missing <id>`.
- A screen with no screen beat has no flag to read: its build goes on, with or without `--watermark`.

A screen used as the `inset_screen` of a `clip-inset` beat is not read for the flag: `film:cut`
puts the pill on the whole frame there, and this tool builds that screen without one unless
`--watermark` is given.

`check` has no `--watermark` option and does not read the flag.

## The code words

Each is the first word of a stderr line. `<id>` is the screen id, `<k>` a step counted from 0,
`<png>` the path as the spec holds it.

| Code word | The fault |
| --- | --- |
| `usage` | no verb, a verb other than build or check, an unknown option, an option without a value or given twice, a missing `--spec`, `--png`, `--out` (build) or `--mp4` (check) |
| `spec-invalid` | a spec file that is missing or not JSON (`spec-invalid <file> is not readable JSON`); a screen beat whose `watermark` is not a boolean |
| `spec-not-passed` | the spec does not pass `film:spec check`; the lines of that check follow on stderr |
| `size-bad` | `film.width` or `film.height` odd or not whole |
| `fps-bad` | `film.fps` not a whole number from 1 to 60 (29.97, 0.5, 120) |
| `screen-id-bad` | a screens[] id that is not lower-case letters, digits and dash (`../x`, `A b`) |
| `screen-empty` | a screen with no `steps` or an empty list |
| `step-bad` | a step whose `seconds` is missing, 0, negative, not a number, or rounds to no frame; a step whose `moves` is not a boolean (`step-bad <id> <k>`) |
| `png-path` | a `png` that is absolute, holds a `..` part, a drive letter, a backslash or an empty part, does not end `.png`, or holds a quote, a newline or a control character; a PNG whose real path lies outside `--png` (`png-path <id> <k>`) |
| `strip-bad` | `flicker_strip_y` missing, not whole, below 0, or with `y + 60` above `film.height` |
| `png-missing` | a step naming a PNG that is not in `--png` (`png-missing <id> <png>`) |
| `png-bad` | a step PNG the reader refuses (`png-bad <id> <png>`) |
| `png-size` | a step PNG of another size than the film (`png-size <id> <png> <w>x<h>`) |
| `out-inside-repo` | the out folder is inside a repo checkout |
| `out-bad` | the out folder is missing, a symlink or a file |
| `out-exists` | `<id>.mp4` is already in the out folder; its bytes stay |
| `watermark-bad` | the `--watermark` file is not a PNG the reader takes, or is wider than `width - 28` or taller than `height - 16` |
| `watermark-mixed` | screen beats of one screen differ on `watermark` |
| `watermark-clash` | `--watermark` is given and a screen beat of the screen has no `watermark: true` |
| `watermark-missing` | a screen beat asks for the watermark and `--watermark` is not given |
| `ffmpeg-missing` | no system ffmpeg on the machine |
| `encode-failed` | ffmpeg did not write the mp4 of a screen; the out folder holds no mp4 and no staging file |
| `mp4-missing` | a screen has no `<id>.mp4` in `--mp4` |
| `mp4-bad` | an `<id>.mp4` that ffprobe cannot read as video of whole frames, or that gives another count of frames than its shape says: cut short, a text file |

The lines of check, on stdout:

| Line | The statement |
| --- | --- |
| `PASS flicker <id>` | the shape is the spec's and the two rules found no changed pixel |
| `FAIL flicker <id> step <k> frame <n> changed <px>` | rule 1: frame `n` of hold `k` differs from the first frame of the hold inside the strip, by `px` pixels |
| `FAIL flicker <id> png-pair <k1>-<k2> changed <px>` | rule 2: the source PNGs of hold `k1` and hold `k2` differ inside the strip, by `px` pixels |
| `FAIL shape <id> frames` | the mp4 has another frame count than the sum of the frames of its steps |
| `FAIL shape <id> size` | the mp4 has another width or height than the film |
| `FAIL shape <id> fps` | the mp4 has another frame rate than `film.fps` |

A screen with a `FAIL shape` line is not decoded for the rules: its frames do not line up with
the steps.

## Not in this ticket

Drawing the screens (the screen harness stays outside the repo); fitting a screen to the seconds
of its beat, hold or loop, and the join (the film cut); the flicker part of the final film; the
chip overlay of a v2 beat; reading the words a PNG shows, an open gap with no ticket.
