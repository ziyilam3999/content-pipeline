/**
 * Row A69 — film:cut tests: build (the picture, the record, the refusals of the inputs and of
 * the out folder, the paid clip gate), verify (the frame compare, the record reader), recut,
 * the pill and the caption, and the doc. Made-up values: the world of video/filmCutFixture.ts,
 * made at run time under the OS temp folder; the film is 320 x 568 at 10 fps, and its four
 * beats make 20 frames. The cases that encode or decode are skipped, with the reason in the
 * name, on win32 and where the system ffmpeg is missing off linux; on linux without it they
 * fail instead (the CI job installs it). No file of a real film is read.
 */

import { spawnSync, type SpawnSyncReturns } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import * as contactSheet from "../contactSheet";
import { STILL_SERVICE, VIDEO_SERVICE, outcomeLine, writeClipLook, writeLines } from "../clipEditFixture";
import { pathInsideRepo, resolveProbeTool } from "../clipIntake";
import { CLIP_CHECKLIST_VERSION } from "../clipLook";
import { checkFilmSpec } from "../filmSpec";
import * as filmCut from "../filmCut";
import { CUT_ENCODE, DEFAULT_TAGS, type CliResult } from "../filmCut";
import {
  BASE_BEATS,
  CAPTION_BOX,
  COLOURS,
  FILM,
  HOME,
  NO_SCREEN_BEATS,
  PILL,
  buildScreens,
  ffmpegSkipReason,
  flatPng,
  makeClip,
  makeClips,
  makeWorld,
  needFfmpeg,
  paperClips,
  pngBytes,
  respec,
  sha,
  shaFile,
  withBeats,
  writeJson,
  type CutWorld,
} from "../filmCutFixture";
import { stepFrames, SCREENS_ENCODE } from "../filmScreens";

jest.setTimeout(600000);

type Any = Record<string, any>;
type Rgb = [number, number, number];

const REPO = path.resolve(__dirname, "..", "..");
const W = FILM.width;
const H = FILM.height;
const FPS = FILM.fps;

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

function posixTest(name: string, fn: () => void): void {
  if (process.platform === "win32") test.skip(`${name} (win32)`, fn);
  else test(name, fn);
}

function tmp(name: string): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), `a69-film-cut-${name}-`));
  made.push(d);
  return d;
}

/** A world of the fixture, removed after the file. */
function world(o: Parameters<typeof makeWorld>[0] = {}): CutWorld {
  const w = makeWorld(o);
  made.push(w.root);
  return w;
}

/** A world with its clips made by ffmpeg and its screen built by film:screens. */
function ready(o: Parameters<typeof makeWorld>[0] = {}): CutWorld {
  const w = world(o);
  makeClips(w);
  buildScreens(w);
  return w;
}

const run = (argv: string[]): CliResult => filmCut.runFilmCut(argv);

/** The input flags the four beats need: the papers of the clips, the captions, the logo, the pill. */
const flags = (w: CutWorld, o: { watermark?: boolean; spend?: boolean; look?: boolean } = {}): string[] => [
  ...(o.spend === false ? [] : ["--spend", w.spendFile]),
  ...(o.look === false ? [] : ["--clip-look", w.look]),
  "--captions",
  w.captions,
  "--card-logo",
  w.logo,
  ...(o.watermark === false ? [] : ["--watermark", w.pill]),
];

const buildTo = (w: CutWorld, out: string, spec = w.spec, extra: string[] = flags(w)): CliResult =>
  run(["build", "--spec", spec, "--clips", w.clips, "--screens", w.screens, "--out", out, ...extra]);
const build = (w: CutWorld, extra: string[] = flags(w), spec = w.spec): CliResult => buildTo(w, w.out, spec, extra);
const verify = (dir: string): CliResult => run(["verify", "--cut", dir]);
const recut = (w: CutWorld, from: string, out: string, beats: number[], spec = w.spec, extra: string[] = flags(w)): CliResult =>
  run(["recut", "--spec", spec, "--from", from, "--beats", beats.join(","), "--out", out, "--clips", w.clips, "--screens", w.screens, ...extra]);

/** A refusal: exit 2, nothing on stdout, the code first on stderr, one line unless more are named. */
function refused(r: CliResult, code: string, detail?: string): void {
  expect([r.code, r.out]).toEqual([2, ""]);
  const lines = r.err.trimEnd().split("\n");
  expect(lines[0].startsWith(`${code} `)).toBe(true);
  if (detail !== undefined) expect(lines[0]).toContain(detail);
  expect(r.err).not.toMatch(/\n\s+at /);
}

/** A failed verify: exit 1, one stdout line that starts with FRAMES-DIFFER, nothing on stderr. */
function differ(r: CliResult, line: RegExp): void {
  expect([r.code, r.err]).toEqual([1, ""]);
  expect(r.out.trimEnd().split("\n")).toHaveLength(1);
  expect(r.out).toMatch(line);
  expect(r.out).not.toContain("FRAMES-IDENTICAL");
}

/** The names under a folder with the sha256 of each file, in name order: a listing and its bytes. */
function snap(dir: string, prefix = ""): string[] {
  const out: string[] = [];
  for (const n of fs.readdirSync(dir).sort()) {
    const p = path.join(dir, n);
    if (fs.statSync(p).isDirectory()) out.push(...snap(p, `${prefix}${n}/`));
    else out.push(`${prefix}${n} ${shaFile(p)}`);
  }
  return out;
}

const RECORD = `${FILM.slug}.cut.json`;
const PICTURE = `${FILM.slug}.picture.mp4`;
/** The out folder of a whole cut, in name order. */
const WHOLE = [RECORD, PICTURE, "seg/beat-1.mp4", "seg/beat-2.mp4", "seg/beat-3.mp4", "seg/beat-4.mp4"];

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

// ── probes of a made mp4 ───────────────────────────────────────────────────────────────

function loaderEnv(dir: string): NodeJS.ProcessEnv {
  if (process.platform === "darwin") return { ...process.env, DYLD_FALLBACK_LIBRARY_PATH: dir };
  if (process.platform === "linux") {
    const prev = process.env.LD_LIBRARY_PATH;
    return { ...process.env, LD_LIBRARY_PATH: prev ? `${dir}:${prev}` : dir };
  }
  return { ...process.env };
}

