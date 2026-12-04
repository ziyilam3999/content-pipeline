/**
 * Row A69 — film:screens build and check (thin CLI: tools/filmScreens.ts; npm run film:screens).
 *
 * build turns the PNG steps of each screens[] item of a film spec into one mp4 with the encode
 * of the v2 hand scripts (fixed QP, no B-frames, a key frame at the first frame of each step)
 * and prints one line per screen. check reads each mp4 and holds its still holds to the flicker
 * rule of the v2 script t6_flicker.py: a held screen decodes to the same luma pixels in the
 * strip above the buttons frame after frame, and two holds in a row come from pictures whose
 * strips agree.
 *
 * The rules of a screens[] item beyond id and car_text live here; film:spec check is unchanged.
 * docs/film-screens.md holds the rules and the code words.
 */

import { spawnSync } from "child_process";
import * as fs from "fs";
import * as path from "path";

import { Refusal } from "../adapters/videogen";
import * as contactSheet from "./contactSheet";
import { pathInsideRepo, resolveProbeTool, type ProbeTool } from "./clipIntake";
import { SLUG_RE, checkFilmSpec } from "./filmSpec";
import { decodePng } from "./pngProbe";

// ── constants ──────────────────────────────────────────────────────────────────────────

/** The height in px of the flicker strip: the rows y to y + 59 of the frame. */
export const STRIP_H = 60;
/** A step of at least this many seconds is a hold. */
export const HOLD_MIN_S = 0.3;
/** film.fps is a whole number from 1 to this. */
export const FPS_MAX = 60;
/** The pill sits this many px from the right edge, and this many from the top, of the frame. */
export const WATERMARK_MARGIN_X = 28;
export const WATERMARK_Y = 16;

/**
 * The encode kept from v2 (make_mp4s.py): libx264 at a fixed QP of 14, preset slow, no
 * B-frames, yuv420p, and a key frame at the first frame of each step. No rate constant and
 * no colour tag: with them held frames moved. The build passes each field to ffmpeg.
 */
export const SCREENS_ENCODE: Readonly<{ codec: string; args: readonly string[]; pixelFormat: string; keyFrameOption: string }> = Object.freeze({
  codec: "libx264",
  args: Object.freeze(["-qp", "14", "-preset", "slow", "-bf", "0"]),
  pixelFormat: "yuv420p",
  keyFrameOption: "-force_key_frames",
});

// ── small JSON helpers ─────────────────────────────────────────────────────────────────

type Json = Record<string, unknown>;
const asObj = (v: unknown): Json => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Json) : {});
const asArr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const show = (v: unknown): string => (typeof v === "string" ? JSON.stringify(v) : String(v));
const isWhole = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v);
const tail = (s: string): string => s.slice(-400).replace(/\s+/g, " ").trim();

/** The lines checkFilmSpec found in a spec; the first is printed after spec-not-passed. */
class SpecFaults extends Error {
  constructor(readonly faults: string[]) {
    super(faults[0]);
  }
}

// ── the frame count and the flicker rule (no ffmpeg) ───────────────────────────────────

/** The frames of a step of `seconds` at `fps`: seconds x fps rounded, a half rounding up; 0 when too short. */
export function stepFrames(seconds: number, fps: number): number {
  return Math.round(Number((seconds * fps).toFixed(9)));
}

/** A hold: a step of at least HOLD_MIN_S seconds. */
export const isHold = (seconds: number): boolean => seconds >= HOLD_MIN_S - 1e-9;

/** The luma strip (rows y to y + 59) of a decoded RGBA picture, one byte per pixel, as ffmpeg reads gray. */
export function lumaStrip(img: { width: number; data: Uint8Array }, y: number): Uint8Array {
  const out = new Uint8Array(img.width * STRIP_H);
  for (let r = 0; r < STRIP_H; r++) {
    for (let x = 0; x < img.width; x++) {
      const i = ((y + r) * img.width + x) * 4;
      out[r * img.width + x] = (66 * img.data[i] + 129 * img.data[i + 1] + 41 * img.data[i + 2] + 128) >> 8;
    }
  }
  return out;
}

