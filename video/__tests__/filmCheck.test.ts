/**
 * Row A69 — film:check tests: the pass run, shape and picture, the beat frames hole film:cut
 * verify leaves, the flicker rule on the final film, the spend part, the spend report and the
 * clips of the cut, the inputs that cannot be read, free and read-only, and the doc. Made-up
 * values: the worlds of video/filmCutFixture.ts (reused, not edited), made at run time under
 * the OS temp folder; the films are 320 x 568 at 10 fps. A film with one changed luma pixel is
 * made from the decoded cut picture and encoded lossless, so no other pixel moves. The cases
 * that encode or decode are skipped, with the reason in the name, on win32 and where the system
 * ffmpeg is missing off linux; on linux without it they fail instead (the CI job installs it).
 * The hostile inputs run in-process and once more through the built tool (node, tsx and
 * tools/filmCheck.ts), and that case prints each line and exit code for the PR body, except the
 * two no-ffmpeg rows (hasSystemFfmpeg spied to false), which run in-process only: the tool
 * finds the Homebrew ffmpeg before PATH. No paid call. No file of a real film is read.
 */

import { spawnSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import * as contactSheet from "../contactSheet";
import { writeLines } from "../clipEditFixture";
import { resolveProbeTool } from "../clipIntake";
import * as filmCheck from "../filmCheck";
import * as filmCut from "../filmCut";
import { verifyCut, type CliResult } from "../filmCut";
import {
  BASE_BEATS,
  FILM,
  HOME,
  buildScreens,
  ffmpegSkipReason,
  makeClips,
  makeWorld,
  needFfmpeg,
  respec,
  sha,
  shaFile,
  withBeats,
  writeJson,
  type CutWorld,
} from "../filmCutFixture";
import { stepFrames } from "../filmScreens";

jest.setTimeout(900000);

type Any = Record<string, any>;
type Line = Record<string, unknown>;

const REPO = path.resolve(__dirname, "..", "..");
const W = FILM.width;
const H = FILM.height;
const FPS = FILM.fps;
const RECORD = `${FILM.slug}.cut.json`;
const PICTURE = `${FILM.slug}.picture.mp4`;
/** The name the spec of the fixture gives budget.ledger: the spend file beside the spec. */
const LEDGER = "made-up-spend.jsonl";
/** flicker_strip_y of the fixture screens: the strip is the rows 400 to 459. */
const STRIP_Y = 400;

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

/** test.each over rows with a name, under the rule of the ffmpeg cases. */
function ffEach<T extends { name: string }>(rows: readonly T[], title: string, fn: (row: T) => void): void {
  if (SKIP !== null) rows.forEach((row) => test.skip(`${title.replace("$name", row.name)} (${SKIP})`, () => fn(row)));
  else test.each(rows)(title, fn);
}

function tmp(name: string): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), `a69-film-check-${name}-`));
  made.push(d);
  return d;
}

/** A world of the fixture, removed after the file. */
function world(o: Parameters<typeof makeWorld>[0] = {}): CutWorld {
  const w = makeWorld(o);
  made.push(w.root);
  return w;
}

function ff(args: string[]): void {
  const r = spawnSync(contactSheet.resolveSystemFfmpeg(), ["-y", "-v", "error", ...args], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`ffmpeg failed: ${r.stderr}`);
}

function loaderEnv(dir: string): NodeJS.ProcessEnv {
  if (process.platform === "darwin") return { ...process.env, DYLD_FALLBACK_LIBRARY_PATH: dir };
  if (process.platform === "linux") {
    const prev = process.env.LD_LIBRARY_PATH;
    return { ...process.env, LD_LIBRARY_PATH: prev ? `${dir}:${prev}` : dir };
  }
  return { ...process.env };
}

