/**
 * Row A69 — film:screens tests: build (the mp4s, the refusals, the watermark), check (the
 * flicker rule on mp4s, the shape lines, the refusals) and the doc. Made-up values: the
 * step PNGs are drawn here (a PNG writer of a few lines), the film is 320 x 576 at 30 fps,
 * out folders live under the OS temp folder. The spec rules and the flicker rule need no
 * ffmpeg; the cases that encode or decode are skipped, with the reason in the name, on
 * win32 and where the system ffmpeg is missing.
 */

import { spawnSync, type SpawnSyncReturns } from "child_process";
import * as crypto from "crypto";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import * as zlib from "zlib";

import * as contactSheet from "../contactSheet";
import { pathInsideRepo, resolveProbeTool } from "../clipIntake";
import {
  HOLD_MIN_S,
  SCREENS_ENCODE,
  STRIP_H,
  flickerFaults,
  lumaStrip,
  parseFilmScreensArgs,
  runFilmScreens,
  stepFrames,
  type CliResult,
} from "../filmScreens";
import { checkFilmSpec } from "../filmSpec";
import { decodePng } from "../pngProbe";

jest.setTimeout(240000);

const REPO = path.resolve(__dirname, "..", "..");
const W = 320;
const H = 576;
const FPS = 30;
/** The strip: the last 60 rows of the frame. */
const STRIP = H - STRIP_H;
const DARK: Rgb = [32, 48, 64];
const LIGHT: Rgb = [250, 250, 250];
const PILL_FILE = "pill.png";

const made: string[] = [];
afterAll(() => {
  for (const d of made) fs.rmSync(d, { recursive: true, force: true });
});

type Any = Record<string, any>;
type Rgb = [number, number, number];

function tmp(name: string): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), `a69-film-screens-${name}-`));
  made.push(d);
  return d;
}

function ff(args: string[]): void {
  const r = spawnSync(resolveFfmpeg(), ["-y", "-v", "error", ...args], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`ffmpeg failed: ${r.stderr}`);
}

function resolveFfmpeg(): string {
  return contactSheet.resolveSystemFfmpeg();
}

function ffTest(name: string, fn: () => void): void {
  if (process.platform === "win32") test.skip(`${name} (win32)`, fn);
  else if (!contactSheet.hasSystemFfmpeg()) test.skip(`${name} (no-system-ffmpeg)`, fn);
  else test(name, fn);
}

function posixTest(name: string, fn: () => void): void {
  if (process.platform === "win32") test.skip(`${name} (win32)`, fn);
  else test(name, fn);
}

function sha(b: Buffer | string): string {
  return crypto.createHash("sha256").update(b).digest("hex");
}

function writeJson(file: string, value: unknown): string {
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + "\n");
  return file;
}

/** The names under a folder with the sha256 of each file: a listing and its bytes. */
function snap(dir: string): string[] {
  const out: string[] = [];
  for (const n of fs.readdirSync(dir).sort()) {
    const p = path.join(dir, n);
    out.push(fs.statSync(p).isDirectory() ? `${n}/` : `${n} ${sha(fs.readFileSync(p))}`);
  }
  return out;
}

// ── a PNG writer ───────────────────────────────────────────────────────────────────────

const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

function crc32(buf: Buffer): number {
  let c = -1;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

/** A PNG of the given kind around raw (filtered) scan lines; `extra` chunks sit after IHDR. */
function pngBytes(w: number, h: number, bitDepth: number, colorType: number, interlace: number, raw: Buffer, extra: Buffer[] = []): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = bitDepth;
  ihdr[9] = colorType;
  ihdr[12] = interlace;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), ...extra, chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

type Pixel = (x: number, y: number) => Rgb | [number, number, number, number];

/** An 8-bit RGB or RGBA picture (RGBA when the first pixel has a fourth value). */
function picture(w: number, h: number, pixel: Pixel): Buffer {
  const ch = pixel(0, 0).length === 4 ? 4 : 3;
  const row = 1 + w * ch;
  const raw = Buffer.alloc(h * row);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) raw.set(pixel(x, y), y * row + 1 + x * ch);
  }
  return pngBytes(w, h, 8, ch === 4 ? 6 : 2, 0, raw);
}

const flat = (w: number, h: number, c: Rgb): Buffer => picture(w, h, () => c);

/** `base` with a filled block at (x, y) of size w x h in colour `c`. */
function withBlock(base: Rgb, b: { x: number; y: number; w: number; h: number }, c: Rgb): Buffer {
  return picture(W, H, (x, y) => (x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h ? c : base));
}

/** A picture of thin stripes: detail for the encoder. */
function stripes(): Buffer {
  return picture(W, H, (x, y) => {
    const v = (x * 5 + y * 3) % 256;
    return [v, 255 - v, (v * 3) % 256];
  });
}

// ── a film spec made in the test ───────────────────────────────────────────────────────

const CARD = { n: 1, kind: "card", seconds: 1 };
const screenBeat = (source: string, watermark?: boolean): Any => ({ n: 1, kind: "screen", seconds: 1, source, ...(watermark === undefined ? {} : { watermark }) });

function specJson(screens: Any[], beats: Any[] = [CARD], film: Any = {}): Any {
  return {
    schema: "film-spec/1",
    film: { slug: "made-up-film", width: W, height: H, fps: FPS, max_seconds: 60, ...film },
    budget: { ledger: "made-up-spend.jsonl", cap_usd: 1, reserve_usd: 0 },
    beats,
    lines: [],
    captions: [],
    stills: [],
    clips: [],
    screens,
    cars: [],
    facts: [],
  };
}

/** One screen of three steps: a held PNG 0.5 s, a step marked moves 0.1 s, a held PNG 0.4 s. */
const HOME = (): Any => ({
  id: "home",
  flicker_strip_y: STRIP,
  steps: [
    { png: "dark.png", seconds: 0.5 },
    { png: "stripes.png", seconds: 0.1, moves: true },
    { png: "warm.png", seconds: 0.4 },
  ],
});

/** The strip of a picture read by the rule. */
const stripOf = (png: Buffer): Uint8Array => lumaStrip(decodePng(png), STRIP);

interface World {
  root: string;
  spec: string;
  png: string;
  out: string;
}

