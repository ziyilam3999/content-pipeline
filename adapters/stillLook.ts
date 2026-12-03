/**
 * Row A69 — the still look: a record that a named person looked at a start still under the
 * six look lines, and the gate that asks video:tryout and video:gen for that record before a
 * paid clip from the still. Thin CLI: tools/stillLook.ts (npm run still:look, verb ack).
 *
 * One record per still: <still sha256>.look.json in a folder outside any repo. A live run
 * that sends a still (video:tryout --still and --last-still, video:gen --first-frame and
 * --ref) reads it from --look <dir> and refuses while the still has no passing record. The
 * record is a claim by a named person at a time: it does not prove a look. The checklist
 * version is computed from the line texts, so a change of a line makes old records stale.
 */

import * as crypto from "crypto";
import * as fs from "fs";
import * as path from "path";

import { Refusal } from "./videogen";
import { pathInsideRepo } from "../video/clipIntake";

// ── the checklist ───────────────────────────────────────────────────────────────────────

export const LOOK_SCHEMA = "still-look/1";
export const LOOK_FILE_SUFFIX = ".look.json";

export type LookScene = "car" | "no-car";
export type LookAnswer = "yes" | "na" | "waived";

export interface LookLine {
  id: string;
  text: string;
  /** The line is about the car: with scene no-car it takes na. */
  carOnly: boolean;
}

/** The six look lines. docs/getspace-still-look.md holds the same six texts and marks. */
export const LOOK_LINES: readonly LookLine[] = Object.freeze([
  { id: "S1", text: "The driver sits on the right side of the car.", carOnly: true },
  { id: "S2", text: "The car is parked in a full row of cars, not alone.", carOnly: true },
  { id: "S3", text: "The car door has room to open: no pillar and no car right at it.", carOnly: true },
  { id: "S4", text: "No logo, badge or readable text is in the picture.", carOnly: false },
  { id: "S5", text: "The car body is whole: nothing shows through it and no part is missing.", carOnly: true },
  { id: "S6", text: "No licence plate can be read and no real person is shown.", carOnly: false },
]);

/** First 12 hex of the sha256 of the line texts joined by LF (no id, no trailing LF). */
export function checklistVersion(lines: readonly LookLine[] = LOOK_LINES): string {
  return crypto
    .createHash("sha256")
    .update(lines.map((l) => l.text).join("\n"), "utf8")
    .digest("hex")
    .slice(0, 12);
}

/** The checklist version of LOOK_LINES as this code holds it. */
export const LOOK_CHECKLIST_VERSION: string = checklistVersion();

// ── small JSON helpers ─────────────────────────────────────────────────────────────────

type Json = Record<string, unknown>;
const asObj = (v: unknown): Json => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Json) : {});
const asStr = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);

// ── the answer rules (the ack and the gate share them) ─────────────────────────────────

/**
 * Why a scene, a set of answers and a list of waivers do not pass: the text of the first
 * fault, naming the line. Null when they pass.
 */
export function lookFault(scene: unknown, answers: unknown, waived: unknown, lines: readonly LookLine[] = LOOK_LINES): string | null {
  if (scene !== "car" && scene !== "no-car") return `the scene ${String(scene)} is not car or no-car`;
  if (typeof answers !== "object" || answers === null || Array.isArray(answers)) {
    return "the answers are not an object of line id to answer";
  }
  const a = answers as Json;
  const known = new Set(lines.map((l) => l.id));
  for (const id of Object.keys(a)) {
    if (!known.has(id)) return `line ${id} is not a line of the checklist`;
  }
  const waivers = new Map<string, { by: string; reason: string }>();
  if (Array.isArray(waived)) {
    for (const w of waived) {
      const o = asObj(w);
      const line = asStr(o.line);
      if (line === undefined || !known.has(line)) return `line ${String(o.line)} is not a line of the checklist`;
      if (waivers.has(line)) return `line ${line}: a waive is given twice`;
      waivers.set(line, { by: (asStr(o.by) ?? "").trim(), reason: (asStr(o.reason) ?? "").trim() });
    }
  }
  for (const l of lines) {
    const v = a[l.id];
    const value = typeof v === "string" ? v.trim() : "";
    if (v === undefined || value === "") return `line ${l.id}: the answer is missing`;
    // a no stops here with any other word: a no cannot pass, a fault accepted goes down as a waiver
    if (value !== "yes" && value !== "na" && value !== "waived") {
      return `line ${l.id}: the answer "${value}" is not yes, na or waived`;
    }
    if (value === "na" && !l.carOnly) return `line ${l.id}: na is taken on a line that is not car-only`;
    if (value === "na" && scene === "car") return `line ${l.id}: na is taken with scene car`;
    const w = waivers.get(l.id);
    if (value === "waived" && w === undefined) return `line ${l.id}: waived with no waive and reason for it`;
    if (w === undefined) continue;
    if (value !== "waived") return `line ${l.id}: a waive is given but the answer is ${value}`;
    if (w.reason === "") return `line ${l.id}: the waive holds no reason`;
    if (w.by === "") return `line ${l.id}: the waive holds no by name`;
  }
  return null;
}

