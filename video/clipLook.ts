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
 */

import { spawnSync } from "child_process";
import * as crypto from "crypto";
import * as fs from "fs";
import * as path from "path";

import { checkLookOutFolder } from "../adapters/stillLook";
import { Refusal } from "../adapters/videogen";
import { resolveProbeTool, type ProbeTool } from "./clipIntake";
import { hasSystemFfmpeg, resolveSystemFfmpeg, sha256File } from "./contactSheet";
import { checkFilmSpec } from "./filmSpec";

// ── the checklist ───────────────────────────────────────────────────────────────────────

export const CLIP_SHEET_SCHEMA = "clip-sheet/1";
export const CLIP_LOOK_SCHEMA = "clip-look/1";

export type ClipAnswer = "yes" | "na" | "waived";

export interface ClipLine {
  id: string;
  text: string;
  /** The line is about the car: with an item that shows no car it takes na. */
  carOnly: boolean;
}

/** The clip lines. docs/getspace-clip-look.md holds the same texts and marks. Line id C3 is kept free for ticket a71-shot-refs. */
export const CLIP_LINES: readonly ClipLine[] = Object.freeze([
  { id: "C1", text: "No car door or other moving part touches another car, a pillar or a wall in any frame.", carOnly: true },
  { id: "C2", text: "Each car keeps the colour and body the film spec gives it in every frame.", carOnly: true },
  { id: "C4", text: "No logo, badge, readable text or readable licence plate shows, and no real person is shown, in any frame.", carOnly: false },
  { id: "C5", text: "Every car body stays whole in every frame: nothing shows through it and no part is missing.", carOnly: true },
]);

/** First 12 hex of the sha256 of the line texts joined by LF (no id, no trailing LF). */
export function checklistVersion(lines: readonly ClipLine[] = CLIP_LINES): string {
  return crypto
    .createHash("sha256")
    .update(lines.map((l) => l.text).join("\n"), "utf8")
    .digest("hex")
    .slice(0, 12);
}

/** The checklist version of CLIP_LINES as this code holds it. */
export const CLIP_CHECKLIST_VERSION: string = checklistVersion();

// ── small JSON helpers ─────────────────────────────────────────────────────────────────

type Json = Record<string, unknown>;
const asObj = (v: unknown): Json => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Json) : {});
const asArr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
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
 * Why a set of answers and a list of waivers do not pass for an item that shows these cars:
 * the text of the first fault, naming the line. Null when they pass. na passes on a car-only
 * line with an item that shows no car.
 */
