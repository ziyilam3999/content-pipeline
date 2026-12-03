/**
 * Row A69 — thin CLI; the logic lives in adapters/stillLook.ts
 * (run with: npm run still:look -- ack and the options below).
 * Required:
 *   --still <file> — the start still a paid clip is made from (PNG or JPEG)
 *   --scene <car|no-car> — car: lines are answered yes or waived; no-car: the four car-only
 *     lines may also take na
 *   --answers <file> — JSON of line id to answer: yes, na or waived
 *   --by <name> — the person who looked at the still
 *   --out <dir> — the look folder the record is written to (outside any repo)
 * Optional:
 *   --waive <line id> --reason <text> — the fault on that line that the person accepts in
 *     writing (the pair may repeat; the answer of the line is waived)
 * The record is <still sha256>.look.json. video:tryout (--still, --last-still) and
 * video:gen (--first-frame, --ref) ask for it with --look <dir> before a paid call.
 */
import { runStillLook } from "../adapters/stillLook";

runStillLook(process.argv.slice(2)).then(
  (r) => {
    if (r.out) process.stdout.write(r.out);
    if (r.err) process.stderr.write(r.err);
    process.exitCode = r.code;
  },
  (e) => {
    process.stderr.write(`still-look: error: ${e instanceof Error ? e.message : String(e)}\n`);
    process.exitCode = 1;
  },
);
