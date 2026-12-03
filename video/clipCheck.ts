/**
 * Row A41-clip-cut — clip:edit check proves an edited clip from outside and holds
 * <out>/<slug>.mp4 against the spec: the shape part is an ffprobe of the mp4; the blur, cut, bars,
 * crop and still parts read pixels with the system ffmpeg, as does the zoom part of a video with
 * a zoom piece (A57). These pixel parts use the checked source's size, crop_top and pad.
 * It reads the spec, the source clips and the mp4, and writes nothing. An ai-clip source of the spec
 * is held to the spend record named by --spend, as in apply, before any part line is printed,
 * and (A70) to the clip look record in --clip-look.
 */

import { spawnSync } from "child_process";
import * as crypto from "crypto";
import * as fs from "fs";
import * as path from "path";

import { SERVICE_CAP_GROUPS } from "../adapters/videogen";
import { checkClipLook, clipLookRefusal } from "./clipLook";
import { resolveProbeTool } from "./clipIntake";
import { hasSystemFfmpeg, resolveSystemFfmpeg } from "./contactSheet";
import {
  buildGraph,
  pieceFrames,
  readSpend,
  sourceShape,
  validateSpec,
  zoomOf,
  type BlurBox,
  type ClipEditSpec,
  type CliResult,
  type Piece,
  type Source,
  type SourceShape,
  type SpendLine,
  type VideoSpec,
} from "./clipEdit";

// ── own copies of the lookups apply holds too (clipEdit.ts keeps its own) ──────────────────

class Refusal extends Error {
  constructor(
    public readonly code: string,
    detail: string,
  ) {
    super(`${code}: ${detail}`);
  }
}

function sha256Streamed(filePath: string): string {
  const fd = fs.openSync(filePath, "r");
  try {
    const hash = crypto.createHash("sha256");
    const buf = Buffer.alloc(1024 * 1024);
    for (;;) {
      const n = fs.readSync(fd, buf, 0, buf.length, null);
      if (n <= 0) break;
      hash.update(buf.subarray(0, n));
    }
    return hash.digest("hex");
  } finally {
    fs.closeSync(fd);
  }
}

interface ProbeBin {
  bin: string;
  env: NodeJS.ProcessEnv;
}

/** System ffprobe next to the system ffmpeg, else the bundled one of clipIntake. */
function resolveProbe(ffmpeg: string): ProbeBin {
  const sibling = path.join(path.dirname(ffmpeg), process.platform === "win32" ? "ffprobe.exe" : "ffprobe");
  if (fs.existsSync(sibling)) return { bin: sibling, env: { ...process.env } };
  try {
    const t = resolveProbeTool();
    const env: NodeJS.ProcessEnv = { ...process.env };
    if (process.platform === "darwin") env.DYLD_FALLBACK_LIBRARY_PATH = t.dir;
    return { bin: t.bin, env };
  } catch (err) {
    throw new Refusal("ffprobe-missing", err instanceof Error ? err.message : String(err));
  }
}

// ── the spend record (the rule of apply, held to each ai-clip source of the spec) ────────────

const isAi = (s: Source): boolean => s.kind === "ai-clip";

/** Is the service of a line in the AI video cap group (the table's own keys only)? */
function isVideoService(service: unknown): boolean {
  return typeof service === "string" && Object.prototype.hasOwnProperty.call(SERVICE_CAP_GROUPS, service) && SERVICE_CAP_GROUPS[service] === "ai-video";
}

/** The codes of spendRefusal, in the order given when the sources of a spec differ. */
const SPEND_ORDER = ["not-in-spend", "spend-not-video", "spend-hash-mismatch"];

/** The refusal of an ai-clip source that is not in the spend lines: the source is accepted when one
 *  line holds kind outcome, status ok, the attempt_id of the source, a service of the AI video group
 *  and the sha256 of the clip file. */