/** The count of strip bytes that differ between two luma strips. */
export function stripChanged(a: Uint8Array, b: Uint8Array): number {
  let n = Math.abs(a.length - b.length);
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    if (a[i] !== b[i]) n++;
  }
  return n;
}

export interface RuleStep {
  /** The strip of each frame of the step; the source strip alone when the rule runs on PNGs. */
  frames: readonly Uint8Array[];
  /** The strip of the source PNG of the step. */
  source: Uint8Array;
  seconds: number;
  /** The step moves: it ends the run of holds it sits between. */
  moves: boolean;
}

export type FlickerFault =
  /** A frame of a hold differs from the first frame of the hold inside the strip. */
  | { kind: "frame"; step: number; frame: number; changed: number }
  /** Two holds in a row, with no step marked moves between, come from PNGs whose strips differ. */
  | { kind: "png-pair"; first: number; second: number; changed: number };

/**
 * The faults of the flicker rule on the steps of one screen. In each hold, each frame is
 * compared with the first frame of the hold. Two holds in a row are compared by their source
 * strips. A step marked moves ends the run only where it sits between the two holds: the mark
 * of a hold itself is not read by the pair rule, so that hold is compared with the hold before
 * it and with the hold after it. A short step not marked moves keeps the run.
 */
export function flickerFaults(steps: readonly RuleStep[]): FlickerFault[] {
  const out: FlickerFault[] = [];
  let lastHold: number | null = null;
  let moved = false;
  steps.forEach((s, k) => {
    if (!isHold(s.seconds)) {
      // a short step: its mark alone is read, and it ends the run of the two holds it sits between
      if (s.moves) moved = true;
      return;
    }
    if (lastHold !== null && !moved) {
      const changed = stripChanged(steps[lastHold].source, s.source);
      if (changed > 0) out.push({ kind: "png-pair", first: lastHold, second: k, changed });
    }
    const first = s.frames[0];
    for (let n = 1; n < s.frames.length; n++) {
      const changed = stripChanged(first, s.frames[n]);
      if (changed > 0) {
        out.push({ kind: "frame", step: k, frame: n, changed });
        break;
      }
    }
    // a hold starts the next pair, whatever its own mark
    lastHold = k;
    moved = false;
  });
  return out;
}

// ── the spec and its screens ───────────────────────────────────────────────────────────

export interface StepInput {
  png: string;
  seconds: number;
  moves: boolean;
  frames: number;
  /** The real path of the PNG; set when the file is read. */
  file: string;
  strip: Uint8Array;
}

export interface ScreenInput {
  id: string;
  stripY: number;
  steps: StepInput[];
  /** The sum of the frames of its steps. */
  frames: number;
}

export interface Film {
  width: number;
  height: number;
  fps: number;
}

interface Loaded {
  root: Json;
  film: Film;
  screens: ScreenInput[];
}

const PNG_PART_RE = /^[A-Za-z0-9._-]+$/;

/** A step's `png`: relative, parts joined by /, letters, digits, . _ - in each part, no .. part, ending .png. */
function pngPathOk(p: unknown): p is string {
  if (typeof p !== "string" || p === "" || path.isAbsolute(p) || /^[A-Za-z]:/.test(p) || !p.endsWith(".png")) return false;
  return !p.split("/").some((part) => !PNG_PART_RE.test(part) || part === "..");
}

function readFilm(root: Json): Film {
  const film = asObj(root.film);
  const width = film.width;
  const height = film.height;
  const fps = film.fps;
  if (!isWhole(width) || width % 2 !== 0) {
    throw new Refusal("size-bad", `film.width ${show(width)} is not an even whole number (the encode is yuv420p)`);
  }
  if (!isWhole(height) || height % 2 !== 0) {
    throw new Refusal("size-bad", `film.height ${show(height)} is not an even whole number (the encode is yuv420p)`);
  }
  if (!isWhole(fps) || fps < 1 || fps > FPS_MAX) {
    throw new Refusal("fps-bad", `film.fps ${show(fps)} is not a whole number from 1 to ${FPS_MAX}`);
  }
  return { width, height, fps };
}