/** A spec file, a png folder with the drawn pictures, and an empty out folder. */
function world(screens: Any[] = [HOME()], beats: Any[] = [CARD], film: Any = {}): World {
  const root = tmp("world");
  const png = path.join(root, "png");
  const out = path.join(root, "out");
  fs.mkdirSync(png);
  fs.mkdirSync(out);
  const spec = writeJson(path.join(root, "film-spec.json"), specJson(screens, beats, film));
  expect(checkFilmSpec(JSON.parse(fs.readFileSync(spec, "utf8")))).toEqual([]);
  const pics: Record<string, Buffer> = {
    "dark.png": flat(W, H, DARK),
    "warm.png": flat(W, H, [200, 120, 40]),
    "stripes.png": stripes(),
    "light.png": flat(W, H, [0, 10, 10]),
    "small.png": flat(16, 16, DARK),
    // dark with a light block inside the strip rows, and dark with the same block outside them
    "twin.png": withBlock(DARK, { x: 100, y: STRIP + 10, w: 40, h: 20 }, LIGHT),
    "offstrip.png": withBlock(DARK, { x: 100, y: 100, w: 40, h: 20 }, LIGHT),
    "sub/twin.png": withBlock(DARK, { x: 100, y: STRIP + 10, w: 40, h: 20 }, LIGHT),
  };
  for (const [name, bytes] of Object.entries(pics)) {
    fs.mkdirSync(path.dirname(path.join(png, name)), { recursive: true });
    fs.writeFileSync(path.join(png, name), bytes);
  }
  return { root, spec, png, out };
}

/** Another spec written into the same folder (the same png folder and out folder). */
function respec(w: World, value: Any): string {
  return writeJson(path.join(w.root, `spec-${made.length}-${Math.random().toString(36).slice(2)}.json`), value);
}

const build = (w: World, extra: string[] = [], spec = w.spec): CliResult => runFilmScreens(["build", "--spec", spec, "--png", w.png, "--out", w.out, ...extra]);
const buildTo = (w: World, out: string, extra: string[] = []): CliResult => runFilmScreens(["build", "--spec", w.spec, "--png", w.png, "--out", out, ...extra]);
const check = (w: World, mp4 = w.out): CliResult => runFilmScreens(["check", "--spec", w.spec, "--png", w.png, "--mp4", mp4]);

/** A refusal: exit 2, nothing on stdout, the code first on stderr, one line unless more are named. */
function refused(r: CliResult, code: string, detail?: string): void {
  expect([r.code, r.out]).toEqual([2, ""]);
  const lines = r.err.trimEnd().split("\n");
  expect(lines[0].startsWith(`${code} `)).toBe(true);
  if (detail !== undefined) expect(lines[0]).toContain(detail);
  expect(r.err).not.toMatch(/\n\s+at /);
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

function probe(file: string, args: string[]): Any {
  const tool = resolveProbeTool();
  const res = spawnSync(tool.bin, ["-v", "error", "-print_format", "json", ...args, file], { env: loaderEnv(tool.dir), encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (res.status !== 0) throw new Error(`ffprobe failed: ${res.stderr}`);
  return JSON.parse(res.stdout);
}

/** Each frame of an mp4 as raw RGB. */
function framesRgb(file: string): Buffer[] {
  const r: SpawnSyncReturns<Buffer> = spawnSync(resolveFfmpeg(), ["-v", "error", "-nostdin", "-i", file, "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"], { encoding: "buffer", maxBuffer: 256 * 1024 * 1024 });
  const size = W * H * 3;
  const n = Math.floor(r.stdout.length / size);
  return Array.from({ length: n }, (_, i) => r.stdout.subarray(i * size, (i + 1) * size));
}

/** The mean colour of a box of a frame, read raw. */
function boxMean(frame: Buffer, x0: number, y0: number, x1: number, y1: number): Rgb {
  const sum = [0, 0, 0];
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * W + x) * 3;
      sum[0] += frame[i];
      sum[1] += frame[i + 1];
      sum[2] += frame[i + 2];
    }
  }
  const n = (x1 - x0) * (y1 - y0);
  return [sum[0] / n, sum[1] / n, sum[2] / n];
}

/** A made mp4: one flat colour per take, a light block drawn in one frame of a take when asked. */
function takesMp4(file: string, takes: { seconds: number; box?: { y: number; frame: number } }[], o: { w?: number; h?: number; fps?: number } = {}): void {
  const { w = W, h = H, fps = FPS } = o;
  const args: string[] = [];
  for (const t of takes) args.push("-f", "lavfi", "-i", `color=c=0x203040:s=${w}x${h}:r=${fps}:d=${t.seconds}`);
  const graph = takes.map((t, i) =>
    t.box ? `[${i}:v]drawbox=x=100:y=${t.box.y}:w=40:h=20:color=0xF0F0F0:t=fill:enable='eq(n,${t.box.frame})'[v${i}]` : `[${i}:v]null[v${i}]`,
  );
  graph.push(`${takes.map((_, i) => `[v${i}]`).join("")}concat=n=${takes.length}:v=1:a=0[out]`);
  ff([...args, "-filter_complex", graph.join(";"), "-map", "[out]", "-c:v", "libx264", "-pix_fmt", "yuv420p", file]);
}

/** A pill PNG of w x h in colour c at alpha a. */
function pill(dir: string, w: number, h: number, c: Rgb, alpha = 255): string {
  const file = path.join(dir, `pill-${w}x${h}-${c.join("-")}-${alpha}.png`);
  fs.writeFileSync(file, picture(w, h, () => [c[0], c[1], c[2], alpha]));
  return file;
}

// ── (1) build ──────────────────────────────────────────────────────────────────────────

