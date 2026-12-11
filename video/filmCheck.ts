/**
 * Row A69 — film:check, one free check of a finished film against its spec and its cut record
 * (thin CLI: tools/filmCheck.ts; npm run film:check).
 *
 * The parts, in order: shape (the size, the rate and the frame count of the film against the
 * spec), beats (the cut record against the spec, beat by beat, and against the frames its
 * segments decode to), picture (the film against the cut picture, frame by frame, next to the
 * verify of film:cut), flicker (rule 1 of film:screens on the frames of each screen beat, in
 * the window the spec gives the beat), spend (the total of the spec's spend file under its
 * cap, and the clip of each clip beat, and of each two-shot beat, on an outcome line of status
 * ok), each paid parent of a clip that is a free edit of paid clips on an outcome line of status
 * ok too. The clip of each mirror record met on the way (the clip of the beat, or an edited clip
 * of its chain of records) is held to the frames of its parent, as the build held it: `--clips`
 * names the folder of the clips, where the check finds the clip of the record and its parent by
 * sha256. Then the spend report, which changes no exit code: the paid clips that
 * reached the film by their own frames, those that reached it by an edit record, and those that
 * did not. A two-shot beat plays two clips, a top one and a bottom one, and each counts as a
 * clip of the cut.
 *
 * The command reads files and runs the local ffmpeg and the bundled ffprobe. It makes no paid
 * call, no network request, reads no key and writes no file. docs/film-check.md holds the
 * rules and the code words.
 */

import { spawnSync } from "child_process";
import * as fs from "fs";
import * as path from "path";

import { Refusal, SERVICE_CAP_GROUPS, readLedgerTotal, usdToMicro } from "../adapters/videogen";
import * as contactSheet from "./contactSheet";
import { readSpend } from "./clipEdit";
import { resolveProbeTool } from "./clipIntake";
import { checkEditFolder, checkMirror, clipFinder, readCutRecord, verifyCut, clipOrigin, type BeatKind, type ClipFinder, type CutRecord, type SpendState } from "./filmCut";
import { STRIP_H, flickerFaults, stepFrames } from "./filmScreens";
import { checkFilmSpec } from "./filmSpec";

// ── constants and small helpers ──────────────────────────────────────────────────────────

export const PASS_LINE = "PASS film-check";
export const USAGE = "usage film:check --spec <file> --film <mp4> --cut <dir> [--spend <file>]... [--clip-edits <dir>] [--clips <dir>]";

type Json = Record<string, unknown>;
/** One line of a spend file, as JSON read it. */
type Line = Record<string, unknown>;
const asObj = (v: unknown): Json => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Json) : {});
const asArr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const isWhole = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v);
/** A value as a FAIL line prints it: a missing value and null both print null. */
const show = (v: unknown): string => (v === null || v === undefined ? "null" : String(v));
const tail = (s: string): string => s.slice(-400).replace(/\s+/g, " ").trim();
const own = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);

/** The lines checkFilmSpec found in a spec; the first is printed after spec-not-passed. */
class SpecFaults extends Error {
  constructor(readonly faults: string[]) {
    super(faults[0]);
  }
}

/** Whole micro-USD as plain decimals: no exponent and no trailing zeros (1000001 -> "1.000001", 300000 -> "0.3"). */
export function usdText(micro: number): string {
  const whole = Math.floor(micro / 1e6);
  const frac = String(micro - whole * 1e6).padStart(6, "0").replace(/0+$/, "");
  return frac === "" ? String(whole) : `${whole}.${frac}`;
}

/** Is the service of a spend line in the AI video cap group (the table's own keys only)? */
const isVideoService = (service: unknown): boolean => typeof service === "string" && own(SERVICE_CAP_GROUPS, service) && SERVICE_CAP_GROUPS[service] === "ai-video";

/** A line that makes a clip: kind outcome, status ok and a service of the AI video group. */
const isClipOutcome = (l: Line): boolean => l.kind === "outcome" && l.status === "ok" && isVideoService(l.service);

/** Why a path is not a plain file: absent, a symlink, a folder or another kind; null when it is one. */
type NotPlain = "missing" | "symlink" | "folder" | "other";
function notPlain(file: string): NotPlain | null {
  let st: fs.Stats;
  try {
    st = fs.lstatSync(file);
  } catch {
    return "missing";
  }
  if (st.isSymbolicLink()) return "symlink";
  if (st.isDirectory()) return "folder";
  return st.isFile() ? null : "other";
}

// ── the inputs, in the order they are checked ────────────────────────────────────────────