/** The video stream of an mp4 by the bundled ffprobe, its frames counted. */
function probe(file: string): Any {
  const tool = resolveProbeTool();
  const res = spawnSync(tool.bin, ["-v", "error", "-print_format", "json", "-show_streams", "-show_format", "-count_frames", file], { env: loaderEnv(tool.dir), encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (res.status !== 0) throw new Error(`ffprobe failed: ${res.stderr}`);
  return JSON.parse(res.stdout).streams.find((s: Any) => s.codec_type === "video");
}

function ff(args: string[]): void {
  const r = spawnSync(contactSheet.resolveSystemFfmpeg(), ["-y", "-v", "error", ...args], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`ffmpeg failed: ${r.stderr}`);
}

/** Each frame of an mp4 as raw RGB. */
function framesRgb(file: string): Buffer[] {
  const r: SpawnSyncReturns<Buffer> = spawnSync(contactSheet.resolveSystemFfmpeg(), ["-v", "error", "-nostdin", "-i", file, "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"], { encoding: "buffer", maxBuffer: 256 * 1024 * 1024 });
  const size = W * H * 3;
  return Array.from({ length: Math.floor(r.stdout.length / size) }, (_, i) => r.stdout.subarray(i * size, (i + 1) * size));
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

/** Each channel of a box mean within 12 of a colour; a failed line names the frame and the place. */
function near(mean: Rgb, c: Rgb, what: string): void {
  const off = mean.map((v, k) => Math.abs(v - c[k])).filter((d) => d > 12);
  expect({ what, mean: mean.map((v) => Math.round(v)), want: c, off }).toEqual({ what, mean: mean.map((v) => Math.round(v)), want: c, off: [] });
}

/** A world whose clips are bytes that are not a video, for the cases that stop before a probe. */
function paperWorld(o: Parameters<typeof makeWorld>[0] = {}): CutWorld {
  const w = world(o);
  paperClips(w);
  return w;
}

/** A text file written into the root of the world. */
function writeText(w: CutWorld, name: string, text: string): string {
  const file = path.join(w.root, name);
  fs.writeFileSync(file, text);
  return file;
}

/** A world of two beats, a card and a clip, with no screen: the smallest film that asks for the paid clip gate. */
const gateWorld = (): CutWorld => paperWorld({ beats: NO_SCREEN_BEATS().map((b) => ({ ...b, caption: undefined, watermark: undefined })), screens: [] });

/** The flags of a build of the gate world before --spend and --clip-look. */
const gateFlags = (w: CutWorld): string[] => ["build", "--spec", w.spec, "--clips", w.clips, "--screens", w.screens, "--out", w.out, "--card-logo", w.logo];

// ── (1) build ──────────────────────────────────────────────────────────────────────────

describe("(1) build", () => {
  test("(1) package.json names the tool", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(REPO, "package.json"), "utf8")) as { scripts: Record<string, string> };
    expect(pkg.scripts["film:cut"]).toBe("tsx tools/filmCut.ts");
  });

  test("(1) the encode constant is the film:screens encode plus no scene-cut and no GOP key frame, and no colour option", () => {
    const args = CUT_ENCODE.args.join(" ");
    expect(CUT_ENCODE.codec).toBe(SCREENS_ENCODE.codec);
    expect(CUT_ENCODE.codec).toBe("libx264");
    for (const pair of ["-qp 14", "-preset slow", "-bf 0", "-g 100000", "-sc_threshold 0"]) expect(args).toContain(pair);
    expect(CUT_ENCODE.pixelFormat).toBe("yuv420p");
    for (const bad of ["-crf", "-colorspace", "-color_primaries", "-color_trc", "-color_range", "-force_key_frames"]) expect(CUT_ENCODE.args).not.toContain(bad);
    expect(CUT_ENCODE.args.slice(0, SCREENS_ENCODE.args.length)).toEqual(SCREENS_ENCODE.args);
  });

  describe("(1) a four-beat spec", () => {
    let w: CutWorld;
    let res: CliResult;
    beforeAll(() => {
      if (SKIP === null) {
        w = ready();
        res = build(w);
        expect([res.code, res.err]).toEqual([0, ""]);
      }
    });

    ffTest("(1) builds: one line per beat with the frames of its seconds, the picture line, PASS film-cut last, and nothing else in the out folder", () => {
      const segSha = (n: number): string => shaFile(path.join(w.out, "seg", `beat-${n}.mp4`));
      expect(res.out.trimEnd().split("\n")).toEqual([
        ...BASE_BEATS().map((b) => `film-cut beat=${b.n} kind=${b.kind} frames=${stepFrames(b.seconds, FPS)} sha256=${segSha(b.n)}`),
        `film-cut picture frames=20 sha256=${shaFile(path.join(w.out, PICTURE))}`,
        "PASS film-cut",
      ]);
      expect(snap(w.out)).toEqual(WHOLE.map((n) => `${n} ${shaFile(path.join(w.out, n))}`));
      expect(fs.existsSync(path.join(w.out, ".film-cut.part"))).toBe(false);
      // the picture: the sum of the frames, at the size and the rate of the spec
      const v = probe(path.join(w.out, PICTURE));
      expect([v.width, v.height, v.r_frame_rate, v.nb_read_frames, v.has_b_frames]).toEqual([W, H, `${FPS}/1`, "20", 0]);
      // the record names each segment by sha256; the screen segment is a byte copy of the screen mp4
      const rec = readRecord(w.out);
      expect(Object.keys(rec)).toEqual(["schema", "film", "spec_sha256", "width", "height", "fps", "stream", "beats", "picture"]);
      expect([rec.schema, rec.film, rec.spec_sha256, rec.width, rec.height, rec.fps]).toEqual(["film-cut/1", FILM.slug, shaFile(w.spec), W, H, FPS]);
      expect(rec.beats.map((b: Any) => [b.n, b.frames, b.start_frame, b.segment, b.segment_sha256])).toEqual([
        [1, 5, 0, "beat-1.mp4", segSha(1)],
        [2, 6, 5, "beat-2.mp4", segSha(2)],
        [3, 4, 11, "beat-3.mp4", segSha(3)],
        [4, 5, 15, "beat-4.mp4", segSha(4)],
      ]);
      expect(rec.beats.map((b: Any) => [b.kind, b.seconds, b.source, b.caption, b.watermark])).toEqual([
        ["card", 0.5, null, null, false],
        ["clip", 0.6, "clip-1", "cap-1", false],
        ["screen", 0.4, "home", null, false],
        ["clip", 0.5, "clip-2", null, true],
      ]);
      expect(rec.beats[0].inputs).toEqual({ card_logo_sha256: shaFile(w.logo) });
      expect(rec.beats[1].inputs).toEqual({ clip_sha256: w.clipSha["clip-1.mp4"], caption_sha256: shaFile(w.caption) });
      expect(rec.beats[2].inputs).toEqual({ screen_sha256: shaFile(path.join(w.screens, "home.mp4")) });
      expect(rec.beats[3].inputs).toEqual({ clip_sha256: w.clipSha["clip-2.mp4"], watermark_sha256: shaFile(w.pill) });
      expect(rec.beats[2].segment_sha256).toBe(shaFile(path.join(w.screens, "home.mp4")));
      expect(rec.picture).toEqual({ file: PICTURE, sha256: shaFile(path.join(w.out, PICTURE)), frames: 20 });
      expect(rec.stream.profile).toBeDefined();
      expect(rec.stream.extradata_sha256).toMatch(/^[0-9a-f]{64}$/);
      // the record holds no path of the machine and no time stamp
      const text = fs.readFileSync(path.join(w.out, RECORD), "utf8");
      expect(text).not.toContain(os.tmpdir());
      expect(text).not.toContain(fs.realpathSync(os.tmpdir()));
      expect(text).not.toMatch(/"(time|created|generated|path)":/);
    });

    ffTest("(1) the frames of a clip beat follow the seconds of the beat, not the length of the source", () => {
      // clip-1 is 2 s at 24 fps: at 10 fps that is three times the 0.6 s of its beat
      const source = Number(probe(path.join(w.clips, "clip-1.mp4")).nb_read_frames);
      expect(Math.floor((source * FPS) / 24)).toBeGreaterThanOrEqual(18);
      const lines = res.out.trimEnd().split("\n").filter((l) => l.startsWith("film-cut beat="));
      expect(lines).toHaveLength(4);
      expect(lines.map((l) => Number(l.match(/ frames=(\d+) /)?.[1]))).toEqual(BASE_BEATS().map((b) => stepFrames(b.seconds, FPS)));
      expect(lines[1]).toMatch(/^film-cut beat=2 kind=clip frames=6 sha256=[0-9a-f]{64}$/);
      expect(readRecord(w.out).beats[1].frames).toBe(6);
      expect(probe(path.join(w.out, "seg", "beat-2.mp4")).nb_read_frames).toBe("6");
    });

    ffTest("(1) a second build of the same inputs into a new folder gives a picture and a record of equal sha256", () => {
      const before = snap(w.out);
      const second = buildTo(w, w.out2);
      expect([second.code, second.err, second.out]).toEqual([0, "", res.out]);
      expect(shaFile(path.join(w.out2, PICTURE))).toBe(shaFile(path.join(w.out, PICTURE)));
      expect(shaFile(path.join(w.out2, RECORD))).toBe(shaFile(path.join(w.out, RECORD)));
      expect(snap(w.out2)).toEqual(before);
    });
  });

  let plain: CutWorld;
  beforeAll(() => {
    if (SKIP === null) plain = ready({ beats: NO_SCREEN_BEATS(), screens: [] });
  });

  ffTest("(1) a spec with no screen beat builds, verifies, and its picture carries the default colour tags", () => {
    const out = tmp("noscreen");
    const r = buildTo(plain, out, plain.spec, flags(plain, { watermark: false }));
    expect([r.code, r.err]).toEqual([0, ""]);
    expect(r.out.trimEnd().split("\n").slice(-2)).toEqual([`film-cut picture frames=11 sha256=${shaFile(path.join(out, PICTURE))}`, "PASS film-cut"]);
    expect(snap(out)).toEqual([RECORD, PICTURE, "seg/beat-1.mp4", "seg/beat-2.mp4"].map((n) => `${n} ${shaFile(path.join(out, n))}`));
    expect(verify(out)).toEqual({ code: 0, out: "FRAMES-IDENTICAL frames=11\n", err: "" });
    // the default tags, read by the bundled ffprobe on the picture and on each encoded segment
    for (const file of [path.join(out, PICTURE), path.join(out, "seg", "beat-1.mp4"), path.join(out, "seg", "beat-2.mp4")]) {
      const v = probe(file);
      expect([v.color_range, v.color_primaries, v.color_transfer]).toEqual(["tv", "bt709", "iec61966-2-1"]);
    }
    expect([DEFAULT_TAGS.color_range, DEFAULT_TAGS.color_primaries, DEFAULT_TAGS.color_transfer]).toEqual(["tv", "bt709", "iec61966-2-1"]);
    expect(readRecord(out).stream).toMatchObject({ color_range: "tv", color_primaries: "bt709", color_transfer: "iec61966-2-1" });
  });
});

// ── (2) verify ──────────────────────────────────────────────────────────────────────────

