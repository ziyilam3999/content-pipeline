/**
 * Row A70 — the clip look: frames taken across a whole AI clip, a record that a named person
 * looked at them under the clip lines, and the verdict clip:edit asks for before a paid clip
 * enters the cut. Thin CLI: tools/clipLook.ts (npm run clip:look, verbs sheet and ack).
 *
 * The still look (adapters/stillLook.ts) reads the start still alone; frames of the made clip
 * went unread, so a door that swung into the next car mid clip passed. `sheet` picks the frame
 * times itself: the first frame, the last frame, and no gap above MAX_GAP_S.
 *
 * One record per clip: <clip sha256>.cliplook.json in a folder outside any repo. The record is
 * a claim by a named person at a time: it does not prove a look. clip:edit holds no film spec,
 * so the gate takes the duration, the fps and the cars of a record as they are written. The
 * checklist version is computed from the line texts, so a change of a line makes old records
 * stale. docs/getspace-clip-look.md holds the same lines and the two commands.
 *
 * A70 (ticket 8b): a clip of a place, or that shows a made-up person, is looked beside the
 * film's reference still of that place or person (C3, C6, C7, the words of S7, S8 and S9).
 * `sheet` takes --still-look, --place-ref and --cast-ref, with the tie of the still look.
 */

import { spawnSync } from "child_process";
import * as crypto from "crypto";
import * as fs from "fs";
import * as path from "path";

import {
  BAYS_LINE_TEXT,
  PEOPLE_LINE_TEXT,
  PLACE_LINE_TEXT,
  checkLookOutFolder,
  castRowLine,
  notSymlinkFlag,
  refNaFault,
  referenceRecords,
  stagingName,
  tieShotReferences,
  writeRefSheet,
  type LookRefs,
  type RefRole,
} from "../adapters/stillLook";
import { Refusal } from "../adapters/videogen";
import { resolveProbeTool, type ProbeTool } from "./clipIntake";
import { hasSystemFfmpeg, resolveSystemFfmpeg, sha256File } from "./contactSheet";
import { PLACES, SLUG_RE, checkFilmSpec, shotFacts, type ShotFacts } from "./filmSpec";

// ── the checklist ───────────────────────────────────────────────────────────────────────

export const CLIP_SHEET_SCHEMA = "clip-sheet/2";
export const CLIP_LOOK_SCHEMA = "clip-look/2";
/** The record of the four lines (ticket 8a): one of it reads as stale. */
export const CLIP_LOOK_SCHEMA_OLD = "clip-look/1";

export type ClipAnswer = "yes" | "na" | "waived";

/** Where na is taken on a line: car-only (an item with no car), none, or by the reference of the record. */
export type ClipNa = "car-only" | "none" | "place" | "bays" | "people";

export interface ClipLine {
  id: string;
  text: string;
  na: ClipNa;
}

/** The clip lines, in id order. docs/getspace-clip-look.md holds the same texts and marks. */
export const CLIP_LINES: readonly ClipLine[] = Object.freeze([
  { id: "C1", text: "No car door or other moving part touches another car, a pillar or a wall in any frame.", na: "car-only" },
  { id: "C2", text: "Each car keeps the colour and body the film spec gives it in every frame.", na: "car-only" },
  { id: "C3", text: PLACE_LINE_TEXT, na: "place" },
  { id: "C4", text: "No logo, badge, readable text or readable licence plate shows, and no real person is shown, in any frame.", na: "none" },
  { id: "C5", text: "Every car body stays whole in every frame: nothing shows through it and no part is missing.", na: "car-only" },
  { id: "C6", text: PEOPLE_LINE_TEXT, na: "people" },
  { id: "C7", text: BAYS_LINE_TEXT, na: "bays" },
]);

/** First 12 hex of the sha256 of the line texts joined by LF (no id, no trailing LF). */
export function checklistVersion(lines: readonly ClipLine[] = CLIP_LINES): string {
  return crypto
    .createHash("sha256")
    .update(lines.map((l) => l.text).join("\n"), "utf8")
    .digest("hex")
    .slice(0, 12);
}

/** The checklist version of CLIP_LINES, as the lines of this code give it. */
export const CLIP_CHECKLIST_VERSION: string = checklistVersion();

// ── small JSON helpers ─────────────────────────────────────────────────────────────────

type Json = Record<string, unknown>;
const asObj = (v: unknown): Json => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Json) : {});
const asArr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isSha = (v: unknown): v is string => typeof v === "string" && SHA_RE.test(v);
const isSlug = (v: unknown): v is string => typeof v === "string" && SLUG_RE.test(v);
const round6 = (n: number): number => Math.round(n * 1e6) / 1e6;

// ── the frame times ────────────────────────────────────────────────────────────────────

