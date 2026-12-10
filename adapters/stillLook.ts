/**
 * Row A69 — the still look: a record that a named person looked at a start still under the
 * look lines, and the gate that asks video:tryout and video:gen for that record before a
 * paid clip from the still. Thin CLI: tools/stillLook.ts (npm run still:look, verbs sheet
 * and ack).
 *
 * One record per still: <still sha256>.look.json in a folder outside any repo. A live run
 * that sends a still (video:tryout --still and --last-still, video:gen --first-frame and
 * --ref) reads it from --look <dir> and refuses while the still has no passing record. The
 * record is a claim by a named person at a time: it does not prove a look. The checklist
 * version is computed from the line texts, so a change of a line makes old records stale.
 *
 * A70 (ticket 8b): a still of a place, or that shows a made-up person, is looked beside the
 * film's reference still of that place or person. `sheet` puts them side by side and ties
 * each reference to its one passing record; the ack re-runs the tie and writes the reference
 * sha256 values into the record (still-look/2). video/clipLook.ts reads the same lines for C3,
 * C6 and C7.
 */

import { spawnSync } from "child_process";
import * as crypto from "crypto";
import * as fs from "fs";
import * as path from "path";

import { Refusal } from "./videogen";
import { pathInsideRepo, resolveProbeTool } from "../video/clipIntake";
import { PLACES, SLUG_RE, checkFilmSpec, shotFacts, type ShotFacts } from "../video/filmSpec";
import { hasSystemFfmpeg, resolveSystemFfmpeg } from "../video/contactSheet";

// ── the checklist ───────────────────────────────────────────────────────────────────────

export const LOOK_SCHEMA = "still-look/2";
/** The record of the six lines (A69): one of it reads as stale. */
export const LOOK_SCHEMA_OLD = "still-look/1";
export const REFSHEET_SCHEMA = "still-refsheet/1";
export const LOOK_FILE_SUFFIX = ".look.json";

export type LookScene = "car" | "no-car";
export type LookAnswer = "yes" | "na" | "waived";
/** Where na is taken on a line: car-only (scene no-car), none, or by the reference of the record. */
export type LookNa = "car-only" | "none" | "place" | "bays" | "people";

export interface LookLine {
  id: string;
  text: string;
  na: LookNa;
}

/** The texts of S7, S8 and S9; the clip lines C3, C6 and C7 hold the same words. */
export const PLACE_LINE_TEXT = "The place matches the place reference frame shown beside it: same floor, walls, light and bay layout.";
export const PEOPLE_LINE_TEXT = "Each person matches the character reference shown beside them: same face, hair, body shape and clothes.";
export const BAYS_LINE_TEXT =
  "Every parking bay in view is taken by a car (no empty bay), and the pillars match the place reference frame (same count and paint).";

