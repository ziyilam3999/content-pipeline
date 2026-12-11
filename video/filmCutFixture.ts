/**
 * Test fixture for film:cut — a made-up film made at run time under the OS temp folder: a film
 * spec of four beats (a card, a clip with a caption, a screen, a clip with the pill), small
 * clips by the system ffmpeg, a screen mp4 by film:screens build, the PNGs of the logo, the pill
 * and the caption, and made-up spend lines and clip look records. The paid clip gate runs before
 * any video is read, so its cases take clips of made-up bytes and need no ffmpeg. No file of a
 * real film and no clip file lives in the repo.
 */

import { spawnSync } from "child_process";
import * as crypto from "crypto";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import * as zlib from "zlib";

import { outcomeLine, writeClipLook, writeLines } from "./clipEditFixture";
import { resolveSystemFfmpeg } from "./contactSheet";
import { checkFilmSpec } from "./filmSpec";
import { SCREENS_ENCODE, runFilmScreens, stepFrames } from "./filmScreens";

type Any = Record<string, any>;
export type Rgb = [number, number, number];

/** The made-up film: small, so the encode at preset slow stays short. */
export const FILM = Object.freeze({ slug: "made-up-film", width: 320, height: 568, fps: 10 });
/** The colours of the world: the clips, the two steps of the screen, the logo, the pill, the caption block. */
export const COLOURS = Object.freeze({
  clip1: [32, 64, 192] as Rgb,
  clip2: [192, 64, 32] as Rgb,
  clip3: [32, 160, 64] as Rgb,
  dark: [32, 48, 64] as Rgb,
  warm: [200, 120, 40] as Rgb,
  pill: [250, 250, 250] as Rgb,
  caption: [255, 0, 0] as Rgb,
});
/** The size of the pill PNG; it sits at x = width - w - 28, y = 16. */
export const PILL = Object.freeze({ w: 120, h: 36 });
/** The opaque block of the caption PNG; the rest of that PNG is transparent. */
export const CAPTION_BOX = Object.freeze({ x: 20, y: 300, w: 100, h: 60 });
export const LOGO = Object.freeze({ w: 80, h: 40 });

const toHex = (c: Rgb): string => `0x${c.map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase()}`;

// ── the rule of the ffmpeg cases ────────────────────────────────────────────────────────

/**
 * The rule of the ffmpeg cases of the film:cut tests, a function of the platform and of whether
 * the system ffmpeg is present. It throws on linux without the system ffmpeg: there the cases
 * have to run, and a skip would hide that they did not. On another platform it throws nowhere.
 */
export function needFfmpeg(platform: string, ffmpegPresent: boolean): void {
  if (platform === "linux" && !ffmpegPresent) {
    throw new Error("the system ffmpeg is missing on linux: the ffmpeg cases of film:cut have to run there, not skip");
  }
}

/** Why the ffmpeg cases are skipped on this machine (win32, or no system ffmpeg off linux); null when they run. */
export function ffmpegSkipReason(platform: string, ffmpegPresent: boolean): string | null {
  needFfmpeg(platform, ffmpegPresent);
  if (platform === "win32") return "win32";
  return ffmpegPresent ? null : "no-system-ffmpeg";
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
export function pngBytes(w: number, h: number, bitDepth: number, colorType: number, interlace: number, raw: Buffer, extra: Buffer[] = []): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = bitDepth;
  ihdr[9] = colorType;
  ihdr[12] = interlace;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), ...extra, chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

/** An 8-bit RGB or RGBA picture (RGBA when the first pixel has a fourth value). */
function picture(w: number, h: number, pixel: (x: number, y: number) => number[]): Buffer {
  const ch = pixel(0, 0).length;
  const row = 1 + w * ch;
  const raw = Buffer.alloc(h * row);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) raw.set(pixel(x, y), y * row + 1 + x * ch);
  }
  return pngBytes(w, h, 8, ch === 4 ? 6 : 2, 0, raw);
}

export const flatPng = (w: number, h: number, c: Rgb): Buffer => picture(w, h, () => [...c]);

export const sha = (b: Buffer | string): string => crypto.createHash("sha256").update(b).digest("hex");
export const shaFile = (file: string): string => sha(fs.readFileSync(file));

// ── the film spec ──────────────────────────────────────────────────────────────────────

const STILLS = (): Any[] => [
  {
    id: "still-1",
    scene: "no-car",
    place: "other",
    cars: [],
    people: [],
    prompt: "A made-up picture. No licence plate is visible on any car; no brand logos, badges or readable text anywhere",
    price_usd: 0,
  },
];