/** The spec as the check reads it: the film, the spend file and its cap, the beats and the screens. */
interface Spec {
  width: number;
  height: number;
  fps: number;
  /** The spend file of the film: budget.ledger joined to the real folder of the spec. */
  ledger: string;
  /** budget.cap_usd in whole micro-USD. */
  capMicro: number;
  beats: Json[];
  screens: Map<string, Json>;
}

/** (2): a plain file of JSON that passes film:spec check. */
function loadSpec(file: string): Spec {
  const fault = notPlain(file);
  if (fault === "missing") throw new Refusal("spec-invalid", `spec ${file} is missing`);
  if (fault !== null) throw new Refusal("spec-invalid", `spec ${file} is a ${fault}, not a plain file`);
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    throw new Refusal("spec-invalid", `spec ${file} is not readable JSON`);
  }
  const faults = checkFilmSpec(raw);
  if (faults.length > 0) throw new SpecFaults(faults);
  const root = asObj(raw);
  const film = asObj(root.film);
  const budget = asObj(root.budget);
  const screens = new Map<string, Json>();
  for (const item of asArr(root.screens)) {
    const o = asObj(item);
    screens.set(String(o.id), o);
  }
  return {
    width: film.width as number,
    height: film.height as number,
    fps: film.fps as number,
    ledger: path.join(fs.realpathSync(path.dirname(file)), String(budget.ledger)),
    capMicro: usdToMicro(budget.cap_usd as number),
    beats: asArr(root.beats).map(asObj),
    screens,
  };
}

/** (3): a real folder that holds a record film-cut/1. */
function loadCut(dir: string): CutRecord {
  let st: fs.Stats;
  try {
    st = fs.lstatSync(dir);
  } catch {
    throw new Refusal("cut-bad", `cut folder ${dir} is missing`);
  }
  if (st.isSymbolicLink()) throw new Refusal("cut-bad", `cut folder ${dir} is a symlink`);
  if (!st.isDirectory()) throw new Refusal("cut-bad", `cut ${dir} is not a folder`);
  return readCutRecord(dir);
}

interface Spend {
  /** The lines of the spec's spend file, and its total in whole micro-USD. */
  own: Line[];
  total: number;
  /** The lines of each extra --spend file, in the order named. */
  extra: Line[];
}

/** (4): the spec's spend file, then each extra --spend file. */
function loadSpend(s: Spec, extraFiles: readonly string[]): Spend {
  const ledger = s.ledger;
  if (fs.existsSync(`${ledger}.lock`)) throw new Refusal("ledger-busy", `lock file ${ledger}.lock exists`);
  const fault = notPlain(ledger);
  if (fault === "missing") throw new Refusal("ledger-missing", `spend file ${ledger} is missing`);
  if (fault !== null) throw new Refusal("ledger-unreadable", `spend file ${ledger} is a ${fault}, not a plain file`);
  const total = readLedgerTotal(ledger);
  const read = readSpend([ledger]);
  if ("unreadable" in read) throw new Refusal("ledger-unreadable", `${ledger}: ${read.unreadable}`);
  const ownLines = read.lines as Line[];
  if (ownLines.length === 0) throw new Refusal("ledger-empty", `spend file ${ledger} holds no line`);
  for (const l of ownLines) {
    if (isVideoService(l.service) && typeof l.attempt_id !== "string") {
      throw new Refusal("spend-line-bad", `a line of service ${String(l.service)} in ${ledger} has no attempt_id`);
    }
  }
  const extra: Line[] = [];
  for (const file of extraFiles) {
    const why = notPlain(file);
    if (why === "missing") throw new Refusal("spend-unreadable", `spend file ${file} is missing`);
    if (why !== null) throw new Refusal("spend-unreadable", `spend file ${file} is a ${why}, not a plain file`);
    const r = readSpend([file]);
    if ("unreadable" in r) throw new Refusal("spend-unreadable", `${file}: ${r.unreadable}`);
    extra.push(...(r.lines as Line[]));
  }
  return { own: ownLines, total, extra };
}

/** (5): the system ffmpeg, or a refusal; found through the module export so that a spy takes effect. */
function systemFfmpeg(): string {
  if (!contactSheet.hasSystemFfmpeg()) throw new Refusal("ffmpeg-missing", "no system ffmpeg (film:check needs its framemd5, crop, format, hflip and psnr filters)");
  try {
    return contactSheet.resolveSystemFfmpeg();
  } catch (e) {
    throw new Refusal("ffmpeg-missing", `no system ffmpeg (${e instanceof Error ? e.message : String(e)})`);
  }
}

// ── ffmpeg and ffprobe ───────────────────────────────────────────────────────────────────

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