function readScreens(root: Json, film: Film): ScreenInput[] {
  return asArr(root.screens).map((item, i) => {
    const o = asObj(item);
    if (typeof o.id !== "string" || !SLUG_RE.test(o.id)) {
      throw new Refusal("screen-id-bad", `screens[${i}] id ${show(o.id)} is not lower-case letters, digits and dash`);
    }
    const id = o.id;
    if (!Array.isArray(o.steps) || o.steps.length === 0) {
      throw new Refusal("screen-empty", `${id} has no steps`);
    }
    let frames = 0;
    const steps = o.steps.map((rawStep, k): StepInput => {
      const at = `${id} ${k}`;
      const st = asObj(rawStep);
      const png = st.png;
      if (!pngPathOk(png)) {
        throw new Refusal("png-path", `${at} ${show(png)} is not a relative .png path of letters, digits, . _ and - with no .. part`);
      }
      const sec = st.seconds;
      const moves = st.moves === undefined ? false : st.moves;
      const n = typeof sec === "number" && sec > 0 ? stepFrames(sec, film.fps) : 0;
      if (typeof sec !== "number" || n < 1 || typeof moves !== "boolean") {
        throw new Refusal("step-bad", `${at} seconds ${show(sec)} is not a number above 0 that makes at least one frame, or moves is not a boolean`);
      }
      frames += n;
      return { png, seconds: sec, moves, frames: n, file: "", strip: new Uint8Array(0) };
    });
    const y = o.flicker_strip_y;
    if (!isWhole(y) || y < 0 || y + STRIP_H > film.height) {
      throw new Refusal("strip-bad", `${id} flicker_strip_y ${show(y)} is not a whole number from 0 to ${film.height - STRIP_H}`);
    }
    const stripY: number = y;
    return { id, stripY, steps, frames };
  });
}

/** The spec of a build or a check: a spec film:spec check passes, with an even size and a whole fps. */
function loadSpec(specFile: string): Loaded {
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(specFile, "utf8"));
  } catch {
    throw new Refusal("spec-invalid", `spec ${specFile} is not readable JSON`);
  }
  const faults = checkFilmSpec(raw);
  if (faults.length > 0) throw new SpecFaults(faults);
  const root = asObj(raw);
  const film = readFilm(root);
  return { root, film, screens: readScreens(root, film) };
}

/**
 * The watermark flags of the screen beats of each screen. A beat with no key reads as false.
 * Mixed flags refuse; with --watermark a false refuses, without it a true refuses. A screen
 * with no screen beat has no flag to read.
 */
function readWatermarkFlags(root: Json, ids: readonly string[], want: boolean): void {
  const beats = asArr(root.beats).map(asObj);
  for (const id of ids) {
    let trues = 0;
    let falses = 0;
    for (const b of beats) {
      if (b.kind !== "screen" || b.source !== id) continue;
      if (b.watermark === true) trues++;
      else if (b.watermark === undefined || b.watermark === false) falses++;
      else throw new Refusal("spec-invalid", `beat ${show(b.n)} watermark ${show(b.watermark)} is not a boolean`);
    }
    if (trues > 0 && falses > 0) throw new Refusal("watermark-mixed", `${id}: its screen beats differ on watermark`);
    if (want && falses > 0) throw new Refusal("watermark-clash", `${id}: --watermark is given and a screen beat of the screen has no watermark true`);
    if (!want && trues > 0) throw new Refusal("watermark-missing", `${id}: a screen beat asks for the watermark and --watermark is not given`);
  }
}

// ── the PNG inputs ─────────────────────────────────────────────────────────────────────

interface Watermark {
  file: string;
  width: number;
  height: number;
}

const inside = (dir: string, file: string): boolean => file === dir || file.startsWith(dir + path.sep);