/** The least count of frames a sheet holds. */
export const MIN_FRAMES = 8;
/** The most seconds between two frames of a sheet. */
export const MAX_GAP_S = 0.5;
/** The width in px of one tile of the sheet picture; the height follows the frame. */
export const SHEET_TILE_WIDTH = 320;
/** A frame time is read a hair early, so that a frame on the time itself is not missed. */
const FRAME_TIME_EPS_S = 0.0001;
const SHA_RE = /^[0-9a-f]{64}$/;
const NO_REFS: LookRefs = Object.freeze({ place: "other", place_ref_sha256: null, cast_ref_sha256: {} });

/** Why a probed duration and frame rate give no frame times; null when they do. */
export function probeRuleFault(durationS: number, fps: number): string | null {
  if (!isNum(fps) || fps <= 0) return `the frame rate ${fps} is not a number above 0`;
  if (!isNum(durationS) || durationS <= 1 / fps) return `the duration ${durationS} s is not above one frame at ${fps} fps`;
  return null;
}

/**
 * The frame times of a clip D seconds long at f frames a second: N times from 0 (the first
 * frame) to D - 1/f (the last frame), with N the least count from MIN_FRAMES that leaves no gap
 * above MAX_GAP_S. [] when probeRuleFault refuses the pair.
 */
export function frameTimes(durationS: number, fps: number): number[] {
  if (probeRuleFault(durationS, fps) !== null) return [];
  const last = durationS - 1 / fps;
  const n = Math.max(MIN_FRAMES, Math.ceil(last / MAX_GAP_S) + 1);
  return Array.from({ length: n }, (_, i) => round6((i * last) / (n - 1)));
}

/** The tile grid of a sheet of n frames: as many columns as the square root, in time order. */
export function sheetGrid(n: number): { cols: number; rows: number } {
  const cols = Math.max(1, Math.ceil(Math.sqrt(n)));
  return { cols, rows: Math.ceil(n / cols) };
}

// ── the answer rules (the ack and the gate share them) ─────────────────────────────────

/**
 * Why a set of answers and a list of waivers do not pass for an item that shows these cars
 * and has these references: the text of the first fault, naming the line. Null when they
 * pass. na passes on a car-only line with an item that shows no car; on a line of the place,
 * bays or people mark by the references of the record.
 */
export function clipLookFault(
  answers: unknown,
  waived: unknown,
  cars: unknown,
  lines: readonly ClipLine[] = CLIP_LINES,
  refs: LookRefs = NO_REFS,
): string | null {
  if (typeof answers !== "object" || answers === null || Array.isArray(answers)) {
    return "the answers are not an object of line id to answer";
  }
  const a = answers as Json;
  const known = new Set(lines.map((l) => l.id));
  for (const id of Object.keys(a)) {
    if (!known.has(id)) return `line ${id} is not a line of the checklist`;
  }
  if (!Array.isArray(cars)) return "the record holds no cars list";
  const noCar = cars.length === 0;
  const waivers = new Map<string, { by: string; reason: string }>();
  for (const w of asArr(waived)) {
    const o = asObj(w);
    const line = typeof o.line === "string" ? o.line : String(o.line);
    if (!known.has(line)) return `line ${line} is not a line of the checklist`;
    if (waivers.has(line)) return `line ${line}: a waive is given twice`;
    const by = typeof o.by === "string" ? o.by.trim() : "";
    const reason = typeof o.reason === "string" ? o.reason.trim() : "";
    if (reason === "") return `line ${line}: the waive holds no reason`;
    if (by === "") return `line ${line}: the waive holds no by name`;
    waivers.set(line, { by, reason });
  }
  for (const l of lines) {
    const v = a[l.id];
    const value = typeof v === "string" ? v.trim() : "";
    if (v === undefined || value === "") return `line ${l.id}: the answer is missing`;
    // a no stops here: a no cannot pass, a fault accepted goes down as a waiver
    if (value !== "yes" && value !== "na" && value !== "waived") {
      return `line ${l.id}: the answer "${value}" is not yes, na or waived`;
    }
    if (value === "na") {
      const fault =
        l.na === "car-only"
          ? noCar
            ? null
            : `line ${l.id}: na is taken on an item that shows a car`
          : l.na === "none"
            ? `line ${l.id}: na is taken on a line that is not car-only`
            : refNaFault(l.id, l.na, refs);
      if (fault !== null) return fault;
    }
    const w = waivers.get(l.id);
    if (value === "waived" && w === undefined) return `line ${l.id}: waived with no waive and reason for it`;
    if (w === undefined) continue;
    if (value !== "waived") return `line ${l.id}: a waive is given but the answer is ${value}`;
  }
  return null;
}

// ── the record ────────────────────────────────────────────────────────────────────────

export interface ClipCar {
  id: string;
  colour: string;
  body: string;
}

export interface ClipWaiver {
  line: string;
  by: string;
  reason: string;
}

