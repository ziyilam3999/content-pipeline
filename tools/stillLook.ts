/**
 * Row A69 — thin CLI; the logic lives in adapters/stillLook.ts
 * (run with: npm run still:look -- sheet or ack, and the options below).
 *
 * sheet (A70) sets a still beside the film's reference still of its place and of each person
 * it shows, in --out, and writes <still sha256>.refsheet.json there. ack writes the record
 * of a person's look; an item with a reference needs its sheet in the look folder first.
 *
 * Options:
 *   --still <file> — the start still a paid clip is made from (PNG or JPEG)
 *   --spec <film-spec> — the film spec of the video; its stills[] item is read
 *   --item <still id> — the stills[] id of this still
 *   --out <dir> — the look folder (outside any repo): sheet writes its pictures and the
 *     refsheet there, ack writes the record there and reads the sheet from there
 *   --still-look <dir> — sheet: the still look folder that holds the records of the reference stills
 *   --place-ref <file> — sheet, when the item's place has a reference: the place reference still
 *   --cast-ref <person id>=<file> — sheet, one per person the item has to match: their reference still
 *   --scene <car|no-car> — ack: the scene the spec gives the item
 *   --answers <file> — ack: JSON of line id to answer: yes, na or waived
 *   --by <name> — ack: the person who looked at the still
 *   --waive <line id> --reason <text> — ack, optional: the fault on that line that the person
 *     accepts in writing (the pair may repeat; the answer of the line is waived)
 * The record is <still sha256>.look.json. video:tryout (--still, --last-still) and
 * video:gen (--first-frame, --ref) ask for it with --look <dir> before a paid call.
 */
import { runStillLook } from "../adapters/stillLook";

const r = runStillLook(process.argv.slice(2));
if (r.out) process.stdout.write(r.out);
if (r.err) process.stderr.write(r.err);
process.exitCode = r.code;