describe("build", () => {
  ffTest("(1) writes one mp4 per screen at the spec size and rate, a key frame at the first frame of each step", () => {
    const w = world();
    const r = build(w);
    expect([r.code, r.err]).toEqual([0, ""]);
    expect(r.out).toMatch(/^film-screens home frames=30 sha256=[0-9a-f]{64}\n$/);
    expect(fs.readdirSync(w.out)).toEqual(["home.mp4"]);
    const file = path.join(w.out, "home.mp4");
    const v = probe(file, ["-show_streams", "-show_format", "-count_frames"]).streams.find((s: Any) => s.codec_type === "video");
    expect([v.codec_name, v.pix_fmt, v.width, v.height, v.r_frame_rate, v.nb_read_frames]).toEqual(["h264", "yuv420p", W, H, `${FPS}/1`, "30"]);
    // the frame list of the stream, in decode order: a key frame at the first frame of each step
    const frames = probe(file, ["-select_streams", "v:0", "-show_frames", "-show_entries", "frame=keyframe,key_frame"]).frames;
    expect(frames).toHaveLength(30);
    expect(frames.map((f: Any, n: number) => (Number(f.keyframe ?? f.key_frame) === 1 ? n : -1)).filter((n: number) => n >= 0)).toEqual([0, 15, 18]);
    // x264 writes its settings into the stream
    const bytes = fs.readFileSync(file);
    for (const text of ["rc=cqp", "qp=14", "bframes=0"]) expect(bytes.includes(Buffer.from(text))).toBe(true);
  });

  test("(1) package.json names the tool", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(REPO, "package.json"), "utf8")) as { scripts: Record<string, string> };
    expect(pkg.scripts["film:screens"]).toBe("tsx tools/filmScreens.ts");
  });

  test("(6) the encode settings hold the kept encode and no colour tag", () => {
    const args = SCREENS_ENCODE.args.join(" ");
    expect(SCREENS_ENCODE.codec).toBe("libx264");
    for (const pair of ["-qp 14", "-preset slow", "-bf 0"]) expect(args).toContain(pair);
    expect(SCREENS_ENCODE.pixelFormat).toBe("yuv420p");
    expect(SCREENS_ENCODE.keyFrameOption).toBe("-force_key_frames");
    for (const bad of ["-crf", "-colorspace", "-color_primaries", "-color_trc", "-color_range"]) expect(SCREENS_ENCODE.args).not.toContain(bad);
  });

  ffTest("(5) two builds of the same input give equal bytes, with and without the pill, and no time stamp", () => {
    // the pill asks for a screen beat whose watermark flag is true; without the pill the beat has no key
    const plain = world();
    const flagged = world([HOME()], [screenBeat("home", true)]);
    const w = plain;
    const out2 = path.join(w.root, "out2");
    const out3 = path.join(flagged.root, "out3");
    fs.mkdirSync(out2);
    fs.mkdirSync(out3);
    const pillFile = pill(w.root, 120, 36, LIGHT);
    const pairs: [World, string, string[]][] = [
      [plain, out2, []],
      [flagged, out3, ["--watermark", pillFile]],
    ];
    for (const [one, other, extra] of pairs) {
      const first = build(one, extra);
      const second = buildTo(one, other, extra);
      expect([first.code, first.err, second.code, second.err]).toEqual([0, "", 0, ""]);
      expect(sha(fs.readFileSync(path.join(one.out, "home.mp4")))).toBe(sha(fs.readFileSync(path.join(other, "home.mp4"))));
      expect(fs.readdirSync(other)).toEqual(["home.mp4"]);
    }
    const doc = probe(path.join(flagged.out, "home.mp4"), ["-show_streams", "-show_format"]);
    expect(doc.format.tags?.creation_time).toBeUndefined();
    for (const s of doc.streams) expect(s.tags?.creation_time).toBeUndefined();
  });

  posixTest("(4) an encode that fails refuses and leaves no mp4 and no staging file", () => {
    const w = world();
    const fake = path.join(w.root, "fake-ffmpeg");
    const log = `${fake}.args`;
    fs.writeFileSync(fake, `#!/bin/sh\nprintf '%s\\n' "$@" > "${log}"\nexit 1\n`);
    fs.chmodSync(fake, 0o755);
    const has = jest.spyOn(contactSheet, "hasSystemFfmpeg").mockReturnValue(true);
    const spy = jest.spyOn(contactSheet, "resolveSystemFfmpeg").mockReturnValue(fake);
    try {
      refused(build(w), "encode-failed", "home");
    } finally {
      spy.mockRestore();
      has.mockRestore();
    }
    expect(fs.readdirSync(w.out)).toEqual([]);
    // the build passes the exported settings to ffmpeg
    const args = fs.readFileSync(log, "utf8").split("\n");
    expect(args).toContain("-c:v");
    expect(args[args.indexOf("-c:v") + 1]).toBe(SCREENS_ENCODE.codec);
    for (const setting of SCREENS_ENCODE.args) expect(args).toContain(setting);
    expect(args[args.indexOf("-pix_fmt") + 1]).toBe(SCREENS_ENCODE.pixelFormat);
    expect(args[args.indexOf(SCREENS_ENCODE.keyFrameOption) + 1]).toBe("0.000000,0.500000,0.600000");
    for (const bad of ["-crf", "-colorspace", "-color_primaries", "-color_trc", "-color_range"]) expect(args).not.toContain(bad);
  });
});

// ── (2) spec refusals ──────────────────────────────────────────────────────────────────