/** The words of an ffmpeg error, without the pointers of its bracket tags: they say nothing to a reader. */
const said = (stderr: string): string => tail(stderr.replace(/\[\S+ @ 0x[0-9a-f]+\] ?/g, ""));

const MD5_RE = /^[0-9a-f]{32}$/;

/** The md5 of each frame of the first video stream of an mp4, by ffmpeg framemd5; a file ffmpeg cannot decode refuses mp4-bad. */
function frameMd5s(ffmpeg: string, file: string): string[] {
  const r = run(ffmpeg, ["-hide_banner", "-loglevel", "error", "-nostdin", "-i", file, "-map", "0:v:0", "-an", "-f", "framemd5", "-"]);
  const md5s = r.stdout
    .toString("utf8")
    .split("\n")
    .filter((l) => l.trim() !== "" && !l.startsWith("#"))
    .map((l) => l.split(",").map((s) => s.trim()).reverse().find((s) => MD5_RE.test(s)));
  if (r.status !== 0 || md5s.length === 0 || md5s.some((m) => m === undefined)) {
    throw new Refusal("mp4-bad", `${path.basename(file)} cannot be decoded by ffmpeg (${said(`${r.stderr}`) || "no frame"})`);
  }
  return md5s as string[];
}

/** The luma strip of each frame of an mp4: crop=<width>:60:0:<y>,format=gray, as raw bytes (the strip decode of film:screens). */
function frameStrips(ffmpeg: string, file: string, width: number, y: number): Uint8Array[] {
  const r = run(ffmpeg, ["-hide_banner", "-loglevel", "error", "-nostdin", "-i", file, "-map", "0:v:0", "-an", "-vf", `crop=${width}:${STRIP_H}:0:${y},format=gray`, "-f", "rawvideo", "-pix_fmt", "gray", "pipe:1"]);
  const size = width * STRIP_H;
  if (r.status !== 0 || r.stdout.length === 0 || r.stdout.length % size !== 0) {
    throw new Refusal("mp4-bad", `${path.basename(file)} gives no whole frames of the strip of ${size} bytes (${said(`${r.stderr}`) || `exit ${r.status}`})`);
  }
  return Array.from({ length: r.stdout.length / size }, (_, n) => new Uint8Array(r.stdout.subarray(n * size, (n + 1) * size)));
}

/** The first video stream of an mp4 by the bundled ffprobe, its frames counted. */
interface FilmShape {
  width: number;
  height: number;
  /** The frame rate as a fraction, as ffprobe prints it. */
  rate: string;
  /** The mean frame rate as a fraction, as ffprobe prints it (0/0 when unknown). */
  avgRate: string;
  /** The frame count the stream header names; null where it names none. */
  headerFrames: number | null;
  /** The frames ffprobe decoded. */
  frames: number;
}