describe("(2) verify", () => {
  let w: CutWorld;
  /** A cut of the same film whose beat 2 is cut from clip-3: its beat-2.mp4 has 6 other frames. */
  let other: string;
  beforeAll(() => {
    if (SKIP !== null) return;
    w = ready();
    expect(build(w).code).toBe(0);
    other = tmp("other");
    const beats = withBeats(w, BASE_BEATS().map((b) => (b.n === 2 ? { ...b, source: "clip-3" } : b)));
    const r = recut(w, w.out, other, [2], respec(w, beats));
    expect([r.code, r.err]).toEqual([0, ""]);
  });

  const arm = (name: string, edit: (copy: string) => void, line: RegExp): void =>
    ffTest(`(2) ${name}`, () => {
      const copy = cloneCut(w.out);
      edit(copy);
      differ(verify(copy), line);
    });

  ffTest("(2) verify passes the built folder: FRAMES-IDENTICAL with the frame count", () => {
    const before = snap(w.out);
    expect(verify(w.out)).toEqual({ code: 0, out: "FRAMES-IDENTICAL frames=20\n", err: "" });
    expect(snap(w.out)).toEqual(before);
  });

  arm("a segment replaced by another segment of the same frame count", (c) => {
    fs.copyFileSync(path.join(other, "seg", "beat-2.mp4"), path.join(c, "seg", "beat-2.mp4"));
  }, /^FRAMES-DIFFER file=beat-2\.mp4 why=sha256\n$/);

  arm("the picture replaced by a re-encode of itself at another QP", (c) => {
    const re = path.join(c, "re.mp4");
    ff(["-i", path.join(c, PICTURE), "-c:v", "libx264", "-qp", "24", "-preset", "slow", "-bf", "0", "-pix_fmt", "yuv420p", re]);
    expect(probe(re).nb_read_frames).toBe("20");
    fs.copyFileSync(re, path.join(c, PICTURE));
    fs.rmSync(re);
  }, /^FRAMES-DIFFER file=made-up-film\.picture\.mp4 why=sha256\n$/);

  arm("the picture cut short by one beat", (c) => {
    const list = path.join(c, "list.txt");
    fs.writeFileSync(list, `ffconcat version 1.0\n${[1, 2, 3].map((n) => `file 'seg/beat-${n}.mp4'`).join("\n")}\n`);
    const short = path.join(c, "short.mp4");
    ff(["-f", "concat", "-safe", "0", "-i", list, "-map", "0:v:0", "-c", "copy", short]);
    fs.rmSync(list);
    expect(probe(short).nb_read_frames).toBe("15");
    fs.copyFileSync(short, path.join(c, PICTURE));
    fs.rmSync(short);
  }, /^FRAMES-DIFFER file=made-up-film\.picture\.mp4 why=sha256\n$/);

  arm("the picture cut short by one beat, with the record's picture sha256 edited to match it", (c) => {
    const list = path.join(c, "list.txt");
    fs.writeFileSync(list, `ffconcat version 1.0\n${[1, 2, 3].map((n) => `file 'seg/beat-${n}.mp4'`).join("\n")}\n`);
    const short = path.join(c, "short.mp4");
    ff(["-f", "concat", "-safe", "0", "-i", list, "-map", "0:v:0", "-c", "copy", short]);
    fs.rmSync(list);
    expect(probe(short).nb_read_frames).toBe("15");
    fs.copyFileSync(short, path.join(c, PICTURE));
    fs.rmSync(short);
    editRecord(c, (rec) => {
      rec.picture.sha256 = shaFile(path.join(c, PICTURE));
    });
  }, /^FRAMES-DIFFER frames picture=15 segments=20 record=20\n$/);

  arm("the re-encoded picture with the record's picture sha256 edited to match it", (c) => {
    const re = path.join(c, "re.mp4");
    ff(["-i", path.join(c, PICTURE), "-c:v", "libx264", "-qp", "24", "-preset", "slow", "-bf", "0", "-pix_fmt", "yuv420p", re]);
    fs.copyFileSync(re, path.join(c, PICTURE));
    fs.rmSync(re);
    editRecord(c, (rec) => {
      rec.picture.sha256 = shaFile(path.join(c, PICTURE));
    });
  }, /^FRAMES-DIFFER frame=\d+ beat=[1-4] picture=[0-9a-f]{32} segment=[0-9a-f]{32}\n$/);

  arm("a swapped segment with the record's segment sha256 edited to match it", (c) => {
    fs.copyFileSync(path.join(other, "seg", "beat-2.mp4"), path.join(c, "seg", "beat-2.mp4"));
    editRecord(c, (rec) => {
      rec.beats[1].segment_sha256 = shaFile(path.join(c, "seg", "beat-2.mp4"));
    });
  }, /^FRAMES-DIFFER frame=(5|6|7|8|9|10) beat=2 picture=[0-9a-f]{32} segment=[0-9a-f]{32}\n$/);

  ffTest("(2) a segment replaced by a symlink to its own old bytes reads as missing", () => {
    const copy = cloneCut(w.out);
    const seg = path.join(copy, "seg", "beat-2.mp4");
    const away = path.join(copy, "away.mp4");
    fs.renameSync(seg, away);
    fs.symlinkSync(away, seg);
    differ(verify(copy), /^FRAMES-DIFFER file=beat-2\.mp4 why=missing\n$/);
  });

  ffTest("(2) seg/ replaced by a symlink to a real folder with the right files reads as missing", () => {
    const copy = cloneCut(w.out);
    const seg = path.join(copy, "seg");
    const real = path.join(copy, "real-seg");
    fs.renameSync(seg, real);
    fs.symlinkSync(real, seg);
    differ(verify(copy), /^FRAMES-DIFFER file=beat-1\.mp4 why=missing\n$/);
  });
});

// ── (3) the record reader ──────────────────────────────────────────────────────────────

describe("(3) the record reader", () => {
  const A = "a".repeat(64);

  /** A cut folder whose record has the right shape; its files are made-up bytes. */
  function fakeCut(): string {
    const dir = tmp("record");
    fs.mkdirSync(path.join(dir, "seg"));
    fs.writeFileSync(path.join(dir, "seg", "beat-1.mp4"), "made-up segment 1");
    fs.writeFileSync(path.join(dir, "seg", "beat-2.mp4"), "made-up segment 2");
    fs.writeFileSync(path.join(dir, PICTURE), "made-up picture");
    writeJson(path.join(dir, RECORD), {
      schema: "film-cut/1",
      film: FILM.slug,
      spec_sha256: A,
      width: W,
      height: H,
      fps: FPS,
      stream: { profile: "100", level: "21", pix_fmt: "yuv420p", color_range: null, color_space: null, color_transfer: null, color_primaries: null, extradata_sha256: "b".repeat(64) },
      beats: [
        { n: 1, kind: "card", seconds: 0.5, frames: 5, start_frame: 0, source: null, caption: null, watermark: false, inputs: { card_logo_sha256: "c".repeat(64) }, segment: "beat-1.mp4", segment_sha256: sha("made-up segment 1") },
        { n: 2, kind: "clip", seconds: 0.6, frames: 6, start_frame: 5, source: "clip-1", caption: null, watermark: false, inputs: { clip_sha256: "d".repeat(64) }, segment: "beat-2.mp4", segment_sha256: sha("made-up segment 2") },
      ],
      picture: { file: PICTURE, sha256: sha("made-up picture"), frames: 11 },
    });
    return dir;
  }

  test("(3) a cut folder that is missing refuses record-bad", () => {
    refused(verify(path.join(tmp("nodir"), "no-such-folder")), "record-bad");
  });

  test("(3) a cut folder with no record file refuses record-bad", () => {
    refused(verify(tmp("empty")), "record-bad");
  });

  const arms: [string, (dir: string) => void, string?][] = [
    ["a record file that is not JSON", (d) => fs.writeFileSync(path.join(d, RECORD), "{ not json"), "not a readable JSON file"],
    ["two record files in the folder", (d) => fs.copyFileSync(path.join(d, RECORD), path.join(d, "other.cut.json")), "2 record files"],
    ["a schema other than film-cut/1", (d) => editRecord(d, (r) => { r.schema = "film-cut/2"; }), "film-cut/2"],
    ["a picture sha256 of 63 hex", (d) => editRecord(d, (r) => { r.picture.sha256 = "a".repeat(63); }), "picture.sha256"],
    ["a segment sha256 of 63 hex", (d) => editRecord(d, (r) => { r.beats[1].segment_sha256 = "a".repeat(63); }), "segment_sha256"],
    ["a spec sha256 of 63 hex", (d) => editRecord(d, (r) => { r.spec_sha256 = "a".repeat(63); }), "spec_sha256"],
    ["a segment name with a dot-dot part", (d) => editRecord(d, (r) => { r.beats[1].segment = "../x.mp4"; }), "segment"],
    ["a segment name with a slash", (d) => editRecord(d, (r) => { r.beats[1].segment = "a/b.mp4"; }), "segment"],
    ["a segment name with a backslash", (d) => editRecord(d, (r) => { r.beats[1].segment = "a\\b.mp4"; }), "segment"],
    ["a picture file with a dot-dot part", (d) => editRecord(d, (r) => { r.picture.file = "../x.picture.mp4"; }), "picture.file"],
    [
      "a picture file of another slug than the film, with a file of that name and those bytes beside the record",
      (d) => {
        fs.copyFileSync(path.join(d, PICTURE), path.join(d, "other-film.picture.mp4"));
        editRecord(d, (r) => {
          r.picture.file = "other-film.picture.mp4";
        });
      },
      "picture.file",
    ],
    ["a beat of 0 frames", (d) => editRecord(d, (r) => { r.beats[1].frames = 0; }), "frames"],
    ["a beat n used twice", (d) => editRecord(d, (r) => { r.beats[1].n = 1; }), "used twice"],
    ["a start_frame that does not follow the beat before", (d) => editRecord(d, (r) => { r.beats[1].start_frame = 4; }), "start_frame"],
    ["an inputs list with the sha256 of a pill on a beat that has no pill", (d) => editRecord(d, (r) => { r.beats[1].inputs.watermark_sha256 = "e".repeat(64); }), "inputs"],
    [
      "a screen beat with watermark true",
      (d) =>
        editRecord(d, (r) => {
          r.beats[1].kind = "screen";
          r.beats[1].source = "home";
          r.beats[1].watermark = true;
          r.beats[1].inputs = { screen_sha256: "d".repeat(64), watermark_sha256: "e".repeat(64) };
        }),
      "watermark true",
    ],
  ];
  test.each(arms)("(3) verify refuses record-bad for %s", (_name, edit, detail) => {
    const dir = fakeCut();
    edit(dir);
    refused(verify(dir), "record-bad", detail);
  });

  ffTest("(3) a record of the right shape is read: verify goes past the reader to the frames of the made-up bytes", () => {
    // the reader took the record; the stop is the decode of files that are not video
    refused(verify(fakeCut()), "mp4-bad");
  });

  ffTest("(3) readCutRecord reads the record of a built cut", () => {
    const w = ready();
    expect(build(w).code).toBe(0);
    const rec = filmCut.readCutRecord(w.out);
    expect([rec.file, rec.film, rec.beats.map((b) => [b.n, b.kind, b.frames, b.start_frame]), rec.picture.file, rec.picture.frames, rec.recut_of, rec.recut_beats]).toEqual([
      path.join(w.out, RECORD),
      FILM.slug,
      [
        [1, "card", 5, 0],
        [2, "clip", 6, 5],
        [3, "screen", 4, 11],
        [4, "clip", 5, 15],
      ],
      PICTURE,
      20,
      undefined,
      undefined,
    ]);
  });
});