describe("(2) spec refusals of build", () => {
  const noOut = (dir: string): string => path.join(dir, "out");

  test.each([
    ["no verb", []],
    ["build with no option", ["build"]],
    ["no --spec", ["build", "--png", "p", "--out", "o"]],
    ["no --png", ["build", "--spec", "s", "--out", "o"]],
    ["no --out", ["build", "--spec", "s", "--png", "p"]],
    ["another first word", ["cut", "--spec", "s", "--png", "p", "--out", "o"]],
    ["check with no --mp4", ["check", "--spec", "s", "--png", "p"]],
    ["an unknown option", ["build", "--spec", "s", "--png", "p", "--out", "o", "--mp4", "m"]],
  ])("usage: %s", (_name, argv) => {
    const root = tmp("usage");
    fs.mkdirSync(noOut(root));
    refused(runFilmScreens(argv.map((a) => (a === "o" ? noOut(root) : a))), "usage");
    expect(fs.readdirSync(noOut(root))).toEqual([]);
  });

  test("(2) the two verbs parse their options", () => {
    expect(parseFilmScreensArgs(["build", "--spec", "s", "--png", "p", "--out", "o", "--watermark", "w.png"])).toEqual({ verb: "build", spec: "s", png: "p", out: "o", watermark: "w.png" });
    expect(parseFilmScreensArgs(["check", "--spec", "s", "--png", "p", "--mp4", "m"])).toEqual({ verb: "check", spec: "s", png: "p", mp4: "m" });
  });

  test.each([
    ["missing", (w: World) => path.join(w.root, "nope.json")],
    ["not JSON", (w: World) => writeSpecText(w, "{ not json")],
  ])("(2) a spec file that is %s refuses spec-invalid", (_name, fileOf) => {
    const w = world();
    refused(build(w, [], fileOf(w)), "spec-invalid");
    expect(fs.readdirSync(w.out)).toEqual([]);
  });

  test("(2) a spec film:spec check refuses gives spec-not-passed with the ref-missing line", () => {
    const w = world();
    const badBeat = specJson([], [{ n: 1, kind: "screen", seconds: 1, source: "no-such-screen" }]);
    const r = build(w, [], respec(w, badBeat));
    expect(checkFilmSpec(badBeat)).toEqual(["ref-missing no-such-screen"]);
    refused(r, "spec-not-passed", "ref-missing no-such-screen");
    expect(r.err.trimEnd()).toBe("spec-not-passed ref-missing no-such-screen");
    expect(fs.readdirSync(w.out)).toEqual([]);
  });

  test.each([
    ["no steps", { id: "home", flicker_strip_y: STRIP }],
    ["an empty list", { id: "home", flicker_strip_y: STRIP, steps: [] }],
  ])("(2) a screen with %s refuses screen-empty", (_name, screen) => {
    const w = world([screen]);
    refused(build(w), "screen-empty", "home");
    expect(fs.readdirSync(w.out)).toEqual([]);
  });

  test.each([
    ["a dot-dot part", "../x"],
    ["a space", "A b"],
  ])("(2) a screen id with %s refuses screen-id-bad and nothing is written outside --out", (_name, id) => {
    const home = HOME();
    home.id = id;
    const w = world([home]);
    refused(build(w), "screen-id-bad");
    expect(fs.readdirSync(w.out)).toEqual([]);
    expect(fs.existsSync(path.join(w.root, "x.mp4"))).toBe(false);
    expect(fs.existsSync(path.join(w.root, "A b.mp4"))).toBe(false);
  });

  const oneStep = (step: Any): Any => ({ ...HOME(), steps: [step] });

  test.each([
    ["seconds missing", { png: "dark.png" }],
    ["seconds 0", { png: "dark.png", seconds: 0 }],
    ["a negative seconds", { png: "dark.png", seconds: -0.5 }],
    ["seconds not a number", { png: "dark.png", seconds: "0.5" }],
    ["seconds that round to no frame", { png: "dark.png", seconds: 0.01 }],
    ["moves not a boolean", { png: "dark.png", seconds: 0.5, moves: "yes" }],
  ])("(2) a step with %s refuses step-bad", (_name, step) => {
    const w = world([oneStep(step)]);
    refused(build(w), "step-bad", "step-bad home 0");
    expect(fs.readdirSync(w.out)).toEqual([]);
  });

  test.each([
    ["an absolute path", "/tmp/x.png"],
    ["a drive letter", "C:/x.png"],
    ["a dot-dot part", "../x.png"],
    ["a dot-dot part after a folder", "sub/../../x.png"],
    ["no .png end", "dark.txt"],
    ["a quote", "it's.png"],
    ["a newline", "a\nb.png"],
    ["a control character", "a\u0001b.png"],
    ["a backslash", "sub\\dark.png"],
    ["an empty folder part", "sub//dark.png"],
  ])("(2) a png path that is %s refuses png-path", (_name, png) => {
    const w = world([oneStep({ png, seconds: 0.5 })]);
    refused(build(w), "png-path", "png-path home 0");
    expect(fs.readdirSync(w.out)).toEqual([]);
  });

  test("(2) a png path under a folder passes the path rule", () => {
    const w = world([{ ...HOME(), steps: [{ png: "sub/twin.png", seconds: 0.5 }] }]);
    expect(build(w).err).not.toContain("png-path");
  });

  test.each([
    ["missing", undefined],
    ["not whole", 1.5],
    ["below 0", -1],
    ["a strip above the frame", H - STRIP_H + 1],
  ])("(2) flicker_strip_y %s refuses strip-bad", (_name, y) => {
    const home = HOME();
    home.flicker_strip_y = y;
    const w = world([home]);
    refused(build(w), "strip-bad", "strip-bad home");
    expect(fs.readdirSync(w.out)).toEqual([]);
  });

  test("(2) a step makes its frames by rounding, a half up; a too-short step makes none", () => {
    expect(stepFrames(0.5, FPS)).toBe(15);
    expect(stepFrames(0.1, FPS)).toBe(3);
    expect(stepFrames(0.4, FPS)).toBe(12);
    expect(stepFrames(0.05, FPS)).toBe(2);
    expect(stepFrames(0.15, FPS)).toBe(5);
    expect(stepFrames(0.0166, FPS)).toBe(0);
    expect(stepFrames(0.01, FPS)).toBe(0);
  });
});

function writeSpecText(w: World, text: string): string {
  const file = path.join(w.root, "not-json.json");
  fs.writeFileSync(file, text);
  return file;
}

// ── (3) inputs missing or of the wrong shape ───────────────────────────────────────────

