/**
 * Row A69 — thin CLI; the logic lives in video/filmScreens.ts
 * (run with: npm run film:screens -- build or check, and the options below).
 *
 * build makes one mp4 per screens[] item of a film spec from its PNG steps; check holds
 * the still holds of those mp4s to the flicker rule. docs/film-screens.md holds the rules.
 *
 * Required by both:
 *   --spec <file> — the film-spec/1 file; a spec film:spec check refuses is refused here too
 *   --png <dir> — the folder that holds the step PNGs of the screens (each `png` path is read under it)
 * Required by build:
 *   --out <dir> — a real folder outside any repo; one <id>.mp4 per screen is written here
 * Optional, build:
 *   --watermark <png> — the pill put on each step PNG before the encode
 * Required by check:
 *   --mp4 <dir> — the folder that holds the <id>.mp4 of each screen (the --out of a build)
 */
import { runFilmScreens } from "../video/filmScreens";

const r = runFilmScreens(process.argv.slice(2));
if (r.out) process.stdout.write(r.out);
if (r.err) process.stderr.write(r.err);
process.exitCode = r.code;