/** The shape of the first video stream; null when the bundled ffprobe reads no video stream of whole frames. */
function probeFilm(file: string): FilmShape | null {
  const tool = resolveProbeTool();
  const res = spawnSync(tool.bin, ["-v", "error", "-print_format", "json", "-show_streams", "-count_frames", file], {
    env: loaderEnv(tool.dir),
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  let doc: { streams?: Json[] };
  try {
    if (res.status !== 0) throw new Error("probe failed");
    doc = JSON.parse(res.stdout) as typeof doc;
  } catch {
    return null;
  }
  const stream = (doc.streams ?? []).find((s) => s && s.codec_type === "video");
  const frames = Number(stream?.nb_read_frames);
  if (stream === undefined || !Number.isInteger(frames) || frames < 1) return null;
  const header = Number(stream.nb_frames);
  return {
    width: Number(stream.width),
    height: Number(stream.height),
    rate: String(stream.r_frame_rate ?? ""),
    avgRate: String(stream.avg_frame_rate ?? ""),
    headerFrames: stream.nb_frames !== undefined && Number.isInteger(header) ? header : null,
    frames,
  };
}

interface Film {
  shape: FilmShape;
  /** The md5 of each decoded frame. */
  md5s: string[];
}

/** (6): a plain file with a first video stream that decodes in full. */
function readFilm(ffmpeg: string, file: string): Film {
  const fault = notPlain(file);
  if (fault === "missing") throw new Refusal("film-bad", `film ${file} is missing`);
  if (fault !== null) throw new Refusal("film-bad", `film ${file} is a ${fault}, not a plain file`);
  if (fs.statSync(file).size === 0) throw new Refusal("film-bad", `film ${file} is empty`);
  const shape = probeFilm(file);
  if (shape === null) throw new Refusal("film-bad", `the bundled ffprobe reads no video stream of whole frames in film ${file}`);
  let md5s: string[];
  try {
    md5s = frameMd5s(ffmpeg, file);
  } catch (e) {
    throw new Refusal("film-bad", `the video stream of film ${file} does not decode (${e instanceof Refusal ? e.detail : e instanceof Error ? e.message : String(e)})`);
  }
  const named = shape.headerFrames === null ? "no count" : String(shape.headerFrames);
  if (md5s.length !== shape.frames || (shape.headerFrames !== null && md5s.length !== shape.headerFrames)) {
    throw new Refusal("film-bad", `the video stream of film ${file} decodes to ${md5s.length} frames; ffprobe reads ${shape.frames} and the header names ${named}`);
  }
  return { shape, md5s };
}

// ── the parts ────────────────────────────────────────────────────────────────────────────

/** A beat of the spec as the parts read it; `frames` is the frames of its seconds at film.fps. */
interface Beat {
  n: unknown;
  kind: BeatKind | "clip-inset" | undefined;
  source: unknown;
  /** The clips[] id of the bottom shot; a two-shot beat alone holds it. */
  source_bottom: unknown;
  seconds: unknown;
  frames: number;
}

/** A frame rate as ffprobe prints it, as a fraction; null when it is not one above 0. */
function fraction(s: string): { n: number; d: number } | null {
  const m = s.match(/^(\d+)\/(\d+)$/);
  if (m === null || Number(m[1]) <= 0 || Number(m[2]) <= 0) return null;
  return { n: Number(m[1]), d: Number(m[2]) };
}

/** The lines of one part: its PASS line when it found no fault, else one FAIL line per fault. A refusal thrown inside a part is a FAIL line of that part. */
function part(name: string, pass: string, fn: () => string[]): string[] {
  try {
    const faults = fn();
    return faults.length === 0 ? [`PASS ${pass}`] : faults.map((f) => `FAIL ${name} ${f}`);
  } catch (e) {
    if (e instanceof Refusal) return [`FAIL ${name} ${e.code} ${e.detail}`];
    throw e;
  }
}

/**
 * The spend report, which changes no exit code. A paid clip is an attempt_id of the spec's
 * spend file with a line of a service of the AI video group, except a sound swap (its attempt
 * line holds sent.media_type "audio"). Its cost is the sum of cost_usd over the lines of that
 * attempt_id. It reached the film when one of its lines is a clip outcome whose file_sha256 is
 * a clip of a beat of the cut: `clip_sha256` of a clip beat or of a two-shot beat, or
 * `clip_bottom_sha256` of a two-shot beat. A paid clip no beat plays reached it by an edit
 * record when a clip outcome of its lines holds the sha256 of a paid parent in `editHashes`: it
 * counts in `reached` and prints `reached=edit`. `clips usd` is the sum of the paid clips' costs
 * and `other usd` the total less that sum.
 */
export function spendReport(spend: Spend, clipHashes: readonly string[], editHashes: readonly string[] = []): string[] {
  // the lines of the spec's spend file by attempt_id, in the order of each first line
  const order: string[] = [];
  const byId = new Map<string, Line[]>();
  for (const l of spend.own) {
    const id = l.attempt_id;
    if (typeof id !== "string") continue;
    if (!byId.has(id)) {
      byId.set(id, []);
      order.push(id);
    }
    (byId.get(id) as Line[]).push(l);
  }
  // a paid clip: an attempt with a line of a service of the AI video group, that is no sound swap
  const paid = order.filter((id) => {
    const ls = byId.get(id) as Line[];
    const swap = ls.some((l) => l.kind === "attempt" && asObj(l.sent).media_type === "audio");
    return !swap && ls.some((l) => isVideoService(l.service));
  });
  /** Did the paid clip reach the film: one of its lines is a clip outcome whose file_sha256 is a clip of a beat of the cut. */
  const clipOf = (id: string): string | null => {
    const l = (byId.get(id) as Line[]).find((line) => isClipOutcome(line) && clipHashes.includes(line.file_sha256 as string));
    return l === undefined ? null : (l.file_sha256 as string);
  };
  const items: string[] = [];
  let reached = 0;
  let lostMicro = 0;
  let clipsMicro = 0;
  const reachedHashes = new Set<string>();
  for (const id of paid) {
    const micro = (byId.get(id) as Line[]).reduce((s, l) => s + usdToMicro(l.cost_usd as number), 0);
    clipsMicro += micro;
    const sha256 = clipOf(id);
    // no beat plays this paid clip: it may be a paid parent of an edited clip the cut plays
    const viaEdit = sha256 === null ? (byId.get(id) as Line[]).find((line) => isClipOutcome(line) && editHashes.includes(line.file_sha256 as string)) : undefined;
    if (sha256 !== null) {
      reached++;
      reachedHashes.add(sha256);
    } else if (viaEdit !== undefined) {
      reached++;
      reachedHashes.add(viaEdit.file_sha256 as string);
      items.push(`spend-item attempt=${id} reached=edit`);
    } else {
      lostMicro += micro;
      items.push(`spend-item attempt=${id} usd=${usdText(micro)} reached=no`);
    }
  }
  // a clip of the cut, or a paid parent of an edited clip, that no paid clip of the spec's spend file reached, on a clip outcome of an extra file only
  for (const sha256 of [...new Set([...clipHashes, ...editHashes])]) {
    if (!reachedHashes.has(sha256) && spend.extra.some((l) => isClipOutcome(l) && l.file_sha256 === sha256)) items.push(`spend-item sha256=${sha256.slice(0, 12)} reused=yes`);
  }
  return [
    `spend-report clips paid=${paid.length} reached=${reached} not-reached=${paid.length - reached} not-reached usd=${usdText(lostMicro)} clips usd=${usdText(clipsMicro)} other usd=${usdText(spend.total - clipsMicro)}`,
    ...items,
  ];
}

// ── the command line ─────────────────────────────────────────────────────────────────────

export interface CliResult {
  code: number;
  out: string;
  err: string;
}

export interface FilmCheckArgs {
  spec: string;
  film: string;
  cut: string;
  /** The extra JSON-lines files of the spend record; the spec names its own. */
  spend?: string[];
  /** The folder of the edit records (clip-free-edit/1) of the clips that are free edits of paid clips. */
  clipEdits?: string;
  /** The folder of the clips (`--clips` of the build): read when a clip of the cut went in by a mirror record. */
  clips?: string;
}

const FLAGS = ["--spec", "--film", "--cut", "--spend", "--clip-edits", "--clips"] as const;
const REQUIRED = ["--spec", "--film", "--cut"] as const;

/** The arguments of the check; a fault of the command line refuses with usage. */
export function parseFilmCheckArgs(argv: string[]): FilmCheckArgs {
  const vals: Record<string, string> = {};
  const spend: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (!(FLAGS as readonly string[]).includes(k) || i + 1 >= argv.length) throw new Refusal("usage", `bad or incomplete argument ${k}: ${USAGE}`);
    if (k === "--spend") {
      spend.push(argv[++i]);
      continue;
    }
    if (k in vals) throw new Refusal("usage", `${k} is given twice: ${USAGE}`);
    vals[k] = argv[++i];
  }
  for (const r of REQUIRED) {
    if (!(r in vals)) throw new Refusal("usage", `missing required argument ${r}: ${USAGE}`);
  }
  const a: FilmCheckArgs = { spec: vals["--spec"], film: vals["--film"], cut: vals["--cut"] };
  if (spend.length > 0) a.spend = spend;
  if (vals["--clip-edits"] !== undefined) a.clipEdits = vals["--clip-edits"];
  if (vals["--clips"] !== undefined) a.clips = vals["--clips"];
  return a;
}

/**
 * The check, as the lines it prints on stdout: the part lines in order (shape, beats, picture,
 * one flicker part per screen beat, spend), then the spend report. A refusal of an input throws
 * (exit 2); a fault inside the cut folder or the film is a FAIL line.
 */
export function checkFilm(a: FilmCheckArgs): string[] {
  const spec = loadSpec(a.spec);
  const rec = loadCut(a.cut);
  const spend = loadSpend(spec, a.spend ?? []);
  // a given --clip-edits names a real folder, whether or not a clip of the cut needs the edit way
  if (a.clipEdits !== undefined) checkEditFolder(a.clipEdits);
  const ffmpeg = systemFfmpeg();
  const film = readFilm(ffmpeg, a.film);
  const specSha = contactSheet.sha256File(a.spec);
  const fps = spec.fps;
  const beats: Beat[] = spec.beats.map((b) => ({
    n: b.n,
    kind: b.kind === "card" || b.kind === "clip" || b.kind === "screen" || b.kind === "two-shot" || b.kind === "clip-inset" ? b.kind : undefined,
    source: b.source ?? null,
    source_bottom: b.source_bottom ?? null,
    seconds: b.seconds,
    frames: typeof b.seconds === "number" ? stepFrames(b.seconds, fps) : NaN,
  }));
  const whole = (n: number): number => (Number.isInteger(n) ? n : 0);
  const lines: string[] = [];

  // shape: the size, the rate and the frame count of the film against the spec
  lines.push(
    ...part("shape", "shape", () => {
      const f: string[] = [];
      const shape = film.shape;
      if (shape.width !== spec.width) f.push(`width film ${shape.width} spec ${spec.width}`);
      if (shape.height !== spec.height) f.push(`height film ${shape.height} spec ${spec.height}`);
      // the rate as a fraction against film.fps: 20/2 runs at 10 fps too
      const rate = fraction(shape.rate) ?? fraction(shape.avgRate);
      if (rate === null || rate.n !== fps * rate.d) f.push(`fps film ${shape.rate} spec ${fps}`);
      const want = beats.reduce((s, b) => s + whole(b.frames), 0);
      if (film.md5s.length !== want) f.push(`frames film ${film.md5s.length} spec ${want}`);
      return f;
    }),
  );

  // beats: the record against the spec, beat by beat, then against the frames its segments decode to
  lines.push(
    ...part("beats", "beats", () => {
      const f: string[] = [];
      if (rec.spec_sha256 !== specSha) f.push("spec_sha256");
      if (rec.beats.length !== beats.length) f.push(`count ${rec.beats.length} spec ${beats.length}`);
      const count = Math.min(rec.beats.length, beats.length);
      for (let i = 0; i < count; i++) {
        const r = rec.beats[i];
        const s = beats[i];
        for (const field of ["n", "kind", "source", "source_bottom", "seconds"] as const) {
          // a missing source_bottom (a beat of another kind) prints null on both sides
          if (show(r[field]) !== show(s[field])) f.push(`beat ${show(s.n)} ${field} ${show(r[field])} spec ${show(s[field])}`);
        }
      }
      const segDir = path.join(a.cut, "seg");
      let segOk = false;
      try {
        segOk = fs.lstatSync(segDir).isDirectory();
      } catch {
        segOk = false;
      }
      if (!segOk) {
        // the rule of verifyCut: a seg that is missing, a symlink or not a folder reads as missing, and no segment line follows
        f.push("seg missing");
        return f;
      }
      for (let i = 0; i < count; i++) {
        const r = rec.beats[i];
        const s = beats[i];
        const file = path.join(segDir, r.segment);
        if (notPlain(file) !== null) {
          f.push(`beat ${r.n} segment missing`);
          continue;
        }
        let decoded: number;
        try {
          decoded = frameMd5s(ffmpeg, file).length;
        } catch (e) {
          if (!(e instanceof Refusal)) throw e;
          f.push(`beat ${r.n} segment undecodable`);
          continue;
        }
        if (r.frames !== s.frames || r.frames !== decoded) f.push(`beat ${r.n} frames ${r.frames} segment ${decoded} spec ${s.frames}`);
      }
      return f;
    }),
  );

  // picture: the verify of film:cut, then the film against the cut picture, frame by frame
  const picture: string[] = [];
  try {
    const v = verifyCut(a.cut);
    if (v.code !== 0) picture.push(v.line);
  } catch (e) {
    if (!(e instanceof Refusal)) throw e;
    picture.push(`${e.code} ${e.detail}`);
  }
  const picFile = path.join(a.cut, rec.picture.file);
  if (notPlain(picFile) !== null) {
    picture.push("film picture-missing");
  } else {
    try {
      const pic = frameMd5s(ffmpeg, picFile);
      const mine = film.md5s;
      const k = mine.findIndex((md5, i) => md5 !== pic[i]);
      if (pic.length !== mine.length) picture.push(`film frames film=${mine.length} picture=${pic.length}`);
      else if (k >= 0) picture.push(`film frame=${k}`);
    } catch (e) {
      if (!(e instanceof Refusal)) throw e;
      picture.push("film picture-undecodable");
    }
  }
  lines.push(...(picture.length === 0 ? ["PASS picture"] : picture.map((l) => `FAIL picture ${l}`)));

  // flicker: rule 1 of film:screens on the film's own frames of each screen beat, in the window the spec gives the beat
  const strips = new Map<number, Uint8Array[] | Refusal>();
  const stripsAt = (y: number): Uint8Array[] | Refusal => {
    if (!strips.has(y)) {
      try {
        strips.set(y, frameStrips(ffmpeg, a.film, film.shape.width, y));
      } catch (e) {
        strips.set(y, e instanceof Refusal ? e : new Refusal("mp4-bad", e instanceof Error ? e.message : String(e)));
      }
    }
    return strips.get(y) as Uint8Array[] | Refusal;
  };
  let start = 0;
  for (const s of beats) {
    const frames = s.frames;
    const at = start;
    if (s.kind === "screen") {
      const n = show(s.n);
      lines.push(
        ...part(`flicker ${n}`, `flicker ${n}`, () => {
          const screen = spec.screens.get(String(s.source)) ?? {};
          const steps = asArr(screen.steps).map(asObj);
          const counts = steps.map((st) => (typeof st.seconds === "number" ? stepFrames(st.seconds, fps) : NaN));
          // first the steps must fill the beat: a held tail is not looked at
          const sum = counts.reduce((x, c) => x + c, 0);
          if (sum !== frames) return [`steps ${sum} beat ${frames}`];
          const y = screen.flicker_strip_y;
          if (!isWhole(y) || y < 0 || y + STRIP_H > film.shape.height) return [`strip-bad y ${show(y)}`];
          const got = stripsAt(y);
          if (got instanceof Refusal) throw got;
          if (got.length < at + frames) return [`film-short film ${got.length} want ${at + frames}`];
          const window = got.slice(at, at + frames);
          let first = 0;
          const faults = flickerFaults(
            steps.map((st, k) => {
              const ofStep = window.slice(first, first + counts[k]);
              first += counts[k];
              return { frames: ofStep, source: ofStep[0] ?? new Uint8Array(0), seconds: st.seconds as number, moves: st.moves === true };
            }),
          );
          // rule 2 of film:screens (the PNG pairs) is not run here: its faults are dropped
          return faults.flatMap((fault) => (fault.kind === "frame" ? [`step ${fault.step} frame ${fault.frame} changed ${fault.changed}`] : []));
        }),
      );
    }
    start += whole(frames);
  }

  // spend: the total of the spec's spend file under its cap, then each clip of a clip beat and of a two-shot beat on an outcome line of status ok, and each paid parent of an edited clip
  /** Each clip the record plays: [beat number, clips[] id, sha256, the list of paid parents the record holds for it, the shot of a two-shot beat]. */
  const played = rec.beats.flatMap((b): [number, string, string, string[] | undefined, "top" | "bottom" | undefined][] =>
    b.kind === "two-shot"
      ? [
          [b.n, b.source as string, b.inputs.clip_sha256, b.clip_parents, "top"],
          [b.n, b.source_bottom as string, b.inputs.clip_bottom_sha256, b.clip_bottom_parents, "bottom"],
        ]
      : b.kind === "clip"
        ? [[b.n, b.source as string, b.inputs.clip_sha256, b.clip_parents, undefined]]
        : [],
  );
  const clipHashes = played.map(([, , sha256]) => sha256);
  const all = [...spend.own, ...spend.extra];
  const totalLine = `total usd=${usdText(spend.total)} cap usd=${usdText(spec.capMicro)}`;
  const short = (list: readonly string[]): string => list.map((s) => s.slice(0, 12)).join(",");
  /** The state of a sha256 among the spend lines, as film:cut reads it. */
  const stateOf = (sha256: string): SpendState => {
    const ok = all.filter((l) => l.kind === "outcome" && l.status === "ok" && l.file_sha256 === sha256);
    if (ok.length === 0) return "not-in-spend";
    return ok.some((l) => isVideoService(l.service)) ? "ok" : "spend-not-video";
  };
  /**
   * The paid parents the edit records name, for the report. A clip whose edit way passes adds
   * its parents when its lists in the cut record equal the ones its records give. A clip whose
   * edit way refuses adds the paid parents of the records that pass the record checks, whatever
   * the cut record holds: a record refused edit-record-bad adds none of the parents it names
   * and neither do the records past it on its path; for edit-chain those of the first
   * EDIT_CHAIN_MAX records on a path alone, as a fourth is not read.
   */
  const editHashes: string[] = [];
  // the clips of --clips by sha256, read when a mirror record is met and kept for the run; a folder that is not a real one is named once
  let finder: ClipFinder | null = null;
  let clipsFault: string | null = null;
  /**
   * The mirror check of the check, for a mirror record of the way of the clip of beat `n` (its
   * id `id`): `clip` is the sha256 of the clip of the record, the clip of the beat or an edited
   * clip of its chain of records, and `parent` the sha256 of its one parent. The clip of the
   * record and its parent are looked for by their sha256 among the *.mp4 files of --clips, then
   * the clip of the record is held to the hflip of the parent as the build held it (checkMirror):
   * a mirror record deeper in the chain is checked on its own clip, not on the clip of the beat.
   * Each fault is a FAIL line of the spend part, as the other faults of the edit way are.
   */
  const mirrorOf = (id: string, sha256: string) => (clip: string, parent: string): { code: string; detail: string } | null => {
    // the lines name the clip of the record by the id of the clip of the beat when the record is the clip's own, and as a clip of its edit chain, by sha256, otherwise
    const what = clip === sha256 ? `clip ${id}` : `a clip of the edit chain of clip ${id}`;
    const fault = (code: string, why: string): { code: string; detail: string } => ({ code, detail: `${what} sha256=${clip} parent sha256=${parent} ${why}` });
    if (a.clips === undefined) return fault("edit-mirror-parent-missing", "is in no clips folder: --clips is not given");
    if (finder === null) {
      if (clipsFault !== null) return fault("edit-mirror-parent-missing", clipsFault);
      let real = false;
      try {
        const st = fs.lstatSync(a.clips);
        real = st.isDirectory() && !st.isSymbolicLink();
      } catch {
        real = false;
      }
      if (!real) {
        clipsFault = `is not looked for: --clips ${a.clips} is not a real folder`;
        return fault("edit-mirror-parent-missing", clipsFault);
      }
      finder = clipFinder(a.clips);
    }
    const clipFile = (finder as ClipFinder).file(clip);
    if (clipFile === null) return { code: "edit-mirror-clip-missing", detail: `${what} sha256=${clip} is in no *.mp4 file of --clips` };
    const parentFile = (finder as ClipFinder).file(parent);
    if (parentFile === null) {
      const left = (finder as ClipFinder).unreadable();
      return fault("edit-mirror-parent-missing", `is in no *.mp4 file of --clips${left > 0 ? ` (${left} *.mp4 entries of --clips are not regular files inside the folder or could not be read)` : ""}`);
    }
    try {
      checkMirror(ffmpeg, { file: clipFile, sha256: clip }, { file: parentFile, sha256: parent }, what);
    } catch (e) {
      if (!(e instanceof Refusal)) throw e;
      return { code: e.code, detail: e.detail };
    }
    return null;
  };
  lines.push(
    ...part("spend", `spend ${totalLine}`, () => {
      const f: string[] = [];
      if (spend.total > spec.capMicro) f.push(totalLine);
      for (const [n, id, sha256, held, shot] of played) {
        const at = `clip ${n}${shot === undefined ? "" : ` ${shot}`}`;
        const state = stateOf(sha256);
        if (state !== "not-in-spend") {
          // a paid clip: its beat holds no list of parents
          if (state === "spend-not-video") f.push(`clip ${n} not-in-spend sha256=${sha256.slice(0, 12)}`);
          if (held !== undefined) f.push(`${at} edit-parents-differ record=${short(held)} edits=`);
          continue;
        }
        // a clip on no ok outcome line: the edit records, read again with the option of the build
        const origin = clipOrigin({ id, sha256, edits: a.clipEdits, state: stateOf, unpaid: () => ({ code: "not-in-spend", detail: "" }), mirror: mirrorOf(id, sha256) });
        if (origin.state === "refused") {
          // film:check folds the spend faults into not-in-spend, with the hash of the clip or of the parent at fault
          f.push(origin.code === "not-in-spend" ? `clip ${n} not-in-spend sha256=${origin.at.slice(0, 12)}` : `${at} ${origin.code} ${origin.detail}`);
          // the lists of the cut record are not compared on a refused way: the paid parents of the records
          // that pass the record checks count for the report, those of the first EDIT_CHAIN_MAX on a path at most
          editHashes.push(...origin.parents);
          continue;
        }
        const edits = origin.parents;
        if ((held ?? []).join(",") !== edits.join(",")) f.push(`${at} edit-parents-differ record=${short(held ?? [])} edits=${short(edits)}`);
        else editHashes.push(...edits);
      }
      return f;
    }),
  );

  // the report changes no exit code
  lines.push(...spendReport(spend, clipHashes, editHashes));
  return lines;
}

/** film:check. Exit 0 with the part lines, the report lines and last `PASS film-check`; exit 1 with a FAIL line; exit 2 with a refusal on stderr (one line, except spec-not-passed which prints further faults on their own lines). */
export function runFilmCheck(argv: string[]): CliResult {
  try {
    const lines = checkFilm(parseFilmCheckArgs(argv));
    const fail = lines.filter((l) => l.startsWith("FAIL ")).length;
    const out = [...lines, ...(fail === 0 ? [PASS_LINE] : [])].map((l) => `${l}\n`).join("");
    return { code: fail === 0 ? 0 : 1, out, err: "" };
  } catch (e) {
    if (e instanceof SpecFaults) {
      return { code: 2, out: "", err: [`spec-not-passed ${e.faults[0]}`, ...e.faults.slice(1)].map((l) => `${l}\n`).join("") };
    }
    if (e instanceof Refusal) return { code: 2, out: "", err: `${e.message}\n` };
    return { code: 1, out: "", err: `film-check: error: ${e instanceof Error ? e.message : String(e)}\n` };
  }
}