/** The fields a record shares with the sheet it was acked from. */
export interface ClipSheetFields {
  clip_sha256: string;
  duration_s: number;
  fps: number;
  frame_times: number[];
  frame_sha256: string[];
  item: string;
  cars: ClipCar[];
  /** A70: the film, the place, its reference, the people and their references. */
  film: string;
  place: string;
  place_ref_sha256: string | null;
  people: string[];
  cast_ref_sha256: Record<string, string>;
}

export interface ClipLookRecord extends ClipSheetFields {
  schema: string;
  checklist_version: string;
  answers: Record<string, ClipAnswer>;
  waived: ClipWaiver[];
  by: string;
  time: string; // UTC ISO
}

export const sheetFileName = (sha: string): string => `${sha}.clipsheet.json`;
export const lookFileName = (sha: string): string => `${sha}.cliplook.json`;

/**
 * Why the reference fields of a record do not hold together, read on content with no spec
 * beside: the text of the first fault. Null when they do. A clip is no reference still, so
 * its people and its character references match key for key.
 */
function refFieldsFault(o: Json): string | null {
  if (!isSlug(o.film)) return "the record names no film";
  if (!isSlug(o.item)) return "the record names no item";
  if (!PLACES.includes(o.place as string)) return `the place of the record is not one of ${PLACES.join(", ")}`;
  if (o.place_ref_sha256 !== null && !isSha(o.place_ref_sha256)) return "the place reference of the record is not a sha256";
  if (o.place === "other" && o.place_ref_sha256 !== null) return "a record of place other holds a place reference";
  if (o.place !== "other" && o.place_ref_sha256 === null) return "a record of a car-park shot holds no place reference";
  if (!Array.isArray(o.people) || o.people.some((p) => typeof p !== "string") || new Set(o.people).size !== o.people.length) {
    return "the people of the record are not a list of distinct ids";
  }
  const refs = o.cast_ref_sha256;
  if (typeof refs !== "object" || refs === null || Array.isArray(refs)) return "the character references of the record are not an object";
  const keys = Object.keys(refs);
  if (!keys.every((k) => isSha((refs as Json)[k]))) return "a character reference of the record is not a sha256";
  if (keys.length !== o.people.length || !o.people.every((p) => Object.prototype.hasOwnProperty.call(refs, p as string))) {
    return "the character references of the record do not match its people";
  }
  return null;
}

/**
 * Why a record of the clip `sha` does not pass, read on content: the text of the first fault.
 * Null when it passes. The schema and the checklist version are read by checkClipLook (a
 * record of the old lines is stale, not at fault).
 */
export function clipLookRecordFault(raw: unknown, sha: string, lines: readonly ClipLine[] = CLIP_LINES): string | null {
  const o = asObj(raw);
  if (o.schema !== CLIP_LOOK_SCHEMA) return "the record is of another schema";
  if (o.clip_sha256 !== sha) return "the record is of another clip";
  if (typeof o.by !== "string" || o.by.trim() === "") return "the record names no person (by)";
  if (typeof o.time !== "string" || o.time.trim() === "") return "the record holds no time";
  const fields = refFieldsFault(o);
  if (fields !== null) return fields;
  const { duration_s: d, fps: f } = o;
  if (!isNum(d) || !isNum(f)) return "the duration or the frame rate of the record is not a number";
  const rule = probeRuleFault(d, f);
  if (rule !== null) return rule;
  const got = Array.isArray(o.frame_times) ? o.frame_times : [];
  const expectedCount = Math.max(MIN_FRAMES, Math.ceil((d - 1 / f) / MAX_GAP_S) + 1);
  if (got.length !== expectedCount) {
    return `the frame times are not the ${expectedCount} times of the rule for a clip of ${d} s at ${f} fps`;
  }
  const times = frameTimes(d, f);
  if (got.some((t, i) => !isNum(t) || Math.abs(t - times[i]) > 1e-6)) {
    return `the frame times are not the ${times.length} times of the rule for a clip of ${d} s at ${f} fps`;
  }
  const shas = Array.isArray(o.frame_sha256) ? o.frame_sha256 : [];
  if (shas.length !== times.length || shas.some((s) => typeof s !== "string" || !SHA_RE.test(s))) {
    return "the record does not hold one sha256 per frame time";
  }
  return clipLookFault(o.answers, o.waived, o.cars, lines, o as unknown as LookRefs);
}

// ── the gate (one verdict for clip:edit apply, clip:edit check and film:cut) ────────────

/** Why a record is stale: by its schema, or by the checklist version it holds against the one it was judged with. */
export interface ClipLookStale {
  /** The record's checklist version; the schema name when a record of the old schema holds none. */
  recordVersion: string;
  /** The record is of the old schema (the four lines): the schema makes it stale, not a version. */
  oldSchema: boolean;
  /** The checklist version the record was judged against, from the lines of the call. */
  judged: string;
}

export type ClipLookVerdict =
  | { state: "ok"; version: string }
  | ({ state: "stale" } & ClipLookStale)
  | { state: "missing"; detail: string };

