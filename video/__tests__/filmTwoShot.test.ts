/**
 * Row A69 — the two-shot beat tests: the pass run (two windows, no row left unpainted, the
 * same bytes on a second build), fill and sync, caption and pill, the spec refusals, the cut
 * refusals, the record and the recut, film:check, the docs and the free checks. Made-up
 * values: the worlds of video/filmCutFixture.ts (reused, not edited), made at run time under
 * the OS temp folder; the film is 320 x 568 at 10 fps, so each window is 320 x 284. The
 * clips, the spend lines and the look records are made at run time with made-up values. The
 * cases that encode or decode are skipped, with the reason in the name, on win32 and where
 * the system ffmpeg is missing off linux; on linux without it they fail instead. The
 * refusals of criteria 3 to 6 run in-process and once more through the built tool (node, tsx
 * and tools/filmSpec.ts, tools/filmCut.ts); that case prints each line and exit code for the
 * PR body. No paid call. No file of a real film is read.
 */

import { spawnSync, type SpawnSyncReturns } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import * as contactSheet from "../contactSheet";
import { VIDEO_SERVICE, outcomeLine, writeClipLook, writeLines } from "../clipEditFixture";
import { resolveProbeTool } from "../clipIntake";
import * as filmCheck from "../filmCheck";
import * as filmCut from "../filmCut";
import type { CliResult } from "../filmCut";
import {
  BASE_BEATS,
  CAPTION_BOX,
  COLOURS,
  FILM,
  PILL,
  buildScreens,
  ffmpegSkipReason,
  makeClip,
  makeClips,
  makeWorld,
  needFfmpeg,
  respec,
  sha,
  shaFile,
  writeJson,
  type CutWorld,
  type Rgb,
} from "../filmCutFixture";
import * as filmSpec from "../filmSpec";
import { BEAT_KINDS, checkFilmSpec } from "../filmSpec";
import { stepFrames } from "../filmScreens";

jest.setTimeout(900000);

type Any = Record<string, any>;
type Line = Record<string, unknown>;
type Tool = "filmSpec" | "filmCut" | "filmCheck";

const REPO = path.resolve(__dirname, "..", "..");
const W = FILM.width;
const H = FILM.height;
/** The height of each window of a two-shot beat. */
const HALF = H / 2;
const FPS = FILM.fps;
const RECORD = `${FILM.slug}.cut.json`;
const PICTURE = `${FILM.slug}.picture.mp4`;
/** The name the spec of the fixture gives budget.ledger: the spend file beside the spec. */
const LEDGER = "made-up-spend.jsonl";

const made: string[] = [];
afterAll(() => {
  for (const d of made) fs.rmSync(d, { recursive: true, force: true });
});

const FF = contactSheet.hasSystemFfmpeg();
// the rule of the ffmpeg cases: on linux without the system ffmpeg this throws and the file is red
const SKIP: string | null = ffmpegSkipReason(process.platform, FF);

function ffTest(name: string, fn: () => void): void {
  if (SKIP !== null) test.skip(`${name} (${SKIP})`, fn);
  else test(name, fn);
}

/** A case that needs the system ffmpeg and a POSIX shell command; skipped on win32 with the reason in the name. */
function posixFfTest(name: string, fn: () => void): void {
  if (process.platform === "win32") test.skip(`${name} (win32)`, fn);
  else ffTest(name, fn);
}

function tmp(name: string): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), `a69-two-shot-${name}-`));
  made.push(d);
  return d;
}

/** A world of the fixture, removed after the file. */
function world(o: Parameters<typeof makeWorld>[0] = {}): CutWorld {
  const w = makeWorld(o);
  made.push(w.root);
  return w;
}

// ── the three tools, in-process and built ─────────────────────────────────────────────────

const call = (tool: Tool, argv: string[]): CliResult => (tool === "filmSpec" ? filmSpec.runFilmSpec(argv) : tool === "filmCut" ? filmCut.runFilmCut(argv) : filmCheck.runFilmCheck(argv));