/** The look lines. docs/getspace-still-look.md holds the same texts and na marks. */
export const LOOK_LINES: readonly LookLine[] = Object.freeze([
  { id: "S1", text: "The driver sits on the right side of the car.", na: "car-only" },
  { id: "S2", text: "The car is parked in a full row of cars, not alone.", na: "car-only" },
  { id: "S3", text: "The car door has room to open: no pillar and no car right at it.", na: "car-only" },
  { id: "S4", text: "No logo, badge or readable text is in the picture.", na: "none" },
  { id: "S5", text: "The car body is whole: nothing shows through it and no part is missing.", na: "car-only" },
  { id: "S6", text: "No licence plate can be read and no real person is shown.", na: "none" },
  { id: "S7", text: PLACE_LINE_TEXT, na: "place" },
  { id: "S8", text: PEOPLE_LINE_TEXT, na: "people" },
  { id: "S9", text: BAYS_LINE_TEXT, na: "bays" },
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
const SHA_RE = /^[0-9a-f]{64}$/;
const isSha = (v: unknown): v is string => typeof v === "string" && SHA_RE.test(v);
const isSlug = (v: unknown): v is string => typeof v === "string" && SLUG_RE.test(v);
const isEmpty = (v: unknown): boolean => typeof v === "object" && v !== null && !Array.isArray(v) && Object.keys(v).length === 0;
const has = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);

// ── the answer rules (the ack and the gate share them) ─────────────────────────────────

/** The reference fields of a record or of an ack: what the place, bays and people marks read. */
export interface LookRefs {
  place: unknown;
  place_ref_sha256: unknown;
  cast_ref_sha256: unknown;
}

const NO_REFS: LookRefs = Object.freeze({ place: "other", place_ref_sha256: null, cast_ref_sha256: {} });

/**
 * Why na is not taken on a line of the place, bays or people mark: the text of the fault.
 * Null when na is taken rightly: place, with no place reference; bays, in place other;
 * people, with no character reference. The scene does not enter.
 */
export function refNaFault(id: string, na: "place" | "bays" | "people", refs: LookRefs): string | null {
  if (na === "place") return refs.place_ref_sha256 === null ? null : `line ${id}: na is taken on a shot with a place reference`;
  if (na === "bays") return refs.place === "other" ? null : `line ${id}: na is taken on a car-park shot`;
  return isEmpty(refs.cast_ref_sha256) ? null : `line ${id}: na is taken on a shot with a person to match`;
}

/** Why na is not taken on a line: the car-only and none marks read the scene, the other three the references. */
function naFault(l: LookLine, scene: unknown, refs: LookRefs): string | null {
  if (l.na === "car-only") return scene === "car" ? `line ${l.id}: na is taken with scene car` : null;
  if (l.na === "none") return `line ${l.id}: na is taken on a line that is not car-only`;
  return refNaFault(l.id, l.na, refs);
}

/**
 * Why a scene, a set of answers and a list of waivers do not pass: the text of the first
 * fault, naming the line. Null when they pass.
 */
export function lookFault(
  scene: unknown,
  answers: unknown,
  waived: unknown,
  lines: readonly LookLine[] = LOOK_LINES,
  refs: LookRefs = NO_REFS,
): string | null {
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
    if (value === "na") {
      const fault = naFault(l, scene, refs);
      if (fault !== null) return fault;
    }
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
  film: string;
  item: string;
  still_sha256: string;
  checklist_version: string;
  scene: LookScene;
  place: string;
  place_ref_sha256: string | null;
  people: string[];
  cast_ref_sha256: Record<string, string>;
  answers: Record<string, LookAnswer>;
  waived: LookWaiver[];
  by: string;
  time: string; // UTC ISO
}

export const lookFileName = (sha: string): string => `${sha}${LOOK_FILE_SUFFIX}`;
export const refsheetFileName = (sha: string): string => `${sha}.refsheet.json`;

/**
 * Why the reference fields of a record do not hold together (read on content, with no spec
 * beside): the text of the first fault. Null when they do.
 */
function refFieldsFault(o: Json): string | null {
  if (o.place_ref_sha256 !== null && !isSha(o.place_ref_sha256)) return "the place reference of the record is not a sha256";
  if (!PLACES.includes(o.place as string)) return `the place of the record is not one of ${PLACES.join(", ")}`;
  if (o.place === "other" && o.place_ref_sha256 !== null) return "a record of place other holds a place reference";
  if (!Array.isArray(o.people) || o.people.some((p) => typeof p !== "string") || new Set(o.people).size !== o.people.length) {
    return "the people of the record are not a list of distinct ids";
  }
  const refs = o.cast_ref_sha256;
  if (typeof refs !== "object" || refs === null || Array.isArray(refs)) return "the character references of the record are not an object";
  const keys = Object.keys(refs);
  if (!keys.every((k) => isSha((refs as Json)[k]))) return "a character reference of the record is not a sha256";
  // one key per person; or no key, for a person's own reference still
  const oneEach = keys.length === o.people.length && o.people.every((p) => has(refs, p as string));
  if (!oneEach && !(keys.length === 0 && o.people.length === 1)) return "the character references of the record do not match its people";
  return null;
}

/** The record of one still passes: a film, an item, references that hold together, a named person at a time, and answers that follow the rules. */
export function recordPasses(raw: unknown, lines: readonly LookLine[] = LOOK_LINES): string | null {
  const o = asObj(raw);
  if (!isSlug(o.film)) return "the record names no film";
  if (!isSlug(o.item)) return "the record names no item";
  const fields = refFieldsFault(o);
  if (fields !== null) return fields;
  if (typeof o.by !== "string" || o.by.trim() === "") return "the record names no person (by)";
  if (typeof o.time !== "string" || o.time.trim() === "") return "the record holds no time";
  return lookFault(o.scene, o.answers, o.waived, lines, o as unknown as LookRefs);
}

// ── the gate (one function for both adapters) ──────────────────────────────────────────

export type LookVerdict =
  | { state: "ok"; version: string }
  | { state: "missing" }
  // recordVersion: null when the record has no readable checklist version (the field is missing, blank or not a string)
  | { state: "stale"; oldSchema: boolean; judged: string; recordVersion: string | null };

/** The verdict on one parsed record file of the still `sha`. */
function judgeRecord(o: Json, sha: string, lines: readonly LookLine[]): LookVerdict {
  if (o.still_sha256 !== sha) return { state: "missing" };
  const judged = checklistVersion(lines);
  // the schema makes a record of the six lines stale: its version field says nothing here
  if (o.schema === LOOK_SCHEMA_OLD) return { state: "stale", oldSchema: true, judged, recordVersion: asStr(o.checklist_version) ?? LOOK_SCHEMA_OLD };
  if (o.schema !== LOOK_SCHEMA) return { state: "missing" };
  // read by type, not by text: the strings "undefined" or "5" are versions of their own
  const held = asStr(o.checklist_version);
  const recordVersion = held !== undefined && held.trim() !== "" ? held : null;
  if (recordVersion !== judged) return { state: "stale", oldSchema: false, judged, recordVersion };
  if (recordPasses(o, lines) !== null) return { state: "missing" };
  return { state: "ok", version: judged };
}

/**
 * Read the look record of one still sha256 in the look folder and judge it by content.
 * missing: no --look folder, no record file, a record of another schema or still, or one
 * whose content does not pass. stale: a record of the six lines (still-look/1), or of
 * another checklist version, or with none that can be read (the field missing, blank or
 * not a string).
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
  return judgeRecord(asObj(raw), sha, lines);
}

/** The refusal a live run throws for one image with this verdict; null when the record passes. */
export function lookRefusal(what: string, sha: string, v: LookVerdict): Refusal | null {
  if (v.state === "ok") return null;
  if (v.state === "stale") {
    // the detail says what made the record stale: its schema, a missing version field, or its version against the one judged
    const why = v.oldSchema
      ? `is of the old schema ${LOOK_SCHEMA_OLD}, this code reads ${LOOK_SCHEMA}`
      : v.recordVersion === null
        ? `has no checklist version (field missing, blank or not a string), this code holds ${v.judged}`
        : `holds checklist version ${v.recordVersion}, this code holds ${v.judged}`;
    return new Refusal("look-stale", `${what} sha256=${sha}: its look record ${why}; look at it again and ack it under the current lines`);
  }
  return new Refusal(
    "still-not-looked",
    `${what} sha256=${sha}: no passing look record. Look at it under the look lines, then run: ` +
      `npm run still:look -- ack --still <file> --spec <film-spec> --item <still id> --scene <car|no-car> --answers <file> --by <name> --out <look folder>`,
  );
}

// ── the reference tie (the sheets and the acks share it) ───────────────────────────────

export type RefRole = "place" | "people";

/**
 * The still sha256 of each record in the look folder that passes the gate under the current
 * lines, is of film `film` and still `item`, and fits the role: a place reference is of
 * `place` and shows no person; a character reference shows `person` alone.
 */
export function referenceRecords(lookDir: string, film: string, item: string, role: RefRole, place?: string, person?: string): string[] {
  let names: string[];
  try {
    names = fs.readdirSync(lookDir);
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const name of names.sort()) {
    if (!name.endsWith(LOOK_FILE_SUFFIX)) continue;
    const sha = name.slice(0, -LOOK_FILE_SUFFIX.length);
    if (!isSha(sha) || lookFileName(sha) !== name) continue;
    let o: Json;
    try {
      o = asObj(JSON.parse(fs.readFileSync(path.join(lookDir, name), "utf8")));
    } catch {
      continue;
    }
    if (judgeRecord(o, sha, LOOK_LINES).state !== "ok" || o.film !== film || o.item !== item) continue;
    const people = o.people as string[];
    const fits = role === "place" ? o.place === place && people.length === 0 : people.length === 1 && people[0] === person;
    if (fits) out.push(sha);
  }
  return out;
}

/** The three refusal codes of one reference tie. */
export interface RefCodes {
  flagMissing: string;
  notLooked: string;
  ambiguous: string;
}

/**
 * Judge the reference file given for the reference still `refStill`: the look folder holds
 * one passing record of that still, of this film, fitting its role, and the file is of the
 * bytes that record names. Returns that sha256; a refusal throws.
 */
export function tieReference(
  lookDir: string,
  facts: ShotFacts,
  refStill: string,
  role: RefRole,
  person: string | undefined,
  file: string | undefined,
  codes: RefCodes,
): string {
  if (file === undefined) throw new Refusal(codes.flagMissing, `${refStill} is the reference still of ${facts.item}: name its file`);
  let sha: string;
  try {
    sha = readLookStill(file).sha;
  } catch {
    throw new Refusal(codes.notLooked, `reference file ${file} is not a PNG or JPEG still`);
  }
  const records = referenceRecords(lookDir, facts.film, refStill, role, facts.place, person);
  if (records.length === 0) throw new Refusal(codes.notLooked, `${refStill} has no passing look record of film ${facts.film} in the look folder`);
  if (records.length > 1) throw new Refusal(codes.ambiguous, `${refStill} has ${records.length} passing look records in the look folder`);
  if (records[0] !== sha) throw new Refusal(codes.notLooked, `${file} is not the still of the passing look record of ${refStill}`);
  return sha;
}

const PLACE_CODES: RefCodes = { flagMissing: "place-ref-flag-missing", notLooked: "place-ref-not-looked", ambiguous: "place-ref-ambiguous" };

// ── the film spec of --spec (both verbs) ───────────────────────────────────────────────

/** The shot facts of --item in the spec file --spec names; the spec is one film:spec check passes. */
export function readShotFacts(specFile: string, item: string, kind: "still" | "clip"): ShotFacts {
  let text: string;
  try {
    text = fs.readFileSync(specFile, "utf8");
  } catch (e) {
    const missing = (e as NodeJS.ErrnoException).code === "ENOENT";
    throw new Refusal(missing ? "input-missing" : "spec-invalid", `spec ${specFile} is not readable`);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Refusal("spec-invalid", `spec ${specFile} is not readable JSON`);
  }
  const faults = checkFilmSpec(raw);
  if (faults.length > 0) throw new Refusal("spec-invalid", faults[0]);
  const facts = shotFacts(raw, item);
  if (facts === undefined || facts.kind !== kind) throw new Refusal("usage", `--item ${item} is not a ${kind}s[] id of the spec`);
  return facts;
}

// ── the sheet ─────────────────────────────────────────────────────────────────────────

/** The loader env a vendored darwin/linux ffprobe needs (the rule of clipIntake). */
function loaderEnv(dir: string): NodeJS.ProcessEnv {
  if (process.platform === "darwin") return { ...process.env, DYLD_FALLBACK_LIBRARY_PATH: dir };
  if (process.platform === "linux") {
    const prev = process.env.LD_LIBRARY_PATH;
    return { ...process.env, LD_LIBRARY_PATH: prev ? `${dir}:${prev}` : dir };
  }
  return { ...process.env };
}

/** The width and height of a picture file, read with the bundled ffprobe. */
export function imageSize(file: string): { width: number; height: number } {
  let tool: { bin: string; dir: string };
  try {
    tool = resolveProbeTool();
  } catch (e) {
    throw new Refusal("input-not-image", `the size of ${file} cannot be read (the bundled ffprobe cannot be run: ${e instanceof Error ? e.message : String(e)})`);
  }
  const res = spawnSync(tool.bin, ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", file], {
    env: loaderEnv(tool.dir),
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });
  const m = /\s*(\d+)\s*,\s*(\d+)/.exec(res.stdout ?? "");
  if (res.status !== 0 || m === null) throw new Refusal("input-not-image", `the size of ${file} cannot be read`);
  return { width: Number(m[1]), height: Number(m[2]) };
}