// ── the record ─────────────────────────────────────────────────────────────────────────

export interface LookWaiver {
  line: string;
  by: string;
  reason: string;
}

export interface LookRecord {
  schema: string;
  still_sha256: string;
  checklist_version: string;
  scene: LookScene;
  answers: Record<string, LookAnswer>;
  waived: LookWaiver[];
  by: string;
  time: string; // UTC ISO
}

export const lookFileName = (sha: string): string => `${sha}${LOOK_FILE_SUFFIX}`;

/** The record of one still passes: a named person at a time, and answers that follow the rules. */
export function recordPasses(raw: unknown, lines: readonly LookLine[] = LOOK_LINES): string | null {
  const o = asObj(raw);
  if (typeof o.by !== "string" || o.by.trim() === "") return "the record names no person (by)";
  if (typeof o.time !== "string" || o.time.trim() === "") return "the record holds no time";
  return lookFault(o.scene, o.answers, o.waived, lines);
}

// ── the gate (one function for both adapters) ──────────────────────────────────────────

export type LookVerdict =
  | { state: "ok"; version: string }
  | { state: "missing" }
  | { state: "stale"; recordVersion: string };

/**
 * Read the look record of one still sha256 in the look folder and judge it by content.
 * missing: no --look folder, no record file, a record of another schema or still, or one
 * whose answers do not pass. stale: a record of another checklist version.
 */
export function checkLook(lookDir: string | undefined, sha: string, lines: readonly LookLine[] = LOOK_LINES): LookVerdict {
  if (lookDir === undefined) return { state: "missing" };
  let bytes: Buffer;
  try {
    bytes = fs.readFileSync(path.join(lookDir, lookFileName(sha)));
  } catch {
    return { state: "missing" };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(bytes.toString("utf8"));
  } catch {
    return { state: "missing" };
  }
  const o = asObj(raw);
  if (o.schema !== LOOK_SCHEMA || o.still_sha256 !== sha) return { state: "missing" };
  const version = checklistVersion(lines);
  if (o.checklist_version !== version) return { state: "stale", recordVersion: String(o.checklist_version) };
  if (recordPasses(o, lines) !== null) return { state: "missing" };
  return { state: "ok", version };
}

/** The refusal a live run throws for one image with this verdict; null when the record passes. */
export function lookRefusal(what: string, sha: string, v: LookVerdict): Refusal | null {
  if (v.state === "ok") return null;
  if (v.state === "stale") {
    return new Refusal(
      "look-stale",
      `${what} sha256=${sha}: its look record holds checklist version ${v.recordVersion}, this code holds ${LOOK_CHECKLIST_VERSION}; ` +
        "look at it again and ack it under the current lines",
    );
  }
  return new Refusal(
    "still-not-looked",
    `${what} sha256=${sha}: no passing look record. Look at it under the six lines, then run: ` +
      "npm run still:look -- ack --still <file> --scene <car|no-car> --answers <file> --by <name> --out <look folder>",
  );
}

// ── the ack verb ───────────────────────────────────────────────────────────────────────

const ACK_FLAGS = new Set(["--still", "--scene", "--answers", "--by", "--out"]);

export interface AckArgs {
  still: string;
  scene: string;
  answersFile: string;
  by: string;
  out: string;
  waivers: { line: string; reason: string }[];
}

const ACK_USAGE =
  "npm run still:look -- ack --still <file> --scene <car|no-car> --answers <file> --by <name> --out <dir> " +
  "[--waive <line id> --reason <text>]...";