export function clipLookFault(answers: unknown, waived: unknown, cars: unknown, lines: readonly ClipLine[] = CLIP_LINES): string | null {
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
    if (value === "na" && !l.carOnly) return `line ${l.id}: na is taken on a line that is not car-only`;
    if (value === "na" && !noCar) return `line ${l.id}: na is taken on an item that shows a car`;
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
 * Why a record of the clip `sha` does not pass, read on content: the text of the first fault.
 * Null when it passes. The checklist version is read by checkClipLook (a record of another
 * version is stale, not at fault).
 */
export function clipLookRecordFault(raw: unknown, sha: string, lines: readonly ClipLine[] = CLIP_LINES): string | null {
  const o = asObj(raw);
  if (o.schema !== CLIP_LOOK_SCHEMA) return "the record is of another schema";
  if (o.clip_sha256 !== sha) return "the record is of another clip";
  if (typeof o.by !== "string" || o.by.trim() === "") return "the record names no person (by)";
  if (typeof o.time !== "string" || o.time.trim() === "") return "the record holds no time";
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
  return clipLookFault(o.answers, o.waived, o.cars, lines);
}

// ── the gate (one verdict for clip:edit apply, clip:edit check and film:cut) ────────────

export type ClipLookVerdict =
  | { state: "ok"; version: string }
  | { state: "stale"; recordVersion: string }
  | { state: "missing"; detail: string };

/**
 * Read the clip look record of one clip sha256 in the look folder and judge it by content.
 * missing: no look folder, no record file, a record of another schema or clip, or one that
 * does not pass. stale: a record of another checklist version.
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
  if (o.schema !== CLIP_LOOK_SCHEMA) return { state: "missing", detail: "the record there is of another schema" };
  if (o.clip_sha256 !== sha) return { state: "missing", detail: "the record there is of another clip" };
  if (typeof o.checklist_version !== "string" || o.checklist_version.trim() === "") {
    return { state: "missing", detail: "the record holds no checklist version" };
  }
  const version = checklistVersion(lines);
  if (o.checklist_version !== version) return { state: "stale", recordVersion: o.checklist_version };
  const fault = clipLookRecordFault(o, sha, lines);
  if (fault !== null) return { state: "missing", detail: `the record does not pass: ${fault}` };
  return { state: "ok", version };
}

/** The code and the detail of the refusal a caller of the verdict throws for one source; null when the record passes. */
export function clipLookRefusal(id: string, sha: string, v: ClipLookVerdict): { code: string; detail: string } | null {
  if (v.state === "ok") return null;
  if (v.state === "stale") {
    return {
      code: "clip-look-stale",
      detail:
        `source ${id} sha256=${sha}: its clip look record holds checklist version ${v.recordVersion}, this code holds ${CLIP_CHECKLIST_VERSION}; ` +
        "look at the clip again and ack it under the current lines",
    };
  }
  return {
    code: "clip-not-looked",
    detail:
      `source ${id} sha256=${sha}: no passing clip look record (${v.detail}). Make the sheet, look at it under the clip lines, then run: ` +
      "npm run clip:look -- ack --clip <mp4> --spec <film-spec> --item <clip id> --answers <file> --by <name> --out <look folder>",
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
}

const USAGE_SHEET = "npm run clip:look -- sheet --clip <mp4> --spec <film-spec> --item <clip id> --out <dir>";

export function parseSheetArgs(argv: string[]): SheetArgs {
  if (argv[0] !== "sheet") throw new Refusal("usage", `unknown verb ${argv[0] ?? "(none)"}: ${USAGE_SHEET}`);
  const { vals } = parseFlags(argv.slice(1), ["--clip", "--spec", "--item", "--out"], USAGE_SHEET);
  for (const req of ["--clip", "--spec", "--item", "--out"]) {
    if (!vals[req]) throw new Refusal("usage", `missing required argument ${req}`);
  }
  return { clip: vals["--clip"], spec: vals["--spec"], item: vals["--item"], out: vals["--out"] };
}

/**
 * Make the sheet of one clip in --out and return the stdout line. A refusal throws before the
 * last file is written, and the three outputs of a refused run are removed, so --out is as it
 * was.
 */
export function makeSheet(a: SheetArgs): CliResult {
  const outReal = checkLookOutFolder(a.out);
  const cars = itemCars(readFilmSpec(a.spec), a.item);
  if (!hasSystemFfmpeg()) throw new Refusal("ffmpeg-missing", "no system ffmpeg (the clip look needs its select, scale and tile filters)");
  const name = path.basename(a.clip);
  let sha: string;
  try {
    sha = sha256File(a.clip);
  } catch {
    throw new Refusal("clip-unreadable", `${name} is not readable`);
  }
  const framesDir = path.join(outReal, `${sha}.frames`);
  const sheetFile = path.join(outReal, `${sha}.sheet.png`);
  const sidecarFile = path.join(outReal, sheetFileName(sha));
  const staging = path.join(outReal, `.${sha}.frames.part`);
  for (const p of [framesDir, sheetFile, sidecarFile, staging]) {
    if (fs.existsSync(p)) throw new Refusal("sheet-exists", `${path.basename(p)} is already in the out folder; move the old sheet away to make a new one`);
  }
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

    const sidecar = {
      schema: CLIP_SHEET_SCHEMA,
      clip_sha256: sha,
      duration_s: durationS,
      fps,
      frame_times: times,
      frame_sha256: times.map((_, i) => sha256File(path.join(framesDir, `frame-${String(i).padStart(pad, "0")}.png`))),
      item: a.item,
      cars,
      grid: { cols, rows },
      tile: { width: SHEET_TILE_WIDTH, height: Math.round(sheetH / rows) },
    };
    fs.writeFileSync(sidecarFile, `${JSON.stringify(sidecar, null, 2)}\n`);
  } catch (e) {
    fs.rmSync(staging, { recursive: true, force: true });
    for (const p of written) fs.rmSync(p, { recursive: true, force: true });
    throw e;
  }
  return { code: 0, out: `clip-look: wrote ${sheetFile} clip-sha256=${sha} frames=${times.length} duration-s=${durationS} fps=${fps}\n`, err: "" };
}

// ── the ack ───────────────────────────────────────────────────────────────────────────

const USAGE_ACK =
  "npm run clip:look -- ack --clip <mp4> --spec <film-spec> --item <clip id> --answers <file> --by <name> --out <dir> " +
  "[--waive <line id> --reason <text>]...";

/**
 * The flags after the verb, each with one value (a flag given twice or without a value is
 * usage), and the --waive <line id> --reason <text> pairs, read together.
 */
function parseFlags(rest: string[], flags: readonly string[], usage: string): { vals: Record<string, string>; waivers: { line: string; reason: string }[] } {
  const vals: Record<string, string> = {};
  const waivers: { line: string; reason: string }[] = [];
  for (let i = 0; i < rest.length; i++) {
    const k = rest[i];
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
  return { vals, waivers };
}

export interface AckArgs {
  clip: string;
  spec: string;
  item: string;
  answersFile: string;
  by: string;
  out: string;
  waivers: { line: string; reason: string }[];
}

export function parseAckArgs(argv: string[]): AckArgs {
  if (argv[0] !== "ack") throw new Refusal("usage", `unknown verb ${argv[0] ?? "(none)"}: ${USAGE_ACK}`);
  const { vals, waivers } = parseFlags(argv.slice(1), ["--clip", "--spec", "--item", "--answers", "--by", "--out"], USAGE_ACK);
  for (const req of ["--clip", "--spec", "--item", "--answers", "--out"]) {
    if (!vals[req]) throw new Refusal("usage", `missing required argument ${req}`);
  }
  if (vals["--by"] === undefined) throw new Refusal("usage", "missing required argument --by");
  if (vals["--by"].trim() === "") throw new Refusal("usage", "--by must name the person who looked at the clip");
  return {
    clip: vals["--clip"],
    spec: vals["--spec"],
    item: vals["--item"],
    answersFile: vals["--answers"],
    by: vals["--by"].trim(),
    out: vals["--out"],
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
  const cars = itemCars(readFilmSpec(a.spec), a.item);
  let sheet: unknown;
  try {
    sheet = JSON.parse(fs.readFileSync(path.join(outReal, sheetFileName(sha)), "utf8"));
  } catch {
    throw new Refusal("sheet-missing", `no ${sheetFileName(sha)} in the out folder: make the sheet of the clip for this item first`);
  }
  const s = asObj(sheet);
  if (s.schema !== CLIP_SHEET_SCHEMA || s.clip_sha256 !== sha || s.item !== a.item || JSON.stringify(s.cars) !== JSON.stringify(cars)) {
    throw new Refusal("sheet-missing", `the sheet ${sheetFileName(sha)} was not made for item ${a.item} with the cars the spec gives it now: make the sheet again`);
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
  const fault = clipLookFault(answers, a.waivers.map((w) => ({ line: w.line, by: a.by, reason: w.reason })), cars);
  if (fault !== null) throw new Refusal("look-not-passed", fault);

  const fields: ClipSheetFields = {
    clip_sha256: sha,
    duration_s: s.duration_s as number,
    fps: s.fps as number,
    frame_times: s.frame_times as number[],
    frame_sha256: s.frame_sha256 as string[],
    item: a.item,
    cars,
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