function spendRefusal(s: Source, lines: SpendLine[]): Refusal | undefined {
  const ok = lines.filter(
    (l) => l.kind === "outcome" && // a line of another kind does not count
      l.status === "ok" && // an outcome of another status does not count
      l.attempt_id === s.attempt_id, // a line of another attempt does not count
  );
  if (ok.length === 0) return new Refusal("not-in-spend", `source ${s.id} has no outcome line of status ok for its attempt_id in --spend`);
  const video = ok.filter((l) => isVideoService(l.service)); // a line of a service outside the AI video group does not count
  if (video.length === 0) return new Refusal("spend-not-video", `source ${s.id} has no outcome line of status ok of a service of the AI video group in --spend`);
  if (!video.some((l) => l.file_sha256 === s.sha256)) {
    return new Refusal("spend-hash-mismatch", `source ${s.id} has no outcome line of status ok with the sha256 of the clip file in --spend`);
  }
  return undefined;
}

/** The lines of the --spend files, or the refusal: a spec that holds an ai-clip source needs --spend,
 *  also when --only leaves that source unused; a named file is read also for a spec without one. */
function spendLinesOf(sp: ClipEditSpec, files: string[] | undefined): SpendLine[] | undefined {
  if (files === undefined || files.length === 0) {
    if (sp.sources.some(isAi)) throw new Refusal("spend-missing", "the spec holds an ai-clip source and --spend names no file");
    return undefined;
  }
  const read = readSpend(files);
  if ("unreadable" in read) throw new Refusal("spend-unreadable", read.unreadable);
  return read.lines;
}

// ── pixel reads (system ffmpeg, rawvideo to stdout, argument arrays) ─────────────────────

const RAW_MAX = 128 * 1024 * 1024;

/** One gray rawvideo read; throws when ffmpeg fails or gives fewer bytes than expected. */
function ffmpegRaw(ffmpeg: string, args: string[], expect: number, what: string): Buffer {
  const res = spawnSync(ffmpeg, ["-v", "error", ...args, "-f", "rawvideo", "-"], { maxBuffer: RAW_MAX });
  if (res.status !== 0) throw new Error(`the ffmpeg read of ${what} exited ${res.status}`);
  const b = res.stdout as Buffer;
  if (!Buffer.isBuffer(b) || b.length < expect) {
    throw new Error(`the ffmpeg read of ${what} gave ${b && b.length ? b.length : 0} bytes, ${expect} expected`);
  }
  return b;
}

/** Mean absolute horizontal neighbour difference of a gray box of a frame buffer. */
function hDiff(b: Buffer, fw: number, x: number, y: number, w: number, h: number): number {
  if (w < 2 || h < 1) return 0;
  let sum = 0;
  for (let r = 0; r < h; r++) {
    const base = (y + r) * fw + x;
    for (let c = 0; c < w - 1; c++) sum += Math.abs(b[base + c + 1] - b[base + c]);
  }
  return sum / (h * (w - 1));
}

/** Mean absolute difference of two equally sized gray reads. */
function mad(a: Buffer, b: Buffer): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
  return sum / a.length;
}

// ── per-video context and frame readers ──────────────────────────────────────────────────

interface PieceRun {
  p: Piece;
  start: number; // first output frame of the piece
  firstSrc: number; // source frame (apply's grid) the first output frame shows
  lastSrc: number; // source frame the last output frame shows
  frames: number;
  midOut: number; // middle output frame of the piece
  midSrc: number; // source frame (apply's grid) the middle output frame shows
}

/** Piece timings on apply's grid: a stretch plays round(t*fps) - round(from*fps) frames from its
 *  start frame, a still holds source frame round(still*fps). */