/**
 * Read the clip look record of one clip sha256 in the look folder and judge it by content.
 * missing: no look folder, no record file, a record of another schema or clip, or one that
 * does not pass. stale: a record of the four lines (clip-look/1) or of another checklist
 * version.
 */
export function checkClipLook(lookDir: string | undefined, sha: string, lines: readonly ClipLine[] = CLIP_LINES): ClipLookVerdict {
  if (lookDir === undefined) return { state: "missing", detail: "no look folder was named" };
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(path.join(lookDir, lookFileName(sha)), "utf8"));
  } catch {
    return { state: "missing", detail: `no record ${lookFileName(sha)} in the look folder` };
  }
  const o = asObj(raw);
  if (o.clip_sha256 !== sha) return { state: "missing", detail: "the record there is of another clip" };
  const judged = checklistVersion(lines);
  if (o.schema === CLIP_LOOK_SCHEMA_OLD) {
    return { state: "stale", oldSchema: true, judged, recordVersion: typeof o.checklist_version === "string" && o.checklist_version.trim() !== "" ? o.checklist_version : CLIP_LOOK_SCHEMA_OLD };
  }
  if (o.schema !== CLIP_LOOK_SCHEMA) return { state: "missing", detail: "the record there is of another schema" };
  if (typeof o.checklist_version !== "string" || o.checklist_version.trim() === "") {
    return { state: "missing", detail: "the record holds no checklist version" };
  }
  if (o.checklist_version !== judged) return { state: "stale", oldSchema: false, judged, recordVersion: o.checklist_version };
  const fault = clipLookRecordFault(o, sha, lines);
  if (fault !== null) return { state: "missing", detail: `the record does not pass: ${fault}` };
  return { state: "ok", version: judged };
}

/**
 * The stale clause of a refusal, in one wording: `whose` is "its" for a clip a beat plays and
 * "the parent's" for a parent of an edited clip. A record of the old schema is named by its
 * schema, with no version: its version, if it holds one, is not what makes it stale.
 */
export function clipLookStaleClause(whose: "its" | "the parent's", s: ClipLookStale): string {
  return s.oldSchema
    ? `${whose} clip look record is of the old schema ${CLIP_LOOK_SCHEMA_OLD}, this code reads ${CLIP_LOOK_SCHEMA}`
    : `${whose} clip look record holds checklist version ${s.recordVersion}, this code holds ${s.judged}`;
}

/** The code and the detail of the refusal a caller of the verdict throws for one source; null when the record passes. */
export function clipLookRefusal(id: string, sha: string, v: ClipLookVerdict): { code: string; detail: string } | null {
  if (v.state === "ok") return null;
  if (v.state === "stale") {
    return {
      code: "clip-look-stale",
      detail: `source ${id} sha256=${sha}: ${clipLookStaleClause("its", v)}; look at the clip again and ack it under the current lines`,
    };
  }
  return {
    code: "clip-not-looked",
    detail:
      `source ${id} sha256=${sha}: no passing clip look record (${v.detail}). Make the sheet, look at it under the clip lines, then run: ` +
      "npm run clip:look -- ack --clip <mp4> --spec <film-spec> --item <clip id> --answers <file> --by <name> --out <dir> [--still-look <dir>]",
  };
}

// ── the film spec (the --spec read of both verbs) ──────────────────────────────────────

/** The parsed spec, after checkFilmSpec found no fault in it. */
function readFilmSpec(file: string): Json {
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    throw new Refusal("spec-invalid", `spec ${file} is not readable JSON`);
  }
  const faults = checkFilmSpec(raw);
  if (faults.length > 0) throw new Refusal("spec-invalid", faults[0]);
  return asObj(raw);
}

/** The cars of one clips[] item, with the colour and the body of its cars[] entries. */
function itemCars(spec: Json, item: string): ClipCar[] {
  const clip = asArr(spec.clips).map(asObj).find((c) => c.id === item);
  if (clip === undefined) throw new Refusal("usage", `--item ${item} is not a clips[] id of the spec`);
  const declared = new Map(asArr(spec.cars).map(asObj).map((c) => [String(c.id), c]));
  return asArr(clip.cars).map((id) => {
    const c = asObj(declared.get(String(id)));
    return { id: String(id), colour: String(c.colour), body: String(c.body) };
  });
}

