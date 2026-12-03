/**
 * Row A69 — thin CLI; the check lives in video/filmSpec.ts
 * (run with: npm run film:spec -- check --spec <file> [--still-plan <file>] [--tryout-plan <file>]).
 * Reads the spec and, when given, the still:edit and video:tryout plan files. Writes nothing,
 * sends nothing, reads no key and no spend record.
 */
import { runFilmSpec } from "../video/filmSpec";

const r = runFilmSpec(process.argv.slice(2));
if (r.out) process.stdout.write(r.out);
if (r.err) process.stderr.write(r.err);
process.exitCode = r.code;
