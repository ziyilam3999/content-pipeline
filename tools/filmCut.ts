/**
 * Row A69 — thin CLI; the logic lives in video/filmCut.ts
 * (run with: npm run film:cut -- build, verify or recut, and the options below).
 *
 * build makes one silent picture of the beats of a film spec, one segment per beat joined by
 * stream copy, with a record of the cut. verify compares the frames of the picture with the
 * segments. recut builds some beats again and keeps the other segments byte for byte, in a new
 * folder. docs/film-cut.md holds the rules and the code words.
 *
 * Required by build and recut:
 *   --spec <file> — the film-spec/1 file; a spec film:spec check refuses is refused here too
 *   --clips <dir> — the folder that holds <clips[] id>.mp4
 *   --screens <dir> — the folder that holds the <screens[] id>.mp4 of film:screens build
 *   --out <dir> — a real folder outside any repo; seg/, <slug>.picture.mp4 and <slug>.cut.json go here
 * Optional, by build and recut:
 *   --spend <file> — a JSON-lines file of the spend record; it may be given more than once. A clip beat needs one
 *   --clip-look <dir> — the folder of the clip look records; a clip beat needs a passing one
 *   --captions <dir> — the folder that holds <captions[] id>.png, each of the film size
 *   --card-logo <png> — the logo of each card beat
 *   --watermark <png> — the pill of each clip or card beat with watermark true
 *   --clip-edits <dir> — the folder of the edit records (clip-free-edit/1) of the clips that are
 *                        free edits of paid clips; when given, it has to be a real folder
 * Required by verify:
 *   --cut <dir> — the --out of a build or a recut
 * Required by recut alone:
 *   --from <cut dir> — the --out of the cut whose other segments are kept
 *   --beats <n,n,..> — the beats to build again
 */
import { runFilmCut } from "../video/filmCut";

const r = runFilmCut(process.argv.slice(2));
if (r.out) process.stdout.write(r.out);
if (r.err) process.stderr.write(r.err);
process.exitCode = r.code;