function pieceRuns(video: VideoSpec, fps: number): PieceRun[] {
  const runs: PieceRun[] = [];
  let start = 0;
  for (const b of video.beats) {
    for (const p of b.pieces) {
      const frames = pieceFrames(p, fps);
      let midSrc: number;
      let midOut: number;
      let firstSrc: number;
      let lastSrc: number;
      if ("still" in p) {
        lastSrc = firstSrc = midSrc = Math.round(p.still * fps);
        midOut = start + Math.floor((frames - 1) / 2);
      } else {
        firstSrc = Math.round(p.from * fps);
        lastSrc = Math.round(p.to * fps) - 1;
        midSrc = Math.round(((p.from + p.to) / 2) * fps);
        midOut = start + midSrc - firstSrc;
      }
      runs.push({ p, start, firstSrc, lastSrc, frames, midOut, midSrc });
      start += frames;
    }
  }
  return runs;
}

interface Ctx {
  ffmpeg: string;
  probe: ProbeBin;
  spec: ClipEditSpec;
  slug: string;
  mp4: string;
  clip: (id: string) => string;
  w: number;
  h: number;
  fps: number;
  totalFrames: number;
  padGray: number; // gray value of a solid pad_color frame
  sizeOk: boolean; // the mp4 has the spec size; set by the shape part
  cache: Map<string, Buffer>;
}

function srcOf(c: Ctx, id: string): Source {
  return c.spec.sources.find((s) => s.id === id) as Source;
}

function shapeOf(c: Ctx, id: string): SourceShape {
  return sourceShape(srcOf(c, id), c.spec.output);
}

/** Output frame n, the whole gray frame (tail "") or with a crop/scale tail. */
function outFrame(c: Ctx, n: number, tail: string, unit: number): Buffer {
  const key = `out:${n}:${tail}`;
  let b = c.cache.get(key);
  if (!b) {
    const vf = `trim=start_frame=${n}:end_frame=${n + 1}${tail ? `,${tail}` : ""},format=gray`;
    b = ffmpegRaw(c.ffmpeg, ["-i", c.mp4, "-vf", vf], unit, `${c.slug} frame ${n}`);
    c.cache.set(key, b);
  }
  return b;
}

/** Source frame k on apply's grid (setpts, fps), whole frame or with a crop/scale tail. */
function srcFrame(c: Ctx, id: string, k: number, tail: string, unit: number): Buffer {
  const key = `src:${id}:${k}:${tail}`;
  let b = c.cache.get(key);
  if (!b) {
    const vf = `setpts=PTS-STARTPTS,fps=${c.fps},trim=start_frame=${k}:end_frame=${k + 1}${tail ? `,${tail}` : ""},format=gray`;
    b = ffmpegRaw(c.ffmpeg, ["-i", c.clip(id), "-vf", vf], unit, `source ${id} frame ${k}`);
    c.cache.set(key, b);
  }
  return b;
}

/** The content area (between the pad bands) of each output frame as 32x32 gray, in one call.
 *  The bands are those of the given source: its parts sit at its own pad_top. */
function outContentFrames(c: Ctx, id: string): Buffer {
  const key = `out:content:${id}`;
  let b = c.cache.get(key);
  if (!b) {
    const sh = shapeOf(c, id);
    const vf = `crop=${c.w}:${sh.ch}:0:${sh.padTop},scale=32:32,format=gray`;
    b = ffmpegRaw(c.ffmpeg, ["-i", c.mp4, "-vf", vf], 1024, `the content frames of ${c.slug}`);
    c.cache.set(key, b);
  }
  return b;
}

/** The native source frames in [from, to), content area below crop_top, as 32x32 gray.
 *  -fps_mode passthrough: the rawvideo muxer otherwise pads to a constant rate. */
function srcNativeFrames(c: Ctx, id: string, from: number, to: number): Buffer {
  const s = srcOf(c, id);
  const ct = shapeOf(c, id).cropTop;
  const vf = `crop=${s.width}:${s.height - ct}:0:${ct},trim=start=${from}:end=${to},scale=32:32,format=gray`;
  return ffmpegRaw(c.ffmpeg, ["-i", c.clip(id), "-vf", vf, "-fps_mode", "passthrough"], 0, `native frames ${from}-${to} of ${id}`);
}