/** The staging name of a sheet picture: a dot, the name, .part, and the .png ffmpeg needs. */
export const stagingName = (file: string): string => path.join(path.dirname(file), `.${path.basename(file)}.part.png`);

/**
 * Write `file`: each row of pictures side by side, the rows one under the other, each
 * picture scaled to the least height of them all (an even number of pixels). The file is
 * written under a staging name and renamed, so a failed run leaves no part of it.
 */
export function writeRefSheet(rows: string[][], file: string): void {
  const files = [...new Set(rows.flat())];
  const sizes = files.map((f) => imageSize(f));
  const h = Math.max(2, 2 * Math.floor(Math.min(...sizes.map((s) => s.height)) / 2));
  const widths = sizes.map((s) => 2 * Math.round(((s.width * h) / s.height) / 2));
  const w = Math.max(...rows.map((row) => row.reduce((n, f) => n + widths[files.indexOf(f)], 0))) + 4;
  const uses = files.map((f) => rows.flat().filter((x) => x === f).length);
  const taken = files.map(() => 0);
  const filters: string[] = files.map((_, i) => `[${i}:v]scale=-2:${h}[p${i}]`);
  files.forEach((_, i) => {
    if (uses[i] > 1) filters.push(`[p${i}]split=${uses[i]}${Array.from({ length: uses[i] }, (_, k) => `[p${i}-${k}]`).join("")}`);
  });
  const rowLabels = rows.map((row, r) => {
    const parts = row.map((f) => {
      const i = files.indexOf(f);
      return uses[i] > 1 ? `[p${i}-${taken[i]++}]` : `[p${i}]`;
    });
    const joined = parts.length > 1 ? `${parts.join("")}hstack=inputs=${parts.length}[row${r}];[row${r}]` : parts.join("");
    return `${joined}pad=${w}:${h}:0:0:color=black[srow${r}]`;
  });
  filters.push(...rowLabels);
  if (rows.length > 1) filters.push(`${rows.map((_, r) => `[srow${r}]`).join("")}vstack=inputs=${rows.length}[sheet]`);
  const ffmpeg = resolveSystemFfmpeg();
  const staging = stagingName(file);
  const args = ["-y", "-hide_banner", "-loglevel", "error", ...files.flatMap((f) => ["-i", f]), "-filter_complex", filters.join(";")];
  const res = spawnSync(ffmpeg, rows.length > 1 ? [...args, "-map", "[sheet]", "-pix_fmt", "rgb24", staging] : [...args, "-map", "[srow0]", "-pix_fmt", "rgb24", staging], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (res.status !== 0 || !fs.existsSync(staging) || fs.statSync(staging).size === 0) {
    throw new Error(`the sheet picture ${path.basename(file)} could not be made: ${`${res.stderr ?? ""}`.slice(-300).replace(/\s+/g, " ")}`);
  }
  fs.renameSync(staging, file);
}

/** A flag that names a file refuses usage when the name is a symlink. */
export function notSymlinkFlag(flag: string, file: string): void {
  let link = false;
  try {
    link = fs.lstatSync(file).isSymbolicLink();
  } catch {
    link = false;
  }
  if (link) throw new Refusal("usage", `${flag} ${file} is a symlink; name the file itself`);
}

export interface SheetArgs {
  still: string;
  spec: string;
  item: string;
  stillLook: string;
  out: string;
  placeRef?: string;
  castRefs: { person: string; file: string }[];
}

export const SHEET_USAGE =
  "npm run still:look -- sheet --still <file> --spec <film-spec> --item <still id> --still-look <dir> --out <dir> " +
  "[--place-ref <file>] [--cast-ref <person id>=<file>]...";

/** The --cast-ref values of an argument list tail, read after the verb with the other flags. */
function parseSheetFlags(rest: string[]): Omit<SheetArgs, "castRefs"> & { castRefs: { person: string; file: string }[] } {
  const vals: Record<string, string> = {};
  const castRefs: { person: string; file: string }[] = [];
  for (let i = 0; i < rest.length; i++) {
    const k = rest[i];
    if (k === "--cast-ref") {
      const value = rest[i + 1];
      const eq = value === undefined ? -1 : value.indexOf("=");
      if (eq <= 0 || eq === value.length - 1) throw new Refusal("usage", `bad or incomplete argument --cast-ref: ${SHEET_USAGE}`);
      castRefs.push({ person: value.slice(0, eq), file: value.slice(eq + 1) });
      i += 1;
      continue;
    }
    if (!["--still", "--spec", "--item", "--still-look", "--out", "--place-ref"].includes(k) || i + 1 >= rest.length) {
      throw new Refusal("usage", `bad or incomplete argument ${k}: ${SHEET_USAGE}`);
    }
    if (k in vals) throw new Refusal("usage", `${k} is given twice`);
    vals[k] = rest[++i];
  }
  for (const req of ["--still", "--spec", "--item", "--still-look", "--out"]) {
    if (!vals[req]) throw new Refusal("usage", `missing required argument ${req}`);
  }
  return {
    still: vals["--still"],
    spec: vals["--spec"],
    item: vals["--item"],
    stillLook: vals["--still-look"],
    out: vals["--out"],
    placeRef: vals["--place-ref"],
    castRefs,
  };
}

export function parseSheetArgs(argv: string[]): SheetArgs {
  if (argv[0] !== "sheet") throw new Refusal("usage", `unknown verb ${argv[0] ?? "(none)"}: ${SHEET_USAGE}`);
  return parseSheetFlags(argv.slice(1));
}

/** What a sheet of one still has to set beside it: the reference files and the sha256 each is tied to. */
interface Tied {
  placeSha: string | null;
  castShas: { person: string; sha: string }[];
  castRows: { id: string; name: string }[];
}

/** The stdout line of one cast row of a sheet. */
export const castRowLine = (k: number, id: string, name: string): string => `cast row ${k}: ${id} ${name}`;

/**
 * Run each reference tie of the item `facts` with the files the flags name: the place
 * reference and one file per person the item shows other than its own. A refusal throws.
 */
export function tieShotReferences(lookDir: string, facts: ShotFacts, placeFile: string | undefined, castFiles: { person: string; file: string }[]): Tied {
  const byPerson = new Map<string, string>();
  for (const c of castFiles) {
    if (!facts.people.includes(c.person)) throw new Refusal("usage", `--cast-ref ${c.person}: the item shows no person of that id`);
    if (byPerson.has(c.person)) throw new Refusal("usage", `--cast-ref ${c.person} is given twice`);
    byPerson.set(c.person, c.file);
  }
  if (placeFile !== undefined && facts.placeRef === null) throw new Refusal("usage", `--place-ref: the item ${facts.item} needs no place reference`);
  const castCodes = (id: string): RefCodes => ({ flagMissing: `cast-ref-flag-missing ${id}`, notLooked: `cast-ref-not-looked ${id}`, ambiguous: `cast-ref-ambiguous ${id}` });
  const placeSha = facts.placeRef === null ? null : tieReference(lookDir, facts, facts.placeRef, "place", undefined, placeFile, PLACE_CODES);
  const castShas = facts.castRows.map((row) => ({ person: row.id, sha: tieReference(lookDir, facts, row.ref, "people", row.id, byPerson.get(row.id), castCodes(row.id)) }));
  return { placeSha, castShas, castRows: facts.castRows.map(({ id, name }) => ({ id, name })) };
}

/** The three files a sheet writes, by still sha256, in the folder `dir`. */
export function sheetFiles(dir: string, sha: string): { place: string; cast: string; refsheet: string } {
  return { place: path.join(dir, `${sha}.place.png`), cast: path.join(dir, `${sha}.cast.png`), refsheet: path.join(dir, refsheetFileName(sha)) };
}

/**
 * Make the sheet of one still in --out and return the result. The reference files are tied
 * to their passing records first; what the run wrote is removed when a later step refuses.
 */
export function makeStillSheet(a: SheetArgs): CliResult {
  for (const [flag, file] of [["--still", a.still], ["--place-ref", a.placeRef ?? ""], ...a.castRefs.map((c): [string, string] => [`--cast-ref ${c.person}`, c.file])]) {
    if (file !== "") notSymlinkFlag(flag, file);
  }
  const outReal = checkLookOutFolder(a.out);
  const lookReal = checkLookOutFolder(a.stillLook);
  const facts = readShotFacts(a.spec, a.item, "still");
  const { sha } = readLookStill(a.still);
  if (facts.placeRef === null && facts.castRows.length === 0) {
    throw new Refusal("usage", `still ${a.item} needs no reference sheet: its place is other or it is a reference still itself, and it shows no other person`);
  }
  const files = sheetFiles(outReal, sha);
  for (const p of Object.values(files)) {
    if (fs.existsSync(p)) throw new Refusal("sheet-exists", `${path.basename(p)} is already in the out folder; move the old sheet away to make a new one`);
  }
  if (!hasSystemFfmpeg()) throw new Refusal("ffmpeg-missing", "no system ffmpeg (the still look sheets need its scale, split, hstack, vstack and pad filters)");
  const tied = tieShotReferences(lookReal, facts, a.placeRef, a.castRefs);
  const written: string[] = [];
  try {
    if (tied.placeSha !== null) {
      writeRefSheet([[a.placeRef as string, a.still]], files.place);
      written.push(files.place);
    }
    if (tied.castRows.length > 0) {
      const rows = tied.castRows.map((row) => [a.castRefs.find((c) => c.person === row.id)?.file as string, a.still]);
      writeRefSheet(rows, files.cast);
      written.push(files.cast);
    }
    fs.writeFileSync(
      files.refsheet,
      `${JSON.stringify(
        {
          schema: REFSHEET_SCHEMA,
          film: facts.film,
          item: a.item,
          still_sha256: sha,
          place: facts.place,
          place_ref_sha256: tied.placeSha,
          people: facts.people,
          cast_ref_sha256: Object.fromEntries(tied.castShas.map((c) => [c.person, c.sha])),
          cast_rows: tied.castRows,
        },
        null,
        2,
      )}\n`,
    );
    written.push(files.refsheet);
  } catch (e) {
    for (const p of written) fs.rmSync(p, { force: true });
    for (const p of [files.place, files.cast]) fs.rmSync(stagingName(p), { force: true });
    throw e;
  }
  const out = `${tied.castRows.map((row, k) => `${castRowLine(k + 1, row.id, row.name)}\n`).join("")}still-look: wrote ${files.refsheet} still-sha256=${sha}\n`;
  return { code: 0, out, err: "" };
}

// ── the ack verb ───────────────────────────────────────────────────────────────────────

const ACK_FLAGS = new Set(["--still", "--spec", "--item", "--scene", "--answers", "--by", "--out"]);

export interface AckArgs {
  still: string;
  spec: string;
  item: string;
  scene: string;
  answersFile: string;
  by: string;
  out: string;
  waivers: { line: string; reason: string }[];
}

export const ACK_USAGE =
  "npm run still:look -- ack --still <file> --spec <film-spec> --item <still id> --scene <car|no-car> --answers <file> --by <name> --out <dir> " +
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
  for (const req of ["--still", "--spec", "--item", "--scene", "--answers", "--out"]) {
    if (!vals[req]) throw new Refusal("usage", `missing required argument ${req}`);
  }
  if (vals["--by"] === undefined) throw new Refusal("usage", "missing required argument --by");
  if (vals["--by"].trim() === "") throw new Refusal("usage", "--by must name the person who looked at the still");
  if (vals["--scene"] !== "car" && vals["--scene"] !== "no-car") {
    throw new Refusal("usage", `--scene ${vals["--scene"]} is not car or no-car`);
  }
  return {
    still: vals["--still"],
    spec: vals["--spec"],
    item: vals["--item"],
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

/**
 * The references the ack writes, read from the refsheet of the still in the look folder:
 * each tie runs again on the records that are there now. A missing sheet, or one that no
 * longer fits, refuses with sheet-missing.
 */
function ackedReferences(outReal: string, sha: string, item: string, facts: ShotFacts): { place: string | null; cast: Record<string, string> } {
  const name = refsheetFileName(sha);
  const again = "make the sheet again";
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(path.join(outReal, name), "utf8"));
  } catch {
    throw new Refusal("sheet-missing", `no ${name} in the out folder: make the sheet of still ${item} of film ${facts.film} first`);
  }
  const s = asObj(raw);
  if (s.schema !== REFSHEET_SCHEMA || s.film !== facts.film || s.item !== item || s.still_sha256 !== sha) {
    throw new Refusal("sheet-missing", `the sheet ${name} was not made for still ${item} of film ${facts.film}: ${again}`);
  }
  if (JSON.stringify(s.people) !== JSON.stringify(facts.people)) {
    throw new Refusal("sheet-missing", `the people of the sheet ${name} differ from the people the spec gives still ${item}: ${again}`);
  }
  /** The one passing record of the reference still `refStill` in this folder now; null when there is not exactly one. */
  const one = (refStill: string, role: RefRole, person?: string): string | null => {
    const found = referenceRecords(outReal, facts.film, refStill, role, facts.place, person);
    return found.length === 1 ? found[0] : null;
  };
  let place: string | null = null;
  if (facts.placeRef !== null) {
    place = one(facts.placeRef, "place");
    if (place === null || s.place_ref_sha256 !== place) {
      throw new Refusal("sheet-missing", `the place reference of the sheet ${name} is not the looked reference still of ${facts.placeRef} now: ${again}`);
    }
  }
  const onSheet = asObj(s.cast_ref_sha256);
  const cast: Record<string, string> = {};
  for (const row of facts.castRows) {
    const current = one(row.ref, "people", row.id);
    if (current === null || onSheet[row.id] !== current) {
      throw new Refusal("sheet-missing", `the character reference of ${row.id} on the sheet ${name} is not the looked reference still of ${row.ref} now: ${again}`);
    }
    cast[row.id] = current;
  }
  return { place, cast };
}