// ── (4) the paid clip gate ──────────────────────────────────────────────────────────────

describe("(4) the paid clip gate", () => {
  const sha1 = (w: CutWorld): string => w.clipSha["clip-1.mp4"];
  /** The look records of the world removed. */
  const noLooks = (w: CutWorld): void => {
    for (const s of Object.values(w.clipSha)) fs.rmSync(path.join(w.look, `${s}.cliplook.json`), { force: true });
  };
  const look = (w: CutWorld): string[] => ["--clip-look", w.look];
  const spend = (w: CutWorld, file: string = w.spendFile): string[] => ["--spend", file];
  /** A spend file of the world's folder with these lines. */
  const spendFile = (w: CutWorld, name: string, lines: unknown[]): string => writeLines(w.spend, name, lines);

  /** A hostile input of the gate: the flags added after those of a build, the code word it refuses and a word of its line. */
  interface Arm {
    name: string;
    make: (w: CutWorld) => string[];
    code: string;
    detail?: string;
    /** The one stderr line of the arm, whole; the current checklist version is not in it. */
    whole?: (w: CutWorld) => string;
  }
  const arms: Arm[] = [
    { name: "no --spend with a clip beat", make: () => [], code: "spend-missing" },
    {
      name: "a spend file with no final newline",
      make: (w) => {
        const file = path.join(w.root, "no-newline.jsonl");
        fs.writeFileSync(file, JSON.stringify(outcomeLine(sha1(w))));
        return [...look(w), ...spend(w, file)];
      },
      code: "spend-unreadable",
      detail: "no final newline",
    },
    { name: "a named spend file that is absent", make: (w) => [...look(w), ...spend(w, path.join(w.root, "nope.jsonl"))], code: "spend-unreadable", detail: "cannot be read" },
    { name: "the clip hash only on an outcome line of status failed", make: (w) => [...look(w), ...spend(w, spendFile(w, "failed.jsonl", [outcomeLine(sha1(w), { status: "failed" })]))], code: "not-in-spend" },
    { name: "the clip hash only on a line of kind attempt", make: (w) => [...look(w), ...spend(w, spendFile(w, "attempt.jsonl", [outcomeLine(sha1(w), { kind: "attempt" })]))], code: "not-in-spend" },
    { name: "the clip hash only on an ok outcome line of the still service", make: (w) => [...look(w), ...spend(w, spendFile(w, "still.jsonl", [outcomeLine(sha1(w), { service: STILL_SERVICE })]))], code: "spend-not-video" },
    { name: "no look record", make: (w) => (noLooks(w), [...look(w), ...spend(w)]), code: "clip-not-looked" },
    { name: "no --clip-look option at all", make: (w) => spend(w), code: "clip-not-looked" },
    { name: "a look record of another checklist version", make: (w) => (writeClipLook(w.look, sha1(w), { checklist_version: "000000000000" }), [...look(w), ...spend(w)]), code: "clip-look-stale" },
    {
      // the record keeps the current checklist version: the line names the old schema, and no version
      name: "a clip-look/1 record",
      make: (w) => (writeClipLook(w.look, sha1(w), { schema: "clip-look/1" }), [...look(w), ...spend(w)]),
      code: "clip-look-stale",
      whole: (w) => `clip-look-stale source clip-1 sha256=${sha1(w)}: its clip look record is of the old schema clip-look/1, this code reads clip-look/2; look at the clip again and ack it under the current lines`,
    },
  ];

  test.each(arms)("(4) $name refuses $code before the first encode, and the out folder is as it was", (a) => {
    const w = gateWorld();
    const before = snap(w.out);
    const r = run([...gateFlags(w), ...a.make(w)]);
    refused(r, a.code, a.detail);
    // an arm with its whole line gets that line alone, with no version beside it
    if (a.whole !== undefined) expect([r.err, r.err.includes(CLIP_CHECKLIST_VERSION)]).toEqual([`${a.whole(w)}\n`, false]);
    expect(snap(w.out)).toEqual(before);
  });

  test("(4) the gate runs before the ffmpeg lookup: with no system ffmpeg the missing look record still refuses clip-not-looked", () => {
    const w = gateWorld();
    noLooks(w);
    const spy = jest.spyOn(contactSheet, "hasSystemFfmpeg").mockReturnValue(false);
    try {
      refused(run([...gateFlags(w), ...look(w), ...spend(w)]), "clip-not-looked");
    } finally {
      spy.mockRestore();
    }
  });

  test("(4) with no system ffmpeg a build whose clip shows its papers refuses ffmpeg-missing, and the out folder is as it was", () => {
    const w = gateWorld();
    const before = snap(w.out);
    const spy = jest.spyOn(contactSheet, "hasSystemFfmpeg").mockReturnValue(false);
    try {
      refused(run([...gateFlags(w), ...look(w), ...spend(w)]), "ffmpeg-missing", "ffmpeg-missing");
    } finally {
      spy.mockRestore();
    }
    expect(snap(w.out)).toEqual(before);
  });

  test("(4) the spend lines are read by the same reader as clip:edit, and a video service is one of the AI video group", () => {
    expect(VIDEO_SERVICE).not.toBe(STILL_SERVICE);
    const w = gateWorld();
    // without the spend file the gate stops there, even with the look records in place
    refused(run([...gateFlags(w), ...look(w)]), "spend-missing");
    // the two clips of the world have their outcome line in the one spend file
    const lines = fs.readFileSync(w.spendFile, "utf8").trimEnd().split("\n").map((l) => JSON.parse(l));
    expect(lines.map((l) => l.file_sha256)).toEqual(Object.values(w.clipSha));
    expect(new Set(lines.map((l: Any) => l.service))).toEqual(new Set([VIDEO_SERVICE]));
  });

  ffTest("(4) the clip hash in the second of two --spend files passes the gate: the build goes on to the probe", () => {
    const w = gateWorld();
    const other = spendFile(w, "first.jsonl", [outcomeLine("f".repeat(64))]);
    // the clip is made-up bytes, so the stop is the probe of the clip, after the gate
    refused(run([...gateFlags(w), ...look(w), ...spend(w, other), ...spend(w)]), "clip-bad");
    expect(snap(w.out)).toEqual([]);
  });
});

// ── (5) the shape of the inputs ────────────────────────────────────────────────────────