/** The shot facts of the clips[] item `item`: the spec is one film:spec check passes. */
function itemFacts(spec: Json, item: string): ShotFacts {
  const facts = shotFacts(spec, item);
  if (facts === undefined || facts.kind !== "clip") throw new Refusal("usage", `--item ${item} is not a clips[] id of the spec`);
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

function frameRate(avgFrameRate: unknown): number {
  if (typeof avgFrameRate !== "string") return NaN;
  const m = avgFrameRate.match(/^(\d+)\/(\d+)$/);
  if (m !== null) return Number(m[2]) === 0 ? NaN : Number(m[1]) / Number(m[2]);
  return Number(avgFrameRate);
}

/** The duration and the frame rate of a clip, read with the bundled ffprobe. */
function probeClip(name: string, file: string): { durationS: number; fps: number } {
  let tool: ProbeTool;
  try {
    tool = resolveProbeTool();
  } catch (e) {
    throw new Refusal("clip-unreadable", `${name}: the bundled ffprobe cannot be run (${e instanceof Error ? e.message : String(e)})`);
  }
  const res = spawnSync(tool.bin, ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", file], {
    env: loaderEnv(tool.dir),
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  let doc: { streams?: { codec_type?: unknown; avg_frame_rate?: unknown }[]; format?: { duration?: unknown } };
  try {
    if (res.status !== 0) throw new Error("probe failed");
    doc = JSON.parse(res.stdout) as typeof doc;
  } catch {
    throw new Refusal("clip-unreadable", `${name} cannot be read as video by ffprobe`);
  }
  const stream = (doc.streams ?? []).find((s) => s && s.codec_type === "video");
  if (stream === undefined) throw new Refusal("clip-unreadable", `${name} holds no video stream`);
  const fps = frameRate(stream.avg_frame_rate);
  const durationS = Number(doc.format?.duration);
  const fault = probeRuleFault(durationS, fps);
  if (fault !== null) throw new Refusal("clip-unreadable", `${name}: ${fault}`);
  return { durationS: round6(durationS), fps: round6(fps) };
}

/**
 * Write the frame at or after `timeS` as a PNG: select, with -i read from the start (-ss
 * before -i is not used). A time less than one frame interval past the last frame of the clip
 * takes that last frame: the format duration can run a little past the video track. A clip
 * with no frame for the time gives no file, which the caller refuses.
 */
function extractFrame(ffmpeg: string, clip: string, timeS: number, frameS: number, file: string): boolean {
  const run = (from: number): boolean => {
    const res = spawnSync(
      ffmpeg,
      [
        "-y", "-hide_banner", "-loglevel", "error",
        "-i", clip,
        "-an", "-sn", "-dn",
        "-vf", `select='gte(t,${Math.max(0, from).toFixed(6)})'`,
        "-frames:v", "1",
        file,
      ],
      { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
    );
    return res.status === 0 && fs.existsSync(file) && fs.statSync(file).size > 0;
  };
  return run(timeS - FRAME_TIME_EPS_S) || run(timeS - FRAME_TIME_EPS_S - frameS);
}

/** The width and height of a PNG file, from its IHDR chunk. */
function pngSize(buf: Buffer): { width: number; height: number } {
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

function msg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export interface CliResult {
  code: number;
  out: string;
  err: string;
}

export interface SheetArgs {
  clip: string;
  spec: string;
  item: string;
  out: string;
  stillLook?: string;
  placeRef?: string;
  castRefs: { person: string; file: string }[];
}

const USAGE_SHEET =
  "npm run clip:look -- sheet --clip <mp4> --spec <film-spec> --item <clip id> --out <dir> " +
  "[--still-look <dir>] [--place-ref <file>] [--cast-ref <person id>=<file>]...";

export function parseSheetArgs(argv: string[]): SheetArgs {
  if (argv[0] !== "sheet") throw new Refusal("usage", `unknown verb ${argv[0] ?? "(none)"}: ${USAGE_SHEET}`);
  const { vals, castRefs } = parseFlags(argv.slice(1), ["--clip", "--spec", "--item", "--out", "--still-look", "--place-ref"], USAGE_SHEET);
  for (const req of ["--clip", "--spec", "--item", "--out"]) {
    if (!vals[req]) throw new Refusal("usage", `missing required argument ${req}`);
  }
  return {
    clip: vals["--clip"],
    spec: vals["--spec"],
    item: vals["--item"],
    out: vals["--out"],
    stillLook: vals["--still-look"],
    placeRef: vals["--place-ref"],
    castRefs,
  };
}

/** The one passing record of the reference still `refStill` in the look folder, or null when there is not exactly one. */
function currentReference(lookDir: string, facts: ShotFacts, refStill: string, role: RefRole, person?: string): string | null {
  const found = referenceRecords(lookDir, facts.film, refStill, role, facts.place, person);
  return found.length === 1 ? found[0] : null;
}

/** The reference flags of a sheet or an ack that needs a reference: --still-look is one of them. */
function referenceFlags(a: { stillLook?: string; placeRef?: string; castRefs?: { person: string; file: string }[] }, facts: ShotFacts): string | undefined {
  for (const [flag, file] of [["--place-ref", a.placeRef ?? ""], ...(a.castRefs ?? []).map((c): [string, string] => [`--cast-ref ${c.person}`, c.file])]) {
    if (file !== "") notSymlinkFlag(flag, file);
  }
  const needs = facts.placeRef !== null || facts.castRows.length > 0;
  if (needs && a.stillLook === undefined) throw new Refusal("usage", `missing required argument --still-look: clip ${facts.item} has a place or a person to match`);
  return a.stillLook === undefined ? undefined : checkLookOutFolder(a.stillLook);
}

/**
 * Make the sheet of one clip in --out and return the stdout. A refusal throws before the
 * last file is written, and the outputs of a refused run are removed, so --out is as it was.
 */
export function makeSheet(a: SheetArgs): CliResult {
  notSymlinkFlag("--clip", a.clip);
  const outReal = checkLookOutFolder(a.out);
  const spec = readFilmSpec(a.spec);
  const cars = itemCars(spec, a.item);
  const facts = itemFacts(spec, a.item);
  const lookReal = referenceFlags(a, facts);
  if (!hasSystemFfmpeg()) throw new Refusal("ffmpeg-missing", "no system ffmpeg (the clip look needs its select, scale, tile, split, hstack, vstack and pad filters)");
  const name = path.basename(a.clip);
  let sha: string;
  try {
    sha = sha256File(a.clip);
  } catch {
    throw new Refusal("clip-unreadable", `${name} is not readable`);
  }
  const framesDir = path.join(outReal, `${sha}.frames`);
  const sheetFile = path.join(outReal, `${sha}.sheet.png`);
  const placeFile = path.join(outReal, `${sha}.place.png`);
  const castFile = path.join(outReal, `${sha}.cast.png`);
  const sidecarFile = path.join(outReal, sheetFileName(sha));
  const staging = path.join(outReal, `.${sha}.frames.part`);
  for (const p of [framesDir, sheetFile, placeFile, castFile, sidecarFile, staging]) {
    if (fs.existsSync(p)) throw new Refusal("sheet-exists", `${path.basename(p)} is already in the out folder; move the old sheet away to make a new one`);
  }
  // the reference files are tied to their passing records before any frame is read
  const tied = tieShotReferences(lookReal ?? outReal, facts, a.placeRef, a.castRefs);
  const { durationS, fps } = probeClip(name, a.clip);
  const times = frameTimes(durationS, fps);
  const ffmpeg = resolveSystemFfmpeg();
  const { cols, rows } = sheetGrid(times.length);
  const pad = Math.max(2, String(times.length - 1).length);
  const written: string[] = [];
  try {
    fs.mkdirSync(staging);
    times.forEach((t, i) => {
      const file = path.join(staging, `frame-${String(i).padStart(pad, "0")}.png`);
      if (!extractFrame(ffmpeg, a.clip, t, 1 / fps, file)) {
        throw new Refusal("clip-unreadable", `${name} gives no frame at or after ${t} s (${times.length} frames wanted, ${i} written)`);
      }
    });
    const count = fs.readdirSync(staging).filter((n) => n.endsWith(".png")).length;
    if (count !== times.length) throw new Refusal("clip-unreadable", `${name} gave ${count} frames, ${times.length} wanted`);
    fs.renameSync(staging, framesDir);
    written.push(framesDir);

    const first = fs.readFileSync(path.join(framesDir, `frame-${String(0).padStart(pad, "0")}.png`));
    const { height: frameH } = pngSize(first);
    const run = spawnSync(
      ffmpeg,
      [
        "-y", "-hide_banner", "-loglevel", "error",
        "-i", path.join(framesDir, `frame-%0${pad}d.png`),
        "-vf", `scale=${SHEET_TILE_WIDTH}:-2,tile=${cols}x${rows}`,
        "-frames:v", "1",
        sheetFile,
      ],
      { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
    );
    if (run.status !== 0 || !fs.existsSync(sheetFile)) {
      throw new Error(`the sheet picture of ${name} could not be tiled: ${`${run.stderr ?? ""}`.slice(-300).replace(/\s+/g, " ")}`);
    }
    written.push(sheetFile);
    const { height: sheetH } = pngSize(fs.readFileSync(sheetFile));

    // the reference sheets: the reference still left of the first frame, the middle one and the last
    const picked = [0, Math.floor((times.length - 1) / 2), times.length - 1].map((i) => path.join(framesDir, `frame-${String(i).padStart(pad, "0")}.png`));
    if (tied.placeSha !== null) {
      writeRefSheet([[a.placeRef as string, ...picked]], placeFile);
      written.push(placeFile);
    }
    if (tied.castRows.length > 0) {
      writeRefSheet(tied.castRows.map((row) => [a.castRefs.find((c) => c.person === row.id)?.file as string, ...picked]), castFile);
      written.push(castFile);
    }

    const sidecar = {
      schema: CLIP_SHEET_SCHEMA,
      clip_sha256: sha,
      duration_s: durationS,
      fps,
      frame_times: times,
      frame_sha256: times.map((_, i) => sha256File(path.join(framesDir, `frame-${String(i).padStart(pad, "0")}.png`))),
      item: a.item,
      cars,
      film: facts.film,
      place: facts.place,
      place_ref_sha256: tied.placeSha,
      people: facts.people,
      cast_ref_sha256: Object.fromEntries(tied.castShas.map((c) => [c.person, c.sha])),
      grid: { cols, rows },
      tile: { width: SHEET_TILE_WIDTH, height: Math.round(sheetH / rows) },
    };
    fs.writeFileSync(sidecarFile, `${JSON.stringify(sidecar, null, 2)}\n`);
  } catch (e) {
    fs.rmSync(staging, { recursive: true, force: true });
    for (const p of written) fs.rmSync(p, { recursive: true, force: true });
    for (const p of [placeFile, castFile]) fs.rmSync(stagingName(p), { force: true });
    throw e;
  }
  const castLines = tied.castRows.map((row, k) => `${castRowLine(k + 1, row.id, row.name)}\n`).join("");
  return { code: 0, out: `${castLines}clip-look: wrote ${sheetFile} clip-sha256=${sha} frames=${times.length} duration-s=${durationS} fps=${fps}\n`, err: "" };
}

// ── the ack ───────────────────────────────────────────────────────────────────────────

const USAGE_ACK =
  "npm run clip:look -- ack --clip <mp4> --spec <film-spec> --item <clip id> --answers <file> --by <name> --out <dir> " +
  "[--still-look <dir>] [--waive <line id> --reason <text>]...";

/**
 * The flags after the verb: each flag of `flags` with one value (given twice or without a
 * value is usage), the --waive <line id> --reason <text> pairs read together, and each
 * --cast-ref <person id>=<file> (split at the first =).
 */
function parseFlags(rest: string[], flags: readonly string[], usage: string): { vals: Record<string, string>; waivers: { line: string; reason: string }[]; castRefs: { person: string; file: string }[] } {
  const vals: Record<string, string> = {};
  const waivers: { line: string; reason: string }[] = [];
  const castRefs: { person: string; file: string }[] = [];
  for (let i = 0; i < rest.length; i++) {
    const k = rest[i];
    if (k === "--cast-ref") {
      const value = rest[i + 1];
      const eq = value === undefined ? -1 : value.indexOf("=");
      if (eq <= 0 || eq === value.length - 1) throw new Refusal("usage", `bad or incomplete argument --cast-ref: ${usage}`);
      castRefs.push({ person: value.slice(0, eq), file: value.slice(eq + 1) });
      i += 1;
      continue;
    }
    if (k === "--waive") {
      const line = rest[i + 1];
      if (!line || line.startsWith("--")) throw new Refusal("look-not-passed", `--waive with no line id (${usage})`);
      if (rest[i + 2] !== "--reason") throw new Refusal("look-not-passed", `line ${line}: --waive with no --reason`);
      const reason = rest[i + 3];
      waivers.push({ line, reason: reason === undefined || reason.startsWith("--") ? "" : reason });
      i += 3;
      continue;
    }
    if (!flags.includes(k) || i + 1 >= rest.length) throw new Refusal("usage", `bad or incomplete argument ${k}: ${usage}`);
    if (k in vals) throw new Refusal("usage", `${k} is given twice`);
    vals[k] = rest[++i];
  }
  return { vals, waivers, castRefs };
}

export interface AckArgs {
  clip: string;
  spec: string;
  item: string;
  answersFile: string;
  by: string;
  out: string;
  stillLook?: string;
  waivers: { line: string; reason: string }[];
}

export function parseAckArgs(argv: string[]): AckArgs {
  if (argv[0] !== "ack") throw new Refusal("usage", `unknown verb ${argv[0] ?? "(none)"}: ${USAGE_ACK}`);
  const { vals, waivers, castRefs } = parseFlags(argv.slice(1), ["--clip", "--spec", "--item", "--answers", "--by", "--out", "--still-look"], USAGE_ACK);
  for (const req of ["--clip", "--spec", "--item", "--answers", "--out"]) {
    if (!vals[req]) throw new Refusal("usage", `missing required argument ${req}`);
  }
  if (vals["--by"] === undefined) throw new Refusal("usage", "missing required argument --by");
  if (vals["--by"].trim() === "") throw new Refusal("usage", "--by must name the person who looked at the clip");
  // --cast-ref is a flag of sheet; here it is no known flag
  if (castRefs.length > 0) throw new Refusal("usage", `bad or incomplete argument --cast-ref: ${USAGE_ACK}`);
  return {
    clip: vals["--clip"],
    spec: vals["--spec"],
    item: vals["--item"],
    answersFile: vals["--answers"],
    by: vals["--by"].trim(),
    out: vals["--out"],
    stillLook: vals["--still-look"],
    waivers,
  };
}

/** Write the clip look record acked from the sheet of one clip; a refusal throws before the file is written. */
export function ackClipLook(a: AckArgs): CliResult {
  const outReal = checkLookOutFolder(a.out);
  const name = path.basename(a.clip);
  let sha: string;
  try {
    sha = sha256File(a.clip);
  } catch {
    throw new Refusal("input-missing", `clip ${a.clip} is not readable`);
  }
  const spec = readFilmSpec(a.spec);
  const cars = itemCars(spec, a.item);
  const facts = itemFacts(spec, a.item);
  let sheet: unknown;
  try {
    sheet = JSON.parse(fs.readFileSync(path.join(outReal, sheetFileName(sha)), "utf8"));
  } catch {
    throw new Refusal("sheet-missing", `no ${sheetFileName(sha)} in the out folder: make the sheet of the clip for this item first`);
  }
  const s = asObj(sheet);
  const again = "make the sheet again";
  if (
    s.schema !== CLIP_SHEET_SCHEMA ||
    s.clip_sha256 !== sha ||
    s.item !== a.item ||
    s.film !== facts.film ||
    JSON.stringify(s.cars) !== JSON.stringify(cars) ||
    JSON.stringify(s.people) !== JSON.stringify(facts.people)
  ) {
    throw new Refusal("sheet-missing", `the sheet ${sheetFileName(sha)} was not made for item ${a.item} with the cars and the people the spec gives it now: ${again}`);
  }
  // each reference tie runs again on the records of --still-look now
  const lookReal = referenceFlags(a, facts);
  const castRefs = asObj(s.cast_ref_sha256);
  const placeRef = facts.placeRef === null ? null : lookReal === undefined ? null : currentReference(lookReal, facts, facts.placeRef, "place");
  if ((facts.placeRef !== null && placeRef === null) || s.place_ref_sha256 !== placeRef) {
    throw new Refusal("sheet-missing", `the place reference of the sheet is not the looked reference still of ${facts.placeRef} now: ${again}`);
  }
  const cast: Record<string, string> = {};
  for (const row of facts.castRows) {
    const current = lookReal === undefined ? null : currentReference(lookReal, facts, row.ref, "people", row.id);
    if (current === null || castRefs[row.id] !== current) {
      throw new Refusal("sheet-missing", `the character reference of ${row.id} on the sheet is not the looked reference still of ${row.ref} now: ${again}`);
    }
    cast[row.id] = current;
  }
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
    throw new Refusal("usage", `answers file ${a.answersFile} is not JSON of line id to answer`);
  }
  if (typeof answers !== "object" || answers === null || Array.isArray(answers) || Object.values(answers).some((v) => typeof v !== "string")) {
    throw new Refusal("usage", `answers file ${a.answersFile} is not a JSON object of line id to a string answer`);
  }
  const fault = clipLookFault(answers, a.waivers.map((w) => ({ line: w.line, by: a.by, reason: w.reason })), cars, CLIP_LINES, {
    place: facts.place,
    place_ref_sha256: placeRef,
    cast_ref_sha256: cast,
  });
  if (fault !== null) throw new Refusal("look-not-passed", fault);

  const fields: ClipSheetFields = {
    clip_sha256: sha,
    duration_s: s.duration_s as number,
    fps: s.fps as number,
    frame_times: s.frame_times as number[],
    frame_sha256: s.frame_sha256 as string[],
    item: a.item,
    cars,
    film: facts.film,
    place: facts.place,
    place_ref_sha256: placeRef,
    people: facts.people,
    cast_ref_sha256: cast,
  };
  const record: ClipLookRecord = {
    schema: CLIP_LOOK_SCHEMA,
    ...fields,
    checklist_version: CLIP_CHECKLIST_VERSION,
    answers: Object.fromEntries(CLIP_LINES.map((l) => [l.id, String((answers as Json)[l.id]).trim() as ClipAnswer])) as Record<string, ClipAnswer>,
    waived: a.waivers.map((w) => ({ line: w.line, by: a.by, reason: w.reason.trim() })),
    by: a.by,
    time: new Date().toISOString(),
  };
  const file = path.join(outReal, lookFileName(sha));
  fs.writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`);
  return { code: 0, out: `clip-look: wrote ${file} clip-sha256=${sha} checklist-version=${CLIP_CHECKLIST_VERSION}\n`, err: "" };
}

/** Parse and run the one verb of the command line (sheet or ack); a refusal is exit 2 with one line. */
export function runClipLook(argv: string[]): CliResult {
  try {
    if (argv[0] === "sheet") return makeSheet(parseSheetArgs(argv));
    if (argv[0] === "ack") return ackClipLook(parseAckArgs(argv));
    throw new Refusal("usage", `unknown verb ${argv[0] ?? "(none)"}: ${USAGE_SHEET} | ${USAGE_ACK}`);
  } catch (e) {
    if (e instanceof Refusal) return { code: 2, out: "", err: `${e.message}\n` };
    return { code: 1, out: "", err: `clip-look: error: ${msg(e)}\n` };
  }
}