/** A source box on output pixels: (x*W/srcW, (y-crop_top)*ch/(srcH-crop_top) + pad_top), with the
 *  crop and the pad of the box's own source. */
function mapBox(c: Ctx, s: Source, box: BlurBox): { x: number; y: number; w: number; h: number } {
  const sh = shapeOf(c, s.id);
  const kx = s.width / c.w;
  const ky = (s.height - sh.cropTop) / sh.ch;
  const x = Math.min(Math.max(Math.round(box.x / kx), 0), c.w - 2);
  const y = Math.min(Math.max(Math.round((box.y - sh.cropTop) / ky) + sh.padTop, sh.padTop), sh.padTop + sh.ch - 2);
  return { x, y, w: Math.min(Math.max(Math.round(box.w / kx), 2), c.w - x), h: Math.min(Math.max(Math.round(box.h / ky), 2), sh.padTop + sh.ch - y) };
}

/** The gray value the read path gives for a solid pad_color frame. */
function padGrayValue(ffmpeg: string, padColor: string): number {
  const b = ffmpegRaw(ffmpeg, ["-f", "lavfi", "-i", `color=c=0x${padColor.slice(1)}:s=64x64`, "-vf", "format=gray", "-frames:v", "1"], 64 * 64, "the pad color");
  let sum = 0;
  for (let i = 0; i < b.length; i++) sum += b[i];
  return sum / b.length;
}

// ── the seven parts, each returns its PASS or FAIL line without the slug ──────────────────