/** Read each step PNG of each screen with decodePng; a screen is refused before the next is read. */
function readPngs(pngDir: string, screens: readonly ScreenInput[], film: Film): void {
  let pngReal: string;
  try {
    pngReal = fs.realpathSync(pngDir);
  } catch {
    pngReal = path.resolve(pngDir);
  }
  for (const s of screens) {
    for (const [k, st] of s.steps.entries()) {
      const file = path.join(pngDir, st.png);
      let real: string;
      try {
        real = fs.realpathSync(file);
      } catch {
        throw new Refusal("png-missing", `${s.id} ${st.png}`);
      }
      if (!inside(pngReal, real)) throw new Refusal("png-path", `${s.id} ${k} ${st.png} does not lie inside the png folder`);
      let img: { width: number; height: number; data: Uint8Array };
      try {
        img = decodePng(fs.readFileSync(real));
      } catch {
        throw new Refusal("png-bad", `${s.id} ${st.png} is not an 8-bit, non-interlaced RGB or RGBA PNG`);
      }
      if (img.width !== film.width || img.height !== film.height) {
        throw new Refusal("png-size", `${s.id} ${st.png} ${img.width}x${img.height} is not the film size ${film.width}x${film.height}`);
      }
      st.file = real;
      st.strip = lumaStrip(img, s.stripY);
    }
  }
}

function readWatermark(file: string, film: Film): Watermark {
  let img: { width: number; height: number; data: Uint8Array };
  try {
    img = decodePng(fs.readFileSync(file));
  } catch {
    throw new Refusal("watermark-bad", `watermark ${file} is not an 8-bit, non-interlaced RGB or RGBA PNG`);
  }
  if (img.width > film.width - WATERMARK_MARGIN_X || img.height > film.height - WATERMARK_Y) {
    throw new Refusal("watermark-bad", `watermark ${file} is ${img.width}x${img.height}, above ${film.width - WATERMARK_MARGIN_X}x${film.height - WATERMARK_Y}`);
  }
  return { file, width: img.width, height: img.height };
}

// ── the out folder ─────────────────────────────────────────────────────────────────────

/** The out folder: a real folder outside any repo (the mp4s are not committed). */
function checkOutFolder(p: string): string {
  if (pathInsideRepo(path.resolve(p))) {
    throw new Refusal("out-inside-repo", `out folder ${p} is inside a repo; keep the mp4s outside it`);
  }
  let st: fs.Stats;
  try {
    st = fs.lstatSync(p);
  } catch {
    throw new Refusal("out-bad", `out folder ${p} is missing`);
  }
  if (st.isSymbolicLink()) throw new Refusal("out-bad", `out folder ${p} is a symlink`);
  if (!st.isDirectory()) throw new Refusal("out-bad", `out folder ${p} is not a folder`);
  let real: string;
  try {
    real = fs.realpathSync(p);
  } catch {
    throw new Refusal("out-bad", `out folder ${p} is not a folder`);
  }
  if (pathInsideRepo(real)) {
    throw new Refusal("out-inside-repo", `out folder ${p} is inside a repo; keep the mp4s outside it`);
  }
  return real;
}

// ── ffmpeg and ffprobe ─────────────────────────────────────────────────────────────────

/** The loader env the bundled ffprobe needs next to the vendored ffmpeg (the rule of clipIntake). */
function loaderEnv(dir: string): NodeJS.ProcessEnv {
  if (process.platform === "darwin") return { ...process.env, DYLD_FALLBACK_LIBRARY_PATH: dir };
  if (process.platform === "linux") {
    const prev = process.env.LD_LIBRARY_PATH;
    return { ...process.env, LD_LIBRARY_PATH: prev ? `${dir}:${prev}` : dir };
  }
  return { ...process.env };
}

function run(ffmpeg: string, args: string[]): { status: number | null; stdout: Buffer; stderr: string } {
  const res = spawnSync(ffmpeg, args, { encoding: "buffer", maxBuffer: 512 * 1024 * 1024, timeout: 600000 });
  if (res.error) throw new Error(`ffmpeg could not be run: ${res.error.message}`);
  return { status: res.status, stdout: res.stdout ?? Buffer.alloc(0), stderr: `${res.stderr ?? ""}` };
}

