/**
 * Row A69 — thin CLI; the logic lives in video/filmCheck.ts
 * (run with: npm run film:check -- and the options below).
 *
 * One free check of a finished film against its spec and the record of its cut: the shape of
 * the film, the cut record against the spec (the frames hole film:cut verify leaves), the
 * film equal to the cut picture frame by frame, the flicker rule of film:screens on the frames
 * of each screen beat, the spend total under the cap of the spec, and a report of the paid
 * clips that did not reach the film. docs/film-check.md holds the rules and the code words.
 *
 * Required:
 *   --spec <file> — the film-spec/1 file; a spec film:spec check refuses is refused here too
 *   --film <mp4> — the finished film: the cut picture with its sound track, read only
 *   --cut <dir> — the --out of a film:cut build or recut
 * Optional:
 *   --spend <file> — a JSON-lines file of the spend record; it may be given more than once
 *                    (older lines move to archive files: a reused clip is found there)
 *   --clip-edits <dir> — the folder of the edit records (clip-free-edit/1) the build of the cut
 *                        read, for the clips that are free edits of paid clips; when given, it has
 *                        to be a real folder
 *   --clips <dir> — the folder of the clips (the --clips of the build). It is read only when a
 *                  clip of the cut went in by a mirror record (clip-free-edit/1, one mirror step
 *                  of one parent): the clip of each mirror record of the way, the clip of the cut
 *                  or an edited clip of its chain of records, is held to the frames of its parent
 *                  again, both found by sha256 among the *.mp4 files of the folder
 */
import { runFilmCheck } from "../video/filmCheck";

const r = runFilmCheck(process.argv.slice(2));
if (r.out) process.stdout.write(r.out);
if (r.err) process.stderr.write(r.err);
process.exitCode = r.code;