describe("(5) the shape of the inputs", () => {
  type Made = [string, string[]];
  type Arm = [string, (w: CutWorld) => Made, string, string?];

  /** An arm that stops before ffmpeg: made-up bytes for the clips, the out folder as it was. */
  const arm = ([name, make, code, detail]: Arm): void => {
    test(`(5) ${name} refuses ${code}, and nothing is written`, () => {
      const w = paperWorld();
      const before = snap(w.out);
      const [spec, extra] = make(w);
      refused(build(w, extra, spec), code, detail);
      expect(snap(w.out)).toEqual(before);
      expect(fs.existsSync(path.join(w.out, ".film-cut.part"))).toBe(false);
    });
  };

  /** The arm needs a symlink: it is skipped on win32. */
  const posixArm = ([name, make, code, detail]: Arm): void => {
    posixTest(`(5) ${name} refuses ${code}, and nothing is written`, () => {
      const w = paperWorld();
      const before = snap(w.out);
      const [spec, extra] = make(w);
      refused(build(w, extra, spec), code, detail);
      expect(snap(w.out)).toEqual(before);
    });
  };

  /** A copy of the spec value of the world, changed by edit, written as another spec file. */
  const spec = (w: CutWorld, edit: (v: Any) => void): string => {
    const v = JSON.parse(JSON.stringify(w.specValue)) as Any;
    edit(v);
    return respec(w, v);
  };
  const without = (extra: string[], flag: string): string[] => extra.filter((a, i) => extra[i - 1] !== flag && a !== flag);
  const clip1 = (w: CutWorld): string => path.join(w.clips, "clip-1.mp4");

  const arms: Arm[] = [
    [
      "a clip-inset beat",
      (w) => [
        spec(w, (v) => {
          v.beats[1] = { n: 2, kind: "clip-inset", source: "clip-1", inset_screen: "home", seconds: 0.6 };
        }),
        flags(w),
      ],
      "kind-not-built",
      "kind-not-built 2",
    ],
    [
      "a clips[] id with a dot-dot part",
      (w) => {
        // a clip sits where an unchecked join would read it
        fs.copyFileSync(clip1(w), path.join(w.root, "x.mp4"));
        return [
          spec(w, (v) => {
            v.clips[0].id = "../x";
            v.beats[1].source = "../x";
          }),
          flags(w),
        ];
      },
      "id-bad",
    ],
    [
      "a captions[] id with a dot-dot part",
      (w) => {
        fs.copyFileSync(w.caption, path.join(w.root, "x.png"));
        return [
          spec(w, (v) => {
            v.captions[0].id = "../x";
            v.beats[1].caption = "../x";
          }),
          flags(w),
        ];
      },
      "id-bad",
    ],
    ["a clip that is missing", (w) => (fs.rmSync(clip1(w)), [w.spec, flags(w)]), "clip-missing", "clip-missing clip-1"],
    ["a screen mp4 that is missing", (w) => [w.spec, flags(w)], "screen-missing", "screen-missing home"],
    ["a caption on a screen beat", (w) => [spec(w, (v) => { v.beats[2].caption = "cap-1"; }), flags(w)], "caption-on-screen", "caption-on-screen 3"],
    ["a caption PNG that is missing", (w) => (fs.rmSync(w.caption), [w.spec, flags(w)]), "caption-bad", "caption-bad cap-1"],
    ["a caption PNG of another size", (w) => (fs.writeFileSync(w.caption, flatPng(16, 16, COLOURS.dark)), [w.spec, flags(w)]), "caption-bad", "caption-bad cap-1"],
    ["a caption PNG that is interlaced", (w) => (fs.writeFileSync(w.caption, pngBytes(1, 1, 8, 2, 1, Buffer.from([0, 255, 0, 0]))), [w.spec, flags(w)]), "caption-bad", "caption-bad cap-1"],
    ["a caption PNG that is not a PNG", (w) => (fs.writeFileSync(w.caption, "a text file named png"), [w.spec, flags(w)]), "caption-bad", "caption-bad cap-1"],
    ["a beat n of 1.5", (w) => [spec(w, (v) => { v.beats[0].n = 1.5; }), flags(w)], "beat-bad", "beat-bad 1.5"],
    ["an odd film width", (w) => [spec(w, (v) => { v.film.width = W + 1; }), flags(w)], "size-bad"],
    ["an fps of 0.5", (w) => [spec(w, (v) => { v.film.fps = 0.5; }), flags(w)], "fps-bad"],
    ["a card beat with no --card-logo", (w) => [w.spec, without(flags(w), "--card-logo")], "card-logo-missing"],
    ["watermark true on a clip beat with no --watermark", (w) => [w.spec, without(flags(w), "--watermark")], "watermark-missing", "watermark-missing 4"],
    ["watermark of another type on a clip beat", (w) => [spec(w, (v) => { v.beats[3].watermark = "yes"; }), flags(w)], "spec-invalid", "watermark"],
    [
      "a spec that fails film:spec check",
      (w) => [spec(w, (v) => { v.beats[1].source = "no-such-clip"; }), flags(w)],
      "spec-not-passed",
      "spec-not-passed ref-missing no-such-clip",
    ],
    ["a card logo that is not a PNG", (w) => (fs.writeFileSync(w.logo, "a text file named png"), [w.spec, flags(w)]), "card-logo-bad"],
    ["a card logo above the film size", (w) => (fs.writeFileSync(w.logo, flatPng(W + 2, H, COLOURS.dark)), [w.spec, flags(w)]), "card-logo-bad"],
    ["a watermark wider than width - 28", (w) => (fs.writeFileSync(w.pill, flatPng(W - 28 + 2, 20, COLOURS.pill)), [w.spec, flags(w)]), "watermark-bad"],
    ["a watermark taller than height - 16", (w) => (fs.writeFileSync(w.pill, flatPng(20, H - 16 + 2, COLOURS.pill)), [w.spec, flags(w)]), "watermark-bad"],
    ["a spec file that is missing", (w) => [path.join(w.root, "nope.json"), flags(w)], "spec-invalid"],
    ["a spec file that is not JSON", (w) => [writeText(w, "not-json.json", "{ not json"), flags(w)], "spec-invalid"],
  ];
  arms.forEach(arm);

  posixArm([
    "a clip mp4 that is a symlink pointing out of --clips",
    (w) => {
      const outside = path.join(w.root, "outside.mp4");
      fs.copyFileSync(clip1(w), outside);
      fs.rmSync(clip1(w));
      fs.symlinkSync(outside, clip1(w));
      return [w.spec, flags(w)];
    },
    "clip-path",
    "clip-path",
  ]);
  posixArm([
    "a screen mp4 that is a symlink pointing out of --screens",
    (w) => {
      const outside = path.join(w.root, "home-outside.mp4");
      fs.writeFileSync(outside, "made-up screen bytes");
      fs.symlinkSync(outside, path.join(w.screens, "home.mp4"));
      return [w.spec, flags(w)];
    },
    "screen-path",
    "screen-path home",
  ]);

  test("(5) a spec film:spec check refuses prints each fault line after the first", () => {
    const w = paperWorld();
    const r = build(w, flags(w), spec(w, (v) => {
      v.beats[1].source = "no-such-clip";
      v.beats[2].source = "no-such-screen";
    }));
    expect([r.code, r.out]).toEqual([2, ""]);
    expect(r.err.trimEnd().split("\n")).toEqual(["spec-not-passed ref-missing no-such-clip", "ref-missing no-such-screen"]);
  });

  // the arms that stop at the probe of a video: they need the system ffmpeg
  describe("(5) at the probe", () => {
    /** The made-up papers of a clip of a new sha256, added to the spend file: an outcome line and a passing look record. */
    const papersFor = (w: CutWorld, s: string): void => {
      const lines = fs.readFileSync(w.spendFile, "utf8").trimEnd().split("\n").map((l) => JSON.parse(l));
      writeLines(w.spend, "outcomes.jsonl", [...lines, outcomeLine(s)]);
      writeClipLook(w.look, s);
    };
    /** A build that stopped at a probe: the refusal is the one wanted, and the out folder holds nothing, not a staging folder. */
    const stopped = (w: CutWorld, r: CliResult, code: string, detail: string): void => {
      refused(r, code, detail);
      expect(fs.readdirSync(w.out)).toEqual([]);
    };

    ffTest("(5) a clip of text bytes with its papers refuses clip-bad at the probe, before the staging folder exists", () => {
      const w = ready();
      const text = "made-up bytes of a clip, not a video";
      fs.writeFileSync(clip1(w), text);
      papersFor(w, sha(text));
      stopped(w, build(w), "clip-bad", "clip-bad clip-1");
    });

    ffTest("(5) a clip turned by a display matrix refuses clip-bad: film:cut reads no display matrix", () => {
      const w = ready();
      const turned = path.join(w.root, "turned.mp4");
      ff(["-display_rotation", "90", "-i", clip1(w), "-c", "copy", turned]);
      const bytes = fs.readFileSync(turned);
      fs.writeFileSync(clip1(w), bytes);
      papersFor(w, sha(bytes));
      stopped(w, build(w), "clip-bad", "is turned by");
    });

    ffTest("(5) a clip with fewer frames than its beat refuses clip-short", () => {
      const w = ready();
      stopped(w, build(w, flags(w), spec(w, (v) => { v.beats[1].source = "short"; })), "clip-short", "clip-short short");
    });

    /** The built screen of the world encoded again under another size or rate, in a new --screens folder. */
    const rescreen = (w: CutWorld, vf: string, name: string): string => {
      const built = path.join(w.screens, "home.mp4");
      w.screens = tmp(name);
      ff(["-i", built, "-vf", vf, "-c:v", "libx264", "-qp", "14", "-preset", "slow", "-bf", "0", "-pix_fmt", "yuv420p", path.join(w.screens, "home.mp4")]);
      return path.join(w.screens, "home.mp4");
    };

    ffTest("(5) a screen mp4 of another size refuses screen-shape", () => {
      const w = ready();
      expect(probe(rescreen(w, `scale=${W + 4}:${H}`, "wide")).width).toBe(W + 4);
      stopped(w, build(w), "screen-shape", "screen-shape screen home of beat 3 is");
    });

    ffTest("(5) a screen mp4 of another rate refuses screen-shape", () => {
      const w = ready();
      expect(probe(rescreen(w, "fps=12", "rate")).r_frame_rate).toBe("12/1");
      stopped(w, build(w), "screen-shape", "screen-shape screen home of beat 3 runs at 12/1");
    });

    ffTest("(5) two screen mp4s with different colour tags refuse screen-shape", () => {
      const otherScreen = { ...HOME(), id: "other-screen" };
      const w = ready({
        beats: [...BASE_BEATS(), { n: 5, kind: "screen", source: "other-screen", seconds: 0.4 }],
        screens: [HOME(), otherScreen],
      });
      const built = path.join(w.screens, "other-screen.mp4");
      const tagged = path.join(w.root, "other-screen-tagged.mp4");
      ff([
        "-i", built,
        "-vf", "setparams=range=tv:colorspace=unknown:color_primaries=bt709:color_trc=iec61966-2-1",
        "-c:v", "libx264", "-qp", "14", "-preset", "slow", "-bf", "0", "-pix_fmt", "yuv420p",
        tagged,
      ]);
      fs.copyFileSync(tagged, built);
      expect(probe(path.join(w.screens, "home.mp4")).color_primaries).toBeUndefined();
      const v = probe(built);
      expect([v.width, v.height, v.r_frame_rate, v.nb_read_frames, v.color_primaries]).toEqual([W, H, `${FPS}/1`, "4", "bt709"]);
      stopped(w, build(w), "screen-shape", "screen-shape screen other-screen of beat 5 holds other colour tags");
    });

    ffTest("(5) a screen mp4 one frame longer than its beat refuses screen-long", () => {
      const w = ready({ screens: [{ ...HOME(), steps: [{ png: "dark.png", seconds: 0.2 }, { png: "warm.png", seconds: 0.3 }] }] });
      expect(probe(path.join(w.screens, "home.mp4")).nb_read_frames).toBe("5");
      stopped(w, build(w), "screen-long", "screen-long 3");
    });

    ffTest("(5) a screen mp4 one frame shorter than its beat refuses screen-short", () => {
      const w = ready({ screens: [{ ...HOME(), steps: [{ png: "dark.png", seconds: 0.2 }, { png: "warm.png", seconds: 0.1 }] }] });
      expect(probe(path.join(w.screens, "home.mp4")).nb_read_frames).toBe("3");
      stopped(w, build(w), "screen-short", "screen-short 3");
    });

    ffTest("(5) two screen beats on one screen with different seconds: the beat whose frames are not the mp4's refuses", () => {
      const w = ready();
      // home holds 4 frames: beat 3 (0.4 s) fits, beat 5 of 0.5 s asks for more than the mp4 holds, and beat 5 of 0.3 s for fewer
      const five = (v: Any, seconds: number): void => {
        v.beats.push({ n: 5, kind: "screen", source: "home", seconds });
      };
      stopped(w, build(w, flags(w), spec(w, (v) => five(v, 0.3))), "screen-long", "screen-long 5");
      stopped(w, build(w, flags(w), spec(w, (v) => five(v, 0.5))), "screen-short", "screen-short 5");
    });

    ffTest("(5) a screen mp4 of made-up bytes refuses screen-shape at the probe", () => {
      const w = ready();
      fs.writeFileSync(path.join(w.screens, "home.mp4"), "made-up bytes, not a video");
      stopped(w, build(w), "screen-shape", "screen-shape screen home of beat 3 cannot be read");
    });
  });
});