/** A record already in the look folder for this still's sha256 names another film or item: one still file is one item of one film. */
function refuseItemClash(outReal: string, sha: string, film: string, item: string): void {
  let o: Json;
  try {
    o = asObj(JSON.parse(fs.readFileSync(path.join(outReal, lookFileName(sha)), "utf8")));
  } catch {
    return;
  }
  if (typeof o.film === "string" && typeof o.item === "string" && (o.film !== film || o.item !== item)) {
    throw new Refusal("look-item-clash", `still sha256=${sha} already has a look record of film ${o.film}, item ${o.item}: one still file is one item of one film`);
  }
}

/** Write the look record of one still; a refusal throws before the file is written. */
export function ackLook(a: AckArgs): CliResult {
  const outReal = checkLookOutFolder(a.out);
  const { sha } = readLookStill(a.still);
  const facts = readShotFacts(a.spec, a.item, "still");
  if (a.scene !== facts.scene) {
    throw new Refusal("usage", `--scene ${a.scene} is not the scene the spec gives still ${a.item} (${facts.scene})`);
  }
  refuseItemClash(outReal, sha, facts.film, a.item);
  // an item that needs no reference takes none; one that does reads them from its sheet
  const tied = facts.placeRef === null && facts.castRows.length === 0 ? { place: null, cast: {} } : ackedReferences(outReal, sha, a.item, facts);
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
  const refs: LookRefs = { place: facts.place, place_ref_sha256: tied.place, cast_ref_sha256: tied.cast };
  const fault = lookFault(a.scene, answers, a.waivers.map((w) => ({ line: w.line, by: a.by, reason: w.reason })), LOOK_LINES, refs);
  if (fault !== null) throw new Refusal("look-not-passed", fault);

  const record: LookRecord = {
    schema: LOOK_SCHEMA,
    film: facts.film,
    item: a.item,
    still_sha256: sha,
    checklist_version: LOOK_CHECKLIST_VERSION,
    scene: a.scene as LookScene,
    place: facts.place,
    place_ref_sha256: tied.place,
    people: facts.people,
    cast_ref_sha256: tied.cast,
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

/** Parse and run the one verb of the command line (sheet or ack); a refusal is exit 2 with one line. */
export function runStillLook(argv: string[]): CliResult {
  try {
    if (argv[0] === "sheet") return makeStillSheet(parseSheetArgs(argv));
    if (argv[0] === "ack") return ackLook(parseAckArgs(argv));
    throw new Refusal("usage", `unknown verb ${argv[0] ?? "(none)"}\n${SHEET_USAGE}\n${ACK_USAGE}`);
  } catch (e) {
    if (e instanceof Refusal) return { code: 2, out: "", err: `${e.message}\n` };
    return { code: 1, out: "", err: `still-look: error: ${msg(e)}\n` };
  }
}