describe("(3) inputs missing or of the wrong shape", () => {
  test("(3) a step naming a PNG that is not in --png refuses png-missing", () => {
    const w = world([oneScreen([{ png: "none.png", seconds: 0.5 }])]);
    refused(build(w), "png-missing", "png-missing home none.png");
    expect(fs.readdirSync(w.out)).toEqual([]);
  });

  posixTest("(3) a png symlink whose real path lies outside --png refuses png-path", () => {
    const w = world();
    const outside = path.join(w.root, "outside.png");
    fs.writeFileSync(outside, flat(W, H, DARK));
    fs.symlinkSync(outside, path.join(w.png, "link.png"));
    const spec = respec(w, specJson([oneScreen([{ png: "link.png", seconds: 0.5 }])]));
    refused(build(w, [], spec), "png-path", "png-path home 0");
    expect(fs.readdirSync(w.out)).toEqual([]);
  });

  const header = pngBytes(4, 4, 8, 2, 0, Buffer.alloc(4 * 13));
  const bad: Record<string, Buffer> = {
    "not-a-png.png": Buffer.from("this is a text file named png"),
    "cut-short.png": header.subarray(0, 33),
    // one colour in the palette, one index per pixel
    "palette.png": pngBytes(4, 4, 8, 3, 0, Buffer.alloc(4 * 5), [chunk("PLTE", Buffer.from([255, 0, 0]))]),
    "sixteen-bit.png": pngBytes(4, 4, 16, 2, 0, Buffer.alloc(4 * 25)),
    "interlaced.png": pngBytes(1, 1, 8, 2, 1, Buffer.from([0, 255, 0, 0])),
  };
  test.each(Object.keys(bad))("(3) a file named %s refuses png-bad", (name) => {
    const w = world();
    fs.writeFileSync(path.join(w.png, name), bad[name]);
    const spec = respec(w, specJson([oneScreen([{ png: name, seconds: 0.5 }])]));
    const r = build(w, [], spec);
    refused(r, "png-bad", `png-bad home ${name}`);
    expect(r.err.trimEnd().split("\n")).toHaveLength(1);
    expect(fs.readdirSync(w.out)).toEqual([]);
  });

  test("(3) a PNG of another size refuses png-size and is not scaled", () => {
    const w = world([oneScreen([{ png: "small.png", seconds: 0.5 }])]);
    refused(build(w), "png-size", "png-size home small.png 16x16");
    expect(fs.readdirSync(w.out)).toEqual([]);
  });

  test.each([
    ["an odd width", { width: W + 1 }],
    ["an odd height", { height: H + 1 }],
    ["a width not whole", { width: W + 0.5 }],
  ])("(3) film with %s refuses size-bad", (_name, film) => {
    const w = world([HOME()], [CARD], film);
    refused(build(w), "size-bad", "size-bad");
    expect(fs.readdirSync(w.out)).toEqual([]);
  });

  test.each([
    ["29.97", 29.97],
    ["0.5", 0.5],
    ["120", 120],
  ])("(3) film.fps %s refuses fps-bad", (_name, fps) => {
    const w = world([HOME()], [CARD], { fps });
    refused(build(w), "fps-bad", "fps-bad");
    expect(fs.readdirSync(w.out)).toEqual([]);
  });

  posixTest("(3) with a fault on the second screen the first is not encoded", () => {
    const w = world([HOME(), { ...HOME(), id: "away", steps: [{ png: "none.png", seconds: 0.5 }] }]);
    // a stand-in ffmpeg that leaves a mark when it is called: each input is checked before the first encode
    const fake = path.join(w.root, "fake-ffmpeg");
    const mark = path.join(w.root, "ffmpeg-was-called");
    fs.writeFileSync(fake, `#!/bin/sh\ntouch "${mark}"\nexit 1\n`);
    fs.chmodSync(fake, 0o755);
    const has = jest.spyOn(contactSheet, "hasSystemFfmpeg").mockReturnValue(true);
    const spy = jest.spyOn(contactSheet, "resolveSystemFfmpeg").mockReturnValue(fake);
    try {
      refused(build(w), "png-missing", "png-missing away none.png");
    } finally {
      spy.mockRestore();
      has.mockRestore();
    }
    expect(fs.existsSync(mark)).toBe(false);
    expect(fs.readdirSync(w.out)).toEqual([]);
  });
});

function oneScreen(steps: Any[], id = "home"): Any {
  return { id, flicker_strip_y: STRIP, steps };
}

// ── (4) out folder and ffmpeg ──────────────────────────────────────────────────────────

describe("(4) out folder and ffmpeg", () => {
  test("(4) an out folder inside a repo refuses out-inside-repo", () => {
    const w = world();
    // the real checkout is read as a repo by the rule the out folder goes through; it is not written to
    expect(pathInsideRepo(path.join(REPO, "docs"))).toBe(true);
    // the two marks of a repo that rule reads, each made in a temp folder
    for (const [name, mark] of [["repo-git", ".git"], ["repo-pkg", "package.json"]] as const) {
      const repo = path.join(w.root, name);
      fs.mkdirSync(repo);
      fs.writeFileSync(path.join(repo, mark), mark === ".git" ? "gitdir: made-up\n" : JSON.stringify({ name: "content-pipeline" }));
      refused(buildTo(w, repo), "out-inside-repo", "out-inside-repo");
      expect(fs.readdirSync(repo).filter((n) => n.endsWith(".mp4"))).toEqual([]);
    }
  });

  test.each([
    ["missing", (w: World) => path.join(w.root, "no-such-folder")],
    ["a file", (w: World) => writeSpecText(w, "not a folder")],
  ])("(4) an out folder that is %s refuses out-bad", (_name, outOf) => {
    const w = world();
    const out = outOf(w);
    const before = fs.existsSync(out) ? fs.readFileSync(out) : null;
    refused(buildTo(w, out), "out-bad", "out-bad");
    if (before !== null) expect(fs.readFileSync(out)).toEqual(before);
  });

  posixTest("(4) an out folder that is a symlink refuses out-bad", () => {
    const w = world();
    const link = path.join(w.root, "out-link");
    fs.symlinkSync(w.out, link);
    refused(buildTo(w, link), "out-bad", "out-bad");
    expect(fs.readdirSync(w.out)).toEqual([]);
  });

  test("(4) an <id>.mp4 already in --out refuses out-exists and keeps its bytes", () => {
    const w = world();
    const file = path.join(w.out, "home.mp4");
    fs.writeFileSync(file, "an older file");
    refused(build(w), "out-exists", "out-exists home");
    expect(fs.readFileSync(file).toString()).toBe("an older file");
    expect(fs.readdirSync(w.out)).toEqual(["home.mp4"]);
  });

  test("(4) no system ffmpeg refuses ffmpeg-missing and writes nothing", () => {
    const w = world();
    const before = contactSheet.hasSystemFfmpeg();
    const spy = jest.spyOn(contactSheet, "hasSystemFfmpeg").mockReturnValue(false);
    try {
      refused(build(w), "ffmpeg-missing");
      expect(fs.readdirSync(w.out)).toEqual([]);
    } finally {
      spy.mockRestore();
    }
    expect(contactSheet.hasSystemFfmpeg()).toBe(before);
  });
});

// ── (7) and (8) check ──────────────────────────────────────────────────────────────────