const clipItem = (id: string, seconds: number): Any => ({
  id,
  start_still: "still-1",
  place: "other",
  cars: [],
  people: [],
  prompt: `One continuous shot of a made-up scene (${id}).`,
  seconds,
  model: "made-up-model",
  price_usd: 0,
});

/** The four beats of the world: a card, a clip with a caption, a screen, a clip with the pill. 20 frames at 10 fps. */
export const BASE_BEATS = (): Any[] => [
  { n: 1, kind: "card", seconds: 0.5 },
  { n: 2, kind: "clip", source: "clip-1", seconds: 0.6, caption: "cap-1" },
  { n: 3, kind: "screen", source: "home", seconds: 0.4 },
  { n: 4, kind: "clip", source: "clip-2", seconds: 0.5, watermark: true },
];

/** A spec with no screen beat: a card and a clip. */
export const NO_SCREEN_BEATS = (): Any[] => [BASE_BEATS()[0], BASE_BEATS()[1]];

/** The screen of the world: two held steps of 0.2 s, 4 frames at 10 fps. */
export const HOME = (): Any => ({ id: "home", flicker_strip_y: 400, steps: [{ png: "dark.png", seconds: 0.2 }, { png: "warm.png", seconds: 0.2 }] });

/** A film spec of made-up values; a spec film:spec check passes. */
export function specJson(o: { beats?: Any[]; screens?: Any[]; film?: Any } = {}): Any {
  return {
    schema: "film-spec/1",
    film: { slug: FILM.slug, width: FILM.width, height: FILM.height, fps: FILM.fps, max_seconds: 60, ...o.film },
    budget: { ledger: "made-up-spend.jsonl", cap_usd: 1, reserve_usd: 0 },
    beats: o.beats ?? BASE_BEATS(),
    lines: [],
    captions: [{ id: "cap-1", text: "Made up caption" }],
    stills: STILLS(),
    clips: [clipItem("clip-1", 2), clipItem("clip-2", 2), clipItem("clip-3", 2), clipItem("short", 0.4)],
    screens: o.screens ?? [HOME()],
    cars: [],
    facts: [],
  };
}

// ── the world ──────────────────────────────────────────────────────────────────────────

export interface CutWorld {
  root: string;
  /** The path and the value of the four-beat spec. */
  spec: string;
  specValue: Any;
  clips: string;
  screens: string;
  captions: string;
  look: string;
  spend: string;
  /** The folder of the step PNGs of the screen. */
  png: string;
  /** spend/outcomes.jsonl, as makeClips and paperClips last wrote it. */
  spendFile: string;
  logo: string;
  pill: string;
  caption: string;
  /** Two empty folders, ready as --out. */
  out: string;
  out2: string;
  /** The sha256 of each made clip file, by file name. */
  clipSha: Record<string, string>;
}

/**
 * The folders of a world, the four-beat spec (or the beats and screens given), the step PNGs,
 * the logo, the pill and the caption PNG. No clip and no screen mp4: makeClips needs the system
 * ffmpeg, paperClips writes clips of made-up bytes for the cases that stop before a probe.
 */
export function makeWorld(o: { beats?: Any[]; screens?: Any[]; film?: Any } = {}): CutWorld {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "a69-film-cut-"));
  const dir = (name: string): string => {
    const d = path.join(root, name);
    fs.mkdirSync(d);
    return d;
  };
  const clips = dir("clips");
  const screens = dir("screens");
  const captions = dir("captions");
  const look = dir("look");
  const spend = dir("spend");
  const png = dir("png");
  const out = dir("out");
  const out2 = dir("out2");
  fs.writeFileSync(path.join(png, "dark.png"), flatPng(FILM.width, FILM.height, COLOURS.dark));
  fs.writeFileSync(path.join(png, "warm.png"), flatPng(FILM.width, FILM.height, COLOURS.warm));
  const logo = path.join(root, "logo.png");
  fs.writeFileSync(logo, flatPng(LOGO.w, LOGO.h, COLOURS.dark));
  const pill = path.join(root, "pill.png");
  fs.writeFileSync(pill, picture(PILL.w, PILL.h, () => [...COLOURS.pill, 255]));
  const caption = path.join(captions, "cap-1.png");
  fs.writeFileSync(caption, picture(FILM.width, FILM.height, (x, y) => (x >= CAPTION_BOX.x && x < CAPTION_BOX.x + CAPTION_BOX.w && y >= CAPTION_BOX.y && y < CAPTION_BOX.y + CAPTION_BOX.h ? [...COLOURS.caption, 255] : [0, 0, 0, 0])));
  const specValue = specJson(o);
  const faults = checkFilmSpec(specValue);
  if (faults.length > 0) throw new Error(`the made-up spec does not pass film:spec check: ${faults.join(" | ")}`);
  const spec = writeJson(path.join(root, "film-spec.json"), specValue);
  return { root, spec, specValue, clips, screens, captions, look, spend, png, spendFile: path.join(spend, "outcomes.jsonl"), logo, pill, caption, out, out2, clipSha: {} };
}