// ── (6) the out folder ─────────────────────────────────────────────────────────────────

describe("(6) the out folder", () => {
  test("(6) an out folder inside a repo checkout refuses out-inside-repo", () => {
    const w = paperWorld();
    // the real checkout is read as a repo by the rule the out folder goes through; it is not written to
    expect(pathInsideRepo(path.join(REPO, "docs"))).toBe(true);
    // the two marks of a repo that rule reads, each made in a temp folder
    const marks: [string, string, string][] = [
      ["repo-git", ".git", "gitdir: made-up\n"],
      ["repo-pkg", "package.json", JSON.stringify({ name: "content-pipeline" })],
    ];
    for (const [name, mark, text] of marks) {
      const repo = path.join(w.root, name);
      fs.mkdirSync(repo);
      fs.writeFileSync(path.join(repo, mark), text);
      refused(buildTo(w, repo), "out-inside-repo", "out-inside-repo");
      expect(fs.readdirSync(repo)).toEqual([mark]);
    }
  });

  test.each([
    ["missing", (w: CutWorld) => path.join(w.root, "no-such-folder")],
    ["a file", (w: CutWorld) => writeText(w, "not-a-folder", "not a folder")],
  ])("(6) an out folder that is %s refuses out-bad", (_name, outOf) => {
    const w = paperWorld();
    const out = outOf(w);
    const before = fs.existsSync(out) ? fs.readFileSync(out) : null;
    refused(buildTo(w, out), "out-bad", "out-bad");
    if (before !== null) expect(fs.readFileSync(out)).toEqual(before);
  });

  posixTest("(6) an out folder that is a symlink refuses out-bad", () => {
    const w = paperWorld();
    const link = path.join(w.root, "out-link");
    fs.symlinkSync(w.out, link);
    refused(buildTo(w, link), "out-bad", "out-bad");
    expect(fs.readdirSync(w.out)).toEqual([]);
  });

  test.each([RECORD, "other-film.cut.json", PICTURE, "other-film.picture.mp4"])("(6) an out folder that already holds %s refuses out-exists and keeps its bytes", (name) => {
    const w = paperWorld();
    const out = tmp("held");
    const held = path.join(out, name);
    fs.writeFileSync(held, "an older file");
    refused(buildTo(w, out), "out-exists", "out-exists");
    expect(fs.readFileSync(held).toString()).toBe("an older file");
    expect(fs.readdirSync(out)).toEqual([name]);
  });

  test("(6) an out folder that already holds a seg folder or a staging folder refuses out-exists", () => {
    const w = paperWorld();
    for (const name of ["seg", ".film-cut.part"]) {
      const out = tmp("held");
      fs.mkdirSync(path.join(out, name));
      refused(buildTo(w, out), "out-exists", name);
      expect(fs.readdirSync(out)).toEqual([name]);
    }
  });

  describe("(6) a fault found after the staging folder exists", () => {
    ffTest("(6) a screen mp4 made the film:screens way at QP 15 refuses seg-params on extradata_hash, and the out folder holds nothing", () => {
      const w = world();
      makeClips(w);
      buildScreens(w, w.specValue, w.screens, { qp: 15 });
      const before = snap(w.out);
      refused(build(w), "seg-params", "seg-params 3 extradata_hash");
      expect(snap(w.out)).toEqual(before);
      expect(fs.readdirSync(w.out)).toEqual([]);
    });

    ffTest("(6) a segment probe that prints no extradata_hash for any segment refuses seg-params, and the out folder holds nothing", () => {
      const w = ready();
      const before = snap(w.out);
      const real = filmCut.filmCutProbe.segment;
      const spy = jest.spyOn(filmCut.filmCutProbe, "segment").mockImplementation((file: string) => {
        const r = real(file);
        if (r === null) return null;
        const fields = { ...r.fields };
        delete fields.extradata_hash;
        return { ...r, fields };
      });
      try {
        refused(build(w), "seg-params", "seg-params 1 extradata_hash");
        expect(spy).toHaveBeenCalled();
      } finally {
        spy.mockRestore();
      }
      expect(snap(w.out)).toEqual(before);
      expect(fs.readdirSync(w.out)).toEqual([]);
    });

    ffTest("(6) an encode that fails refuses encode-failed and leaves no mp4, no record, no seg and no staging folder", () => {
      const w = ready();
      const fake = path.join(w.root, "fake-ffmpeg");
      fs.writeFileSync(fake, "#!/bin/sh\nexit 1\n");
      fs.chmodSync(fake, 0o755);
      const spy = jest.spyOn(contactSheet, "resolveSystemFfmpeg").mockReturnValue(fake);
      try {
        refused(build(w), "encode-failed", "encode-failed beat-1.mp4");
      } finally {
        spy.mockRestore();
      }
      expect(fs.readdirSync(w.out)).toEqual([]);
    });
  });
});

// ── (7) recut ──────────────────────────────────────────────────────────────────────────

