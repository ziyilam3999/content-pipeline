/**
 * Row A69 — thin CLI; the logic lives in adapters/filmBudget.ts
 * (run with: npm run film:budget -- room --spec <file> (--item <id> | --price <usd>)).
 * A free pre-check: it reads the spec and the spend file, writes nothing, sends nothing
 * and reads no key.
 */
import { runFilmBudget } from "../adapters/filmBudget";

const r = runFilmBudget(process.argv.slice(2));
if (r.out) process.stdout.write(r.out);
if (r.err) process.stderr.write(r.err);
process.exitCode = r.code;