export function writeJson(file: string, value: unknown): string {
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
  return file;
}

let specCount = 0;

/** Another spec value written into the folder of the world; the tests change it from specValue. */
export function respec(w: CutWorld, value: Any): string {
  return writeJson(path.join(w.root, `spec-${++specCount}.json`), value);
}

/** The spec of the world with a copy of `beats`. */
export const withBeats = (w: CutWorld, beats: Any[]): Any => ({ ...w.specValue, beats });

function writePapers(w: CutWorld, shas: Record<string, string>): void {
  writeLines(w.spend, "outcomes.jsonl", Object.values(shas).map((s) => outcomeLine(s)));
  for (const s of Object.values(shas)) writeClipLook(w.look, s);
  w.clipSha = { ...w.clipSha, ...shas };
}

/** A small clip of a noisy flat colour, 240x400 at 24 fps by default; returns its sha256. */
export function makeClip(file: string, c: Rgb, seconds: number, o: { w?: number; h?: number; fps?: number } = {}): string {
  const { w = 240, h = 400, fps = 24 } = o;
  const res = spawnSync(
    resolveSystemFfmpeg(),
    ["-y", "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", `color=c=${toHex(c)}:s=${w}x${h}:r=${fps}:d=${seconds}`, "-vf", "noise=alls=12:allf=t+u", "-c:v", "libx264", "-pix_fmt", "yuv420p", file],
    { encoding: "utf8" },
  );
  if (res.status !== 0) throw new Error(`the fixture clip ${file} was not made: ${res.stderr}`);
  return shaFile(file);
}

/**
 * A clip of the lavfi test pattern testsrc2, 240x400 at 24 fps by default: its left and its
 * right side differ, so its flip is another picture (a clip of makeClip, a flat colour plus
 * noise, looks the same flipped). With `qp` the clip is encoded by libx264 at that fixed QP
 * (0 is lossless); returns its sha256.
 */
export function makePatternClip(file: string, seconds: number, o: { w?: number; h?: number; fps?: number; qp?: number } = {}): string {
  const { w = 240, h = 400, fps = 24 } = o;
  const encode = o.qp === undefined ? [] : ["-qp", String(o.qp)];
  const res = spawnSync(resolveSystemFfmpeg(), ["-y", "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", `testsrc2=s=${w}x${h}:r=${fps}:d=${seconds}`, "-an", "-c:v", "libx264", ...encode, "-pix_fmt", "yuv420p", file], { encoding: "utf8" });
  if (res.status !== 0) throw new Error(`the fixture pattern clip ${file} was not made: ${res.stderr}`);
  return shaFile(file);
}

/**
 * The left-right flip of an mp4 by the ffmpeg filter hflip, encoded by libx264 in yuv420p
 * (lossless at `qp` 0): `vf` is put after hflip when given (scale, for a clip of another size),
 * and `frames` keeps the first frames alone; returns the sha256 of the clip written.
 */
export function makeFlip(src: string, out: string, o: { vf?: string; frames?: number; qp?: number } = {}): string {
  const encode = o.qp === undefined ? [] : ["-qp", String(o.qp)];
  const res = spawnSync(
    resolveSystemFfmpeg(),
    ["-y", "-hide_banner", "-loglevel", "error", "-i", src, "-vf", ["hflip", o.vf].filter((f) => f !== undefined).join(","), ...(o.frames === undefined ? [] : ["-frames:v", String(o.frames)]), "-an", "-c:v", "libx264", ...encode, "-pix_fmt", "yuv420p", out],
    { encoding: "utf8" },
  );
  if (res.status !== 0) throw new Error(`the fixture flip ${out} was not made: ${res.stderr}`);
  return shaFile(out);
}