describe("(7) recut", () => {
  let w: CutWorld;
  let old: Any;
  let fromSnap: string[];
  /** A copy of the spec value of the world, changed by edit, written as another spec file. */
  let specOf: (edit: (v: Any) => void) => string;
  beforeAll(() => {
    if (SKIP !== null) return;
    w = ready();
    expect(build(w).code).toBe(0);
    old = readRecord(w.out);
    fromSnap = snap(w.out);
    specOf = (edit) => {
      const v = JSON.parse(JSON.stringify(w.specValue)) as Any;
      edit(v);
      return respec(w, v);
    };
  });

  /** A refusal of recut: nothing is written into --out, and --from is as it was. */
  const refusal = (name: string, make: () => [number[], string, string[]], code: string, detail?: string): void =>
    ffTest(`(7) ${name} refuses ${code}, and nothing is written`, () => {
      const out = tmp("recut");
      const [beats, spec, extra] = make();
      refused(recut(w, w.out, out, beats, spec, extra), code, detail);
      expect(fs.readdirSync(out)).toEqual([]);
      expect(snap(w.out)).toEqual(fromSnap);
    });

  const shaOf = (n: number): string => old.beats[n - 1].segment_sha256;

  ffTest("(7) recut --beats 2 with a new clip for beat 2: the new picture verifies, the other segments keep their sha256, the record holds recut_of, and --from is as it was", () => {
    const out = tmp("recut");
    const r = recut(w, w.out, out, [2], specOf((v) => { v.beats[1].source = "clip-3"; }));
    expect([r.code, r.err]).toEqual([0, ""]);
    expect(r.out.trimEnd().split("\n")).toEqual([
      `film-cut beat=1 kind=card frames=5 sha256=${shaOf(1)}`,
      `film-cut beat=2 kind=clip frames=6 sha256=${shaFile(path.join(out, "seg", "beat-2.mp4"))}`,
      `film-cut beat=3 kind=screen frames=4 sha256=${shaOf(3)}`,
      `film-cut beat=4 kind=clip frames=5 sha256=${shaOf(4)}`,
      `film-cut picture frames=20 sha256=${shaFile(path.join(out, PICTURE))}`,
      "PASS film-cut",
    ]);
    expect(verify(out)).toEqual({ code: 0, out: "FRAMES-IDENTICAL frames=20\n", err: "" });
    const rec = readRecord(out);
    expect(rec.beats.map((b: Any) => b.segment_sha256)).toEqual([shaOf(1), shaFile(path.join(out, "seg", "beat-2.mp4")), shaOf(3), shaOf(4)]);
    expect(rec.beats[1].segment_sha256).not.toBe(shaOf(2));
    expect(rec.beats[1].inputs.clip_sha256).toBe(w.clipSha["clip-3.mp4"]);
    // the old picture was built from another beat 2: its sha256 differs too
    expect(rec.picture.sha256).not.toBe(old.picture.sha256);
    expect([rec.recut_of, rec.recut_beats]).toEqual([shaFile(path.join(w.out, RECORD)), [2]]);
    expect(snap(w.out)).toEqual(fromSnap);
  });

  ffTest("(7) an unnamed screen beat that holds watermark true in the spec keeps its segment and reads false in the record", () => {
    const out = tmp("recut");
    const r = recut(w, w.out, out, [4], specOf((v) => { v.beats[2].watermark = true; }));
    expect([r.code, r.err]).toEqual([0, ""]);
    const rec = readRecord(out);
    expect([rec.beats[2].watermark, rec.beats[2].segment_sha256]).toEqual([false, shaOf(3)]);
    expect([rec.beats[0].segment_sha256, rec.beats[1].segment_sha256]).toEqual([shaOf(1), shaOf(2)]);
    // beat 4 was built again: with the same inputs its bytes equal those of the old segment, and the record names it
    expect([rec.beats[3].segment_sha256, shaFile(path.join(out, "seg", "beat-4.mp4"))]).toEqual([shaOf(4), shaOf(4)]);
    expect(rec.recut_beats).toEqual([4]);
    expect(verify(out).code).toBe(0);
    expect(snap(w.out)).toEqual(fromSnap);
  });

  refusal("a beat number the spec does not hold", () => [[9], w.spec, flags(w)], "beat-unknown", "beat-unknown 9");
  refusal("a beat not named whose seconds differ from the old cut", () => [[2], specOf((v) => { v.beats[3].seconds = 0.6; }), flags(w)], "beat-changed", "beat-changed 4");
  refusal("a spec of another fps", () => [[2], specOf((v) => { v.film.fps = 12; }), flags(w)], "film-changed");

  ffTest("(7) a --out equal to --from refuses out-exists, and the --from folder keeps its bytes", () => {
    refused(recut(w, w.out, w.out, [2]), "out-exists", "out-exists");
    expect(snap(w.out)).toEqual(fromSnap);
  });

  ffTest("(7) the paid clip gate runs on a recut beat: a new clip with no look record refuses clip-not-looked", () => {
    const spec = specOf((v) => { v.beats[1].source = "clip-3"; });
    // the look record of clip-3 is gone for this case and is put back after it
    const look = path.join(w.look, `${w.clipSha["clip-3.mp4"]}.cliplook.json`);
    fs.rmSync(look);
    try {
      const out = tmp("recut");
      refused(recut(w, w.out, out, [2], spec), "clip-not-looked", "clip-not-looked");
      expect(fs.readdirSync(out)).toEqual([]);
      expect(snap(w.out)).toEqual(fromSnap);
    } finally {
      writeClipLook(w.look, w.clipSha["clip-3.mp4"]);
    }
  });

  ffTest("(7) a beat not named whose clip file changed refuses beat-changed", () => {
    const file = path.join(w.clips, "clip-2.mp4");
    const before = fs.readFileSync(file);
    // another clip under the same name: its bytes, and so its sha256, differ
    makeClip(file, COLOURS.clip3, 2);
    try {
      expect(shaFile(file)).not.toBe(w.clipSha["clip-2.mp4"]);
      const out = tmp("recut");
      refused(recut(w, w.out, out, [2]), "beat-changed", "beat-changed 4");
      expect(fs.readdirSync(out)).toEqual([]);
      expect(snap(w.out)).toEqual(fromSnap);
    } finally {
      // the clip of the world is the old one again
      fs.writeFileSync(file, before);
    }
  });

  ffTest("(7) a --from segment whose sha256 is not the old record's refuses from-changed", () => {
    const from = cloneCut(w.out);
    const seg = path.join(from, "seg", "beat-2.mp4");
    const bytes = fs.readFileSync(seg);
    bytes[bytes.length - 1] ^= 1;
    fs.writeFileSync(seg, bytes);
    const out = tmp("recut");
    refused(recut(w, from, out, [2]), "from-changed", "from-changed beat-2.mp4");
    expect(fs.readdirSync(out)).toEqual([]);
  });

  ffTest("(7) a --from picture whose sha256 is not the old record's refuses from-changed", () => {
    const from = cloneCut(w.out);
    fs.appendFileSync(path.join(from, PICTURE), "x");
    const out = tmp("recut");
    refused(recut(w, from, out, [2]), "from-changed", `from-changed ${PICTURE}`);
    expect(fs.readdirSync(out)).toEqual([]);
  });

  ffTest("(7) a --from folder with no record refuses record-bad", () => {
    const out = tmp("recut");
    refused(recut(w, tmp("nodir"), out, [2]), "record-bad");
    expect(fs.readdirSync(out)).toEqual([]);
  });

  ffTest("(7) a --from folder that is not a cut of this spec refuses film-changed", () => {
    // the spec of another beat order: the same beats with 1 and 2 swapped in the list
    const out = tmp("recut");
    const swapped = specOf((v) => {
      v.beats.unshift(v.beats.pop());
    });
    expect(checkFilmSpec(JSON.parse(fs.readFileSync(swapped, "utf8")))).toEqual([]);
    refused(recut(w, w.out, out, [2], swapped), "film-changed");
    expect(fs.readdirSync(out)).toEqual([]);
  });
});

// ── (8) the pill and the caption ────────────────────────────────────────────────────────

describe("(8) the pill and the caption", () => {
  const PX = W - PILL.w - 28;
  /** A box inside the pill's place, 8 px from its edge. */
  const pillBox = (f: Buffer): Rgb => boxMean(f, PX + 8, 16 + 8, PX + PILL.w - 8, 16 + PILL.h - 8);
  /** A box to the left of the pill's place and below it. */
  const offPill = (f: Buffer): Rgb => boxMean(f, 40, 16, 120, 44);
  /** A box inside the caption's block. */
  const captionBox = (f: Buffer): Rgb => boxMean(f, CAPTION_BOX.x + 10, CAPTION_BOX.y + 10, CAPTION_BOX.x + CAPTION_BOX.w - 10, CAPTION_BOX.y + CAPTION_BOX.h - 10);
  /** A box to the right of the caption's block. */
  const offCaption = (f: Buffer): Rgb => boxMean(f, 200, CAPTION_BOX.y + 10, 300, CAPTION_BOX.y + CAPTION_BOX.h - 10);
  /** The bottom-left pixel block of the frame. */
  const corner = (f: Buffer): Rgb => boxMean(f, 0, H - 16, 16, H);

  let w: CutWorld;
  /** The frames of the picture of the four-beat film. */
  let frames: Buffer[];
  beforeAll(() => {
    if (SKIP !== null) return;
    w = ready();
    expect(build(w).code).toBe(0);
    frames = framesRgb(path.join(w.out, PICTURE));
    expect(frames).toHaveLength(20);
  });

  ffTest("(8) the watermark beat holds the pill colour at width - w - 28, 16 and the source colour at its bottom-left block, on the first and the last frame", () => {
    for (const k of [15, 19]) {
      near(pillBox(frames[k]), COLOURS.pill, `frame ${k}, the pill`);
      near(corner(frames[k]), COLOURS.clip2, `frame ${k}, the bottom-left block`);
      near(offPill(frames[k]), COLOURS.clip2, `frame ${k}, off the pill`);
    }
  });

  ffTest("(8) the captioned clip beat holds the caption PNG's colour at its block and the source colour outside it, on the first and the last frame", () => {
    for (const k of [5, 10]) {
      near(captionBox(frames[k]), COLOURS.caption, `frame ${k}, the caption`);
      near(offCaption(frames[k]), COLOURS.clip1, `frame ${k}, off the caption`);
      near(pillBox(frames[k]), COLOURS.clip1, `frame ${k}, the pill place of a beat without the pill`);
    }
  });

  ffTest("(8) the card beat is white with the logo in the centre", () => {
    for (const k of [0, 4]) {
      near(boxMean(frames[k], W / 2 - 30, H / 2 - 15, W / 2 + 30, H / 2 + 15), COLOURS.dark, `frame ${k}, the logo`);
      near(corner(frames[k]), [255, 255, 255], `frame ${k}, the card`);
    }
  });

  ffTest("(8) the screen beat holds the screen's own colour at the pill place, with watermark true on that beat and --watermark given: no second pill", () => {
    // the screen mp4 was built by film:screens without the pill; the flag on the screen beat is not read here
    const r = buildTo(w, w.out2, respec(w, withBeats(w, BASE_BEATS().map((b) => (b.n === 3 ? { ...b, watermark: true } : b)))));
    expect([r.code, r.err]).toEqual([0, ""]);
    expect(readRecord(w.out2).beats[2]).toMatchObject({ watermark: false, segment_sha256: shaFile(path.join(w.screens, "home.mp4")) });
    const screen = framesRgb(path.join(w.out2, PICTURE));
    expect(screen).toHaveLength(20);
    // the first frame of the beat is the dark step and the last the warm step
    for (const [k, c] of [
      [11, COLOURS.dark],
      [14, COLOURS.warm],
    ] as [number, Rgb][]) {
      near(pillBox(screen[k]), c, `frame ${k}, the pill place of the screen`);
      near(offPill(screen[k]), c, `frame ${k}, off the pill place of the screen`);
    }
    // the pill is on the watermark beat of this film too
    near(pillBox(screen[19]), COLOURS.pill, "frame 19, the pill");
  });
});

// ── (9) free and read-only ─────────────────────────────────────────────────────────────

