/**
 * Row A52 — thin CLI; the logic lives in adapters/runway.ts
 * (run with: npm run video:tryout -- and the options below).
 * Required:
 *   --plan <file> — the run plan (tools/runway-tryout-plan.json)
 *   --out <dir> — where a live run writes the clip
 *   --ledger <file> — the spend record
 *   --ceiling-usd <n> — a ceiling on the total of the spend record for this run (at most
 *     PAID_SPEND_CAP_USD of adapters/videogen.ts)
 * Optional:
 *   --clip <id> — one clip of the plan
 *   --still <file> — the still image of an image_to_video clip
 *   --last-still <file> — the last frame of an image_to_video clip whose model the plan lists
 *     with last_frame true (needs --clip and --still; given once)
 *   --look <dir> — the folder of the look records (npm run still:look); a --live run from a
 *     still refuses until each still sent has a passing record there (A69)
 *   --timeout-seconds <n> — the limit of each call and of the poll (default 900)
 *   --live — send the one call (needs --clip)
 *   --spec <file> — the film spec of the video (A69); a --live run needs it, a dry run goes without
 * Dry run is the default: it reads no key, sends nothing and writes nothing.
 */
import { runRunwayTryout } from "../adapters/runway";

runRunwayTryout(process.argv.slice(2)).then(
  (r) => {
    if (r.out) process.stdout.write(r.out);
    if (r.err) process.stderr.write(r.err);
    process.exitCode = r.code;
  },
  (e) => {
    process.stderr.write(`runway: error: ${e instanceof Error ? e.message : String(e)}\n`);
    process.exitCode = 1;
  },
);