describe("check", () => {
  ffTest("(7) check passes a clean build and writes nothing", () => {
    const w = world();
    expect(build(w).code).toBe(0);
    const outSnap = snap(w.out);
    const pngSnap = snap(w.png);
    const r = check(w);
    expect([r.code, r.out, r.err]).toEqual([0, `PASS flicker home\n`, ""]);
    expect([snap(w.out), snap(w.png)]).toEqual([outSnap, pngSnap]);
  });

  ffTest("(7) held frames that differ only outside the strip pass", () => {
    const w = world([oneScreen([{ png: "dark.png", seconds: 0.5 }])]);
    takesMp4(path.join(w.out, "home.mp4"), [{ seconds: 0.5, box: { y: 100, frame: 7 } }]);
    const r = check(w);
    expect([r.code, r.out]).toEqual([0, "PASS flicker home\n"]);
  });

  test.each([
    ["screen-empty", oneScreen([])],
    ["strip-bad", { ...oneScreen([{ png: "dark.png", seconds: 0.5 }]), flicker_strip_y: H }],
  ])("(7) check runs the spec and screen refusals: %s exits 2 before any mp4 is decoded", (code, screen) => {
    const w = world();
    const spec = respec(w, specJson([screen]));
    const r = check({ ...w, spec });
    refused(r, code);
    expect(r.out).not.toContain("PASS");
  });

  test("(7) a screen with no mp4 in --mp4 refuses mp4-missing", () => {
    const w = world();
    refused(check(w), "mp4-missing", "mp4-missing home");
  });

  test("(7) with no system ffmpeg, a screen with no mp4 in --mp4 still refuses mp4-missing", () => {
    const w = world();
    // the mp4 is looked for before the ffmpeg lookup: the answer does not wait for ffmpeg
    const spy = jest.spyOn(contactSheet, "hasSystemFfmpeg").mockReturnValue(false);
    try {
      const r = check(w);
      expect(r.err.split(" ")[0]).toBe("mp4-missing");
      refused(r, "mp4-missing", "mp4-missing home");
    } finally {
      spy.mockRestore();
    }
  });

  ffTest("(7) an mp4 that is cut short, and a text file, refuse mp4-bad", () => {
    const w = world([oneScreen([{ png: "dark.png", seconds: 0.5 }])]);
    takesMp4(path.join(w.root, "whole.mp4"), [{ seconds: 0.5 }]);
    const file = path.join(w.out, "home.mp4");
    fs.writeFileSync(file, fs.readFileSync(path.join(w.root, "whole.mp4")).subarray(0, 64));
    refused(check(w), "mp4-bad", "mp4-bad home");
    fs.writeFileSync(file, "a text file named mp4");
    const r = check(w);
    refused(r, "mp4-bad", "mp4-bad home");
    expect(r.out).not.toContain("PASS");
  });

  ffTest("(8) a hold with a frame changed inside the strip fails", () => {
    const w = world();
    takesMp4(path.join(w.out, "home.mp4"), [
      { seconds: 0.5, box: { y: STRIP + 10, frame: 7 } },
      { seconds: 0.1 },
      { seconds: 0.4 },
    ]);
    const r = check(w);
    expect(r.code).toBe(1);
    const m = r.out.match(/^FAIL flicker home step 0 frame 7 changed (\d+)\n$/m);
    expect(m).not.toBeNull();
    expect(Number(m?.[1])).toBeGreaterThan(0);
    expect(r.out).not.toContain("PASS");
  });

  ffTest("(8) a step of exactly 0.3 s is a hold: a planted frame in it fails", () => {
    const w = world([oneScreen([{ png: "dark.png", seconds: 0.3 }])]);
    takesMp4(path.join(w.out, "home.mp4"), [{ seconds: 0.3, box: { y: STRIP + 10, frame: 4 } }]);
    const r = check(w);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/^FAIL flicker home step 0 frame 4 changed \d+\n$/);
  });

  ffTest("(8) a step of 0.2 s is not a hold: a planted frame in it gives no hold FAIL", () => {
    const w = world([oneScreen([{ png: "dark.png", seconds: 0.2 }])]);
    takesMp4(path.join(w.out, "home.mp4"), [{ seconds: 0.2, box: { y: STRIP + 10, frame: 3 } }]);
    const r = check(w);
    expect(r.code).toBe(0);
    expect(r.out).toBe("PASS flicker home\n");
  });

  ffTest("(8) an mp4 of another frame count, size or rate fails on shape", () => {
    const w = world();
    const file = path.join(w.out, "home.mp4");
    const run = (takes: Parameters<typeof takesMp4>[1], o: Parameters<typeof takesMp4>[2], word: string): void => {
      fs.rmSync(file, { force: true });
      takesMp4(file, takes, o);
      const r = check(w);
      expect(r.code).toBe(1);
      expect(r.out).toContain(`FAIL shape home ${word}\n`);
      expect(r.out).not.toContain("PASS");
    };
    run([{ seconds: 0.6 }, { seconds: 0.1 }, { seconds: 0.4 }], {}, "frames");
    run([{ seconds: 0.5 }, { seconds: 0.1 }, { seconds: 0.4 }], { w: W - 2 }, "size");
    // 15 + 3 + 12 frames at 25 fps: only the rate differs
    run([{ seconds: 0.6 }, { seconds: 0.12 }, { seconds: 0.48 }], { fps: 25 }, "fps");
  });

  test("(8) the rule on luma strips: one changed byte in a hold is a fault, from the second frame on", () => {
    const same = new Uint8Array(60).fill(100);
    const changed = Uint8Array.from(same);
    changed[31] = 101;
    expect(flickerFaults([{ frames: [same, same, same, same], source: same, seconds: 0.5, moves: false }])).toEqual([]);
    // the third frame alone is changed: a compare of the first two frames only would pass it
    expect(flickerFaults([{ frames: [same, same, changed, same], source: same, seconds: 0.5, moves: false }])).toEqual([{ kind: "frame", step: 0, frame: 2, changed: 1 }]);
    expect(flickerFaults([{ frames: [same, changed, same], source: same, seconds: 0.5, moves: false }])).toEqual([{ kind: "frame", step: 0, frame: 1, changed: 1 }]);
    // 0.3 s at 30 fps is a hold of 9 frames; 0.2 s is not a hold
    expect(HOLD_MIN_S).toBe(0.3);
    expect(flickerFaults([{ frames: [same, ...Array.from({ length: 8 }, () => changed)], source: same, seconds: 0.3, moves: false }])).toEqual([{ kind: "frame", step: 0, frame: 1, changed: 1 }]);
    expect(flickerFaults([{ frames: [same, changed], source: same, seconds: 0.2, moves: false }])).toEqual([]);
  });
});

// ── (9) the PNG rule between holds ─────────────────────────────────────────────────────