/** The codec types of the streams of an mp4, by the bundled ffprobe. */
function streamTypes(file: string): string[] {
  const tool = resolveProbeTool();
  const res = spawnSync(tool.bin, ["-v", "error", "-print_format", "json", "-show_streams", file], { env: loaderEnv(tool.dir), encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  if (res.status !== 0) throw new Error(`ffprobe failed: ${res.stderr}`);
  return (JSON.parse(res.stdout).streams as Any[]).map((s) => String(s.codec_type));
}

const run = (argv: string[]): CliResult => filmCheck.runFilmCheck(argv);

/** The built tool, as `npm run film:check` runs it: node, tsx and the thin CLI; its real exit code, stdout and stderr. */
function tool(argv: string[]): CliResult {
  const r = spawnSync(process.execPath, ["node_modules/tsx/dist/cli.mjs", "tools/filmCheck.ts", ...argv], { cwd: REPO, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (r.error) throw r.error;
  return { code: r.status === null ? -1 : r.status, out: r.stdout, err: r.stderr };
}

/** The argv of a run. */
const args = (spec: string, film: string, cut: string, spend: readonly string[] = []): string[] => ["--spec", spec, "--film", film, "--cut", cut, ...spend.flatMap((f) => ["--spend", f])];

// ── what a run prints ────────────────────────────────────────────────────────────────────

type Want = string | RegExp;
const fits = (line: string, want: Want): boolean => (typeof want === "string" ? line === want : want.test(line));
const outLines = (r: CliResult): string[] => r.out.trimEnd().split("\n");

/** A pass: exit 0, an empty stderr, PASS film-check last, and the whole stdout when lines are given. */
function passed(r: CliResult, lines?: string[]): void {
  expect([r.code, r.err]).toEqual([0, ""]);
  const got = outLines(r);
  expect(got[got.length - 1]).toBe("PASS film-check");
  if (lines !== undefined) expect(got).toEqual(lines);
}

/** A refusal: exit 2, nothing on stdout, a stderr line with the code word first (one line, unless `count` are named). */
function refused(r: CliResult, code: string, detail?: string, count = 1): void {
  expect([r.code, r.out]).toEqual([2, ""]);
  const lines = r.err.trimEnd().split("\n");
  expect(lines).toHaveLength(count);
  expect(lines[0].startsWith(`${code} `)).toBe(true);
  if (detail !== undefined) expect(lines[0]).toContain(detail);
  expect(r.err).not.toMatch(/\n\s+at /);
}

/** A failed run: exit 1, an empty stderr, these FAIL lines in order and no other, no PASS film-check, and the PASS lines named. */
function failed(r: CliResult, fails: readonly Want[], passes: readonly string[] = []): void {
  expect([r.code, r.err]).toEqual([1, ""]);
  const lines = outLines(r);
  const got = lines.filter((l) => l.startsWith("FAIL "));
  // a line that does not fit its want is kept as it came, so the diff names it
  expect(got.map((l, i) => (i < fails.length && fits(l, fails[i]) ? String(fails[i]) : l))).toEqual(fails.map(String));
  expect(lines).not.toContain("PASS film-check");
  for (const p of passes) expect(lines).toContain(p);
}

// ── cut folders, records and films ────────────────────────────────────────────────────────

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

/** A text file written into a folder. */
function writeText(dir: string, name: string, text: string): string {
  const file = path.join(dir, name);
  fs.writeFileSync(file, text);
  return file;
}

/** A symlink in a new temp folder. */
function linkTo(target: string, name: string): string {
  const file = path.join(tmp("link"), name);
  fs.symlinkSync(target, file);
  return file;
}

interface Refilm {
  name: string;
  /** The luma of one pixel of one frame, changed by one: [frame, x, y]. */
  pixel?: [number, number, number];
  /** Another frame rate, on the same frames. */
  rate?: number;
  vf?: string;
  /** Another QP of libx264; lossless by default. */
  qp?: number;
}

/**
 * A film made from the picture of a cut, in a new temp folder. Lossless: with no `pixel` it
 * decodes to the frames of the picture, with one it differs in that pixel alone.
 */
function refilm(picture: string, o: Refilm): string {
  const out = path.join(tmp("refilm"), `${o.name}.mp4`);
  if (o.pixel === undefined && o.rate === undefined) {
    ff(["-i", picture, ...(o.vf === undefined ? [] : ["-vf", o.vf]), "-c:v", "libx264", "-qp", String(o.qp ?? 0), "-pix_fmt", "yuv420p", out]);
    return out;
  }
  const r = spawnSync(contactSheet.resolveSystemFfmpeg(), ["-v", "error", "-i", picture, "-f", "rawvideo", "-pix_fmt", "yuv420p", "pipe:1"], { encoding: "buffer", maxBuffer: 256 * 1024 * 1024 });
  const size = (W * H * 3) / 2;
  if (r.status !== 0 || r.stdout.length === 0 || r.stdout.length % size !== 0) throw new Error(`the picture did not decode to whole frames: ${r.stderr}`);
  const raw = Buffer.from(r.stdout);
  if (o.pixel !== undefined) {
    const [f, x, y] = o.pixel;
    const i = f * size + y * W + x;
    raw[i] = raw[i] === 255 ? 254 : raw[i] + 1;
  }
  const rawFile = path.join(path.dirname(out), `${o.name}.raw`);
  fs.writeFileSync(rawFile, raw);
  ff(["-f", "rawvideo", "-pix_fmt", "yuv420p", "-s", `${W}x${H}`, "-r", String(o.rate ?? FPS), "-i", rawFile, "-c:v", "libx264", "-qp", "0", "-pix_fmt", "yuv420p", out]);
  fs.rmSync(rawFile);
  return out;
}

// ── the spend lines ──────────────────────────────────────────────────────────────────────

const TIME = "2026-01-01T00:00:00.000Z";
/** A made-up attempt id. */
const att = (n: number): string => `att-0000-4000-8000-${String(n).padStart(12, "0")}`;
const C1 = att(1);
const C2 = att(2);
const C3 = att(3);
const C4 = att(4);
const X = att(9);
const OTHER_FILE = sha("a made-up clip file that reached no film");
const FOURTH_FILE = sha("another made-up clip file");

/** A paid runway clip: an attempt line and an outcome line of one attempt_id; a test plants its faults in `over`. */
function clip(id: string, fileSha256: string, over: { attempt?: Line; outcome?: Line } = {}): Line[] {
  return [
    { kind: "attempt", attempt_id: id, time: TIME, service: "runway", cost_usd: 0.05, status: "attempted", sent: { model: "made-up-model", seconds: 5, ratio: "9:16" }, ...over.attempt },
    { kind: "outcome", attempt_id: id, time: TIME, service: "runway", cost_usd: 0.1, status: "ok", task_id: "made-up-task", file: "made-up.mp4", file_sha256: fileSha256, ...over.outcome },
  ];
}

/** A sound swap of runway:audio: a runway attempt line with sent.media_type "audio" and its ok outcome line, the sha256 of a made-up sound. */
function swap(id: string, fileSha256: string): Line[] {
  return [
    { kind: "attempt", attempt_id: id, time: TIME, service: "runway", cost_usd: 0.01, status: "attempted", sent: { model: "made-up-model", voice: "made-up-voice", media_type: "audio" } },
    { kind: "outcome", attempt_id: id, time: TIME, service: "runway", cost_usd: 0, status: "ok", task_id: "made-up-task", file: "made-up.wav", file_sha256: fileSha256 },
  ];
}

/** One outcome line of a service, of a cost in USD. */
const ledgerLine = (service: string, costUsd: number): Line => ({ kind: "outcome", attempt_id: "made-up-attempt", time: TIME, service, cost_usd: costUsd, status: "ok", file: "made-up.mp4", file_sha256: OTHER_FILE });
const jsonl = (lines: readonly Line[]): string => lines.map((l) => `${JSON.stringify(l)}\n`).join("");

/** Four paid runway clips, two of them the clips of the cut (clip-1 and clip-2): USD 0.15 each, USD 0.60 in all. */
const fourClips = (w: CutWorld): Line[] => [...clip(C1, w.clipSha["clip-1.mp4"]), ...clip(C2, w.clipSha["clip-2.mp4"]), ...clip(C3, OTHER_FILE), ...clip(C4, FOURTH_FILE)];

const ledgerOf = (w: CutWorld): string => path.join(w.root, LEDGER);
const spendIs = (w: CutWorld, lines: readonly Line[]): string => writeLines(w.root, LEDGER, [...lines]);

/** Run `fn` with the spec's spend file of the world as it is, and put it back after: its bytes, or its absence, and no lock file. */
function withLedger<T>(w: CutWorld, fn: () => T): T {
  const file = ledgerOf(w);
  const before = fs.existsSync(file) ? fs.readFileSync(file) : null;
  try {
    return fn();
  } finally {
    fs.rmSync(file, { force: true });
    if (before !== null) fs.writeFileSync(file, before);
    fs.rmSync(`${file}.lock`, { force: true });
  }
}

// ── the worlds ───────────────────────────────────────────────────────────────────────────

interface Base {
  w: CutWorld;
  cut: string;
  picture: string;
  /** The finished film: the cut picture with a silent sound track, by stream copy of the picture. */
  film: string;
}

/** The screen with a short step and a hold: dark 0.2 s (2 frames, under HOLD_MIN_S), warm 0.6 s (6 frames, a hold). */
const TAP = (): Any => ({ id: "tap", flicker_strip_y: STRIP_Y, steps: [{ png: "dark.png", seconds: 0.2 }, { png: "warm.png", seconds: 0.6 }] });
/** The screen of one hold step of 0.8 s (8 frames). */
const HOLD = (): Any => ({ id: "hold", flicker_strip_y: STRIP_Y, steps: [{ png: "warm.png", seconds: 0.8 }] });
/** Beats card 0.5 s, clip-1 0.6 s, a screen 0.8 s, clip-2 0.5 s: 24 frames. */
const TAP_BEATS = (source = "tap"): Any[] => [BASE_BEATS()[0], BASE_BEATS()[1], { n: 3, kind: "screen", source, seconds: 0.8 }, BASE_BEATS()[3]];

/** The flags of a build of a world of this file; `papers` adds the spend file and the look records of the made clips. */
const buildFlags = (w: CutWorld, spec: string, out: string, papers = true): string[] => ["build", "--spec", spec, "--clips", w.clips, "--screens", w.screens, "--out", out, ...(papers ? ["--spend", w.spendFile, "--clip-look", w.look] : []), "--captions", w.captions, "--card-logo", w.logo, "--watermark", w.pill];

/**
 * A world with its screens built (those of `built`, by default the spec's own), its clips made
 * unless `clips` is false, its cut in the out folder, and the film with its sound track beside it.
 */
function base(o: Parameters<typeof makeWorld>[0], options: { clips?: boolean; built?: Any } = {}): Base {
  const w = world(o);
  if (options.clips !== false) makeClips(w);
  buildScreens(w, options.built ?? w.specValue);
  const cut = w.out;
  const r = filmCut.runFilmCut(buildFlags(w, w.spec, cut, options.clips !== false));
  if (r.code !== 0) throw new Error(`the fixture cut was not built: ${r.err}`);
  const picture = path.join(cut, PICTURE);
  const film = path.join(tmp("film"), "film.mp4");
  ff(["-i", picture, "-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=48000", "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy", "-c:a", "aac", "-shortest", film]);
  return { w, cut, picture, film };
}

/** The worlds and the films of the file, made once. */
let B: {
  /** The four beats of the fixture: card 0.5 s, clip 0.6 s, screen 0.4 s, clip 0.5 s; 20 frames. */
  a: Base;
  /** A second cut of the same film from a copy of the spec whose beats 1 and 2 are 0.7 s and 0.4 s (7 and 4 frames); 20 frames. */
  second: string;
  /** Beats card, clip, the tap screen (0.8 s), clip; 24 frames. */
  tap: Base;
  /** The same beats with beat 3 on the one-hold screen; 24 frames. */
  hold: Base;
  /** Beats card, the tap screen, clip-1, the tap screen; 27 frames. */
  twice: Base;
  /** The fixture beats with beat 3 at 0.6 s (6 frames), on a home.mp4 of 6 frames whose steps sum to 4 frames. */
  gap: Base;
  /** A card and the home screen, no clip beat; 9 frames. */
  quiet: Base;
  /** Films made from the picture of the first world. */
  films: { wide: string; long: string; otherQp: string; same: string; rate: string; audioOnly: string; cutShort: string };
};

beforeAll(() => {
  if (SKIP !== null) return;
  const a = base({});
  spendIs(a.w, fourClips(a.w));
  const other = withBeats(a.w, BASE_BEATS().map((b) => (b.n === 1 ? { ...b, seconds: 0.7 } : b.n === 2 ? { ...b, seconds: 0.4 } : b)));
  const second = filmCut.runFilmCut(buildFlags(a.w, respec(a.w, other), a.w.out2));
  if (second.code !== 0) throw new Error(`the second fixture cut was not built: ${second.err}`);
  const tap = base({ beats: TAP_BEATS(), screens: [TAP(), HOLD()] });
  spendIs(tap.w, fourClips(tap.w));
  const hold = base({ beats: TAP_BEATS("hold"), screens: [TAP(), HOLD()] });
  spendIs(hold.w, fourClips(hold.w));
  const twice = base({ beats: [BASE_BEATS()[0], { n: 2, kind: "screen", source: "tap", seconds: 0.8 }, { ...BASE_BEATS()[1], n: 3 }, { n: 4, kind: "screen", source: "tap", seconds: 0.8 }], screens: [TAP()] });
  spendIs(twice.w, fourClips(twice.w));
  const gap = base({ beats: BASE_BEATS().map((b) => (b.n === 3 ? { ...b, seconds: 0.6 } : b)) }, { built: { ...a.w.specValue, screens: [{ ...HOME(), steps: [{ png: "dark.png", seconds: 0.2 }, { png: "warm.png", seconds: 0.4 }] }] } });
  spendIs(gap.w, fourClips(gap.w));
  const quiet = base({ beats: [BASE_BEATS()[0], BASE_BEATS()[2]] }, { clips: false });
  spendIs(quiet.w, [ledgerLine("runway", 0.1)]);
  const audioOnly = path.join(tmp("film"), "audio-only.mp4");
  ff(["-f", "lavfi", "-i", "anullsrc=channel_layout=mono:sample_rate=48000", "-t", "1", "-c:a", "aac", audioOnly]);
  const fast = path.join(tmp("film"), "faststart.mp4");
  ff(["-i", a.picture, "-c", "copy", "-movflags", "+faststart", fast]);
  const bytes = fs.readFileSync(fast);
  const cutShort = path.join(path.dirname(fast), "cut-short.mp4");
  fs.writeFileSync(cutShort, bytes.subarray(0, Math.floor(bytes.length * 0.6)));
  B = {
    a,
    second: a.w.out2,
    tap,
    hold,
    twice,
    gap,
    quiet,
    films: {
      wide: refilm(a.picture, { name: "wide", vf: `scale=${W + 16}:${H}` }),
      long: refilm(a.picture, { name: "long", vf: "tpad=stop_mode=clone:stop=1" }),
      otherQp: refilm(a.picture, { name: "other-qp", qp: 24 }),
      same: refilm(a.picture, { name: "same" }),
      rate: refilm(a.picture, { name: "rate", rate: 12 }),
      audioOnly,
      cutShort,
    },
  };
});

/** A film of the tap world with the luma of one pixel of one frame changed; made once per frame and row. */
const tappedFilms = new Map<number, string>();
function tapped(frame: number, y = STRIP_Y + 10): string {
  const key = frame * 10000 + y;
  const held = tappedFilms.get(key);
  if (held !== undefined) return held;
  const file = refilm(B.tap.picture, { name: `touched-${frame}-${y}`, pixel: [frame, 100, y] });
  tappedFilms.set(key, file);
  return file;
}

/** The picture of the hold world with one changed strip pixel in frame 12, the second frame of its hold. */
let holdTouched: string | null = null;

// ── the hostile inputs: one table for the run in-process and for the run through the built tool ──

/** One run of an arm, on a fresh state. */
interface Arm {
  argv: string[];
  code: number;
  /**
   * Exit 1: the FAIL lines, in order, and no other. Exit 0: the stdout lines it must hold. Exit
   * 2: the code word of the stderr line, and a word of its detail.
   */
  lines: Want[];
  /** The cut folder the arm ran on. */
  cut?: string;
}

interface Row {
  name: string;
  /** The arm, on a fresh state: each call makes its own copies. */
  make: () => Arm;
  /** Exit 1 only: lines that must be PASS next to the FAIL lines. */
  passes?: string[];
  /** The cut folder of the arm passes film:cut verify before the check: the hole at the base. */
  hole?: boolean;
  /** The arm needs hasSystemFfmpeg spied to false: in-process only. */
  spy?: boolean;
  /** The arm changes the spec's spend file of this world: it is put back after the run. */
  world?: () => CutWorld;
}

/** A row on a copy of the first cut whose record is edited; `film` names the film it runs on. */
const edited = (name: string, edit: (rec: Any) => void, lines: Want[], hole = true): Row => ({
  name,
  hole,
  make: () => {
    const cut = cloneCut(B.a.cut);
    editRecord(cut, edit);
    return { argv: args(B.a.w.spec, B.a.film, cut), code: 1, lines, cut };
  },
});

const sha1 = (): string => B.a.w.clipSha["clip-1.mp4"];
const sha2 = (): string => B.a.w.clipSha["clip-2.mp4"];
const NOT_IN_SPEND = (): string[] => [`FAIL spend clip 4 not-in-spend sha256=${sha2().slice(0, 12)}`];

/** A row of the first world whose spec's spend file holds `lines` in place of the four clips; `wants` may wait for the worlds. */
const spent = (name: string, lines: (w: CutWorld) => Line[], code: number, wants: Want[] | (() => Want[])): Row => ({
  name,
  world: () => B.a.w,
  make: () => {
    const w = B.a.w;
    spendIs(w, lines(w));
    return { argv: args(w.spec, B.a.film, B.a.cut), code, lines: typeof wants === "function" ? wants() : wants };
  },
});

// (2) shape and picture
const ROWS2: Row[] = [
  {
    name: "a film of another width",
    make: () => ({ argv: args(B.a.w.spec, B.films.wide, B.a.cut), code: 1, lines: [`FAIL shape width film ${W + 16} spec ${W}`, /^FAIL picture film frame=\d+$/] }),
  },
  {
    name: "a film one frame longer than the beats",
    make: () => ({ argv: args(B.a.w.spec, B.films.long, B.a.cut), code: 1, lines: ["FAIL shape frames film 21 spec 20", "FAIL picture film frames film=21 picture=20"] }),
  },
  {
    name: "a film re-encoded from the cut picture at another QP",
    make: () => ({ argv: args(B.a.w.spec, B.films.otherQp, B.a.cut), code: 1, lines: [/^FAIL picture film frame=\d+$/] }),
    passes: ["PASS shape", "PASS beats"],
  },
  {
    name: "a cut folder with one segment swapped for another of the same frame count",
    make: () => {
      const cut = cloneCut(B.a.cut);
      fs.copyFileSync(path.join(cut, "seg", "beat-4.mp4"), path.join(cut, "seg", "beat-1.mp4"));
      return { argv: args(B.a.w.spec, B.a.film, cut), code: 1, lines: ["FAIL picture FRAMES-DIFFER file=beat-1.mp4 why=sha256"], cut };
    },
  },
  {
    name: "a spec whose max_seconds is below the beat sum",
    make: () => {
      const spec = respec(B.a.w, { ...B.a.w.specValue, film: { ...B.a.w.specValue.film, max_seconds: 1 } });
      return { argv: args(spec, B.a.film, B.a.cut), code: 2, lines: ["spec-not-passed", "too-long"] };
    },
  },
  {
    name: "a cut folder with no record",
    make: () => {
      const cut = cloneCut(B.a.cut);
      fs.rmSync(path.join(cut, RECORD));
      return { argv: args(B.a.w.spec, B.a.film, cut), code: 2, lines: ["record-bad"] };
    },
  },
];

// (3) beat frames, the hole film:cut verify leaves
const ROWS3: Row[] = [
  edited("arm 1, the hole: the record gives beat 1 seven frames and beat 2 four", (rec) => {
    rec.beats[0].frames = 7;
    rec.beats[1].frames = 4;
    rec.beats[1].start_frame = 7;
  }, ["FAIL beats beat 1 frames 7 segment 5 spec 5", "FAIL beats beat 2 frames 4 segment 6 spec 6"]),
  edited("arm 2: the seconds of the record's beat 1 is 0.52", (rec) => {
    rec.beats[0].seconds = 0.52;
  }, ["FAIL beats beat 1 seconds 0.52 spec 0.5"]),
  edited("arm 3: the source of the record's beat 2 is clip-3", (rec) => {
    rec.beats[1].source = "clip-3";
  }, ["FAIL beats beat 2 source clip-3 spec clip-1"]),
  {
    name: "arm 4: a second cut of other beats, its record given the spec's sha256 and seconds",
    hole: true,
    make: () => {
      const cut = cloneCut(B.second);
      editRecord(cut, (rec) => {
        rec.spec_sha256 = shaFile(B.a.w.spec);
        rec.beats[0].seconds = 0.5;
        rec.beats[1].seconds = 0.6;
      });
      return { argv: args(B.a.w.spec, path.join(cut, PICTURE), cut), code: 1, lines: ["FAIL beats beat 1 frames 7 segment 7 spec 5", "FAIL beats beat 2 frames 4 segment 4 spec 6"], cut };
    },
  },
  {
    name: "arm 5: the same second cut with the record's frames set to 5 and 6 as well",
    hole: true,
    make: () => {
      const cut = cloneCut(B.second);
      editRecord(cut, (rec) => {
        rec.spec_sha256 = shaFile(B.a.w.spec);
        rec.beats[0].seconds = 0.5;
        rec.beats[1].seconds = 0.6;
        rec.beats[0].frames = 5;
        rec.beats[1].frames = 6;
        rec.beats[1].start_frame = 5;
      });
      return { argv: args(B.a.w.spec, path.join(cut, PICTURE), cut), code: 1, lines: ["FAIL beats beat 1 frames 5 segment 7 spec 5", "FAIL beats beat 2 frames 6 segment 4 spec 6"], cut };
    },
  },
  {
    name: "arm 6: --spec a copy of the spec with one more final newline",
    make: () => {
      const spec = writeText(B.a.w.root, "spec-newline.json", `${fs.readFileSync(B.a.w.spec, "utf8")}\n`);
      return { argv: args(spec, B.a.film, B.a.cut), code: 1, lines: ["FAIL beats spec_sha256"], cut: B.a.cut };
    },
  },
  {
    name: "arm 7: a hold screen, two frames moved in the record, one changed strip pixel in the frame the record's window skips",
    hole: true,
    make: () => {
      const cut = cloneCut(B.hold.cut);
      editRecord(cut, (rec) => {
        rec.beats[1].frames = 8;
        rec.beats[2].frames = 6;
        rec.beats[2].start_frame = 13;
      });
      // frame 12 is the second frame of the hold: the record's window, frames 13 to 18, skips it
      holdTouched ??= refilm(B.hold.picture, { name: "hold-touched", pixel: [12, 100, STRIP_Y + 10] });
      return {
        argv: args(B.hold.w.spec, holdTouched, cut),
        code: 1,
        lines: ["FAIL beats beat 2 frames 8 segment 6 spec 6", "FAIL beats beat 3 frames 6 segment 8 spec 8", "FAIL picture film frame=12", "FAIL flicker 3 step 0 frame 1 changed 1"],
        cut,
      };
    },
  },
];

// (4) the flicker rule on the final film
const ROWS4: Row[] = [
  {
    name: "one changed strip pixel in frame 2 of the hold of beat 3",
    make: () => ({ argv: args(B.tap.w.spec, tapped(15), B.tap.cut), code: 1, lines: ["FAIL picture film frame=15", "FAIL flicker 3 step 1 frame 2 changed 1"] }),
  },
  {
    name: "the same change outside the strip",
    make: () => ({ argv: args(B.tap.w.spec, tapped(15, 100), B.tap.cut), code: 1, lines: ["FAIL picture film frame=15"] }),
    passes: ["PASS flicker 3"],
  },
  {
    name: "one changed strip pixel in frame 1 of the short step of beat 3",
    make: () => ({ argv: args(B.tap.w.spec, tapped(12), B.tap.cut), code: 1, lines: ["FAIL picture film frame=12"] }),
    passes: ["PASS flicker 3"],
  },
  {
    name: "one changed strip pixel in frame 2 of the hold of the second of two screen beats",
    make: () => {
      const film = refilm(B.twice.picture, { name: "twice-touched", pixel: [23, 100, STRIP_Y + 10] });
      return { argv: args(B.twice.w.spec, film, B.twice.cut), code: 1, lines: ["FAIL picture film frame=23", "FAIL flicker 4 step 1 frame 2 changed 1"] };
    },
    passes: ["PASS flicker 2"],
  },
  {
    name: "screen steps that do not fill the beat",
    make: () => ({ argv: args(B.gap.w.spec, B.gap.film, B.gap.cut), code: 1, lines: ["FAIL flicker 3 steps 4 beat 6"] }),
  },
];

// (5) the spend part, on the world with no clip beat
/** A row of the quiet world: its spend file is left as `write` leaves it. */
const quiet = (name: string, write: (file: string) => void, code: number, wants: Want[]): Row => ({
  name,
  world: () => B.quiet.w,
  make: () => {
    const w = B.quiet.w;
    write(ledgerOf(w));
    return { argv: args(w.spec, B.quiet.film, B.quiet.cut), code, lines: wants };
  },
});
const ROWS5: Row[] = [
  quiet("a spend total one micro-USD above the cap", (f) => fs.writeFileSync(f, jsonl([ledgerLine("runway", 0.5), ledgerLine("runway", 0.5), ledgerLine("runway", 0.000001)])), 1, ["FAIL spend total usd=1.000001 cap usd=1"]),
  quiet("a spend line with no final newline", (f) => fs.writeFileSync(f, JSON.stringify(ledgerLine("runway", 0.5))), 2, ["ledger-unreadable"]),
  quiet("a spend line that is not JSON", (f) => fs.writeFileSync(f, "{ not json\n"), 2, ["ledger-unreadable"]),
  quiet("a spend line of an unknown service", (f) => fs.writeFileSync(f, jsonl([ledgerLine("made-up-service", 0.5)])), 2, ["ledger-unreadable"]),
  quiet("the lock file beside the spend file", (f) => {
    fs.writeFileSync(f, jsonl([ledgerLine("runway", 0.5)]));
    fs.writeFileSync(`${f}.lock`, "");
  }, 2, ["ledger-busy"]),
  quiet("the spend file of the spec absent", (f) => fs.rmSync(f), 2, ["ledger-missing"]),
  quiet("the spend file of the spec of 0 bytes", (f) => fs.writeFileSync(f, ""), 2, ["ledger-empty"]),
  quiet("the spend file of the spec of blank lines only", (f) => fs.writeFileSync(f, "\n\n \n"), 2, ["ledger-empty"]),
];

// (6) the spend report and the clips of the cut
const REPORT = "spend-report clips paid=4 reached=2 not-reached=2 not-reached usd=0.3 clips usd=0.6 other usd=0";
const FIVE = "spend-report clips paid=5 reached=2 not-reached=3 not-reached usd=0.45 clips usd=0.75 other usd=0";
const ROWS6: Row[] = [
  spent("a fifth paid clip whose only line holding the hash of a clip of the cut is an outcome line of status failed", (w) => [...fourClips(w), ...clip(X, sha1(), { outcome: { status: "failed" } })], 0, [FIVE]),
  spent("a fifth paid clip whose only such line is an ok outcome line of service gemini-image", (w) => [...fourClips(w), ...clip(X, sha1(), { outcome: { service: "gemini-image" } })], 0, [FIVE]),
  spent("a fifth paid clip whose only such line is its attempt line", (w) => [...fourClips(w), ...clip(X, OTHER_FILE, { attempt: { file_sha256: sha1() } })], 0, [FIVE]),
  spent("a fifth paid clip whose ok outcome line holds no file_sha256", (w) => [...fourClips(w), ...clip(X, sha("a made-up file hash"), { outcome: { file_sha256: undefined } })], 0, [FIVE]),
  spent("the hash of a clip of the cut in no spend file", (w) => [...clip(C1, sha1()), ...clip(C3, OTHER_FILE), ...clip(C4, FOURTH_FILE)], 1, NOT_IN_SPEND),
  spent("the hash of a clip of the cut only on an outcome line of status failed", (w) => [...clip(C1, sha1()), ...clip(C2, sha2(), { outcome: { status: "failed" } }), ...clip(C3, OTHER_FILE), ...clip(C4, FOURTH_FILE)], 1, NOT_IN_SPEND),
  spent("the hash of a clip of the cut only on an ok outcome line of service gemini-image", (w) => [...clip(C1, sha1()), ...clip(C2, sha2(), { outcome: { service: "gemini-image" } }), ...clip(C3, OTHER_FILE), ...clip(C4, FOURTH_FILE)], 1, NOT_IN_SPEND),
  spent("the hash of a clip of the cut only on an attempt line", (w) => [...clip(C1, sha1()), ...clip(C2, OTHER_FILE, { attempt: { file_sha256: sha2() } }), ...clip(C3, OTHER_FILE), ...clip(C4, FOURTH_FILE)], 1, NOT_IN_SPEND),
];

// (7) the inputs that cannot be read, in the order of the design, then the faults of the cut folder
const ROWS7: Row[] = [
  { name: "--spec missing", make: () => ({ argv: args(path.join(B.a.w.root, "nope.json"), B.a.film, B.a.cut), code: 2, lines: ["spec-invalid"] }) },
  { name: "--spec a folder", make: () => ({ argv: args(B.a.w.root, B.a.film, B.a.cut), code: 2, lines: ["spec-invalid"] }) },
  { name: "--spec of text that is not JSON", make: () => ({ argv: args(writeText(tmp("text"), "not-json.json", "{ not json"), B.a.film, B.a.cut), code: 2, lines: ["spec-invalid"] }) },
  { name: "--spec a symlink to the good spec", make: () => ({ argv: args(linkTo(B.a.w.spec, "spec-link.json"), B.a.film, B.a.cut), code: 2, lines: ["spec-invalid"] }) },
  { name: "--cut missing", make: () => ({ argv: args(B.a.w.spec, B.a.film, path.join(B.a.w.root, "no-such-cut")), code: 2, lines: ["cut-bad"] }) },
  { name: "--cut a plain file", make: () => ({ argv: args(B.a.w.spec, B.a.film, B.a.w.logo), code: 2, lines: ["cut-bad"] }) },
  { name: "--cut a symlink to the good cut folder", make: () => ({ argv: args(B.a.w.spec, B.a.film, linkTo(B.a.cut, "cut-link")), code: 2, lines: ["cut-bad"] }) },
  {
    name: "the spend file of the spec a symlink to a good spend file",
    world: () => B.a.w,
    make: () => {
      const w = B.a.w;
      const good = writeText(w.root, "spend-good.jsonl", fs.readFileSync(ledgerOf(w), "utf8"));
      fs.rmSync(ledgerOf(w));
      fs.symlinkSync(good, ledgerOf(w));
      return { argv: args(w.spec, B.a.film, B.a.cut), code: 2, lines: ["ledger-unreadable"] };
    },
  },
  {
    name: "the spend file of the spec a dangling symlink",
    world: () => B.a.w,
    make: () => {
      const w = B.a.w;
      fs.rmSync(ledgerOf(w));
      fs.symlinkSync(path.join(w.root, "no-such-spend.jsonl"), ledgerOf(w));
      return { argv: args(w.spec, B.a.film, B.a.cut), code: 2, lines: ["ledger-unreadable"] };
    },
  },
  spent("a spend line of service runway with no attempt_id", (w) => [...fourClips(w), { kind: "outcome", time: TIME, service: "runway", cost_usd: 0.1, status: "ok", file_sha256: OTHER_FILE }], 2, ["spend-line-bad"]),  { name: "an extra --spend file that is absent", make: () => ({ argv: args(B.a.w.spec, B.a.film, B.a.cut, [path.join(B.a.w.spend, "nope.jsonl")]), code: 2, lines: ["spend-unreadable"] }) },
  { name: "an extra --spend file that is a symlink to a good spend file", make: () => ({ argv: args(B.a.w.spec, B.a.film, B.a.cut, [linkTo(B.a.w.spendFile, "spend-link.jsonl")]), code: 2, lines: ["spend-unreadable"] }) },
  { name: "no system ffmpeg for the run", spy: true, make: () => ({ argv: args(B.a.w.spec, B.a.film, B.a.cut), code: 2, lines: ["ffmpeg-missing"] }) },
  { name: "--film missing", make: () => ({ argv: args(B.a.w.spec, path.join(B.a.w.root, "no-such-film.mp4"), B.a.cut), code: 2, lines: ["film-bad"] }) },
  { name: "--film a folder", make: () => ({ argv: args(B.a.w.spec, B.a.w.root, B.a.cut), code: 2, lines: ["film-bad"] }) },
  { name: "--film of 0 bytes", make: () => ({ argv: args(B.a.w.spec, writeText(tmp("bytes"), "empty.mp4", ""), B.a.cut), code: 2, lines: ["film-bad"] }) },
  { name: "--film of text bytes", make: () => ({ argv: args(B.a.w.spec, writeText(tmp("bytes"), "text.mp4", "made-up bytes, not a video"), B.a.cut), code: 2, lines: ["film-bad"] }) },
  { name: "--film a symlink to the good film", make: () => ({ argv: args(B.a.w.spec, linkTo(B.a.film, "film-link.mp4"), B.a.cut), code: 2, lines: ["film-bad"] }) },
  { name: "an mp4 with an audio stream only", make: () => ({ argv: args(B.a.w.spec, B.films.audioOnly, B.a.cut), code: 2, lines: ["film-bad"] }) },
  { name: "an mp4 cut short: fewer frames decode than its header names", make: () => ({ argv: args(B.a.w.spec, B.films.cutShort, B.a.cut), code: 2, lines: ["film-bad"] }) },
  { name: "no --spec", make: () => ({ argv: ["--film", B.a.film, "--cut", B.a.cut], code: 2, lines: ["usage"] }) },
  { name: "an unknown flag", make: () => ({ argv: [...args(B.a.w.spec, B.a.film, B.a.cut), "--mp4", "x"], code: 2, lines: ["usage"] }) },
  { name: "--film given twice", make: () => ({ argv: [...args(B.a.w.spec, B.a.film, B.a.cut), "--film", B.a.film], code: 2, lines: ["usage"] }) },
  { name: "a --spec of text that is not JSON with --film missing", make: () => ({ argv: args(writeText(tmp("text"), "not-json.json", "{ not json"), path.join(B.a.w.root, "no-such-film.mp4"), B.a.cut), code: 2, lines: ["spec-invalid"] }) },
  { name: "no system ffmpeg with --film missing", spy: true, make: () => ({ argv: args(B.a.w.spec, path.join(B.a.w.root, "no-such-film.mp4"), B.a.cut), code: 2, lines: ["ffmpeg-missing"] }) },
  // the faults of the cut folder: exit 1, not 2
  {
    name: "seg/beat-2.mp4 removed",
    make: () => {
      const cut = cloneCut(B.a.cut);
      fs.rmSync(path.join(cut, "seg", "beat-2.mp4"));
      return { argv: args(B.a.w.spec, B.a.film, cut), code: 1, lines: ["FAIL beats beat 2 segment missing", "FAIL picture FRAMES-DIFFER file=beat-2.mp4 why=missing"], cut };
    },
  },
  {
    name: "seg/beat-2.mp4 replaced by a symlink to its own bytes",
    make: () => {
      const cut = cloneCut(B.a.cut);
      const seg = path.join(cut, "seg", "beat-2.mp4");
      const away = path.join(cut, "away.mp4");
      fs.renameSync(seg, away);
      fs.symlinkSync(away, seg);
      return { argv: args(B.a.w.spec, B.a.film, cut), code: 1, lines: ["FAIL beats beat 2 segment missing", "FAIL picture FRAMES-DIFFER file=beat-2.mp4 why=missing"], cut };
    },
  },
  {
    name: "seg/beat-2.mp4 replaced by text bytes, the record's segment sha256 set to theirs",
    make: () => {
      const cut = cloneCut(B.a.cut);
      const text = "made-up bytes of a segment, not a video";
      fs.writeFileSync(path.join(cut, "seg", "beat-2.mp4"), text);
      editRecord(cut, (rec) => {
        rec.beats[1].segment_sha256 = sha(text);
      });
      return { argv: args(B.a.w.spec, B.a.film, cut), code: 1, lines: ["FAIL beats beat 2 segment undecodable", /^FAIL picture mp4-bad /], cut };
    },
  },
  {
    name: "seg replaced by a symlink to a copy of it",
    make: () => {
      const cut = cloneCut(B.a.cut);
      const seg = path.join(cut, "seg");
      const real = path.join(cut, "real-seg");
      fs.renameSync(seg, real);
      fs.symlinkSync(real, seg);
      return { argv: args(B.a.w.spec, B.a.film, cut), code: 1, lines: ["FAIL beats seg missing", "FAIL picture FRAMES-DIFFER file=beat-1.mp4 why=missing"], cut };
    },
  },
  {
    name: "the picture removed",
    make: () => {
      const cut = cloneCut(B.a.cut);
      fs.rmSync(path.join(cut, PICTURE));
      return { argv: args(B.a.w.spec, B.a.film, cut), code: 1, lines: [`FAIL picture FRAMES-DIFFER file=${PICTURE} why=missing`, "FAIL picture film picture-missing"], cut };
    },
  },
  {
    name: "the picture replaced by text bytes, the record's picture sha256 set to theirs",
    make: () => {
      const cut = cloneCut(B.a.cut);
      const text = "made-up bytes of a picture, not a video";
      fs.writeFileSync(path.join(cut, PICTURE), text);
      editRecord(cut, (rec) => {
        rec.picture.sha256 = sha(text);
      });
      return { argv: args(B.a.w.spec, B.a.film, cut), code: 1, lines: [/^FAIL picture mp4-bad /, "FAIL picture film picture-undecodable"], cut };
    },
  },
];

const HOSTILE: Row[] = [...ROWS2, ...ROWS3, ...ROWS4, ...ROWS5, ...ROWS6, ...ROWS7];

// ── how a row is judged: in-process, and through the built tool ───────────────────────────

/** The arm of a row, on a fresh state; the hole rows first show that film:cut verify passes their cut folder. */
function onArm<T>(row: Row, fn: (arm: Arm) => T): T {
  const go = (): T => {
    const arm = row.make();
    if (row.hole === true) expect(verifyCut(arm.cut as string).code).toBe(0);
    return fn(arm);
  };
  return row.world === undefined ? go() : withLedger(row.world(), go);
}

/** A run of an arm holds its exit code and its lines. */
function judge(row: Row, arm: Arm, r: CliResult): void {
  if (arm.code === 1) {
    failed(r, arm.lines, row.passes ?? []);
    return;
  }
  if (arm.code === 2) {
    // a refusal prints one line: the code word first, the fault of the spec on the same line
    refused(r, String(arm.lines[0]), arm.lines[1] === undefined ? undefined : String(arm.lines[1]));
    return;
  }
  expect([r.code, r.err]).toEqual([0, ""]);
  const got = outLines(r);
  for (const want of arm.lines) expect(got.filter((l) => fits(l, want))).toHaveLength(1);
  expect(got[got.length - 1]).toBe("PASS film-check");
}

/** The row in-process. */
function inProcess(row: Row): void {
  const go = (): void => onArm(row, (arm) => judge(row, arm, run(arm.argv)));
  if (row.spy !== true) {
    go();
    return;
  }
  const spy = jest.spyOn(contactSheet, "hasSystemFfmpeg").mockReturnValue(false);
  try {
    go();
  } finally {
    spy.mockRestore();
  }
}

/** The line a run prints for the table: its stderr line, the line the row names, or its first FAIL line. */
function headline(arm: Arm, r: CliResult): string {
  if (arm.code === 2) return r.err.trimEnd().split("\n")[0];
  const got = outLines(r);
  return arm.lines.map((want) => got.find((l) => fits(l, want))).find((l) => l !== undefined) ?? got.find((l) => l.startsWith("FAIL ")) ?? got[got.length - 1];
}

/** The row through the built tool: the same exit code and the same lines; returns its row of the table. */
function throughTool(row: Row): string {
  return onArm(row, (arm) => {
    const r = tool(arm.argv);
    expect(r.code).toBe(arm.code);
    const got = outLines(r);
    if (arm.code === 2) {
      // a refusal: nothing on stdout, the code word first on stderr
      expect(r.out).toBe("");
      const first = r.err.trimEnd().split("\n")[0];
      expect(first.startsWith(`${String(arm.lines[0])} `)).toBe(true);
      if (arm.lines[1] !== undefined) expect(r.err).toContain(String(arm.lines[1]));
    } else {
      expect(r.err).toBe("");
      for (const want of arm.lines) expect(got.filter((l) => fits(l, want))).toHaveLength(1);
      expect(got.filter((l) => l.startsWith("FAIL "))).toHaveLength(arm.code === 1 ? arm.lines.length : 0);
      expect(got[got.length - 1] === "PASS film-check").toBe(arm.code === 0);
    }
    return `${r.code} | ${headline(arm, r)} | ${row.name}`;
  });
}

// ── (1) the pass run ─────────────────────────────────────────────────────────────────────

describe("[1] pass run", () => {
  const PASS_LINES = (): string[] => ["PASS shape", "PASS beats", "PASS picture", "PASS flicker 3", "PASS spend total usd=0.6 cap usd=1", REPORT, `spend-item attempt=${C3} usd=0.15 reached=no`, `spend-item attempt=${C4} usd=0.15 reached=no`, "PASS film-check"];

  ffTest("[1] a built cut, its film with a sound track and a spend file under the cap exit 0: the part lines, the report lines and PASS film-check last; stderr is empty", () => {
    // the film has a sound track and the picture none: the sound step copied the picture stream
    expect(streamTypes(B.a.film)).toEqual(["video", "audio"]);
    expect(streamTypes(B.a.picture)).toEqual(["video"]);
    const before = fs.readdirSync(B.a.w.root).sort();
    passed(run(args(B.a.w.spec, B.a.film, B.a.cut)), PASS_LINES());
    expect(fs.readdirSync(B.a.w.root).sort()).toEqual(before);
  });

  ffTest("[1] the cut picture itself given as --film (no audio stream) exits 0 with the same lines: sound is not checked", () => {
    passed(run(args(B.a.w.spec, B.a.picture, B.a.cut)), PASS_LINES());
  });
});

// ── (2) shape and picture ────────────────────────────────────────────────────────────────

describe("[2] shape and picture", () => {
  ffEach(ROWS2, "[2] $name", (row) => inProcess(row));

  ffTest("[2] a lossless re-encode of the cut picture with no changed pixel passes: the film-against-picture compare is exact", () => {
    passed(run(args(B.a.w.spec, B.films.same, B.a.cut)));
  });

  ffTest("[2] a film of another frame rate, the same frames, fails shape fps alone", () => {
    expect(streamTypes(B.films.rate)).toEqual(["video"]);
    failed(run(args(B.a.w.spec, B.films.rate, B.a.cut)), ["FAIL shape fps film 12/1 spec 10"], ["PASS picture", "PASS flicker 3"]);
  });

  ffTest("[2] a one-pixel change sits in one frame alone: the film with a changed pixel names that frame and no other", () => {
    for (const frame of [0, 7, 19]) {
      const film = refilm(B.a.picture, { name: `touched-${frame}`, pixel: [frame, 40, 200] });
      failed(run(args(B.a.w.spec, film, B.a.cut)), [`FAIL picture film frame=${frame}`], ["PASS shape", "PASS beats", "PASS flicker 3"]);
    }
  });
});

// ── (3) beat frames, the hole film:cut verify leaves ─────────────────────────────────────

describe("[3] beat frames", () => {
  ffEach(ROWS3, "[3] $name", (row) => inProcess(row));

  ffTest("[3] the fixture beats make 5, 6, 4 and 5 frames at 10 fps, and the built record names them", () => {
    expect(BASE_BEATS().map((b) => stepFrames(b.seconds, FPS))).toEqual([5, 6, 4, 5]);
    const rec = readRecord(B.a.cut);
    expect(rec.beats.map((b: Any) => [b.frames, b.start_frame])).toEqual([[5, 0], [6, 5], [4, 11], [5, 15]]);
    expect(rec.beats.map((b: Any) => b.seconds)).toEqual([0.5, 0.6, 0.4, 0.5]);
    expect(verifyCut(B.a.cut).code).toBe(0);
  });

  /** The FAIL lines of the beats part of a run on a copy of the first cut whose record is edited. */
  const beatsFaults = (edit: (rec: Any) => void): string[] => {
    const cut = cloneCut(B.a.cut);
    editRecord(cut, edit);
    const r = run(args(B.a.w.spec, B.a.film, cut));
    expect([r.code, r.err]).toEqual([1, ""]);
    return outLines(r).filter((l) => l.startsWith("FAIL beats"));
  };

  ffTest("[3] a record with fewer beats than the spec prints the count line", () => {
    const faults = beatsFaults((rec) => {
      rec.beats.pop();
    });
    expect(faults).toContain("FAIL beats count 3 spec 4");
  });

  ffTest("[3] a record beat with another n than the spec's prints its own line", () => {
    // the n of beat 1 is 7 (its segment name follows the n): the n line names the spec's beat 1
    expect(
      beatsFaults((rec) => {
        rec.beats[0].n = 7;
        rec.beats[0].segment = "beat-7.mp4";
      }),
    ).toContain("FAIL beats beat 1 n 7 spec 1");
  });

  ffTest("[3] a record beat with another kind than the spec's prints its own line", () => {
    // beat 2 is a screen in the record (its inputs follow the kind) and a clip in the spec
    expect(
      beatsFaults((rec) => {
        const b = rec.beats[1];
        b.kind = "screen";
        b.caption = null;
        b.watermark = false;
        b.inputs = { screen_sha256: sha("a made-up screen") };
      }),
    ).toContain("FAIL beats beat 2 kind screen spec clip");
  });
});

// ── (4) the flicker rule on the final film ────────────────────────────────────────────────

describe("[4] flicker", () => {
  ffEach(ROWS4, "[4] $name", (row) => inProcess(row));

  ffTest("[4] the tap screen holds two steps and one hold in its 8 frames, and its part passes on the untouched film", () => {
    expect(readRecord(B.tap.cut).beats[2]).toMatchObject({ kind: "screen", source: "tap", frames: 8, start_frame: 11 });
    const lines = outLines(run(args(B.tap.w.spec, B.tap.film, B.tap.cut)));
    expect(lines.slice(0, 4)).toEqual(["PASS shape", "PASS beats", "PASS picture", "PASS flicker 3"]);
  });
});

// ── (5) the spend part ───────────────────────────────────────────────────────────────────

describe("[5] spend part", () => {
  ffEach(ROWS5, "[5] $name", (row) => inProcess(row));

  ffTest("[5] a spend total equal to budget.cap_usd passes", () => {
    const w = B.quiet.w;
    const lines = withLedger(w, () => {
      spendIs(w, [ledgerLine("runway", 0.5), ledgerLine("runway", 0.5)]);
      return outLines(run(args(w.spec, B.quiet.film, B.quiet.cut)));
    });
    // the card is beat 1 and the screen beat 3: the two beats the fixture keeps
    expect(lines.slice(0, 5)).toEqual(["PASS shape", "PASS beats", "PASS picture", "PASS flicker 3", "PASS spend total usd=1 cap usd=1"]);
    expect(lines[lines.length - 1]).toBe("PASS film-check");
  });
});

// ── (6) the spend report and the clips of the cut ─────────────────────────────────────────

describe("[6] spend report", () => {
  const output = (): string[] => outLines(run(args(B.a.w.spec, B.a.film, B.a.cut)));
  const HEAD = ["PASS shape", "PASS beats", "PASS picture", "PASS flicker 3"];

  ffEach(ROWS6, "[6] $name", (row) => inProcess(row));

  ffTest("[6] four paid clips, two of them the clips of the cut: the report counts them, sums the two that did not reach the film, and prints one spend-item for each", () => {
    const lines = output();
    expect(lines).toEqual([...HEAD, "PASS spend total usd=0.6 cap usd=1", REPORT, `spend-item attempt=${C3} usd=0.15 reached=no`, `spend-item attempt=${C4} usd=0.15 reached=no`, "PASS film-check"]);
  });

  ffTest("[6] a runway:audio pair is not a paid clip: paid and not-reached usd stay, other usd grows by its cost, and it prints no spend-item", () => {
    const w = B.a.w;
    const lines = withLedger(w, () => {
      spendIs(w, [...fourClips(w), ...swap(att(7), sha("a made-up sound file"))]);
      return output();
    });
    expect(lines).toEqual([
      ...HEAD,
      "PASS spend total usd=0.61 cap usd=1",
      "spend-report clips paid=4 reached=2 not-reached=2 not-reached usd=0.3 clips usd=0.6 other usd=0.01",
      `spend-item attempt=${C3} usd=0.15 reached=no`,
      `spend-item attempt=${C4} usd=0.15 reached=no`,
      "PASS film-check",
    ]);
  });

  ffTest("[6] a clip of the cut that a paid clip of the spec's spend file reached prints no reused=yes line, whatever an extra --spend file holds", () => {
    const w = B.a.w;
    const same = writeLines(w.spend, "same.jsonl", clip(att(8), sha2()));
    const lines = outLines(run(args(w.spec, B.a.film, B.a.cut, [same])));
    expect(lines.filter((l) => l.includes("reused"))).toEqual([]);
    expect(lines).toContain(REPORT);
  });

  ffTest("[6] a clip of the cut found only in an extra --spend file prints reused=yes and adds nothing to the totals", () => {
    const w = B.a.w;
    // in the spec's spend file the attempt of clip-2 made another file; the older lines of clip-2 sit in an archive file
    const older = writeLines(w.spend, "older.jsonl", clip(att(8), sha2()));
    const lines = withLedger(w, () => {
      spendIs(w, [...clip(C1, sha1()), ...clip(C2, OTHER_FILE), ...clip(C3, OTHER_FILE), ...clip(C4, FOURTH_FILE)]);
      return outLines(run(args(w.spec, B.a.film, B.a.cut, [older])));
    });
    expect(lines).toEqual([
      ...HEAD,
      "PASS spend total usd=0.6 cap usd=1",
      "spend-report clips paid=4 reached=1 not-reached=3 not-reached usd=0.45 clips usd=0.6 other usd=0",
      `spend-item attempt=${C2} usd=0.15 reached=no`,
      `spend-item attempt=${C3} usd=0.15 reached=no`,
      `spend-item attempt=${C4} usd=0.15 reached=no`,
      `spend-item sha256=${sha2().slice(0, 12)} reused=yes`,
      "PASS film-check",
    ]);
  });
});

// ── (7) the inputs that cannot be read ───────────────────────────────────────────────────

describe("[7] inputs", () => {
  ffEach(ROWS7, "[7] $name", (row) => inProcess(row));

  ffTest("[7] a dangling extra --spend symlink and a spend file that is a folder refuse spend-unreadable and ledger-unreadable", () => {
    const w = B.a.w;
    refused(run(args(w.spec, B.a.film, B.a.cut, [linkTo(path.join(w.root, "no-such.jsonl"), "dangling.jsonl")])), "spend-unreadable");
    refused(run(args(w.spec, B.a.film, B.a.cut, [w.spend])), "spend-unreadable");
    const folder = ledgerOf(w);
    withLedger(w, () => {
      fs.rmSync(folder);
      fs.mkdirSync(folder);
      refused(run(args(w.spec, B.a.film, B.a.cut)), "ledger-unreadable", "folder");
      fs.rmdirSync(folder);
    });
  });

  ffTest("[7] an empty extra --spend file reads as no lines: the clip found there refuses not-in-spend, the run goes on", () => {
    const w = B.a.w;
    const empty = writeText(w.spend, "empty.jsonl", "");
    const lines = withLedger(w, () => {
      spendIs(w, clip(C1, sha1()));
      return outLines(run(args(w.spec, B.a.film, B.a.cut, [empty])));
    });
    expect(lines.filter((l) => l.startsWith("FAIL "))).toEqual(NOT_IN_SPEND());
  });

  ffTest("[7] the built tool, node with tsx and tools/filmCheck.ts, prints the line and the exit code of each hostile input of criteria 2 to 7", () => {
    const table: string[] = [];
    for (const row of HOSTILE) {
      // the no-ffmpeg row is shown by its in-process case above: a spy does not reach another process
      if (row.spy === true) continue;
      table.push(throughTool(row));
    }
    expect(table.length).toBeGreaterThanOrEqual(40);
    // the temp folder of the machine is a placeholder in the table: the lines go into the PR body
    const TMP = [os.tmpdir(), fs.realpathSync(os.tmpdir())].sort((a, b) => b.length - a.length);
    const shown = table.map((l) => TMP.reduce((s, d) => s.split(d).join("<tmp>"), l));
    // written to stdout itself: jest shows the console of a passing file to nobody
    process.stdout.write(`\n[built tool] ${table.length} hostile inputs through node, tsx and tools/filmCheck.ts: exit | line | input\n${shown.map((l) => `[built tool] ${l}\n`).join("")}`);
  });
});

// ── (8) free and read-only ───────────────────────────────────────────────────────────────

describe("[8] free and read-only", () => {
  const FILES = ["video/filmCheck.ts", "tools/filmCheck.ts", "video/__tests__/filmCheck.test.ts"];
  // the pattern is joined from parts: written whole, this file would hold what it searches for
  const PATTERN = ["adapters/(run" + "way|still" + "Edit|voice)", "fet" + "ch\\(", "real" + "VideoCaller", "run" + "VideoGen", "process" + "\\.env\\.[A-Z0-9_]*(KEY|TOKEN|SECRET)"].join("|");

  posixTest("[8] the module, the tool and this file hold no adapter that sends a request, no request call and no key read: the grep prints nothing", () => {
    const r = spawnSync("grep", ["-nE", PATTERN, ...FILES], { cwd: REPO, encoding: "utf8" });
    expect(r.error).toBeUndefined();
    expect([r.status, r.stdout]).toEqual([1, ""]);
  });

  ffTest("[8] a run leaves the sha256 of the spend files, the film and each file of the cut folder equal, writes no file, and a spend file of mode 0444 still passes", () => {
    const w = B.a.w;
    const older = writeLines(w.spend, "older.jsonl", clip(att(8), OTHER_FILE));
    const listing = (): string[] => [...fs.readdirSync(w.root).sort(), ...fs.readdirSync(B.a.cut).sort(), ...fs.readdirSync(path.join(B.a.cut, "seg")).sort()];
    const files = [ledgerOf(w), older, B.a.film, path.join(B.a.cut, RECORD), path.join(B.a.cut, PICTURE), ...[1, 2, 3, 4].map((n) => path.join(B.a.cut, "seg", `beat-${n}.mp4`))];
    const before = files.map(shaFile);
    const names = listing();
    passed(run(args(w.spec, B.a.film, B.a.cut, [older])));
    expect(files.map(shaFile)).toEqual(before);
    expect(listing()).toEqual(names);
    fs.chmodSync(ledgerOf(w), 0o444);
    try {
      passed(run(args(w.spec, B.a.film, B.a.cut)));
    } finally {
      fs.chmodSync(ledgerOf(w), 0o644);
    }
    expect(files.map(shaFile)).toEqual(before);
    expect(listing()).toEqual(names);
  });

  ffTest("[8] video/filmCheck.ts names the module of Refusal, SERVICE_CAP_GROUPS, readLedgerTotal and usdToMicro on one line only", () => {
    const r = spawnSync("grep", ["-c", "adapters/videogen", "video/filmCheck.ts"], { cwd: REPO, encoding: "utf8" });
    expect(r.status).toBe(0);
    expect(r.stdout.trim()).toBe("1");
  });
});

// ── (9) the doc and the usual checks ─────────────────────────────────────────────────────

describe("[9] the doc and the usual checks", () => {
  const read = (file: string): string => fs.readFileSync(path.join(REPO, file), "utf8").replace(/\r\n/g, "\n");
  const RUN_LINE = "npm run film:check -- --spec <file> --film <mp4> --cut <dir> [--spend <file>]...";
  const CODES = ["usage", "spec-invalid", "spec-not-passed", "cut-bad", "record-bad", "ledger-busy", "ledger-missing", "ledger-unreadable", "ledger-empty", "spend-line-bad", "spend-unreadable", "ffmpeg-missing", "film-bad"];
  const LINES = [
    "PASS shape", "PASS beats", "PASS picture", "PASS flicker <n>", "PASS spend total usd=<x> cap usd=<cap>", "PASS film-check",
    "FAIL shape width film <x> spec <y>", "FAIL shape fps film <x> spec <y>", "FAIL shape frames film <x> spec <y>",
    "FAIL beats spec_sha256", "FAIL beats count <record> spec <spec>", "FAIL beats beat <n> <field> <record> spec <spec>", "FAIL beats beat <n> frames <record> segment <decoded> spec <stepFrames>",
    "FAIL beats seg missing", "FAIL beats beat <n> segment missing", "FAIL beats beat <n> segment undecodable",
    "FAIL picture mp4-bad <detail>", "FAIL picture film picture-missing", "FAIL picture film picture-undecodable", "FAIL picture film frames film=<f> picture=<p>", "FAIL picture film frame=<k>",
    "FAIL flicker <n> steps <sum> beat <frames>", "FAIL flicker <n> step <k> frame <f> changed <c>",
    "FAIL spend total usd=<x> cap usd=<cap>", "FAIL spend clip <n> not-in-spend sha256=<first 12 hex>",
    "spend-report clips paid=<m> reached=<k> not-reached=<m-k> not-reached usd=<x> clips usd=<y> other usd=<z>", "spend-item attempt=<attempt_id> usd=<x> reached=no", "spend-item sha256=<12 hex> reused=yes",
    "Not in this ticket", "Known limits", "film:cut verify", "stepFrames", "flicker_strip_y", "readLedgerTotal", "usdToMicro", "film-cut/1", "film-spec/1", "budget.ledger", "budget.cap_usd",
  ];

  test("[9] docs/film-check.md holds the run line, each code word, the PASS and FAIL lines and the Not in this ticket list", () => {
    const doc = read("docs/film-check.md");
    expect([RUN_LINE, ...CODES, ...LINES].filter((word) => !doc.includes(word))).toEqual([]);
  });

  test("[9] package.json gains film:check, once, pointing at tools/filmCheck.ts", () => {
    const text = read("package.json");
    expect(text.split('"film:check": "tsx tools/filmCheck.ts"').length - 1).toBe(1);
    expect((JSON.parse(text) as { scripts: Record<string, string> }).scripts["film:check"]).toBe("tsx tools/filmCheck.ts");
  });

  test("[9] the doc, the module and the tool hold no every, always or never claim", () => {
    for (const file of ["docs/film-check.md", "video/filmCheck.ts", "tools/filmCheck.ts"]) {
      // the word, not a method call (.every)
      const words = read(file).match(/(?<![.\w])(every|always|never)\b/gi) ?? [];
      expect({ file, words }).toEqual({ file, words: [] });
    }
  });

  test("[9] the tool file names each option in its header and the run line", () => {
    const toolText = read("tools/filmCheck.ts");
    for (const opt of ["--spec", "--film", "--cut", "--spend"]) {
      expect(toolText.match(new RegExp(`^ \\*   ${opt} <`, "gm"))).toHaveLength(1);
    }
    expect(toolText).toContain("npm run film:check --");
    expect(toolText).toContain('import { runFilmCheck } from "../video/filmCheck";');
  });

  test("[9] the options parse, --spend is the one that may be given more than once, and the command line refuses usage", () => {
    const argv = ["--spend", "a.jsonl", "--film", "f.mp4", "--spend", "b.jsonl", "--cut", "c", "--spec", "s"];
    expect(filmCheck.parseFilmCheckArgs(argv)).toEqual({ spec: "s", film: "f.mp4", cut: "c", spend: ["a.jsonl", "b.jsonl"] });
    expect(filmCheck.parseFilmCheckArgs(["--spec", "s", "--film", "f", "--cut", "c"])).toEqual({ spec: "s", film: "f", cut: "c" });
    for (const bad of [[], ["--spec"], ["--spec", "s", "--film", "f", "--cut"], ["--spec", "s", "--spec", "t", "--film", "f", "--cut", "c"], ["--spec", "s", "--film", "f", "--cut", "c", "--out", "o"], ["--spec", "s", "--film", "f", "--cut", "c", "--spend"]]) {
      refused(run(bad), "usage");
    }
  });

  test("[9] usdText prints whole micro-USD as plain decimals", () => {
    expect([0, 1, 1000001, 300000, 600000, 610000, 1000000, 12345678].map(filmCheck.usdText)).toEqual(["0", "0.000001", "1.000001", "0.3", "0.6", "0.61", "1", "12.345678"]);
  });

  test("[9] on linux the system ffmpeg is present: the ffmpeg cases of this file ran there, not skipped", () => {
    needFfmpeg(process.platform, contactSheet.hasSystemFfmpeg());
    expect(SKIP).toBe(ffmpegSkipReason(process.platform, FF));
  });
});