/** An mp4 encoded again by libx264 in yuv420p, its frames as they are (lossless at `qp` 0); returns the sha256 of the clip written. */
export function makeReencode(src: string, out: string, o: { qp?: number } = {}): string {
  const encode = o.qp === undefined ? [] : ["-qp", String(o.qp)];
  const res = spawnSync(resolveSystemFfmpeg(), ["-y", "-hide_banner", "-loglevel", "error", "-i", src, "-an", "-c:v", "libx264", ...encode, "-pix_fmt", "yuv420p", out], { encoding: "utf8" });
  if (res.status !== 0) throw new Error(`the fixture re-encode ${out} was not made: ${res.stderr}`);
  return shaFile(out);
}

/**
 * The clips of the world by the system ffmpeg: clip-1 (2 s, three times the 0.6 s of its
 * beat), clip-2, clip-3 of other colours, and short (0.4 s, under any beat). Each gets a made-up
 * outcome line in spend/outcomes.jsonl and a passing clip look record.
 */
export function makeClips(w: CutWorld): void {
  const shas: Record<string, string> = {
    "clip-1.mp4": makeClip(path.join(w.clips, "clip-1.mp4"), COLOURS.clip1, 2),
    "clip-2.mp4": makeClip(path.join(w.clips, "clip-2.mp4"), COLOURS.clip2, 2),
    "clip-3.mp4": makeClip(path.join(w.clips, "clip-3.mp4"), COLOURS.clip3, 2),
    "short.mp4": makeClip(path.join(w.clips, "short.mp4"), COLOURS.clip1, 0.4),
  };
  writePapers(w, shas);
}

/** The same four clips as bytes that are not a video, with the same papers: for the cases that stop before a probe. */
export function paperClips(w: CutWorld): void {
  const shas: Record<string, string> = {};
  for (const name of ["clip-1.mp4", "clip-2.mp4", "clip-3.mp4", "short.mp4"]) {
    const text = `made-up bytes of ${name}, not a video`;
    fs.writeFileSync(path.join(w.clips, name), text);
    shas[name] = sha(text);
  }
  writePapers(w, shas);
}

/**
 * The screen mp4s of a spec by film:screens build, into a folder (the folder of the world by
 * default). With `qp` the encode is the film:screens way at that QP instead.
 */
export function buildScreens(w: CutWorld, specValue: Any = w.specValue, out: string = w.screens, o: { qp?: number } = {}): void {
  fs.mkdirSync(out, { recursive: true });
  if (o.qp === undefined) {
    const r = runFilmScreens(["build", "--spec", respec(w, specValue), "--png", w.png, "--out", out]);
    if (r.code !== 0) throw new Error(`the fixture screen was not built: ${r.err}`);
    return;
  }
  const fps = specValue.film.fps as number;
  for (const s of specValue.screens as Any[]) {
    const steps = (s.steps as Any[]).map((st) => ({ png: st.png as string, frames: stepFrames(st.seconds as number, fps) }));
    const args: string[] = ["-y", "-hide_banner", "-loglevel", "error", "-nostdin"];
    for (const st of steps) args.push("-loop", "1", "-framerate", String(fps), "-t", ((st.frames + 1) / fps).toFixed(6), "-i", path.join(w.png, st.png));
    const graph = steps.map((st, i) => `[${i}:v]trim=end_frame=${st.frames},setpts=PTS-STARTPTS,setsar=1[v${i}]`);
    graph.push(`${steps.map((_, i) => `[v${i}]`).join("")}concat=n=${steps.length}:v=1:a=0[cat]`);
    const starts: string[] = [];
    let n = 0;
    for (const st of steps) {
      starts.push((n / fps).toFixed(6));
      n += st.frames;
    }
    const other = SCREENS_ENCODE.args.filter((a, i) => SCREENS_ENCODE.args[i - 1] !== "-qp" && a !== "-qp");
    args.push("-filter_complex", graph.join(";"), "-map", "[cat]", "-an", "-c:v", SCREENS_ENCODE.codec, "-qp", String(o.qp), ...other, "-pix_fmt", SCREENS_ENCODE.pixelFormat, SCREENS_ENCODE.keyFrameOption, starts.join(","), path.join(out, `${s.id}.mp4`));
    const res = spawnSync(resolveSystemFfmpeg(), args, { encoding: "utf8" });
    if (res.status !== 0) throw new Error(`the fixture screen at qp ${o.qp} was not built: ${res.stderr}`);
  }
}