export function parseAckArgs(argv: string[]): AckArgs {
  if (argv[0] !== "ack") throw new Refusal("usage", `unknown verb ${argv[0] ?? "(none)"}: ${ACK_USAGE}`);
  const vals: Record<string, string> = {};
  const waivers: { line: string; reason: string }[] = [];
  for (let i = 1; i < argv.length; i++) {
    const k = argv[i];
    if (k === "--waive") {
      const line = argv[i + 1];
      if (!line || line.startsWith("--")) throw new Refusal("usage", `bad or incomplete argument --waive: ${ACK_USAGE}`);
      // the pair is read together: --waive <line id> --reason <text>
      if (argv[i + 2] !== "--reason") throw new Refusal("look-not-passed", `line ${line}: --waive with no --reason`);
      const reason = argv[i + 3];
      waivers.push({ line, reason: reason === undefined ? "" : reason });
      i += 3;
      continue;
    }
    if (!ACK_FLAGS.has(k) || i + 1 >= argv.length) throw new Refusal("usage", `bad or incomplete argument ${k}: ${ACK_USAGE}`);
    if (k in vals) throw new Refusal("usage", `${k} is given twice`);
    vals[k] = argv[++i];
  }
  for (const req of ["--still", "--scene", "--answers", "--out"]) {
    if (!vals[req]) throw new Refusal("usage", `missing required argument ${req}`);
  }
  if (vals["--by"] === undefined) throw new Refusal("usage", "missing required argument --by");
  if (vals["--by"].trim() === "") throw new Refusal("usage", "--by must name the person who looked at the still");
  if (vals["--scene"] !== "car" && vals["--scene"] !== "no-car") {
    throw new Refusal("usage", `--scene ${vals["--scene"]} is not car or no-car`);
  }
  return {
    still: vals["--still"],
    scene: vals["--scene"],
    answersFile: vals["--answers"],
    by: vals["--by"].trim(),
    out: vals["--out"],
    waivers,
  };
}

/** The look folder: a real folder outside any repo (the record and the still are not committed). */
export function checkLookOutFolder(p: string): string {
  if (pathInsideRepo(path.resolve(p))) {
    throw new Refusal("out-inside-repo", `look folder ${p} is inside a repo; keep look records outside it`);
  }
  let st: fs.Stats;
  try {
    st = fs.lstatSync(p);
  } catch {
    throw new Refusal("out-bad", `look folder ${p} is missing`);
  }
  if (st.isSymbolicLink()) throw new Refusal("out-bad", `look folder ${p} is a symlink`);
  if (!st.isDirectory()) throw new Refusal("out-bad", `look folder ${p} is not a folder`);
  const real = fs.realpathSync(p);
  if (pathInsideRepo(real)) throw new Refusal("out-inside-repo", `look folder ${p} is inside a repo; keep look records outside it`);
  return real;
}

/** PNG or JPEG by the first bytes; the sha256 is of the whole file, as the paid call sends it. */
export function readLookStill(file: string): { sha: string } {
  let bytes: Buffer;
  try {
    bytes = fs.readFileSync(file);
  } catch {
    throw new Refusal("input-missing", `still ${file} is not readable`);
  }
  const png = bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  const jpg = bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (!png && !jpg) throw new Refusal("input-not-image", `still ${file} is neither PNG nor JPEG`);
  return { sha: crypto.createHash("sha256").update(bytes).digest("hex") };
}

export interface CliResult {
  code: number;
  out: string;
  err: string;
}

/** Write the look record of one still; a refusal throws before the file is written. */
export function ackLook(a: AckArgs): CliResult {
  const outReal = checkLookOutFolder(a.out);
  const { sha } = readLookStill(a.still);
  let answersText: string;
  try {
    answersText = fs.readFileSync(a.answersFile, "utf8");
  } catch {
    throw new Refusal("input-missing", `answers file ${a.answersFile} is not readable`);
  }
  let answers: unknown;
  try {
    answers = JSON.parse(answersText);
  } catch {
    throw new Refusal("look-not-passed", `answers file ${a.answersFile} is not JSON`);
  }
  const fault = lookFault(a.scene, answers, a.waivers.map((w) => ({ line: w.line, by: a.by, reason: w.reason })));
  if (fault !== null) throw new Refusal("look-not-passed", fault);

  const record: LookRecord = {
    schema: LOOK_SCHEMA,
    still_sha256: sha,
    checklist_version: LOOK_CHECKLIST_VERSION,
    scene: a.scene as LookScene,
    answers: Object.fromEntries(
      LOOK_LINES.map((l) => [l.id, String((answers as Json)[l.id]).trim() as LookAnswer]),
    ),
    waived: a.waivers.map((w) => ({ line: w.line, by: a.by, reason: w.reason.trim() })),
    by: a.by,
    time: new Date().toISOString(),
  };
  const file = path.join(outReal, lookFileName(sha));
  fs.writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`);
  return { code: 0, out: `still-look: wrote ${file} still-sha256=${sha} checklist-version=${LOOK_CHECKLIST_VERSION}\n`, err: "" };
}

function msg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Parse and run the one verb (ack); a refusal is exit 2 with one line. */
export async function runStillLook(argv: string[]): Promise<CliResult> {
  try {
    return ackLook(parseAckArgs(argv));
  } catch (e) {
    if (e instanceof Refusal) return { code: 2, out: "", err: `${e.message}\n` };
    return { code: 1, out: "", err: `still-look: error: ${msg(e)}\n` };
  }
}
