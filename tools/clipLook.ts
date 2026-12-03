/**
 * Row A70 — thin CLI; the logic lives in video/clipLook.ts
 * (run with: npm run clip:look -- sheet or ack, and the options below).
 *
 * sheet makes the look of one AI clip: N frames taken across the whole clip, the frames tiled
 * in time order, and a sidecar with the frame times. ack writes the record of a person's look.
 * clip:edit (apply and check) asks for that record with --clip-look <dir> before a paid clip
 * enters the cut.
 *
 * Required:
 *   --clip <mp4> — the AI clip (its sha256 names the three outputs and the record)
 *   --spec <film-spec> — the film spec of the video; its clips[] item and cars[] are read
 *   --item <clip id> — the clips[] id of this clip
 *   --out <dir> — the look folder (outside any repo): the three outputs of sheet go here
 * Required by ack:
 *   --answers <file> — JSON of line id to answer: yes, na or waived
 *   --by <name> — the person who looked at the frames
 * Optional, ack:
 *   --waive <line id> --reason <text> — the fault on that line that the person accepts in
 *     writing (the pair may repeat; the answer of the line is waived)
 * sheet writes <clip sha256>.frames/, <clip sha256>.sheet.png and <clip sha256>.clipsheet.json;
 * ack needs that sidecar and writes <clip sha256>.cliplook.json in the same folder.
 */
import { runClipLook } from "../video/clipLook";

const r = runClipLook(process.argv.slice(2));
if (r.out) process.stdout.write(r.out);
if (r.err) process.stderr.write(r.err);
process.exitCode = r.code;