describe("(9) the PNG rule between holds", () => {
  const hold = (source: Uint8Array, extra: Partial<{ seconds: number; moves: boolean }> = {}): RuleStepLike => ({ frames: [source], source, seconds: 0.5, moves: false, ...extra });

  test("(9) two holds in a row whose source strips differ fail; only a step marked moves between them ends the pair", () => {
    const a = new Uint8Array(60).fill(100);
    const b = Uint8Array.from(a);
    b[10] = 140;
    b[11] = 140;
    const pair = [{ kind: "png-pair", first: 0, second: 1, changed: 2 }];
    expect(flickerFaults([hold(a), hold(b)])).toEqual(pair);
    // the mark on a hold is not read by the pair rule: nothing sits between the two holds
    expect(flickerFaults([hold(a), hold(b, { moves: true })])).toEqual(pair);
    expect(flickerFaults([hold(a, { moves: true }), hold(b)])).toEqual(pair);
    expect(flickerFaults([hold(a, { moves: true }), hold(b, { moves: true })])).toEqual(pair);
    // a short step not marked moves keeps the run
    expect(flickerFaults([hold(a), hold(b, { seconds: 0.2 }), hold(b)])).toEqual([{ kind: "png-pair", first: 0, second: 2, changed: 2 }]);
    expect(flickerFaults([hold(a), hold(b, { seconds: 0.2, moves: true }), hold(b)])).toEqual([]);
    // three holds that agree pass
    expect(flickerFaults([hold(a), hold(a), hold(a)])).toEqual([]);
    // a hold marked moves still holds still frame after frame, and is compared with the next hold
    expect(flickerFaults([{ frames: [a, b], source: b, seconds: 0.5, moves: true }, hold(a)])).toEqual([
      { kind: "frame", step: 0, frame: 1, changed: 2 },
      ...pair,
    ]);
    // until a step marked moves sits between them
    expect(flickerFaults([{ frames: [a, b], source: b, seconds: 0.5, moves: true }, hold(a, { seconds: 0.2, moves: true }), hold(a)])).toEqual([{ kind: "frame", step: 0, frame: 1, changed: 2 }]);
  });

  test("(9) two PNGs that differ only outside the strip pass; a block inside it fails", () => {
    const w0 = world();
    const dark = fs.readFileSync(path.join(w0.png, "dark.png"));
    const twin = fs.readFileSync(path.join(w0.png, "twin.png"));
    const offstrip = fs.readFileSync(path.join(w0.png, "offstrip.png"));
    const strips = [dark, twin, offstrip].map(stripOf);
    expect(strips[0]).toEqual(strips[2]);
    expect(strips[0]).not.toEqual(strips[1]);
    expect(flickerFaults([hold(strips[0]), hold(strips[2])])).toEqual([]);
    const faults = flickerFaults([hold(strips[0]), hold(strips[1])]);
    expect(faults[0]).toMatchObject({ kind: "png-pair", first: 0, second: 1 });
    expect((faults[0] as { changed: number }).changed).toBe(800);
  });

  ffTest("(9) a build of two holds with different strips fails on the png pair; with a moves step between them it passes", () => {
    const w = world();
    const file = path.join(w.out, "home.mp4");
    const run = (steps: Any[]): CliResult => {
      fs.rmSync(file, { force: true });
      const spec = respec(w, specJson([oneScreen(steps)]));
      const built = build(w, [], spec);
      expect(built.code).toBe(0);
      return check({ ...w, spec });
    };
    const pair = run([{ png: "dark.png", seconds: 0.5 }, { png: "twin.png", seconds: 0.4 }]);
    // each mp4 hold passes: the fault names the two PNGs, not a frame
    expect(pair.code).toBe(1);
    expect(pair.out).toMatch(/^FAIL flicker home png-pair 0-1 changed \d+\n$/);
    expect(pair.out).not.toContain("step ");
    // a mark on one of the two holds does not end the run: they are still a pair
    for (const steps of [
      [{ png: "dark.png", seconds: 0.5 }, { png: "twin.png", seconds: 0.4, moves: true }],
      [{ png: "dark.png", seconds: 0.5, moves: true }, { png: "twin.png", seconds: 0.4 }],
    ]) {
      const marked = run(steps);
      expect(marked.code).toBe(1);
      expect(marked.out).toMatch(/^FAIL flicker home png-pair 0-1 changed \d+\n$/);
    }
    expect(run([{ png: "dark.png", seconds: 0.5 }, { png: "twin.png", seconds: 0.2, moves: true }, { png: "twin.png", seconds: 0.4 }]).out).toBe("PASS flicker home\n");
    // a 0.2 s step not marked moves keeps the run
    const kept = run([{ png: "dark.png", seconds: 0.5 }, { png: "warm.png", seconds: 0.2 }, { png: "twin.png", seconds: 0.4 }]);
    expect(kept.code).toBe(1);
    expect(kept.out).toMatch(/^FAIL flicker home png-pair 0-2 changed \d+\n$/);
    const off = run([{ png: "dark.png", seconds: 0.5 }, { png: "offstrip.png", seconds: 0.4 }]);
    expect([off.code, off.out]).toEqual([0, "PASS flicker home\n"]);
  });
});

type RuleStepLike = { frames: Uint8Array[]; source: Uint8Array; seconds: number; moves: boolean };

// ── (10) the watermark ─────────────────────────────────────────────────────────────────