describe("(9) free and read-only", () => {
  const FILES = ["video/filmCut.ts", "tools/filmCut.ts", "video/filmCutFixture.ts", "video/__tests__/filmCut.test.ts"];
  // the pattern is joined from parts: written whole, this file would hold what it searches for
  const PATTERN = [
    "adapters/(run" + "way|still" + "Edit|voice)",
    "fet" + "ch\\(",
    "real" + "VideoCaller",
    "run" + "VideoGen",
    "process" + "\\.env\\.[A-Z0-9_]*(KEY|TOKEN|SECRET)",
  ].join("|");
  const grep = (args: string[]): SpawnSyncReturns<string> => spawnSync("grep", args, { cwd: REPO, encoding: "utf8" });

  posixTest("(9) the module, the tool, the fixture and this file hold no adapter that sends a request, no request call and no key read", () => {
    const r = grep(["-nE", PATTERN, ...FILES]);
    expect(r.error).toBeUndefined();
    expect([r.status, r.stdout]).toEqual([1, ""]);
  });

  posixTest("(9) video/filmCut.ts names the module of Refusal and SERVICE_CAP_GROUPS on one line only", () => {
    const r = grep(["-c", "adapters/videogen", "video/filmCut.ts"]);
    expect([r.status, r.stdout]).toEqual([0, "1\n"]);
    const line = fs.readFileSync(path.join(REPO, "video/filmCut.ts"), "utf8").split("\n").find((l) => l.includes("adapters/videogen"));
    expect(line).toBe('import { Refusal, SERVICE_CAP_GROUPS } from "../adapters/videogen";');
  });

  ffTest("(9) a build leaves the sha256 and the mtime of the spend file equal, and a spend file of mode 0444 still passes", () => {
    const w = ready();
    const st = fs.statSync(w.spendFile);
    const before = [shaFile(w.spendFile), st.mtimeMs, st.mode & 0o777];
    const looks = snap(w.look);
    const r = build(w);
    expect([r.code, r.err]).toEqual([0, ""]);
    const after = fs.statSync(w.spendFile);
    expect([shaFile(w.spendFile), after.mtimeMs, after.mode & 0o777]).toEqual(before);
    expect(fs.readdirSync(w.spend)).toEqual(["outcomes.jsonl"]);
    expect(snap(w.look)).toEqual(looks);
    fs.chmodSync(w.spendFile, 0o444);
    try {
      expect(buildTo(w, w.out2).code).toBe(0);
    } finally {
      fs.chmodSync(w.spendFile, 0o644);
    }
    expect(shaFile(w.spendFile)).toBe(before[0]);
  });
});

// ── (10) the doc and the usual checks ──────────────────────────────────────────────────

describe("(10) the doc and the usual checks", () => {
  const read = (file: string): string => fs.readFileSync(path.join(REPO, file), "utf8").replace(/\r\n/g, "\n");
  const RUN_LINES = [
    "npm run film:cut -- build --spec <file> --clips <dir> --screens <dir> --out <dir>",
    "npm run film:cut -- verify --cut <dir>",
    "npm run film:cut -- recut --spec <file> --from <cut dir> --beats <n,n,..> --out <new dir>",
  ];
  const CODES = [
    "usage", "spec-invalid", "spec-not-passed", "size-bad", "fps-bad", "beat-bad", "kind-not-built", "id-bad", "caption-on-screen",
    "card-logo-missing", "card-logo-bad", "watermark-missing", "watermark-bad", "caption-bad", "clip-path", "clip-missing", "clip-bad", "clip-short",
    "screen-path", "screen-missing", "screen-shape", "screen-long", "screen-short", "spend-missing", "spend-unreadable", "not-in-spend",
    "spend-not-video", "clip-not-looked", "clip-look-stale", "ffmpeg-missing", "encode-failed", "seg-params", "mp4-bad", "record-bad",
    "out-inside-repo", "out-bad", "out-exists", "from-changed", "film-changed", "beat-unknown", "beat-changed",
    "PASS film-cut", "FRAMES-IDENTICAL", "FRAMES-DIFFER",
  ];
  const FACTS = [
    "Not in this ticket", "CUT_ENCODE", "SCREENS_ENCODE", "-qp 14", "-preset slow", "-bf 0", "-sc_threshold 0", "yuv420p",
    "range=tv", "colorspace=unknown", "color_primaries=bt709", "color_trc=iec61966-2-1", "setparams", "stream copy", "film-cut/1",
    "spec_sha256", "segment_sha256", "start_frame", "recut_of", "recut_beats", "extradata", "stepFrames", "film:screens build", "--clip-look", "--card-logo",
  ];

  test("(10) docs/film-cut.md holds the three run lines, each code word, the encode constant, the record keys and the Not in this ticket list", () => {
    const missing = [...RUN_LINES, ...CODES, ...FACTS].filter((word) => !read("docs/film-cut.md").includes(word));
    expect(missing).toEqual([]);
  });

  test("(10) docs/film-spec.md keeps its two clip-inset lines and points to docs/film-cut.md", () => {
    const doc = read("docs/film-spec.md");
    expect(doc).toContain("`film:cut` does not build the `clip-inset` kind yet; the spec may hold it and this check passes it.");
    expect(doc).toContain("building `clip-inset` in `film:cut`;");
    expect(doc).toContain("docs/film-cut.md");
  });

  test("(10) the doc, the module and the tool hold no every, always or never claim", () => {
    for (const file of ["docs/film-cut.md", "video/filmCut.ts", "tools/filmCut.ts"]) {
      // the word, not the method call (.every)
      const words = read(file).match(/(?<![.\w])(every|always|never)\b/gi) ?? [];
      expect({ file, words }).toEqual({ file, words: [] });
    }
  });

  test("(10) the tool file names each option in its header", () => {
    const tool = read("tools/filmCut.ts");
    for (const opt of ["--spec", "--clips", "--screens", "--out", "--spend", "--clip-look", "--captions", "--card-logo", "--watermark", "--cut", "--from", "--beats"]) {
      expect(tool.match(new RegExp(`^ \\*   ${opt} <`, "gm"))).toHaveLength(1);
    }
  });

  test("(10) on linux the system ffmpeg is present: the ffmpeg cases of this file ran there, not skipped", () => {
    needFfmpeg(process.platform, contactSheet.hasSystemFfmpeg());
    expect(SKIP).toBe(ffmpegSkipReason(process.platform, FF));
  });

  test("(10) the rule of the ffmpeg cases throws for linux without the system ffmpeg and passes the other three", () => {
    expect(() => needFfmpeg("linux", false)).toThrow("system ffmpeg");
    expect(() => needFfmpeg("linux", true)).not.toThrow();
    expect(() => needFfmpeg("darwin", false)).not.toThrow();
    expect(() => needFfmpeg("win32", false)).not.toThrow();
    expect([ffmpegSkipReason("linux", true), ffmpegSkipReason("darwin", false), ffmpegSkipReason("win32", true), ffmpegSkipReason("win32", false)]).toEqual([null, "no-system-ffmpeg", "win32", "win32"]);
    expect(() => ffmpegSkipReason("linux", false)).toThrow("system ffmpeg");
  });

  test.each([
    ["no verb", []],
    ["an unknown verb", ["cut", "--spec", "s"]],
    ["build with no option", ["build"]],
    ["build with no --spec", ["build", "--clips", "c", "--screens", "s", "--out", "o"]],
    ["build with no --clips", ["build", "--spec", "s", "--screens", "s", "--out", "o"]],
    ["build with no --screens", ["build", "--spec", "s", "--clips", "c", "--out", "o"]],
    ["build with no --out", ["build", "--spec", "s", "--clips", "c", "--screens", "s"]],
    ["verify with no --cut", ["verify"]],
    ["verify with an out option", ["verify", "--out", "o"]],
    ["recut with no --from", ["recut", "--spec", "s", "--beats", "2", "--out", "o", "--clips", "c", "--screens", "s"]],
    ["recut with no --beats", ["recut", "--spec", "s", "--from", "f", "--out", "o", "--clips", "c", "--screens", "s"]],
    ["recut with no --clips", ["recut", "--spec", "s", "--from", "f", "--beats", "2", "--out", "o", "--screens", "s"]],
    ["an unknown option", ["build", "--spec", "s", "--clips", "c", "--screens", "s", "--out", "o", "--mp4", "m"]],
    ["an option without a value", ["build", "--spec", "s", "--clips", "c", "--screens", "s", "--out"]],
    ["an option given twice", ["build", "--spec", "s", "--clips", "c", "--screens", "s", "--out", "o", "--spec", "t"]],
    ["--beats with nothing", ["recut", "--spec", "s", "--from", "f", "--beats", "", "--out", "o", "--clips", "c", "--screens", "s"]],
    ["--beats with a word", ["recut", "--spec", "s", "--from", "f", "--beats", "2,x", "--out", "o", "--clips", "c", "--screens", "s"]],
    ["--beats with a half", ["recut", "--spec", "s", "--from", "f", "--beats", "1.5", "--out", "o", "--clips", "c", "--screens", "s"]],
    ["--beats with zero", ["recut", "--spec", "s", "--from", "f", "--beats", "0", "--out", "o", "--clips", "c", "--screens", "s"]],
    ["--beats with a beat twice", ["recut", "--spec", "s", "--from", "f", "--beats", "2,2", "--out", "o", "--clips", "c", "--screens", "s"]],
  ])("(10) usage: %s", (_name, argv) => {
    refused(run(argv), "usage");
  });

  test("(10) the three verbs parse their options, and --spend is the one that may be given more than once", () => {
    const inputs = ["--clips", "c", "--screens", "s", "--spend", "a.jsonl", "--clip-look", "l", "--captions", "t", "--card-logo", "g.png", "--watermark", "p.png", "--spend", "b.jsonl"];
    expect(filmCut.parseFilmCutArgs(["build", "--spec", "s", "--out", "o", ...inputs])).toEqual({
      verb: "build",
      spec: "s",
      out: "o",
      clips: "c",
      screens: "s",
      spend: ["a.jsonl", "b.jsonl"],
      clipLook: "l",
      captions: "t",
      cardLogo: "g.png",
      watermark: "p.png",
    });
    expect(filmCut.parseFilmCutArgs(["verify", "--cut", "d"])).toEqual({ verb: "verify", cut: "d" });
    expect(filmCut.parseFilmCutArgs(["recut", "--spec", "s", "--from", "f", "--beats", "4,2", "--out", "o", "--clips", "c", "--screens", "s"])).toEqual({
      verb: "recut",
      spec: "s",
      from: "f",
      beats: [4, 2],
      out: "o",
      clips: "c",
      screens: "s",
    });
  });
});