/** The system ffmpeg, or a refusal; called through the module export so a spy takes effect. */
function systemFfmpeg(what: string): string {
  if (!contactSheet.hasSystemFfmpeg()) throw new Refusal("ffmpeg-missing", `no system ffmpeg (film:screens ${what} needs its trim, concat and format filters)`);
  try {
    return contactSheet.resolveSystemFfmpeg();
  } catch (e) {
    throw new Refusal("ffmpeg-missing", `no system ffmpeg (${e instanceof Error ? e.message : String(e)})`);
  }
}

/** Encode the steps of one screen to the staging file: each PNG held for its frames, joined, then the pill when one is given. */
function encodeScreen(ffmpeg: string, film: Film, s: ScreenInput, wm: Watermark | undefined, staging: string): void {
  const args: string[] = ["-y", "-hide_banner", "-loglevel", "error", "-nostdin"];
  for (const st of s.steps) {
    // one frame more than the step needs: trim cuts the exact count
    args.push("-loop", "1", "-framerate", String(film.fps), "-t", ((st.frames + 1) / film.fps).toFixed(6), "-i", st.file);
  }
  if (wm !== undefined) args.push("-i", wm.file);
  const graph = s.steps.map((st, i) => `[${i}:v]trim=end_frame=${st.frames},setpts=PTS-STARTPTS,setsar=1[v${i}]`);
  graph.push(`${s.steps.map((_, i) => `[v${i}]`).join("")}concat=n=${s.steps.length}:v=1:a=0[cat]`);
  let sink = "cat";
  if (wm !== undefined) {
    graph.push(`[${s.steps.length}:v]format=rgba[pill]`, "[cat]format=rgba[base]", `[base][pill]overlay=W-w-${WATERMARK_MARGIN_X}:${WATERMARK_Y}[worn]`);
    sink = "worn";
  }
  const starts: string[] = [];
  let n = 0;
  for (const st of s.steps) {
    starts.push((n / film.fps).toFixed(6));
    n += st.frames;
  }
  args.push(
    "-filter_complex", graph.join(";"),
    "-map", `[${sink}]`,
    "-an",
    "-c:v", SCREENS_ENCODE.codec,
    ...SCREENS_ENCODE.args,
    "-pix_fmt", SCREENS_ENCODE.pixelFormat,
    SCREENS_ENCODE.keyFrameOption, starts.join(","),
    staging,
  );
  const r = run(ffmpeg, args);
  if (r.status !== 0 || !fs.existsSync(staging) || fs.statSync(staging).size === 0) {
    throw new Refusal("encode-failed", `${s.id}: ffmpeg did not write the mp4 (${tail(r.stderr) || `exit ${r.status}`})`);
  }
}

interface Shape {
  width: number;
  height: number;
  /** The frame rate as a fraction, as ffprobe prints it. */
  rate: string;
  frames: number;
}