describe("(10) the watermark", () => {
  const PW = 120;
  const PH = 36;
  const PX = W - PW - 28;
  const beats = [screenBeat("home", true)];

  ffTest("(10) an opaque pill is on each frame at width - w - 28, 16, and check passes", () => {
    const w = world([HOME()], beats);
    const r = build(w, ["--watermark", pill(w.root, PW, PH, LIGHT)]);
    expect([r.code, r.err]).toEqual([0, ""]);
    expect(fs.readdirSync(w.out)).toEqual(["home.mp4"]);
    const frames = framesRgb(path.join(w.out, "home.mp4"));
    expect(frames).toHaveLength(30);
    for (const f of frames) {
      const mean = boxMean(f, PX + 4, 16 + 4, PX + PW - 4, 16 + PH - 4);
      for (let c = 0; c < 3; c++) expect(Math.abs(mean[c] - LIGHT[c])).toBeLessThanOrEqual(6);
    }
    expect(check(w)).toEqual({ code: 0, out: "PASS flicker home\n", err: "" });
  });

  ffTest("(10) a half-alpha pill blends the step colour and the pill colour", () => {
    const w = world([oneScreen([{ png: "light.png", seconds: 0.5 }])], beats);
    expect(build(w, ["--watermark", pill(w.root, PW, PH, [255, 255, 255], 128)]).code).toBe(0);
    const frames = framesRgb(path.join(w.out, "home.mp4"));
    expect(frames).toHaveLength(15);
    for (const f of frames) {
      const mean = boxMean(f, PX + 4, 16 + 4, PX + PW - 4, 16 + PH - 4);
      for (let c = 0; c < 3; c++) {
        expect(mean[c]).toBeGreaterThan(0 + 30);
        expect(mean[c]).toBeLessThan(255 - 30);
      }
    }
  });

  test.each([
    ["not a PNG", (w: World) => writeSpecText(w, "not a picture")],
    ["wider than width - 28", (w: World) => pill(w.root, W - 28 + 1, 20, LIGHT)],
    ["taller than height - 16", (w: World) => pill(w.root, 20, H - 16 + 1, LIGHT)],
  ])("(10) a watermark that is %s refuses watermark-bad", (_name, fileOf) => {
    const w = world([HOME()], beats);
    refused(build(w, ["--watermark", fileOf(w)]), "watermark-bad", "watermark-bad");
    expect(fs.readdirSync(w.out)).toEqual([]);
  });

  test.each([
    ["false", false],
    ["no key", undefined],
  ])("(10) with --watermark, a screen beat with watermark %s refuses watermark-clash", (_name, flag) => {
    const w = world([HOME()], [screenBeat("home", flag)]);
    refused(build(w, ["--watermark", pill(w.root, PW, PH, LIGHT)]), "watermark-clash", "watermark-clash home");
    expect(fs.readdirSync(w.out)).toEqual([]);
  });

  test("(10) without --watermark, a screen beat with watermark true refuses watermark-missing", () => {
    const w = world([HOME()], beats);
    refused(build(w), "watermark-missing", "watermark-missing home");
    expect(fs.readdirSync(w.out)).toEqual([]);
  });

  test.each([
    ["with --watermark", true],
    ["without --watermark", false],
  ])("(10) two screen beats of one screen with mixed flags refuse watermark-mixed, %s", (_name, withPill) => {
    const w = world([HOME()], [screenBeat("home", true), { ...screenBeat("home"), n: 2 }]);
    refused(build(w, withPill ? ["--watermark", pill(w.root, PW, PH, LIGHT)] : []), "watermark-mixed", "watermark-mixed home");
    expect(fs.readdirSync(w.out)).toEqual([]);
  });

  test("(10) a screen beat whose watermark is not a boolean refuses spec-invalid", () => {
    const w = world([HOME()], [screenBeat("home", "yes" as unknown as boolean)]);
    refused(build(w), "spec-invalid", "watermark");
    expect(fs.readdirSync(w.out)).toEqual([]);
  });

  test("(10) a flag on another screen, or on a beat of another kind, is not read for this screen", () => {
    const two = [HOME(), { ...oneScreen([{ png: "dark.png", seconds: 0.5 }]), id: "away" }];
    // home has no screen beat: without --watermark nothing asks for the pill
    const w = world(two, [{ ...CARD }, { ...CARD, n: 2, watermark: true }]);
    expect(build(w).err).not.toMatch(/watermark-(missing|clash|mixed)/);
    const v = world(two, [screenBeat("away", true)]);
    expect(build(v).err).not.toContain("watermark-missing home");
    expect(build(v).err).toContain("watermark-missing away");
  });
});

// ── (11) the doc ───────────────────────────────────────────────────────────────────────

describe("(11) the doc and usage", () => {
  const read = (file: string): string => fs.readFileSync(path.join(REPO, file), "utf8").replace(/\r\n/g, "\n");
  const codes = [
    "usage", "spec-invalid", "spec-not-passed", "screen-empty", "screen-id-bad", "step-bad", "png-path", "strip-bad",
    "png-missing", "png-bad", "png-size", "size-bad", "fps-bad", "out-inside-repo", "out-bad", "out-exists", "ffmpeg-missing",
    "encode-failed", "watermark-bad", "watermark-clash", "watermark-missing", "watermark-mixed", "mp4-missing", "mp4-bad",
    "PASS flicker", "FAIL flicker", "FAIL shape", "png-pair",
  ];

  test("(11) docs/film-screens.md names the verbs, the options, the fields, each code and the two constants", () => {
    const doc = read("docs/film-screens.md");
    const missing = ["film:screens build", "film:screens check", "--spec", "--png", "--out", "--mp4", "--watermark", "steps", "png", "seconds", "moves", "flicker_strip_y", "car_text", ...codes]
      .filter((word) => !doc.includes(word))
      .concat([`STRIP_H = ${STRIP_H}`, `HOLD_MIN_S = ${HOLD_MIN_S}`, "a half rounds up", "decodePng", "libx264", "-qp 14", "-preset slow", "-bf 0", "yuv420p", "-force_key_frames", "inset_screen", "Not in this ticket", "reads as false"].filter((word) => !doc.includes(word)));
    expect(missing).toEqual([]);
    // the usage header of the tool: one line per option
    const tool = read("tools/filmScreens.ts");
    for (const opt of ["--spec", "--png", "--out", "--watermark", "--mp4"]) expect(tool.match(new RegExp(`^ \\*   ${opt} <`, "gm"))).toHaveLength(1);
  });

  test("(11) the doc and the tool hold no every, always or never claim", () => {
    for (const file of ["docs/film-screens.md", "video/filmScreens.ts", "tools/filmScreens.ts"]) {
      expect(read(file)).not.toMatch(/\b(every|always|never)\b/i);
    }
  });

  test("(11) docs/film-spec.md hands the screens[] rules to docs/film-screens.md and names no ticket for screen text", () => {
    const doc = read("docs/film-spec.md");
    expect(doc).not.toContain("a69-film-screens");
    const lines = doc.split("\n");
    const watermarkLine = lines.find((l) => l.startsWith("  - `watermark`"));
    expect(watermarkLine).toContain("film:screens build");
    expect(watermarkLine).toContain("film:spec check");
    expect(watermarkLine).not.toContain("later ticket");
    const from = lines.findIndex((l) => l.startsWith("- `screens[]`"));
    const screensLines = lines.slice(from, lines.findIndex((l, i) => i > from && l.startsWith("- `cars[]`"))).join("\n");
    expect(screensLines).toContain("docs/film-screens.md");
    expect(screensLines).not.toContain("later ticket");
    const text = doc.slice(doc.indexOf("### App screen text"), doc.indexOf("- `car` names"));
    expect(text).toContain("car_text");
    expect(text).not.toMatch(/required|a69-film-screens|later ticket/);
    expect(text).toContain("optional");
    const notIn = doc.slice(doc.indexOf("## Not in this check"));
    expect(notIn).toContain("reading app screen text from the screen harness");
    expect(notIn).toContain("open gap");
    expect(notIn).not.toMatch(/screen harness \(a[0-9]/);
  });
});