/** The built tool, as npm run film:<tool> runs it: node, tsx and the thin CLI; its real exit code, stdout and stderr. */
function tool(name: Tool, argv: string[]): CliResult {
  const r = spawnSync(process.execPath, ["node_modules/tsx/dist/cli.mjs", `tools/${name}.ts`, ...argv], { cwd: REPO, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (r.error) throw r.error;
  return { code: r.status === null ? -1 : r.status, out: r.stdout, err: r.stderr };
}

const outLines = (r: CliResult): string[] => r.out.trimEnd().split("\n");

/** A refusal: exit 2, nothing on stdout, one stderr line that ends the output. */
function refusedLine(r: CliResult, line: string | RegExp): string {
  expect([r.code, r.out]).toEqual([2, ""]);
  const text = r.err.trimEnd();
  expect(r.err).toBe(`${text}\n`);
  expect(text.split("\n")).toHaveLength(1);
  if (typeof line === "string") expect(text).toBe(line);
  else expect(text).toMatch(line);
  return text;
}

// ── worlds and their builds ────────────────────────────────────────────────────────────────

/** The beats of the pass run: card 0.5 s, a two-shot 0.6 s, the home screen 0.4 s, and clip-3 0.5 s with no caption and no pill; 20 frames. clip-2 is used by the two-shot beat alone. */
const twoShotBeats = (o: { top?: string; bottom?: string; seconds?: number; caption?: string; watermark?: boolean } = {}): Any[] => [
  { n: 1, kind: "card", seconds: 0.5 },
  { n: 2, kind: "two-shot", source: o.top ?? "clip-1", source_bottom: o.bottom ?? "clip-2", seconds: o.seconds ?? 0.6, ...(o.caption === undefined ? {} : { caption: o.caption }), ...(o.watermark === undefined ? {} : { watermark: o.watermark }) },
  BASE_BEATS()[2],
  { n: 4, kind: "clip", source: "clip-3", seconds: 0.5 },
];

type ShotOptions = Parameters<typeof twoShotBeats>[0];

/** The two-shot beat alone (beat 2). */
const onlyTwoShot = (o: ShotOptions = {}): Any[] => [twoShotBeats(o)[1]];

/** A card and the two-shot beat: no clip beat, no screen. */
const cardAndTwoShot = (): Any[] => twoShotBeats().slice(0, 2);

const clipItem = (id: string): Any => ({
  id,
  start_still: "still-1",
  place: "other",
  cars: [],
  people: [],
  prompt: `One continuous shot of a made-up scene (${id}).`,
  seconds: 2,
  model: "made-up-model",
  price_usd: 0,
});

type WorldOptions = Parameters<typeof makeWorld>[0] & { clips?: string[] };

/** A world whose spec also holds the clips[] ids of `clips`; the spec file is written again. */
function worldOf(o: WorldOptions = {}): CutWorld {
  const { clips, ...rest } = o;
  // the fixture checks the spec as it makes the world: a spec that names clips[] ids is written after the world, with them
  const w = world(clips === undefined ? rest : { ...rest, beats: [{ n: 1, kind: "card", seconds: 0.5 }] });
  if (clips !== undefined && clips.length > 0) {
    const value = { ...w.specValue, beats: o.beats ?? BASE_BEATS(), clips: [...w.specValue.clips, ...clips.map(clipItem)] };
    expect(checkFilmSpec(value)).toEqual([]);
    w.specValue = value;
    w.spec = writeJson(w.spec, value);
  }
  return w;
}

interface Flags {
  spend?: boolean;
  look?: boolean;
  captions?: boolean;
  watermark?: boolean;
}

/** The input flags of a build: the papers of the clips, the captions, the logo and the pill. */
const flags = (w: CutWorld, o: Flags = {}): string[] => [
  ...(o.spend === false ? [] : ["--spend", w.spendFile]),
  ...(o.look === false ? [] : ["--clip-look", w.look]),
  ...(o.captions === false ? [] : ["--captions", w.captions]),
  ...(o.watermark === false ? [] : ["--watermark", w.pill]),
  "--card-logo",
  w.logo,
];

const buildArgv = (w: CutWorld, out: string, specFile = w.spec, extra: string[] = flags(w)): string[] => ["build", "--spec", specFile, "--clips", w.clips, "--screens", w.screens, "--out", out, ...extra];
const buildTo = (w: CutWorld, out: string, specFile = w.spec, extra: string[] = flags(w)): CliResult => call("filmCut", buildArgv(w, out, specFile, extra));
const build = (w: CutWorld, extra: string[] = flags(w), specFile = w.spec): CliResult => buildTo(w, w.out, specFile, extra);
const verify = (dir: string): CliResult => call("filmCut", ["verify", "--cut", dir]);
const recutTo = (w: CutWorld, from: string, out: string, beats: number[], specFile = w.spec, extra: string[] = flags(w)): CliResult =>
  call("filmCut", ["recut", "--spec", specFile, "--from", from, "--beats", beats.join(","), "--out", out, "--clips", w.clips, "--screens", w.screens, ...extra]);

/** The lines of a JSON-lines file, as JSON read them. */
const jsonl = (file: string): Line[] => fs.readFileSync(file, "utf8").split("\n").filter((l) => l.trim() !== "").map((l) => JSON.parse(l) as Line);

/** A made clip <id>.mp4 in the clips folder of the world, with its made-up outcome line in the spend file and its passing look record; returns its sha256. */
function paperClip(w: CutWorld, id: string, make: (file: string) => string): string {
  const s = make(path.join(w.clips, `${id}.mp4`));
  writeLines(w.spend, "outcomes.jsonl", [...(fs.existsSync(w.spendFile) ? jsonl(w.spendFile) : []), outcomeLine(s)]);
  writeClipLook(w.look, s);
  w.clipSha[`${id}.mp4`] = s;
  return s;
}

interface Base {
  w: CutWorld;
  cut: string;
  picture: string;
  res: CliResult;
}

/** A world with the four clips of the fixture made, its screen built when the spec holds one, and its cut of the beats of the pass run (or of `beats`) in the out folder. */
function base(o: WorldOptions = { beats: twoShotBeats() }): Base {
  const w = worldOf(o);
  makeClips(w);
  if ((w.specValue.screens as Any[]).length > 0) buildScreens(w);
  const r = build(w);
  if (r.code !== 0) throw new Error(`the fixture cut was not built: ${r.err}`);
  return { w, cut: w.out, picture: path.join(w.out, PICTURE), res: r };
}

/** The world of the pass run, made once. */
let A: Base;
beforeAll(() => {
  if (SKIP === null) A = base();
});

const seg = (dir: string, n: number): string => path.join(dir, "seg", `beat-${n}.mp4`);
const clipFile = (w: CutWorld, id: string): string => path.join(w.clips, `${id}.mp4`);

/** The names under a folder with the sha256 of each file, in name order. */
function snap(dir: string, prefix = ""): string[] {
  const out: string[] = [];
  for (const n of fs.readdirSync(dir).sort()) {
    const p = path.join(dir, n);
    if (fs.statSync(p).isDirectory()) out.push(...snap(p, `${prefix}${n}/`));
    else out.push(`${prefix}${n} ${shaFile(p)}`);
  }
  return out;
}

function readRecord(dir: string): Any {
  return JSON.parse(fs.readFileSync(path.join(dir, RECORD), "utf8")) as Any;
}

/** The record of a cut folder changed by `edit` and written back with the tool's layout. */
function editRecord(dir: string, edit: (rec: Any) => void): Any {
  const rec = readRecord(dir);
  edit(rec);
  writeJson(path.join(dir, RECORD), rec);
  return rec;
}

/** A copy of a cut folder in a new temp folder. */
function cloneCut(dir: string): string {
  const to = tmp("clone");
  for (const n of fs.readdirSync(dir)) {
    const p = path.join(dir, n);
    if (fs.statSync(p).isDirectory()) fs.cpSync(p, path.join(to, n), { recursive: true });
    else fs.copyFileSync(p, path.join(to, n));
  }
  return to;
}

/** A copy of the spec value of a world, changed by edit, written as another spec file. */
function specEdit(w: CutWorld, edit: (v: Any) => void): string {
  const v = JSON.parse(JSON.stringify(w.specValue)) as Any;
  edit(v);
  return respec(w, v);
}

// ── ffmpeg, ffprobe and pixels ─────────────────────────────────────────────────────────────

function loaderEnv(dir: string): NodeJS.ProcessEnv {
  if (process.platform === "darwin") return { ...process.env, DYLD_FALLBACK_LIBRARY_PATH: dir };
  if (process.platform === "linux") {
    const prev = process.env.LD_LIBRARY_PATH;
    return { ...process.env, LD_LIBRARY_PATH: prev ? `${dir}:${prev}` : dir };
  }
  return { ...process.env };
}

function probeDoc(file: string): Any {
  const t = resolveProbeTool();
  const res = spawnSync(t.bin, ["-v", "error", "-print_format", "json", "-show_streams", "-count_frames", file], { env: loaderEnv(t.dir), encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (res.status !== 0) throw new Error(`ffprobe failed: ${res.stderr}`);
  return JSON.parse(res.stdout);
}

/** The codec types of the streams of an mp4, by the bundled ffprobe. */
const streamTypes = (file: string): string[] => (probeDoc(file).streams as Any[]).map((s) => String(s.codec_type));

/** The video stream of an mp4 by the bundled ffprobe, its frames counted. */
const probeVideo = (file: string): Any => (probeDoc(file).streams as Any[]).find((s) => s.codec_type === "video") as Any;

function ff(args: string[]): void {
  const r = spawnSync(contactSheet.resolveSystemFfmpeg(), ["-y", "-v", "error", ...args], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`ffmpeg failed: ${r.stderr}`);
}

const toHex = (c: Rgb): string => `0x${c.map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase()}`;

/** Each frame of an mp4 of the film size as raw RGB. */
function framesRgb(file: string): Buffer[] {
  const r: SpawnSyncReturns<Buffer> = spawnSync(contactSheet.resolveSystemFfmpeg(), ["-v", "error", "-nostdin", "-i", file, "-map", "0:v:0", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"], { encoding: "buffer", maxBuffer: 256 * 1024 * 1024 });
  const size = W * H * 3;
  if (r.status !== 0 || r.stdout.length === 0 || r.stdout.length % size !== 0) throw new Error(`${path.basename(file)} did not decode to whole frames: ${r.stderr}`);
  return Array.from({ length: r.stdout.length / size }, (_, i) => r.stdout.subarray(i * size, (i + 1) * size));
}

/** The mean colour of a box of a frame, read raw. */
function boxMean(frame: Buffer, x0: number, y0: number, x1: number, y1: number): Rgb {
  const sum = [0, 0, 0];
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * W + x) * 3;
      for (let c = 0; c < 3; c++) sum[c] += frame[i + c];
    }
  }
  const n = (x1 - x0) * (y1 - y0);
  return [sum[0] / n, sum[1] / n, sum[2] / n];
}

/** Each channel of a box mean within 12 of a colour; a failed line names the place. */
function near(mean: Rgb, c: Rgb, what: string): void {
  const rounded = mean.map((v) => Math.round(v)) as Rgb;
  const off = rounded.map((v, k) => Math.abs(v - c[k])).filter((d) => d > 12);
  expect({ what, mean: rounded, want: c, off }).toEqual({ what, mean: rounded, want: c, off: [] });
}

/** A box across the middle of a window: the window of the top shot with `top` true, else the bottom one. */
const windowBox = (f: Buffer, top: boolean): Rgb => boxMean(f, 40, (top ? 0 : HALF) + 100, 280, (top ? 0 : HALF) + 184);

// ── (1) the pass run ──────────────────────────────────────────────────────────────────────

describe("[1] pass run", () => {
  ffTest("[1] the spec passes film:spec check; the build prints the two-shot line of beat 2 and PASS film-cut last; verify prints FRAMES-IDENTICAL frames=20", () => {
    expect(call("filmSpec", ["check", "--spec", A.w.spec])).toEqual({ code: 0, out: "plan-tie still=not-checked tryout=not-checked\nPASS film-spec\n", err: "" });
    const r = A.res;
    expect([r.code, r.err]).toEqual([0, ""]);
    expect(outLines(r)).toEqual([
      `film-cut beat=1 kind=card frames=5 sha256=${shaFile(seg(A.cut, 1))}`,
      `film-cut beat=2 kind=two-shot frames=6 sha256=${shaFile(seg(A.cut, 2))}`,
      `film-cut beat=3 kind=screen frames=4 sha256=${shaFile(seg(A.cut, 3))}`,
      `film-cut beat=4 kind=clip frames=5 sha256=${shaFile(seg(A.cut, 4))}`,
      `film-cut picture frames=20 sha256=${shaFile(A.picture)}`,
      "PASS film-cut",
    ]);
    expect(verify(A.cut)).toEqual({ code: 0, out: "FRAMES-IDENTICAL frames=20\n", err: "" });
    // the out folder holds the cut and nothing else
    expect(snap(A.cut).map((l) => l.split(" ")[0])).toEqual([RECORD, PICTURE, "seg/beat-1.mp4", "seg/beat-2.mp4", "seg/beat-3.mp4", "seg/beat-4.mp4"]);
  });

  ffTest("[1] each decoded frame of beat 2 holds the colour of clip-1 at the centre of the top window and the colour of clip-2 at the centre of the bottom window, each channel within 12", () => {
    const frames = framesRgb(seg(A.cut, 2));
    expect(frames).toHaveLength(stepFrames(0.6, FPS));
    for (let k = 0; k < frames.length; k++) {
      // the pixel at the centre of a window is x 160, y 142 in the top one and y 426 in the bottom one: an 8 x 8 box around it, as the clips are noisy
      near(boxMean(frames[k], 156, 138, 164, 146), COLOURS.clip1, `frame ${k}, the centre of the top window`);
      near(boxMean(frames[k], 156, HALF + 138, 164, HALF + 146), COLOURS.clip2, `frame ${k}, the centre of the bottom window`);
    }
  });

  ffTest("[1] rows 283 and 284 hold the top and the bottom colour at four places across the frame: no row is left unpainted", () => {
    const frames = framesRgb(seg(A.cut, 2));
    for (let k = 0; k < frames.length; k++) {
      for (const x of [12, 108, 212, 308]) {
        // one row of 16 px: rows 282 and 283 share a chroma line, as rows 284 and 285 do
        near(boxMean(frames[k], x - 8, HALF - 1, x + 8, HALF), COLOURS.clip1, `frame ${k}, row ${HALF - 1}, x ${x}`);
        near(boxMean(frames[k], x - 8, HALF, x + 8, HALF + 1), COLOURS.clip2, `frame ${k}, row ${HALF}, x ${x}`);
      }
    }
  });

  ffTest("[1] a second build of the same inputs into a new folder gives a picture and a record of equal sha256, and the same stdout", () => {
    const out = tmp("again");
    const second = buildTo(A.w, out);
    expect([second.code, second.err, second.out]).toEqual([0, "", A.res.out]);
    expect(shaFile(path.join(out, PICTURE))).toBe(shaFile(A.picture));
    expect(shaFile(path.join(out, RECORD))).toBe(shaFile(path.join(A.cut, RECORD)));
    expect(snap(out)).toEqual(snap(A.cut));
  });
});

// ── (2) fill and sync ─────────────────────────────────────────────────────────────────────

describe("[2] fill and sync", () => {
  /** A world of the two-shot beat alone, top and bottom as given, no screen; its spec holds the clips[] ids of `clips`, which the case makes. */
  const bare = (o: ShotOptions, clips: string[]): CutWorld => worldOf({ beats: onlyTwoShot(o), screens: [], clips });
  /** The input flags of a build of a world whose two-shot beat has no caption and no pill. */
  const plain = (w: CutWorld): string[] => flags(w, { captions: false, watermark: false });
  const FRAMES = 6;

  /** The four corners of a window, 2 px in from its edges, 8 x 8 each, hold `c`. */
  const corners = (f: Buffer, top: boolean, c: Rgb, what: string): void => {
    const y0 = top ? 2 : HALF + 2;
    const y1 = top ? HALF - 10 : H - 10;
    for (const [x, y] of [
      [2, y0],
      [W - 10, y0],
      [2, y1],
      [W - 10, y1],
    ]) {
      near(boxMean(f, x, y, x + 8, y + 8), c, `${what}, the corner at ${x},${y}`);
    }
  };

  ffTest("[2] a top clip of 240x400 at 24 fps and a bottom clip of 400x240 at 30 fps fill their windows: the four corners of each window hold the colour of its own clip, with no black bar", () => {
    const w = bare({ top: "tall", bottom: "wide" }, ["tall", "wide"]);
    paperClip(w, "tall", (f) => makeClip(f, COLOURS.clip1, 1, { w: 240, h: 400, fps: 24 }));
    paperClip(w, "wide", (f) => makeClip(f, COLOURS.clip2, 1, { w: 400, h: 240, fps: 30 }));
    const r = build(w, plain(w));
    expect([r.code, r.err]).toEqual([0, ""]);
    const frames = framesRgb(seg(w.out, 2));
    expect(frames).toHaveLength(FRAMES);
    for (let k = 0; k < frames.length; k++) {
      corners(frames[k], true, COLOURS.clip1, `frame ${k}, the top window`);
      corners(frames[k], false, COLOURS.clip2, `frame ${k}, the bottom window`);
    }
  });

  /** A flat clip of 240x400 that changes from `from` to `to` at 0.35 s, by the system ffmpeg. */
  const makeSwitch = (from: Rgb, to: Rgb, fps: number) => (file: string): string => {
    ff(["-f", "lavfi", "-i", `color=c=${toHex(from)}:s=240x400:r=${fps}:d=1`, "-vf", `drawbox=x=0:y=0:w=iw:h=ih:color=${toHex(to)}:t=fill:enable='gte(t,0.35)'`, "-c:v", "libx264", "-pix_fmt", "yuv420p", file]);
    return shaFile(file);
  };

  ffTest("[2] sync: two clips that each change colour at 0.35 s (the top one at 24 fps, the bottom one at 30 fps) show the first colour of their clip in beat frames 0 to 3 and the second in frames 4 and 5, in both windows", () => {
    const w = bare({ top: "sync-top", bottom: "sync-bottom" }, ["sync-top", "sync-bottom"]);
    paperClip(w, "sync-top", makeSwitch(COLOURS.clip1, COLOURS.clip3, 24));
    paperClip(w, "sync-bottom", makeSwitch(COLOURS.clip2, COLOURS.warm, 30));
    const r = build(w, plain(w));
    expect([r.code, r.err]).toEqual([0, ""]);
    const frames = framesRgb(seg(w.out, 2));
    expect(frames).toHaveLength(FRAMES);
    for (let k = 0; k < frames.length; k++) {
      // 0.35 s falls between beat frame 3 (0.3 s) and beat frame 4 (0.4 s)
      const first = k <= 3;
      near(windowBox(frames[k], true), first ? COLOURS.clip1 : COLOURS.clip3, `frame ${k}, the top window`);
      near(windowBox(frames[k], false), first ? COLOURS.clip2 : COLOURS.warm, `frame ${k}, the bottom window`);
    }
  });

  ffTest("[2] a bottom clip of exactly 0.6 s at 30 fps holds 18 frames, builds, and frame 5 of the bottom window holds its colour", () => {
    const w = bare({ bottom: "exact" }, ["exact"]);
    makeClips(w);
    paperClip(w, "exact", (f) => makeClip(f, COLOURS.clip2, 0.6, { w: 240, h: 400, fps: 30 }));
    expect(probeVideo(clipFile(w, "exact")).nb_read_frames).toBe("18");
    const r = build(w, plain(w));
    expect([r.code, r.err]).toEqual([0, ""]);
    const frames = framesRgb(seg(w.out, 2));
    expect(frames).toHaveLength(FRAMES);
    for (const k of [0, FRAMES - 1]) {
      near(windowBox(frames[k], false), COLOURS.clip2, `frame ${k}, the bottom window`);
      near(windowBox(frames[k], true), COLOURS.clip1, `frame ${k}, the top window`);
    }
  });

  ffTest("[2] a bottom clip with a sound track builds, and the segment of the two-shot beat holds one stream, of video", () => {
    const w = bare({ bottom: "sound" }, ["sound"]);
    makeClips(w);
    paperClip(w, "sound", (f) => {
      ff(["-f", "lavfi", "-i", `color=c=${toHex(COLOURS.clip2)}:s=240x400:r=24:d=2`, "-f", "lavfi", "-i", "sine=frequency=440:duration=2", "-vf", "noise=alls=12:allf=t+u", "-c:a", "aac", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-shortest", f]);
      return shaFile(f);
    });
    expect(streamTypes(clipFile(w, "sound"))).toEqual(["video", "audio"]);
    const r = build(w, plain(w));
    expect([r.code, r.err]).toEqual([0, ""]);
    expect(streamTypes(seg(w.out, 2))).toEqual(["video"]);
  });

  ffTest("[2] a two-shot beat of 0.6 s whose bottom clip is the 0.4 s clip short refuses clip-short short; with short on top it refuses too; the out folder is as it was", () => {
    for (const beats of [onlyTwoShot({ bottom: "short" }), onlyTwoShot({ top: "short", bottom: "clip-1" })]) {
      const w = worldOf({ beats, screens: [] });
      makeClips(w);
      const before = snap(w.out);
      const r = build(w, plain(w));
      expect(refusedLine(r, /^clip-short short \(beat 2\) holds \d+ frames at 24\/1, under the 6 frames of the beat at 10 fps$/)).toMatch(/^clip-short short /);
      expect(snap(w.out)).toEqual(before);
      expect(fs.existsSync(path.join(w.out, ".film-cut.part"))).toBe(false);
    }
  });
});

// ── (3) caption and pill ──────────────────────────────────────────────────────────────────

describe("[3] caption and pill", () => {
  let C: Base;
  beforeAll(() => {
    if (SKIP === null) C = base({ beats: twoShotBeats({ caption: "cap-1", watermark: true }) });
  });
  const PX = W - PILL.w - 28;

  ffTest("[3] a two-shot beat with a caption and the watermark builds: the caption colour sits in the caption box, in the bottom window, and the pill colour at the pill place, in the top window, each over the colour of its own shot", () => {
    const frames = framesRgb(seg(C.cut, 2));
    expect(frames).toHaveLength(6);
    for (const k of [0, 5]) {
      // inside the caption box of the fixture (x 20 to 119, y 300 to 359)
      near(boxMean(frames[k], CAPTION_BOX.x + 10, CAPTION_BOX.y + 10, CAPTION_BOX.x + CAPTION_BOX.w - 10, CAPTION_BOX.y + CAPTION_BOX.h - 10), COLOURS.caption, `frame ${k}, the caption`);
      // inside the pill (x = width - w - 28, y 16 to 51)
      near(boxMean(frames[k], PX + 8, 24, PX + PILL.w - 8, 44), COLOURS.pill, `frame ${k}, the pill`);
      // off the pill in the top window, and off the caption in the bottom window
      near(boxMean(frames[k], 40, 16, 120, 44), COLOURS.clip1, `frame ${k}, the top window off the pill`);
      near(boxMean(frames[k], 200, CAPTION_BOX.y + 10, 300, CAPTION_BOX.y + CAPTION_BOX.h - 10), COLOURS.clip2, `frame ${k}, the bottom window off the caption`);
    }
  });

  ffTest("[3] the record of that beat lists caption_sha256 and watermark_sha256 after its two clip hashes, and source_bottom after source", () => {
    const raw = readRecord(C.cut).beats[1];
    expect(Object.keys(raw)).toEqual(["n", "kind", "seconds", "frames", "start_frame", "source", "source_bottom", "caption", "watermark", "inputs", "segment", "segment_sha256"]);
    expect(Object.keys(raw.inputs)).toEqual(["clip_sha256", "clip_bottom_sha256", "caption_sha256", "watermark_sha256"]);
    expect(raw.inputs).toEqual({ clip_sha256: C.w.clipSha["clip-1.mp4"], clip_bottom_sha256: C.w.clipSha["clip-2.mp4"], caption_sha256: shaFile(C.w.caption), watermark_sha256: shaFile(C.w.pill) });
    expect([raw.caption, raw.watermark]).toEqual(["cap-1", true]);
  });
});

// ── the refusals of criteria 3 to 6: one table for the run in-process and for the run through the built tool ──

/** A run of a row: the argv of the tool and, when it has one, the out folder it has to leave as it was. */
interface Run {
  argv: string[];
  out?: string;
}

interface Row {
  /** The title of the case, with its criterion number in brackets. */
  name: string;
  /** The code word of the refusal. */
  code: string;
  tool: Tool;
  /** Makes the state of the row on the first call; later calls return the same run. */
  state: () => Run;
  /** The stderr line of the refusal: exact, a pattern for a line that names a temp folder or a sha256, or a function that gives it once the worlds exist. */
  line: string | RegExp | (() => string | RegExp);
  /** The run leaves an out folder as it was. */
  keepsOut?: boolean;
  /** The row needs the system ffmpeg (its clips are made, or its cut is built). */
  ff?: boolean;
  /** The row needs a symlink: not on win32. */
  posix?: boolean;
}

const lineOf = (row: Row): string | RegExp => (typeof row.line === "function" ? row.line() : row.line);

const runs = new Map<Row, Run & { before: string[] }>();
function runOf(row: Row): Run & { before: string[] } {
  let r = runs.get(row);
  if (r === undefined) {
    const made0 = row.state();
    r = { ...made0, before: made0.out === undefined ? [] : snap(made0.out) };
    runs.set(row, r);
  }
  return r;
}

/** The row judged on one run of its tool. */
function judge(row: Row, r: CliResult): void {
  refusedLine(r, lineOf(row));
  expect(r.err.trimEnd().split(" ")[0]).toBe(row.code);
  const run = runOf(row);
  if (run.out !== undefined) {
    expect(snap(run.out)).toEqual(run.before);
    expect(fs.existsSync(path.join(run.out, ".film-cut.part"))).toBe(false);
  }
}

/** Each row is one case, under the rule of the ffmpeg cases. */
function rowCase(row: Row): void {
  const title = `${row.name}: exit 2 and one stderr line${row.keepsOut === true ? ", and the out folder as it was" : ""}`;
  const go = (): void => judge(row, call(row.tool, runOf(row).argv));
  if (row.ff === true) ffTest(title, go);
  else if (row.posix === true) {
    if (process.platform === "win32") test.skip(`${title} (win32)`, go);
    else test(title, go);
  } else test(title, go);
}

/** The rows this machine can run. */
const runnable = (row: Row): boolean => (row.ff === true ? SKIP === null : true) && (row.posix !== true || process.platform !== "win32");

// (3) the flags a two-shot beat with a caption and the watermark needs
const flagged = (): CutWorld => worldOf({ beats: onlyTwoShot({ caption: "cap-1", watermark: true }), screens: [] });
const ROWS3: Row[] = [
  {
    name: "[3] a two-shot beat with a caption and no --captions",
    code: "caption-bad",
    tool: "filmCut",
    keepsOut: true,
    state: () => {
      const w = flagged();
      return { argv: buildArgv(w, w.out, w.spec, flags(w, { captions: false })), out: w.out };
    },
    line: "caption-bad beat 2 has the caption cap-1 and --captions is not given",
  },
  {
    name: "[3] a two-shot beat with the watermark and no --watermark",
    code: "watermark-missing",
    tool: "filmCut",
    keepsOut: true,
    state: () => {
      const w = flagged();
      return { argv: buildArgv(w, w.out, w.spec, flags(w, { watermark: false })), out: w.out };
    },
    line: "watermark-missing 2 asks for the watermark and --watermark is not given",
  },
];

// (4) the spec refusals, each through film:spec check and then through a build
const SPEC_ARMS: [string, (v: Any) => void, string][] = [
  ["[4] a two-shot beat with no source_bottom", (v) => { delete v.beats[1].source_bottom; }, "ref-missing beat 2 source_bottom is missing"],
  ["[4] a two-shot beat whose source_bottom is an id clips[] does not hold", (v) => { v.beats[1].source_bottom = "no-such-clip"; }, "ref-missing beat 2 source_bottom no-such-clip is not a clips[] id"],
  ["[4] a two-shot beat whose source_bottom is the id of a screen", (v) => { v.beats[1].source_bottom = "home"; }, "ref-missing beat 2 source_bottom home is not a clips[] id"],
  ["[4] a two-shot beat whose source_bottom is a number", (v) => { v.beats[1].source_bottom = 5; }, "ref-missing beat 2 source_bottom 5"],
  ["[4] a two-shot beat with no source", (v) => { delete v.beats[1].source; }, "ref-missing beat 2 source is missing"],
  ["[4] a two-shot beat whose source is an id clips[] does not hold", (v) => { v.beats[1].source = "no-such-clip"; }, "ref-missing beat 2 source no-such-clip is not a clips[] id"],
  ["[4] a two-shot beat whose source is the id of a screen", (v) => { v.beats[1].source = "home"; }, "ref-missing beat 2 source home is not a clips[] id"],
  ["[4] a two-shot beat whose source_bottom equals its source", (v) => { v.beats[1].source_bottom = "clip-1"; }, "two-shot-bad 2 same"],
  ["[4] a clip beat with a source_bottom", (v) => { v.beats[1] = { n: 2, kind: "clip", source: "clip-1", source_bottom: "clip-2", seconds: 0.6 }; }, "two-shot-bad 2 kind"],
  ["[4] a beat of the kind two-shots", (v) => { v.beats[1] = { n: 2, kind: "two-shots", source: "clip-1", seconds: 0.6 }; }, 'spec-invalid beat 2 kind "two-shots" is not one of card|clip|screen|clip-inset|two-shot'],
];
let W4: CutWorld;
const ROWS4: Row[] = SPEC_ARMS.flatMap(([name, edit, line]): Row[] => {
  const specFile = (): string => specEdit(W4, edit);
  return [
    {
      name: `${name}, through film:spec check`,
      code: line.split(" ")[0],
      tool: "filmSpec",
      state: () => ({ argv: ["check", "--spec", specFile()] }),
      line,
    },
    {
      name: `${name}, through a build`,
      code: "spec-not-passed",
      tool: "filmCut",
      keepsOut: true,
      state: () => ({ argv: buildArgv(W4, W4.out, specFile(), flags(W4)), out: W4.out }),
      line: `spec-not-passed ${line}`,
    },
  ];
});
beforeAll(() => {
  W4 = worldOf({ beats: twoShotBeats() });
});

// (5) the cut refusals
const ROWS5: Row[] = [
  {
    name: "[5] a film height of 570 with beats card and two-shot",
    code: "two-shot-size",
    tool: "filmCut",
    keepsOut: true,
    state: () => {
      const w = worldOf({ beats: cardAndTwoShot(), screens: [], film: { height: 570 } });
      return { argv: buildArgv(w, w.out), out: w.out };
    },
    line: "two-shot-size 2 is a two-shot beat and film.height 570 is not a multiple of 4 (two even windows)",
  },
  {
    name: "[5] the bottom clip file absent",
    code: "clip-missing",
    tool: "filmCut",
    keepsOut: true,
    ff: true,
    state: () => {
      const w = worldOf({ beats: twoShotBeats() });
      makeClips(w);
      fs.rmSync(clipFile(w, "clip-2"));
      return { argv: buildArgv(w, w.out), out: w.out };
    },
    line: "clip-missing clip-2.mp4 is not in the --clips folder",
  },
  {
    name: "[5] the bottom clip a symlink that points out of --clips",
    code: "clip-path",
    tool: "filmCut",
    keepsOut: true,
    ff: true,
    posix: true,
    state: () => {
      const w = worldOf({ beats: twoShotBeats() });
      makeClips(w);
      const outside = path.join(w.root, "outside.mp4");
      fs.renameSync(clipFile(w, "clip-2"), outside);
      fs.symlinkSync(outside, clipFile(w, "clip-2"));
      return { argv: buildArgv(w, w.out), out: w.out };
    },
    line: "clip-path clip-2.mp4 does not lie inside the --clips folder",
  },
  {
    name: "[5] the bottom clip of text bytes, with its papers",
    code: "clip-bad",
    tool: "filmCut",
    keepsOut: true,
    ff: true,
    state: () => {
      // a card and the two-shot beat: no screen mp4 is read before the probe of the clips
      const w = worldOf({ beats: cardAndTwoShot(), screens: [] });
      makeClips(w);
      paperClip(w, "clip-2", (f) => {
        const text = "made-up bytes of a clip, not a video";
        fs.writeFileSync(f, text);
        return sha(text);
      });
      return { argv: buildArgv(w, w.out), out: w.out };
    },
    line: "clip-bad clip-2 (beat 2) cannot be read as video by ffprobe",
  },
  {
    name: "[5] the bottom clip with no ok outcome line in --spend, the top with one",
    code: "not-in-spend",
    tool: "filmCut",
    keepsOut: true,
    ff: true,
    state: () => {
      const w = worldOf({ beats: cardAndTwoShot(), screens: [] });
      makeClips(w);
      writeLines(w.spend, "outcomes.jsonl", jsonl(w.spendFile).filter((l) => l.file_sha256 !== w.clipSha["clip-2.mp4"]));
      return { argv: buildArgv(w, w.out), out: w.out };
    },
    line: /^not-in-spend clip clip-2 sha256=[0-9a-f]{64} has no outcome line of status ok with that sha256 in --spend$/,
  },
  {
    name: "[5] the bottom clip with a spend line and no passing clip look",
    code: "clip-not-looked",
    tool: "filmCut",
    keepsOut: true,
    ff: true,
    state: () => {
      const w = worldOf({ beats: cardAndTwoShot(), screens: [] });
      makeClips(w);
      fs.rmSync(path.join(w.look, `${w.clipSha["clip-2.mp4"]}.cliplook.json`));
      return { argv: buildArgv(w, w.out), out: w.out };
    },
    line: /^clip-not-looked source clip-2 sha256=[0-9a-f]{64}: no passing clip look record \(/,
  },
  {
    name: "[5] beats card and two-shot only, and no --spend at all",
    code: "spend-missing",
    tool: "filmCut",
    keepsOut: true,
    ff: true,
    state: () => {
      // the clip files are read before the gate asks for the spend file
      const w = worldOf({ beats: cardAndTwoShot(), screens: [] });
      makeClips(w);
      return { argv: buildArgv(w, w.out, w.spec, flags(w, { spend: false })), out: w.out };
    },
    line: "spend-missing the spec holds a clip or a two-shot beat and --spend names no file",
  },
  {
    name: "[5] a clip-inset beat",
    code: "kind-not-built",
    tool: "filmCut",
    keepsOut: true,
    state: () => {
      const w = worldOf({ beats: twoShotBeats() });
      const file = specEdit(w, (v) => { v.beats[1] = { n: 2, kind: "clip-inset", source: "clip-1", inset_screen: "home", seconds: 0.6 }; });
      return { argv: buildArgv(w, w.out, file), out: w.out };
    },
    line: 'kind-not-built 2 is of the kind "clip-inset", which film:cut does not build',
  },
  {
    name: "[5] a two-shot beat whose source_bottom is a clips[] id that is not lower-case letters, digits and dash",
    code: "id-bad",
    tool: "filmCut",
    keepsOut: true,
    state: () => {
      // film:spec check asks that the id is in clips[]; its shape is a rule of film:cut, read before any clip file
      const w = worldOf({ beats: twoShotBeats({ bottom: "Clip_2" }).slice(0, 2), screens: [], clips: ["Clip_2"] });
      return { argv: buildArgv(w, w.out), out: w.out };
    },
    line: 'id-bad clips[] id "Clip_2" is not lower-case letters, digits and dash',
  },
];

// (6) the record reader and the recut
const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** A pattern for a stderr line that names the temp folder of a clone of a cut. */
const tmpPattern = (text: string): RegExp => new RegExp(`^${text.split("<tmp>").map(escapeRe).join(".+")}$`);
/** How the reader prints the inputs of a beat: the JSON of the record, quoted once more. */
const shownInputs = (inputs: unknown): string => JSON.stringify(JSON.stringify(inputs));

/** A row on a copy of the cut of the pass run whose record is edited. */
const edited = (name: string, edit: (rec: Any) => void, detail: string | (() => string)): Row => ({
  name,
  code: "record-bad",
  tool: "filmCut",
  ff: true,
  state: () => {
    const cut = cloneCut(A.cut);
    editRecord(cut, edit);
    return { argv: ["verify", "--cut", cut] };
  },
  line: () => tmpPattern(`record-bad <tmp>: ${typeof detail === "function" ? detail() : detail}`) as RegExp,
});

/** A world of the pass run whose bottom clip file is another paid clip, with its papers. */
let R1: Base;
/** A world of the pass run whose spec names clip-3 below, the clip-3 file being a byte copy of clip-2. */
let R2: { b: Base; spec: string };
const BEAT_CHANGED = "beat-changed 2 is not named in --beats and differs from the old cut; name it in --beats, or keep its kind, seconds, source, source_bottom, caption, watermark and input files";
const ROWS6: Row[] = [
  edited("[6] a record whose two-shot beat lost its source_bottom", (rec) => { delete rec.beats[1].source_bottom; }, "beat 2 source_bottom is missing"),
  edited("[6] a record whose two-shot beat lost its clip_bottom_sha256", (rec) => { delete rec.beats[1].inputs.clip_bottom_sha256; }, () => `beat 2 inputs ${shownInputs({ clip_sha256: A.w.clipSha["clip-1.mp4"] })} are not the sha256 of clip_sha256, clip_bottom_sha256`),
  edited("[6] a record whose clip beat gained a source_bottom", (rec) => { rec.beats[3].source_bottom = "clip-2"; }, "beat 4 of the kind clip holds a source_bottom"),
  {
    name: "[6] a recut with the bottom clip file replaced by another paid clip and beat 2 not named",
    code: "beat-changed",
    tool: "filmCut",
    keepsOut: true,
    ff: true,
    state: () => {
      const out = tmp("recut");
      return { argv: ["recut", "--spec", R1.w.spec, "--from", R1.cut, "--beats", "4", "--out", out, "--clips", R1.w.clips, "--screens", R1.w.screens, ...flags(R1.w)], out };
    },
    line: BEAT_CHANGED,
  },
  {
    name: "[6] a recut with the spec's source_bottom changed to clip-3, the clip-3 file a byte copy of clip-2, and beat 2 not named",
    code: "beat-changed",
    tool: "filmCut",
    keepsOut: true,
    ff: true,
    state: () => {
      const out = tmp("recut");
      return { argv: ["recut", "--spec", R2.spec, "--from", R2.b.cut, "--beats", "4", "--out", out, "--clips", R2.b.w.clips, "--screens", R2.b.w.screens, ...flags(R2.b.w)], out };
    },
    line: BEAT_CHANGED,
  },
];
beforeAll(() => {
  if (SKIP !== null) return;
  R1 = base();
  // another clip under the name of the bottom one: its bytes, and so its sha256, differ; it gets its papers
  paperClip(R1.w, "clip-2", (f) => makeClip(f, COLOURS.warm, 1.5));
  const b = base();
  fs.copyFileSync(clipFile(b.w, "clip-2"), clipFile(b.w, "clip-3"));
  R2 = { b, spec: specEdit(b.w, (v) => { v.beats[1].source_bottom = "clip-3"; }) };
});

describe("[3] the flags a two-shot beat needs", () => {
  ROWS3.forEach(rowCase);
});

describe("[4] spec refusals", () => {
  ROWS4.forEach(rowCase);

  test("[4] each refusal of film:spec check is one line that names beat 2, and the spec check prints no PASS line", () => {
    for (const [, edit, line] of SPEC_ARMS) {
      const r = call("filmSpec", ["check", "--spec", specEdit(W4, edit)]);
      expect([r.code, r.out, r.err]).toEqual([2, "", `${line}\n`]);
      // the line names the beat: as "beat 2", or as the beat number of the two-shot-bad lines
      expect(line.includes("beat 2") || /^two-shot-bad 2 /.test(line)).toBe(true);
    }
  });
});

describe("[5] cut refusals", () => {
  ROWS5.forEach(rowCase);

  ffTest("[5] with the same height of 570 and beats card and clip (the two-shot beat turned into a clip beat of clip-1) the build exits 0", () => {
    const w = worldOf({ beats: [{ n: 1, kind: "card", seconds: 0.5 }, { n: 2, kind: "clip", source: "clip-1", seconds: 0.6 }], screens: [], film: { height: 570 } });
    makeClips(w);
    const r = build(w);
    expect([r.code, r.err]).toEqual([0, ""]);
    expect(outLines(r).slice(-2)).toEqual([`film-cut picture frames=11 sha256=${shaFile(path.join(w.out, PICTURE))}`, "PASS film-cut"]);
    expect(probeVideo(path.join(w.out, PICTURE))).toMatchObject({ width: W, height: 570 });
  });
});

describe("[6] record and recut", () => {
  ffTest("[6] the record of the pass run holds, for beat 2, kind two-shot, source clip-1, source_bottom clip-2 and inputs with clip_sha256 and clip_bottom_sha256 equal to the sha256 of the two clip files; no other beat holds a source_bottom", () => {
    const raw = readRecord(A.cut);
    expect(Object.keys(raw.beats[1])).toEqual(["n", "kind", "seconds", "frames", "start_frame", "source", "source_bottom", "caption", "watermark", "inputs", "segment", "segment_sha256"]);
    expect([raw.beats[1].kind, raw.beats[1].source, raw.beats[1].source_bottom, raw.beats[1].frames, raw.beats[1].start_frame]).toEqual(["two-shot", "clip-1", "clip-2", 6, 5]);
    expect(Object.keys(raw.beats[1].inputs)).toEqual(["clip_sha256", "clip_bottom_sha256"]);
    expect(raw.beats[1].inputs).toEqual({ clip_sha256: shaFile(clipFile(A.w, "clip-1")), clip_bottom_sha256: shaFile(clipFile(A.w, "clip-2")) });
    expect(raw.beats.filter((b: Any) => "source_bottom" in b).map((b: Any) => b.n)).toEqual([2]);
    // the clip beat of clip-3 is the only other user of a paid clip: clip-2 is used by the two-shot beat alone
    expect(raw.beats[3].inputs).toEqual({ clip_sha256: shaFile(clipFile(A.w, "clip-3")) });
    const rec = filmCut.readCutRecord(A.cut);
    expect(rec.beats[1]).toMatchObject({ kind: "two-shot", source: "clip-1", source_bottom: "clip-2", inputs: { clip_sha256: shaFile(clipFile(A.w, "clip-1")), clip_bottom_sha256: shaFile(clipFile(A.w, "clip-2")) } });
  });

  posixFfTest("[6] command grep -c source_bottom on the record of a cut of the fixture's own four beats prints 0, and on the record of the pass run prints 1", () => {
    const b = base({ beats: BASE_BEATS() });
    const grep = (record: string): SpawnSyncReturns<string> => spawnSync("grep", ["-c", "source_bottom", record], { encoding: "utf8" });
    const none = grep(path.join(b.cut, RECORD));
    expect([none.status, none.stdout]).toEqual([1, "0\n"]);
    expect(grep(path.join(A.cut, RECORD)).stdout).toBe("1\n");
  });

  ffTest("[6] with beat 2 named the recut builds: the other segments keep their sha256, the new record names the new clip_bottom_sha256, and the new picture verifies", () => {
    const out = tmp("recut");
    const old = readRecord(R1.cut);
    const newSha = R1.w.clipSha["clip-2.mp4"];
    expect(newSha).not.toBe(old.beats[1].inputs.clip_bottom_sha256);
    const fromBefore = snap(R1.cut);
    const r = recutTo(R1.w, R1.cut, out, [2]);
    expect([r.code, r.err]).toEqual([0, ""]);
    expect(outLines(r)).toEqual([
      `film-cut beat=1 kind=card frames=5 sha256=${old.beats[0].segment_sha256}`,
      `film-cut beat=2 kind=two-shot frames=6 sha256=${shaFile(seg(out, 2))}`,
      `film-cut beat=3 kind=screen frames=4 sha256=${old.beats[2].segment_sha256}`,
      `film-cut beat=4 kind=clip frames=5 sha256=${old.beats[3].segment_sha256}`,
      `film-cut picture frames=20 sha256=${shaFile(path.join(out, PICTURE))}`,
      "PASS film-cut",
    ]);
    const rec = readRecord(out);
    expect(rec.beats.map((b: Any) => b.segment_sha256)).toEqual([old.beats[0].segment_sha256, shaFile(seg(out, 2)), old.beats[2].segment_sha256, old.beats[3].segment_sha256]);
    expect(rec.beats[1]).toMatchObject({ source: "clip-1", source_bottom: "clip-2", inputs: { clip_sha256: old.beats[1].inputs.clip_sha256, clip_bottom_sha256: newSha } });
    expect([rec.recut_of, rec.recut_beats]).toEqual([shaFile(path.join(R1.cut, RECORD)), [2]]);
    expect(verify(out)).toEqual({ code: 0, out: "FRAMES-IDENTICAL frames=20\n", err: "" });
    // --from is as it was
    expect(snap(R1.cut)).toEqual(fromBefore);
  });

  ROWS6.forEach(rowCase);
});

describe("[3-6] the built tool", () => {
  const ROWS: Row[] = [...ROWS3, ...ROWS4, ...ROWS5, ...ROWS6];

  test("[3-6] the built tool, node with tsx and tools/filmSpec.ts or tools/filmCut.ts, prints the line and the exit code of each refusal of criteria 3 to 6, as the run in-process does; the out folders are as they were", () => {
    // the rows this machine skips: the ffmpeg rows, where the rule skips them
    const skipped = SKIP === null ? 0 : ROWS.filter((row) => row.ff === true).length;
    const rows = ROWS.filter(runnable);
    expect(rows.length).toBe(ROWS.length - skipped);
    const TMP = [os.tmpdir(), fs.realpathSync(os.tmpdir())].filter((d, i, a) => a.indexOf(d) === i).sort((a, b) => b.length - a.length);
    const table: string[] = [];
    for (const row of rows) {
      const r = tool(row.tool, runOf(row).argv);
      const line = refusedLine(r, lineOf(row));
      // the same line as the run in-process
      expect(r).toEqual(call(row.tool, runOf(row).argv));
      const run = runOf(row);
      if (run.out !== undefined) expect(snap(run.out)).toEqual(run.before);
      const shown = TMP.reduce((s, d) => s.split(d).join("<tmp>"), line);
      table.push(`${r.code} | ${shown} | ${row.name}`);
    }
    // the floor counts the rows that ran: 36 less the skipped ones
    expect(table.length).toBeGreaterThanOrEqual(36 - skipped);
    // the lines go into the PR body: written to stdout, as jest shows the console of a passing file to nobody
    process.stdout.write(`\n[built tool] ${table.length} refusals through node, tsx and tools/: exit | line | case\n${table.map((l) => `[built tool] ${l}\n`).join("")}`);
  });
});

// ── (7) film:check ────────────────────────────────────────────────────────────────────────

describe("[7] film:check", () => {
  const TIME = "2026-01-01T00:00:00.000Z";
  /** A made-up attempt id. */
  const att = (n: number): string => `att-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const C1 = att(1);
  const C2 = att(2);
  const C3 = att(3);
  /** A paid clip of the spend file of a film: an attempt line and an ok outcome line of one attempt_id, USD 0.15 in all. */
  const paid = (id: string, fileSha256: string): Line[] => [
    { kind: "attempt", attempt_id: id, time: TIME, service: VIDEO_SERVICE, cost_usd: 0.05, status: "attempted", sent: { model: "made-up-model", seconds: 5, ratio: "9:16" } },
    { kind: "outcome", attempt_id: id, time: TIME, service: VIDEO_SERVICE, cost_usd: 0.1, status: "ok", task_id: "made-up-task", file: "made-up.mp4", file_sha256: fileSha256 },
  ];
  const sha1 = (): string => A.w.clipSha["clip-1.mp4"];
  const sha2 = (): string => A.w.clipSha["clip-2.mp4"];
  const sha3 = (): string => A.w.clipSha["clip-3.mp4"];
  const args = (spec: string, film: string, cut: string): string[] => ["--spec", spec, "--film", film, "--cut", cut];
  /** The four PASS lines before the spend part on the cut of the pass run. */
  const HEAD = ["PASS shape", "PASS beats", "PASS picture", "PASS flicker 3"];

  /** A failed run: exit 1, an empty stderr, these FAIL lines in order and no other, no PASS film-check, and the PASS lines named. */
  function failed(r: CliResult, fails: string[], passes: string[] = []): void {
    expect([r.code, r.err]).toEqual([1, ""]);
    const lines = outLines(r);
    expect(lines.filter((l) => l.startsWith("FAIL "))).toEqual(fails);
    expect(lines).not.toContain("PASS film-check");
    for (const p of passes) expect(lines).toContain(p);
  }

  beforeAll(() => {
    // the spend file of the film, beside the spec: one attempt line and one ok outcome line per paid clip (clip-1, clip-2, clip-3), USD 0.45 under the cap of 1
    if (SKIP === null) writeLines(A.w.root, LEDGER, [...paid(C1, sha1()), ...paid(C2, sha2()), ...paid(C3, sha3())]);
  });

  ffTest("[7] film:check on the pass-run cut (its picture as --film) exits 0: PASS beats, PASS spend total usd=0.45 cap usd=1, a spend-report line with paid=3 reached=3 not-reached=0, and PASS film-check last; the built tool prints the same", () => {
    const r = call("filmCheck", args(A.w.spec, A.picture, A.cut));
    expect(r).toEqual({
      code: 0,
      out: ["PASS shape", "PASS beats", "PASS picture", "PASS flicker 3", "PASS spend total usd=0.45 cap usd=1", "spend-report clips paid=3 reached=3 not-reached=0 not-reached usd=0 clips usd=0.45 other usd=0", "PASS film-check"].map((l) => `${l}\n`).join(""),
      err: "",
    });
    expect(tool("filmCheck", args(A.w.spec, A.picture, A.cut))).toEqual(r);
  });

  ffTest("[7] a record whose source_bottom is set to clip-3 exits 1 with FAIL beats beat 2 source_bottom clip-3 spec clip-2 and no PASS film-check", () => {
    const cut = cloneCut(A.cut);
    editRecord(cut, (rec) => { rec.beats[1].source_bottom = "clip-3"; });
    failed(call("filmCheck", args(A.w.spec, A.picture, cut)), ["FAIL beats beat 2 source_bottom clip-3 spec clip-2"], ["PASS shape", "PASS picture", "PASS flicker 3", "PASS spend total usd=0.45 cap usd=1"]);
  });

  ffTest("[7] the bottom clip's outcome line removed from the spend file, its attempt line kept: exit 1 with FAIL spend clip 2 not-in-spend sha256=<12 hex of the bottom clip>, and the report shows reached=2 not-reached=1", () => {
    // the spend file of a film sits beside its spec: a byte copy of the spec in another folder gets its own
    const dir = tmp("spec");
    const specFile = path.join(dir, "spec.json");
    fs.copyFileSync(A.w.spec, specFile);
    writeLines(dir, LEDGER, [...paid(C1, sha1()), ...paid(C2, sha2()).filter((l) => l.kind !== "outcome"), ...paid(C3, sha3())]);
    const r = call("filmCheck", args(specFile, A.picture, A.cut));
    failed(r, [`FAIL spend clip 2 not-in-spend sha256=${sha2().slice(0, 12)}`], ["PASS shape", "PASS beats", "PASS picture", "PASS flicker 3"]);
    const lines = outLines(r);
    // the bottom clip is still a paid clip (its attempt line is kept), and it did not reach the film
    expect(lines).toContain("spend-report clips paid=3 reached=2 not-reached=1 not-reached usd=0.05 clips usd=0.35 other usd=0");
    expect(lines).toContain(`spend-item attempt=${C2} usd=0.05 reached=no`);
  });
});

// ── (8) the docs and the usual checks ─────────────────────────────────────────────────────

describe("[8] the docs and the usual checks", () => {
  const read = (file: string): string => fs.readFileSync(path.join(REPO, file), "utf8").replace(/\r\n/g, "\n");

  test("[8] docs/film-spec.md, docs/film-cut.md and docs/film-check.md name the two-shot kind, the key source_bottom and the code words and record keys each of them owns", () => {
    const OWNERS: [string, string[]][] = [
      ["docs/film-spec.md", ["two-shot", "source_bottom", "two-shot-bad"]],
      ["docs/film-cut.md", ["two-shot", "source_bottom", "two-shot-size", "clip_bottom_sha256"]],
      ["docs/film-check.md", ["two-shot", "source_bottom", "clip_bottom_sha256"]],
    ];
    expect(OWNERS.map(([file, words]) => ({ file, missing: words.filter((word) => !read(file).includes(word)) }))).toEqual(OWNERS.map(([file]) => ({ file, missing: [] })));
  });

  test("[8] the two clip-inset sentences of docs/film-spec.md stay", () => {
    const doc = read("docs/film-spec.md");
    expect(doc).toContain("`film:cut` does not build the `clip-inset` kind yet; the spec may hold it and this check passes it.");
    expect(doc).toContain("building `clip-inset` in `film:cut`;");
  });

  test("[8] the three docs and the three modules hold no every, always or never claim", () => {
    for (const file of ["docs/film-spec.md", "docs/film-cut.md", "docs/film-check.md", "video/filmSpec.ts", "video/filmCut.ts", "video/filmCheck.ts"]) {
      // the word, not a method call (.every); the three words are joined from parts, so this file does not hold what it searches for
      const words = read(file).match(new RegExp(`(?<![.\\w])(${["ev" + "ery", "al" + "ways", "ne" + "ver"].join("|")})\\b`, "gi")) ?? [];
      expect({ file, words }).toEqual({ file, words: [] });
    }
  });

  test("[8] the spec names five beat kinds, and the four-beat spec with a two-shot beat passes the check", () => {
    expect(BEAT_KINDS).toEqual(["card", "clip", "screen", "clip-inset", "two-shot"]);
    expect(checkFilmSpec(W4.specValue)).toEqual([]);
  });

  test("[8] on linux the system ffmpeg is present: the ffmpeg cases of this file ran there, not skipped", () => {
    needFfmpeg(process.platform, contactSheet.hasSystemFfmpeg());
    expect(SKIP).toBe(ffmpegSkipReason(process.platform, FF));
  });

  /** The pattern of the free checks is joined from parts: written whole, this file would hold what it searches for. */
  const FREE_PATTERN = ["fet" + "ch\\(", "real" + "VideoCaller", "run" + "VideoGen", "process" + "\\.env\\.[A-Z0-9_]*(KEY|TOKEN|SECRET)"].join("|");
  const freeCase = (): void => {
    const r = spawnSync("grep", ["-nE", FREE_PATTERN, "video/__tests__/filmTwoShot.test.ts"], { cwd: REPO, encoding: "utf8" });
    expect(r.error).toBeUndefined();
    expect([r.status, r.stdout]).toEqual([1, ""]);
  };
  if (process.platform === "win32") test.skip("[8] this file holds no request call, no video caller and no key read: the grep prints nothing (win32)", freeCase);
  else test("[8] this file holds no request call, no video caller and no key read: the grep prints nothing", freeCase);
});