function partShape(c: Ctx, video: VideoSpec): string {
  const expected = buildGraph(c.spec, video).frames;
  const res = spawnSync(
    c.probe.bin,
    ["-v", "error", "-count_frames", "-show_entries", "stream=codec_type,codec_name,pix_fmt,width,height,r_frame_rate,avg_frame_rate,nb_read_frames", "-of", "json", c.mp4],
    { env: c.probe.env, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
  );
  if (res.status !== 0) throw new Error(`ffprobe of ${c.slug} exited ${res.status}`);
  const doc = JSON.parse(res.stdout) as { streams?: Record<string, string>[] };
  const streams = doc.streams ?? [];
  const v = streams.find((s) => s.codec_type === "video");
  if (!v) throw new Error(`ffprobe of ${c.slug} shows no video stream`);
  c.sizeOk = Number(v.width) === c.w && Number(v.height) === c.h;
  if (v.codec_name !== "h264" || v.pix_fmt !== "yuv420p") return "FAIL shape: codec";
  if (!c.sizeOk) return "FAIL shape: size";
  const rate = `${c.fps}/1`;
  if (v.r_frame_rate !== rate || v.avg_frame_rate !== rate) return "FAIL shape: fps";
  if (streams.some((s) => s.codec_type === "audio")) return "FAIL shape: audio";
  if (Number(v.nb_read_frames) !== expected) return "FAIL shape: frames";
  return "PASS shape";
}

/** Blur strength where each box plays: the neighbour difference of the box must drop on the
 *  output. A source box below 1.0 is flat and proves nothing; an overlap whose samples are each
 *  flat fails as flat-source, because a flat source cannot show the blur held. */
function partBlur(c: Ctx, video: VideoSpec, runs: PieceRun[]): string {
  const srcIds = [...new Set(runs.map((r) => r.p.src))];
  let flatOverlap = false;
  let weak = false;
  for (const id of srcIds) {
    const s = srcOf(c, id);
    for (const box of s.blur) {
      for (const run of runs) {
        if (run.p.src !== id) continue;
        const samples: { srcFrame: number; outFrame: number }[] = [];
        if ("still" in run.p) {
          if (run.p.still >= box.from && run.p.still < box.to) samples.push({ srcFrame: run.midSrc, outFrame: run.midOut });
        } else {
          const from = Math.max(run.p.from, box.from);
          const to = Math.min(run.p.to, box.to);
          if (to > from) {
            for (const pct of [0.1, 0.5, 0.9]) {
              const t = from + pct * (to - from);
              const srcFrame = Math.round(t * c.fps);
              const outFrame = Math.min(Math.max(run.start + srcFrame - Math.round(run.p.from * c.fps), 0), c.totalFrames - 1);
              samples.push({ srcFrame, outFrame });
            }
          }
        }
        if (samples.length === 0) continue;
        const m = mapBox(c, s, box);
        const vals = samples.map((sm) => ({
          sv: hDiff(srcFrame(c, id, sm.srcFrame, "", s.width * s.height), s.width, box.x, box.y, box.w, box.h),
          ov: hDiff(outFrame(c, sm.outFrame, "", c.w * c.h), c.w, m.x, m.y, m.w, m.h),
        }));
        if (vals.every((v) => v.sv < 1.0)) flatOverlap = true;
        if (vals.some((v) => v.sv >= 1.0 && v.ov / v.sv > 0.25)) weak = true;
      }
    }
  }
  if (weak) return "FAIL blur";
  if (flatOverlap) return "FAIL flat-source";
  return "PASS blur";
}

/** Absence of the prove_absent window: no output frame may look like a native frame inside it.
 *  Fails closed: a cut without a window, a window with no native frame and a shorter output read
 *  prove nothing (a longer read only adds frames to compare). Only the sources this video plays are looked at. */
function partCut(c: Ctx, video: VideoSpec): string {
  const srcIds = [...new Set(video.beats.flatMap((b) => b.pieces.map((p) => p.src)))];
  for (const id of srcIds) {
    const out = outContentFrames(c, id);
    const nOut = Math.floor(out.length / 1024);
    if (nOut < c.totalFrames) return "FAIL cut: short-read"; // a longer read only adds frames to compare
    for (const cut of srcOf(c, id).cut) {
      if (!cut.prove_absent) return "FAIL cut: unproven";
      const nat = srcNativeFrames(c, id, cut.prove_absent.from, cut.prove_absent.to);
      const nNat = Math.floor(nat.length / 1024);
      if (nNat === 0) return "FAIL cut: empty-window";
      for (let i = 0; i < nOut; i++) {
        const a = out.subarray(i * 1024, i * 1024 + 1024);
        for (let j = 0; j < nNat; j++) {
          if (mad(a, nat.subarray(j * 1024, j * 1024 + 1024)) < 20) return "FAIL cut";
        }
      }
    }
  }
  return "PASS cut";
}

/** The pad bands (minus the 16 rows next to the picture, which x264 rings) hold the pad color. */
function partBars(c: Ctx, runs: PieceRun[]): string {
  for (const run of runs) {
    const sh = shapeOf(c, run.p.src);
    const fr = outFrame(c, run.midOut, "", c.w * c.h);
    const bands: [number, number][] = [
      [0, sh.padTop - 16],
      [sh.padTop + sh.ch + 16, c.h],
    ];
    for (const [r0, r1] of bands) {
      for (let r = r0; r < r1; r++) {
        let min = 255;
        let max = 0;
        let sum = 0;
        for (let x = 0; x < c.w; x++) {
          const v = fr[r * c.w + x];
          if (v < min) min = v;
          if (v > max) max = v;
          sum += v;
        }
        if (max !== min || Math.abs(sum / c.w - c.padGray) > 2) return "FAIL bars";
      }
    }
  }
  return "PASS bars";
}

/** The top of the picture shows the source rows below the crop of its own source, not rows 0..
 *  A zoom piece is read at its first frame, where the zoom is 1. With crop_top 0 the rows are the
 *  same read, so only the match of the output to rows 0.. is left to hold. */
function partCrop(c: Ctx, runs: PieceRun[]): string {
  for (const run of runs) {
    const s = srcOf(c, run.p.src);
    const sh = shapeOf(c, run.p.src);
    const zoomed = zoomOf(run.p) !== undefined;
    const outN = zoomed ? run.start : run.midOut;
    const srcK = zoomed ? run.firstSrc : run.midSrc;
    const rows = 2 * Math.round((32 * s.width) / c.w / 2); // the source rows behind 32 output rows
    const out = outFrame(c, outN, `crop=${c.w}:32:0:${sh.padTop},scale=32:8`, 256);
    const below = srcFrame(c, s.id, srcK, `crop=${s.width}:${rows}:0:${sh.cropTop},scale=32:8`, 256);
    const dBelow = mad(out, below);
    if (dBelow >= 8) return "FAIL crop";
    if (sh.cropTop === 0) continue;
    const top = srcFrame(c, s.id, srcK, `crop=${s.width}:${rows}:0:0,scale=32:8`, 256);
    if (dBelow >= mad(out, top)) return "FAIL crop";
  }
  return "PASS crop";
}

/** Each still holds the source frame round(still*fps), at the middle of its hold. */
function partStill(c: Ctx, runs: PieceRun[]): string {
  for (const run of runs) {
    if (!("still" in run.p)) continue;
    const s = srcOf(c, run.p.src);
    const sh = shapeOf(c, s.id);
    const out = outFrame(c, run.midOut, `crop=${c.w}:${sh.ch}:0:${sh.padTop},scale=32:32`, 1024);
    const held = srcFrame(c, s.id, run.midSrc, `crop=${s.width}:${s.height - sh.cropTop}:0:${sh.cropTop},scale=32:32`, 1024);
    if (mad(out, held) >= 3) return "FAIL still";
  }
  return "PASS still";
}

const ZOOM_SIDE = 64;
/** Below this mean difference (64x64 gray) the picture with no zoom and the zoomed one cannot be told apart. */
const ZOOM_FLAT = 3;

/** Each zoom piece, read from pixels (64x64 gray of the picture area): the first frame is nearest
 *  to the source frame with no zoom, the last frame nearest to that frame scaled by zoom_to and cut
 *  around the centre. Fails closed: on a picture too flat to tell the two apart. */
function partZoom(c: Ctx, runs: PieceRun[]): string {
  const unit = ZOOM_SIDE * ZOOM_SIDE;
  for (const run of runs) {
    const z = zoomOf(run.p);
    if (z === undefined) continue;
    const s = srcOf(c, run.p.src);
    const sh = shapeOf(c, s.id);
    const kept = `crop=${s.width}:${s.height - sh.cropTop}:0:${sh.cropTop}`;
    const out = (n: number): Buffer => outFrame(c, n, `crop=${c.w}:${sh.ch}:0:${sh.padTop},scale=${ZOOM_SIDE}:${ZOOM_SIDE}`, unit);
    const plain = (k: number): Buffer => srcFrame(c, s.id, k, `${kept},scale=${c.w}:${sh.ch},scale=${ZOOM_SIDE}:${ZOOM_SIDE}`, unit);
    const zoomed = (k: number): Buffer =>
      srcFrame(
        c,
        s.id,
        k,
        `${kept},scale=${c.w}:${sh.ch},scale=${Math.round(c.w * z)}:${Math.round(sh.ch * z)},crop=${c.w}:${sh.ch}:(iw-${c.w})/2:(ih-${sh.ch})/2,scale=${ZOOM_SIDE}:${ZOOM_SIDE}`,
        unit,
      );
    const first = run.firstSrc;
    const last = run.lastSrc;
    if (mad(plain(last), zoomed(last)) < ZOOM_FLAT) return "FAIL zoom";
    if (mad(out(run.start), plain(first)) > mad(out(run.start), zoomed(first))) return "FAIL zoom";
    if (mad(out(run.start + run.frames - 1), zoomed(last)) > mad(out(run.start + run.frames - 1), plain(last))) return "FAIL zoom";
  }
  return "PASS zoom";
}

// ── the run ──────────────────────────────────────────────────────────────────────────────

function checkVideo(
  sp: ClipEditSpec,
  video: VideoSpec,
  env: { ffmpeg: string; probe: ProbeBin; clips: Map<string, string>; outDir: string },
): { lines: string[]; fail: number } {
  const o = sp.output;
  const runs = pieceRuns(video, o.fps);
  const c: Ctx = {
    ffmpeg: env.ffmpeg,
    probe: env.probe,
    spec: sp,
    slug: video.slug,
    mp4: path.join(env.outDir, `${video.slug}.mp4`),
    clip: (id: string) => env.clips.get(id) as string,
    w: o.width,
    h: o.height,
    fps: o.fps,
    totalFrames: runs.reduce((n, r) => n + r.frames, 0),
    padGray: padGrayValue(env.ffmpeg, o.pad_color),
    sizeOk: true,
    cache: new Map(),
  };
  const shape = partShape(c, video);
  // The pixel reads assume the spec size; on another size the shape line stands alone.
  const pixelParts = (): string[] => {
    const parts = [partBlur(c, video, runs), partCut(c, video), partBars(c, runs), partCrop(c, runs), partStill(c, runs)];
    if (runs.some((r) => zoomOf(r.p) !== undefined)) parts.push(partZoom(c, runs));
    return parts;
  };
  const parts = c.sizeOk ? [shape, ...pixelParts()] : [shape];
  const lines = [`clip-edit check: ${video.slug} mp4 sha256=${sha256Streamed(c.mp4)}`];
  let fail = 0;
  for (const p of parts) {
    if (p.startsWith("FAIL")) fail++;
    lines.push(`${p} ${video.slug}`);
  }
  return { lines, fail };
}

export interface CheckOpts {
  spec: string;
  clips: string;
  out: string;
  only?: string;
  /** The JSON-lines files of the spend record; a spec with an ai-clip source needs them. */
  spend?: string[];
  /** The look folder of the clip look records; an ai-clip source needs a passing one. */
  clipLook?: string;
}

function checkEdit(opts: CheckOpts): { lines: string[]; fail: number } {
  let spec: unknown;
  try {
    spec = JSON.parse(fs.readFileSync(opts.spec, "utf8"));
  } catch {
    throw new Refusal("spec-invalid", "the spec file cannot be read as JSON");
  }
  const problems = validateSpec(spec);
  if (problems.length > 0) throw new Refusal("spec-invalid", problems[0]);
  const sp = spec as ClipEditSpec;

  let videos = sp.videos;
  if (opts.only !== undefined) {
    videos = sp.videos.filter((v) => v.slug === opts.only);
    if (videos.length === 0) throw new Refusal("usage", "--only names no slug of the spec");
  }
  if (videos.length === 0) throw new Refusal("nothing-to-check", "the spec names no videos");
  for (const v of videos) {
    if (v.beats.length === 0) throw new Refusal("nothing-to-check", `video ${v.slug} has no beats`);
  }

  // The spend record, before any part line is printed: each source is held to it, also one that
  // --only leaves unused.
  const spendLines = spendLinesOf(sp, opts.spend);

  const clips = new Map<string, string>();
  const spendRefused: Refusal[] = []; // in spec order
  for (const s of sp.sources) {
    const file = path.join(opts.clips, s.file);
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Refusal("source-missing", `source ${s.id} is not in --clips`);
    if (sha256Streamed(file) !== s.sha256) throw new Refusal("source-changed", `source ${s.id} differs from the spec sha256`);
    if (isAi(s)) {
      const refused = spendRefusal(s, spendLines ?? []);
      if (refused) spendRefused.push(refused);
    } else if (spendLines !== undefined && spendLines.some((l) => l.file_sha256 === s.sha256)) {
      throw new Refusal("ai-as-recorded", `source ${s.id} is a recorded-clip source whose sha256 is the file_sha256 of a line in --spend`);
    }
    clips.set(s.id, file);
  }
  // One order over the ai-clip sources of the spec; the line names the first source with the code
  for (const code of SPEND_ORDER) {
    const first = spendRefused.find((r) => r.code === code);
    if (first !== undefined) throw first;
  }

  // The clip look (A70), as apply asks for it: each ai-clip source in spec order, also one that
  // --only leaves unused; the verdict of video/clipLook.ts is the one both read.
  const looks = sp.sources.filter(isAi).map((s) => ({ id: s.id, sha256: s.sha256, verdict: checkClipLook(opts.clipLook, s.sha256) }));
  const lookFault = looks.find((x) => x.verdict.state === "stale") ?? looks.find((x) => x.verdict.state === "missing");
  if (lookFault !== undefined) {
    const refusal = clipLookRefusal(lookFault.id, lookFault.sha256, lookFault.verdict) as { code: string; detail: string };
    throw new Refusal(refusal.code, refusal.detail);
  }

  try {
    if (!fs.statSync(opts.out).isDirectory()) throw new Error("not a folder");
  } catch {
    throw new Refusal("output-missing", "the --out folder must already exist");
  }
  for (const v of videos) {
    if (!fs.existsSync(path.join(opts.out, `${v.slug}.mp4`))) throw new Refusal("output-missing", `${v.slug}.mp4 is not in --out`);
  }

  if (!hasSystemFfmpeg()) throw new Refusal("ffmpeg-missing", "no system ffmpeg for the pixel reads");
  const ffmpeg = resolveSystemFfmpeg();
  let probe: ProbeBin;
  try {
    probe = resolveProbe(ffmpeg);
  } catch (err) {
    if (err instanceof Refusal) throw err;
    throw new Refusal("ffprobe-missing", err instanceof Error ? err.message : String(err));
  }

  const lines: string[] = [];
  let fail = 0;
  for (const v of videos) {
    const r = checkVideo(sp, v, { ffmpeg, probe, clips, outDir: opts.out });
    lines.push(...r.lines);
    fail += r.fail;
  }
  lines.push(`clip-edit check: videos=${videos.length} fail=${fail}`);
  return { lines, fail };
}

const USAGE = "usage: clipEdit check --spec <file> --clips <dir> --out <dir> [--spend <file>]... [--clip-look <dir>] [--only <slug>]\n";

export function runCheckCli(argv: string[]): CliResult {
  if (argv[0] !== "check") return { code: 2, out: "", err: USAGE };
  const vals: Record<string, string> = {};
  const spend: string[] = [];
  for (let i = 1; i < argv.length; i += 2) {
    const k = argv[i];
    if (!["--spec", "--clips", "--out", "--only", "--spend", "--clip-look"].includes(k) || i + 1 >= argv.length) {
      return { code: 2, out: "", err: USAGE };
    }
    if (k === "--spend") spend.push(argv[i + 1]); // may be named more than once
    else vals[k] = argv[i + 1];
  }
  if (!vals["--spec"] || !vals["--clips"] || !vals["--out"]) return { code: 2, out: "", err: USAGE };
  try {
    const r = checkEdit({ spec: vals["--spec"], clips: vals["--clips"], out: vals["--out"], only: vals["--only"], spend, clipLook: vals["--clip-look"] });
    return { code: r.fail === 0 ? 0 : 1, out: r.lines.map((l) => `${l}\n`).join(""), err: "" };
  } catch (err) {
    if (err instanceof Refusal) return { code: 2, out: "", err: `${err.message}\n` };
    return { code: 1, out: "", err: `clip-edit check: error: ${err instanceof Error ? err.message : String(err)}\n` };
  }
}