/** The size, the rate and the frame count of an mp4, read with the bundled ffprobe. */
function probeMp4(tool: ProbeTool, file: string): Shape {
  const res = spawnSync(tool.bin, ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", "-count_frames", file], {
    env: loaderEnv(tool.dir),
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  let doc: { streams?: Record<string, unknown>[]; format?: { tags?: Record<string, unknown> } };
  try {
    if (res.status !== 0) throw new Error("probe failed");
    doc = JSON.parse(res.stdout) as typeof doc;
  } catch {
    throw new Refusal("mp4-bad", `${path.basename(file)} cannot be read as video by ffprobe`);
  }
  const stream = (doc.streams ?? []).find((s) => s && s.codec_type === "video");
  const frames = Number(stream?.nb_read_frames);
  if (stream === undefined || !Number.isInteger(frames) || frames < 1) {
    throw new Refusal("mp4-bad", `${path.basename(file)} holds no video stream of whole frames`);
  }
  return {
    width: Number(stream.width),
    height: Number(stream.height),
    rate: String(stream.r_frame_rate ?? ""),
    frames,
  };
}

/** The luma strip of each frame of an mp4: crop=<width>:60:0:<y>,format=gray, as raw bytes. */
function decodeStrips(ffmpeg: string, file: string, film: Film, frames: number, y: number, id: string): Uint8Array[] {
  const r = run(ffmpeg, ["-hide_banner", "-loglevel", "error", "-nostdin", "-i", file, "-vf", `crop=${film.width}:${STRIP_H}:0:${y},format=gray`, "-f", "rawvideo", "-pix_fmt", "gray", "pipe:1"]);
  const size = film.width * STRIP_H;
  if (r.status !== 0 || r.stdout.length !== frames * size) {
    throw new Refusal("mp4-bad", `${id}.mp4 gives ${r.stdout.length / size} frames of the strip, ${frames} wanted`);
  }
  return Array.from({ length: frames }, (_, n) => new Uint8Array(r.stdout.subarray(n * size, (n + 1) * size)));
}

// ── the two verbs ──────────────────────────────────────────────────────────────────────

export interface CliResult {
  code: number;
  out: string;
  err: string;
}

const USAGE =
  "usage film:screens build --spec <file> --png <dir> --out <dir> [--watermark <png>] " +
  "| film:screens check --spec <file> --png <dir> --mp4 <dir>";

export interface BuildArgs {
  verb: "build";
  spec: string;
  png: string;
  out: string;
  watermark?: string;
}

export interface CheckArgs {
  verb: "check";
  spec: string;
  png: string;
  mp4: string;
}

export type FilmScreensArgs = BuildArgs | CheckArgs;

const FLAGS: Readonly<Record<string, readonly string[]>> = {
  build: ["--spec", "--png", "--out", "--watermark"],
  check: ["--spec", "--png", "--mp4"],
};
const REQUIRED: Readonly<Record<string, readonly string[]>> = {
  build: ["--spec", "--png", "--out"],
  check: ["--spec", "--png", "--mp4"],
};

export function parseFilmScreensArgs(argv: string[]): FilmScreensArgs {
  const verb = argv[0];
  if (verb !== "build" && verb !== "check") {
    throw new Refusal("usage", `unknown verb ${verb === undefined ? "(none)" : JSON.stringify(verb)}: ${USAGE}`);
  }
  const vals: Record<string, string> = {};
  for (let i = 1; i < argv.length; i++) {
    const k = argv[i];
    if (!FLAGS[verb].includes(k) || i + 1 >= argv.length) throw new Refusal("usage", `bad or incomplete argument ${k}: ${USAGE}`);
    if (k in vals) throw new Refusal("usage", `${k} is given twice: ${USAGE}`);
    vals[k] = argv[++i];
  }
  for (const r of REQUIRED[verb]) {
    if (!vals[r]) throw new Refusal("usage", `missing required argument ${r}: ${USAGE}`);
  }
  const common = { spec: vals["--spec"], png: vals["--png"] };
  if (verb === "build") return { verb, ...common, out: vals["--out"], ...(vals["--watermark"] === undefined ? {} : { watermark: vals["--watermark"] }) };
  return { verb, ...common, mp4: vals["--mp4"] };
}

/** The mp4 of a screen is written under this name in the out folder and renamed when it is whole. */
function stagingOf(out: string, id: string): string {
  return path.join(out, `.${id}.part.mp4`);
}

/** One mp4 per screen; a refusal throws before anything stays in the out folder. */
function buildScreens(a: BuildArgs): CliResult {
  const out = checkOutFolder(a.out);
  const { root, film, screens } = loadSpec(a.spec);
  readWatermarkFlags(root, screens.map((s) => s.id), a.watermark !== undefined);
  readPngs(a.png, screens, film);
  const wm = a.watermark === undefined ? undefined : readWatermark(a.watermark, film);
  for (const s of screens) {
    if (fs.existsSync(path.join(out, `${s.id}.mp4`))) throw new Refusal("out-exists", `${s.id}.mp4 is already in the out folder; move the old file away`);
  }
  const ffmpeg = systemFfmpeg("build");
  const written: string[] = [];
  try {
    for (const s of screens) {
      encodeScreen(ffmpeg, film, s, wm, stagingOf(out, s.id));
      fs.renameSync(stagingOf(out, s.id), path.join(out, `${s.id}.mp4`));
      written.push(path.join(out, `${s.id}.mp4`));
    }
  } catch (e) {
    // each input is checked before the first encode; a failed encode leaves the folder as it was
    for (const s of screens) fs.rmSync(stagingOf(out, s.id), { force: true });
    for (const p of written) fs.rmSync(p, { force: true });
    if (e instanceof Refusal) throw e;
    throw new Refusal("encode-failed", `ffmpeg could not finish (${e instanceof Error ? e.message : String(e)})`);
  }
  const lines = screens.map((s) => `film-screens ${s.id} frames=${s.frames} sha256=${contactSheet.sha256File(path.join(out, `${s.id}.mp4`))}\n`);
  return { code: 0, out: lines.join(""), err: "" };
}

/** PASS flicker <id> or one FAIL line per fault; exit 2 on a refusal, 1 on a FAIL. */
function checkScreens(a: CheckArgs): CliResult {
  const { film, screens } = loadSpec(a.spec);
  readPngs(a.png, screens, film);
  // each mp4 is looked for before the ffmpeg lookup: an absent mp4 is mp4-missing with or without ffmpeg
  const missing = screens.find((s) => !fs.existsSync(path.join(a.mp4, `${s.id}.mp4`)));
  if (missing) throw new Refusal("mp4-missing", `${missing.id}.mp4 is not in the mp4 folder`);
  const ffmpeg = systemFfmpeg("check");
  const tool = resolveProbeTool();
  const lines: string[] = [];
  let fail = 0;
  for (const s of screens) {
    const file = path.join(a.mp4, `${s.id}.mp4`);
    const shape = probeMp4(tool, file);
    const bad: string[] = [];
    if (shape.width !== film.width || shape.height !== film.height) bad.push("size");
    if (shape.rate !== `${film.fps}/1`) bad.push("fps");
    if (shape.frames !== s.frames) bad.push("frames");
    if (bad.length > 0) {
      for (const b of bad) lines.push(`FAIL shape ${s.id} ${b}`);
      fail++;
      continue;
    }
    const strips = decodeStrips(ffmpeg, file, film, s.frames, s.stripY, s.id);
    let start = 0;
    const faults = flickerFaults(
      s.steps.map((st) => {
        const frames = strips.slice(start, start + st.frames);
        start += st.frames;
        return { frames, source: st.strip, seconds: st.seconds, moves: st.moves };
      }),
    );
    if (faults.length === 0) {
      lines.push(`PASS flicker ${s.id}`);
      continue;
    }
    fail++;
    for (const f of faults) {
      lines.push(f.kind === "frame" ? `FAIL flicker ${s.id} step ${f.step} frame ${f.frame} changed ${f.changed}` : `FAIL flicker ${s.id} png-pair ${f.first}-${f.second} changed ${f.changed}`);
    }
  }
  return { code: fail > 0 ? 1 : 0, out: lines.map((l) => `${l}\n`).join(""), err: "" };
}

export function runFilmScreens(argv: string[]): CliResult {
  try {
    const a = parseFilmScreensArgs(argv);
    return a.verb === "build" ? buildScreens(a) : checkScreens(a);
  } catch (e) {
    if (e instanceof SpecFaults) {
      return { code: 2, out: "", err: [`spec-not-passed ${e.faults[0]}`, ...e.faults.slice(1)].map((l) => `${l}\n`).join("") };
    }
    if (e instanceof Refusal) return { code: 2, out: "", err: `${e.message}\n` };
    return { code: 1, out: "", err: `film-screens: error: ${e instanceof Error ? e.message : String(e)}\n` };
  }
}
