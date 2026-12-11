/**
 * Row A69 — film:cut and film:check with a clip that is a free edit of paid clips: the pass run,
 * no way round, the parents, the faults of an edit record, a step that claims a paid call, a
 * chain of edits, two edits of one parent, a two-shot beat and a recut, film:check and its spend
 * report, free and read-only, and the docs. Made-up values, made at run time under the OS temp
 * folder: three paid clips (an attempt line, an ok outcome line and a passing look each), a clip
 * made from two of them by the system ffmpeg (one reversed, joined after the other), its edit
 * record and its look, spend lines, and a film spec that holds them. The film is 320 x 568 at
 * 10 fps. The cases that encode or decode are skipped, with the reason in the name, on win32
 * and where the system ffmpeg is missing off linux; on linux without it they fail instead. The
 * record of mode 000 is skipped on win32 and under a root user, who reads it. The
 * refusals of criteria 2 to 7 run in-process and once more through the built tool (node, tsx
 * and tools/filmCut.ts); that case prints each line and exit code for the PR body. No paid
 * call. No file of a real film is read.
 *
 * The mirror record (the cases whose name holds mirror): the parent P is a clip of the lavfi
 * test pattern testsrc2, whose left and right sides differ, on an ok outcome line with a look;
 * M is its flip by ffmpeg hflip, on no spend line, with a look and a mirror record of P; Q is P
 * encoded again, with no flip, with a look and the same kind of record. film:cut holds M to the
 * frames of P by the psnr filter, film:check does the same with --clips. A mirror record deeper
 * in a chain of edits is held to its own clip: C (M reversed) sits over M, and a mirror record
 * whose clip is false is refused on that clip, whoever the beat plays.
 */

import { spawnSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import * as contactSheet from "../contactSheet";
import { STILL_SERVICE, VIDEO_SERVICE, writeClipLook, writeLines } from "../clipEditFixture";
import { resolveProbeTool } from "../clipIntake";
import { CLIP_CHECKLIST_VERSION } from "../clipLook";
import * as filmCheck from "../filmCheck";
import * as filmCut from "../filmCut";
import type { CliResult } from "../filmCut";
import { BASE_BEATS, FILM, HOME, buildScreens, ffmpegSkipReason, makeClip, makeClips, makeFlip, makePatternClip, makeReencode, makeWorld, needFfmpeg, respec, sha, shaFile, writeJson, type CutWorld } from "../filmCutFixture";
import { checkFilmSpec } from "../filmSpec";

jest.setTimeout(1500000);

type Any = Record<string, any>;
type Line = Record<string, unknown>;

const REPO = path.resolve(__dirname, "..", "..");
const RECORD = `${FILM.slug}.cut.json`;
const PICTURE = `${FILM.slug}.picture.mp4`;
/** The name the spec of the fixture gives budget.ledger: the spend file beside the spec. */
const LEDGER = "made-up-spend.jsonl";
const TIME = "2026-01-01T00:00:00.000Z";
/** A made-up attempt id. */
const att = (n: number): string => `att-0000-4000-8000-${String(n).padStart(12, "0")}`;
/** The sha256 of the clip file `<name>.mp4` of a world. */
const shaOf = (x: { c: Record<string, string> }, name: string): string => x.c[`${name}.mp4`];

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

/** Why a file of mode 000 can still be read on this machine: win32, or a root user, who reads it. Null when it cannot. */
const mode000Skip = (): string | null => (process.platform === "win32" ? "win32" : process.getuid?.() === 0 ? "root" : null);

/** Rows of refusals, each in-process: the symlink row is skipped on win32, and a row that names a reason is skipped with it. */
function rows<T extends { name: string; posix?: boolean; cannot?: () => string | null }>(list: readonly T[], fn: (row: T) => void): void {
  for (const row of list) {
    const go = (): void => {
      fn(row);
    };
    const why = SKIP ?? (row.posix === true && process.platform === "win32" ? "win32" : (row.cannot?.() ?? null));
    if (why !== null) test.skip(`${row.name} (${why})`, go);
    else test(row.name, go);
  }
}

function tmp(name: string): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), `a69-edited-clip-${name}-`));
  made.push(d);
  return d;
}

function ff(args: string[]): void {
  const r = spawnSync(contactSheet.resolveSystemFfmpeg(), ["-y", "-hide_banner", "-loglevel", "error", ...args], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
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

/** The frame count of the video stream of an mp4, by the bundled ffprobe. */
function framesOf(file: string): number {
  const t = resolveProbeTool();
  const res = spawnSync(t.bin, ["-v", "error", "-print_format", "json", "-show_streams", "-count_frames", file], { env: loaderEnv(t.dir), encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (res.status !== 0) throw new Error(`ffprobe failed: ${res.stderr}`);
  const v = (JSON.parse(res.stdout).streams as Any[]).find((s) => s.codec_type === "video") as Any;
  return Number(v.nb_read_frames);
}

const outLines = (r: CliResult): string[] => r.out.trimEnd().split("\n");
const jsonl = (file: string): Line[] =>
  fs.readFileSync(file, "utf8")
    .split("\n")
    .filter((l) => l.trim() !== "")
    .map((l) => JSON.parse(l) as Line);
const short = (s: string): string => s.slice(0, 12);
/** A pattern for one whole stderr line that holds `line` as plain text. */
const whole = (line: string): RegExp => new RegExp(`^${line.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);
/** The stale clause of a clip look record of another checklist version, for a parent of an edited clip. */
const PARENT_VERSION_STALE = `the parent's clip look record holds checklist version 000000000000, this code holds ${CLIP_CHECKLIST_VERSION}`;
/** The stale clause of a clip-look/1 record of a parent of an edited clip. */
const PARENT_OLD_SCHEMA = "the parent's clip look record is of the old schema clip-look/1, this code reads clip-look/2";

// ── the world ────────────────────────────────────────────────────────────────────────────

/** A paid clip in the spend file: an attempt line and an ok outcome line of one attempt_id, USD 0.15 in all. */
function paidLines(id: string, fileSha256: string): Line[] {
  return [
    { kind: "attempt", attempt_id: id, time: TIME, service: VIDEO_SERVICE, cost_usd: 0.05, status: "attempted", sent: { model: "made-up-model", seconds: 5, ratio: "9:16" } },
    { kind: "outcome", attempt_id: id, time: TIME, service: VIDEO_SERVICE, cost_usd: 0.1, status: "ok", task_id: "made-up-task", file: "made-up.mp4", file_sha256: fileSha256 },
  ];
}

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

interface World {
  /** The folders, the spec and the PNGs of the fixture. */
  w: CutWorld;
  /** The folder of the edit records. */
  edits: string;
  /** The spend file the spec names, beside the spec. */
  ledger: string;
  /** The sha256 of each made clip file, by file name (clip-p1.mp4, clip-e.mp4, ...). */
  c: Record<string, string>;
  /** The attempt id of each paid clip, by file name. */
  a: Record<string, string>;
}

/** A free edit the test makes: its file, the clips it is made from, the steps its record names, and the ffmpeg run that makes it. */
interface Edit {
  name: string;
  parents: string[];
  steps: (sha: (name: string) => string) => Any[];
  make: (clip: (name: string) => string, out: string) => void;
}

/** One clip reversed. */
const reverse = (src: string, out: string): void => ff(["-i", src, "-vf", "reverse", "-an", "-c:v", "libx264", "-pix_fmt", "yuv420p", out]);
/** `reversed` reversed, joined after `top` by a straight cut. */
const reverseJoin = (top: string, reversed: string, out: string): void =>
  ff(["-i", top, "-i", reversed, "-filter_complex", "[1:v]reverse[r];[0:v][r]concat=n=2:v=1:a=0[o]", "-map", "[o]", "-an", "-c:v", "libx264", "-pix_fmt", "yuv420p", out]);
/** The first seconds of a clip. */
const trim = (src: string, out: string, seconds: number): void => ff(["-i", src, "-t", String(seconds), "-an", "-c:v", "libx264", "-pix_fmt", "yuv420p", out]);

const editRecord = (sha256: string, parents: string[], steps: Any[]): Any => ({ schema: "clip-free-edit/1", clip_sha256: sha256, parents, steps, by: "made-up editor" });

/** E: P2 reversed, joined after P1; its parents P1 and P2. */
const E_EDIT: Edit = {
  name: "clip-e",
  parents: ["clip-p1", "clip-p2"],
  steps: (s) => [{ kind: "reverse", of: s("clip-p2") }, { kind: "join", of: s("clip-p1") }],
  make: (clip, out) => reverseJoin(clip("clip-p1"), clip("clip-p2"), out),
};
/** E3: P1 reversed alone; its parent P1. */
const E3_EDIT: Edit = {
  name: "clip-e3",
  parents: ["clip-p1"],
  steps: (s) => [{ kind: "reverse", of: s("clip-p1") }],
  make: (clip, out) => reverse(clip("clip-p1"), out),
};
/** The one step of a mirror record: the clip is the flip of P. */
const mirrorSteps = (s: (name: string) => string): Any[] => [{ kind: "mirror", of: s("clip-p1") }];
/** M: P flipped left to right. */
const M_EDIT: Edit = {
  name: "clip-m",
  parents: ["clip-p1"],
  steps: mirrorSteps,
  make: (clip, out) => void makeFlip(clip("clip-p1"), out),
};
/** Q: P encoded again, with no flip, under a record of the same shape. */
const Q_EDIT: Edit = {
  name: "clip-q",
  parents: ["clip-p1"],
  steps: mirrorSteps,
  make: (clip, out) => void makeReencode(clip("clip-p1"), out),
};
/** M2: the flip of the first half of the frames of P. */
const M2_EDIT: Edit = {
  name: "clip-m2",
  parents: ["clip-p1"],
  steps: mirrorSteps,
  make: (clip, out) => void makeFlip(clip("clip-p1"), out, { frames: 12 }),
};
/** M3: the flip of P, of another size. */
const M3_EDIT: Edit = {
  name: "clip-m3",
  parents: ["clip-p1"],
  steps: mirrorSteps,
  make: (clip, out) => void makeFlip(clip("clip-p1"), out, { vf: "scale=232:396" }),
};
/** LM: the flip of a lossless P, lossless itself. */
const LM_EDIT: Edit = {
  name: "clip-lm",
  parents: ["clip-p1"],
  steps: mirrorSteps,
  make: (clip, out) => void makeFlip(clip("clip-p1"), out, { qp: 0 }),
};
/** C: M reversed; its parent M. */
const C_EDIT: Edit = {
  name: "clip-c",
  parents: ["clip-m"],
  steps: (s) => [{ kind: "reverse", of: s("clip-m") }],
  make: (clip, out) => reverse(clip("clip-m"), out),
};
/** N: P encoded again, with no flip, under a mirror record of P. */
const N_EDIT: Edit = {
  name: "clip-m",
  parents: ["clip-p1"],
  steps: mirrorSteps,
  make: (clip, out) => void makeReencode(clip("clip-p1"), out),
};
/** D: the flip of P itself, under a record that calls it a scale of N; its parent N. */
const D_EDIT: Edit = {
  name: "clip-c",
  parents: ["clip-m"],
  steps: (s) => [{ kind: "scale", of: s("clip-m") }],
  make: (clip, out) => void makeFlip(clip("clip-p1"), out),
};
/** The maker of P in a mirror world: clip-p1 of the test pattern testsrc2, at `qp` when given. */
const patternPaid =
  (qp?: number): Record<string, (file: string) => void> =>
  ({ "clip-p1": (file) => void makePatternClip(file, 1, qp === undefined ? {} : { qp }) });

/**
 * The world with three paid clips (1 s each), the edits given, each with an edit record, the
 * looked clips (the paid ones and each edit unless `looked` names them), the spend file the spec
 * names, its screen built, and the spec of `beats`. `paid` makes a paid clip in place of the
 * clip of a flat colour, by file name.
 */
function world(o: { beats: Any[]; edits?: Edit[]; looked?: string[]; paid?: Record<string, (file: string) => void> }): World {
  const w = makeWorld();
  made.push(w.root);
  const c: Record<string, string> = {};
  const a: Record<string, string> = {};
  const lines: Line[] = [];
  ["clip-p1", "clip-p2", "clip-p3"].forEach((name, i) => {
    const file = path.join(w.clips, `${name}.mp4`);
    if (o.paid?.[name] !== undefined) o.paid[name](file);
    else makeClip(file, [40 + i * 60, 90, 170], 1);
    c[`${name}.mp4`] = shaFile(file);
    a[name] = att(i + 1);
    lines.push(...paidLines(a[name], c[`${name}.mp4`]));
  });
  const clip = (name: string): string => path.join(w.clips, `${name}.mp4`);
  const edits = path.join(w.root, "edits");
  fs.mkdirSync(edits);
  for (const e of o.edits ?? []) {
    e.make(clip, clip(e.name));
    c[`${e.name}.mp4`] = shaFile(clip(e.name));
    writeJson(path.join(edits, `${c[`${e.name}.mp4`]}.clipedit.json`), editRecord(c[`${e.name}.mp4`], e.parents.map((p) => c[`${p}.mp4`]), e.steps((name) => c[`${name}.mp4`])));
  }
  for (const name of o.looked ?? ["clip-p1", "clip-p2", "clip-p3", ...(o.edits ?? []).map((e) => e.name)]) {
    writeClipLook(w.look, c[`${name}.mp4`]);
  }
  const ledger = writeLines(w.root, LEDGER, lines);
  const value = { ...w.specValue, beats: o.beats, clips: [...(w.specValue.clips as Any[]), ...["clip-p1", "clip-p2", "clip-p3", ...(o.edits ?? []).map((e) => e.name)].map(clipItem)], screens: [HOME()] };
  const faults = checkFilmSpec(value);
  if (faults.length > 0) throw new Error(`the made-up spec does not pass film:spec check: ${faults.join(" | ")}`);
  w.specValue = value;
  w.spec = writeJson(w.spec, value);
  buildScreens(w);
  return { w, edits, ledger, c, a };
}

/** The four beats of the pass run: a card, clip E 0.6 s, the home screen 0.4 s, the paid clip P3 0.5 s; 20 frames. */
const MAIN_BEATS = (): Any[] => [BASE_BEATS()[0], { n: 2, kind: "clip", source: "clip-e", seconds: 0.6 }, BASE_BEATS()[2], { n: 4, kind: "clip", source: "clip-p3", seconds: 0.5 }];

/** The four beats of a mirror world: the same, with beat 2 playing the mirror clip `source`. */
const MIRROR_BEATS = (source: string): Any[] => [BASE_BEATS()[0], { n: 2, kind: "clip", source, seconds: 0.6 }, BASE_BEATS()[2], { n: 4, kind: "clip", source: "clip-p3", seconds: 0.5 }];

/** A fresh out folder. */
const outOf = (): string => tmp("out");

/** The options of the input flags: false leaves the option out; a string names that folder, or those files in place of the spec's spend file. */
interface Flags {
  edits?: string | false;
  look?: string | false;
  spend?: string[] | false;
}

/** The input flags of a build, a recut or a film:check of a world. */
const flags = (x: World, o: Flags = {}): string[] => [
  ...(o.spend === false ? [] : (o.spend ?? [x.ledger]).flatMap((f) => ["--spend", f])),
  ...(o.look === false ? [] : ["--clip-look", o.look === undefined ? x.w.look : o.look]),
  "--card-logo",
  x.w.logo,
  ...(o.edits === false ? [] : ["--clip-edits", o.edits === undefined ? x.edits : o.edits]),
];

/** The argv of a build of a spec into a fresh out folder. */
const buildArgv = (x: World, spec = x.w.spec, extra = flags(x)): string[] => ["build", "--spec", spec, "--clips", x.w.clips, "--screens", x.w.screens, "--out", outOf(), ...extra];

/** The argv of a recut of a cut into a fresh out folder. */
const recutArgv = (x: World, from: string, beats: number[], spec = x.w.spec, extra = flags(x)): string[] => ["recut", "--spec", spec, "--from", from, "--beats", beats.join(","), "--out", outOf(), "--clips", x.w.clips, "--screens", x.w.screens, ...extra];

/** The argv of a film:check of a cut folder, its picture as the film; `spec` is the spec the cut was built from; `clips` gives --clips, which is left out by default. */
const checkArgv = (x: World, cut: string, o: { edits?: string | false; spend?: string[]; spec?: string; clips?: string } = {}): string[] => [
  "--spec",
  o.spec ?? x.w.spec,
  "--cut",
  cut,
  "--film",
  path.join(cut, PICTURE),
  ...(o.spend ?? []).flatMap((f) => ["--spend", f]),
  ...(o.edits === false ? [] : ["--clip-edits", o.edits === undefined ? x.edits : o.edits]),
  ...(o.clips === undefined ? [] : ["--clips", o.clips]),
];

const runCut = (argv: string[]): CliResult => filmCut.runFilmCut(argv);
const runCheck = (argv: string[]): CliResult => filmCheck.runFilmCheck(argv);
const verify = (dir: string): CliResult => runCut(["verify", "--cut", dir]);
const outDirOf = (argv: string[]): string => argv[argv.indexOf("--out") + 1];

function readRecord(dir: string): Any {
  return JSON.parse(fs.readFileSync(path.join(dir, RECORD), "utf8")) as Any;
}

/** The record of a cut folder changed by `edit` and written back with the tool's layout. */
function editRecordOf(dir: string, edit: (rec: Any) => void): Any {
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
function specLike(x: World, edit: (v: Any) => void): string {
  const v = JSON.parse(JSON.stringify(x.w.specValue)) as Any;
  edit(v);
  return respec(x.w, v);
}

let spendCount = 0;
/** A spend file with the lines of the spec's spend file changed by `change`. */
function spendLike(x: World, change: (lines: Line[]) => void): string {
  const lines = jsonl(x.ledger);
  change(lines);
  return writeLines(x.w.spend, `spend-${++spendCount}.jsonl`, lines);
}

/** Keep the lines `keep` accepts (the list changes in place). */
const keepOnly = (lines: Line[], keep: (l: Line) => boolean): void => {
  lines.splice(0, lines.length, ...lines.filter(keep));
};
/** The outcome line of the clip `sha256` gone. */
const noOutcome = (sha256: string) => (lines: Line[]): void => keepOnly(lines, (l) => !(l.kind === "outcome" && l.file_sha256 === sha256));
/** The outcome line of the clip `sha256`. */
const outcomeOf = (lines: Line[], sha256: string): Line => lines.find((l) => l.kind === "outcome" && l.file_sha256 === sha256) as Line;

/** Run `fn` with the spec's spend file of the world holding `lines`, and put it back after. */
function withLedger<T>(x: World, lines: Line[], fn: () => T): T {
  const before = fs.readFileSync(x.ledger);
  try {
    writeLines(x.w.root, LEDGER, lines);
    return fn();
  } finally {
    fs.writeFileSync(x.ledger, before);
  }
}

/** A look folder with the look records of the world changed by `change`. */
function looksLike(x: World, change: (recs: Any[]) => void): string {
  const dir = tmp("look");
  const recs = fs.readdirSync(x.w.look).map((n) => JSON.parse(fs.readFileSync(path.join(x.w.look, n), "utf8")) as Any);
  change(recs);
  for (const r of recs) writeJson(path.join(dir, `${r.clip_sha256}.cliplook.json`), r);
  return dir;
}
/** The look record of the clip `sha256`. */
const lookOf = (recs: Any[], sha256: string): Any => recs.find((r) => r.clip_sha256 === sha256) as Any;
/** The look record of the clip `sha256` gone. */
const dropLook = (recs: Any[], sha256: string): void => {
  for (let i = recs.length - 1; i >= 0; i--) if (recs[i].clip_sha256 === sha256) recs.splice(i, 1);
};

/** An edit folder with the edit records of the world changed by `change` (each record as the text of its file). */
function editsLike(x: World, change: (recs: { at: string; text: string }[]) => void): string {
  const dir = tmp("edits");
  const recs = fs.readdirSync(x.edits).sort().map((n) => ({ at: n.replace(/\.clipedit\.json$/, ""), text: fs.readFileSync(path.join(x.edits, n), "utf8") }));
  change(recs);
  for (const r of recs) fs.writeFileSync(path.join(dir, `${r.at}.clipedit.json`), r.text);
  return dir;
}
/** The record of the clip `sha256`. */
const editAt = (recs: { at: string; text: string }[], sha256: string): { at: string; text: string } => recs.find((r) => r.at === sha256) as { at: string; text: string };
/** The record of the clip `sha256` gone. */
const dropEdit = (recs: { at: string; text: string }[], sha256: string): void => {
  for (let i = recs.length - 1; i >= 0; i--) if (recs[i].at === sha256) recs.splice(i, 1);
};
/** An edit folder with the record of the clip `sha256` changed as JSON. */
const changeEdit = (x: World, sha256: string, change: (rec: Any) => void): string =>
  editsLike(x, (recs) => {
    const r = editAt(recs, sha256);
    const rec = JSON.parse(r.text) as Any;
    change(rec);
    r.text = `${JSON.stringify(rec, null, 2)}\n`;
  });

// ── the refusal arms: one table for the run in-process and for the run through the built tool ─

/** One run of an arm, on fresh state; `after` puts the world as it was once the run is over. */
interface Run {
  argv: string[];
  /** The --out folder of the run, which has to hold nothing after a refusal. */
  outDir?: string;
  after?: () => void;
}

interface Arm {
  name: string;
  run: () => Run;
  code: string;
  detail: () => string | RegExp;
  /** The arm needs a symlink. */
  posix?: boolean;
  /** Why the arm cannot run on this machine, when it cannot; null when it can. */
  cannot?: () => string | null;
}

/** A build of a world into a fresh out folder. */
const buildRun = (x: World, extra = flags(x), spec = x.w.spec): Run => {
  const argv = buildArgv(x, spec, extra);
  return { argv, outDir: outDirOf(argv) };
};
/** A verify of a cut folder. */
const verifyRun = (dir: string): Run => ({ argv: ["verify", "--cut", dir] });

/** The worlds and the cut of the pass run, made once. */
let X: World;
let OUT: string;
let RES: CliResult;
/** The fixture's own world: its four beats, no edited clip. */
let PLAIN: CutWorld;
/** The chain: E, then F (E trimmed), G (F trimmed) and H (G trimmed), each a free edit of the one before. */
let CH: World;
/** Two edits of one parent: E and E3. */
let TW: World;
/** A two-shot beat with the paid clip P3 on top and E below. */
let TS: World;
let TWO_SHOT_OUT: string;
/** The result of that build. */
let TWO_SHOT_RES: CliResult;
/** The mirror world: P (the test pattern), M (its flip) and Q (P encoded again); beat 2 plays M. */
let MW: World;
let MW_OUT: string;
let MW_RES: CliResult;
/** M2 (the flip of half the frames of P) and M3 (the flip of P of another size). */
let BW: World;
/** The lossless pair: P and LM, both libx264 -qp 0. */
let LW: World;
/** The chain: M (the mirror of P) and C (M reversed); beat 2 plays C. */
let CW: World;
/** The false chain: N (P encoded again, under a mirror record of P) and D (the flip of P, under a record that calls it a scale of N); beat 2 plays D. */
let DW: World;

beforeAll(() => {
  if (SKIP !== null) return;
  X = world({ beats: MAIN_BEATS(), edits: [E_EDIT] });
  const argv = buildArgv(X);
  OUT = outDirOf(argv);
  RES = runCut(argv);
  PLAIN = makeWorld();
  made.push(PLAIN.root);
  makeClips(PLAIN);
  buildScreens(PLAIN);
  CH = world({
    beats: [BASE_BEATS()[0], { n: 2, kind: "clip", source: "clip-f", seconds: 0.6 }, BASE_BEATS()[2], { n: 4, kind: "clip", source: "clip-p3", seconds: 0.5 }],
    edits: [
      E_EDIT,
      { name: "clip-f", parents: ["clip-e"], steps: (s) => [{ kind: "trim", of: s("clip-e"), from: 0, to: 1.5 }], make: (clip, out) => trim(clip("clip-e"), out, 1.5) },
      { name: "clip-g", parents: ["clip-f"], steps: (s) => [{ kind: "trim", of: s("clip-f"), from: 0, to: 1.2 }], make: (clip, out) => trim(clip("clip-f"), out, 1.2) },
      { name: "clip-h", parents: ["clip-g"], steps: (s) => [{ kind: "trim", of: s("clip-g"), from: 0, to: 1 }], make: (clip, out) => trim(clip("clip-g"), out, 1) },
    ],
    // E has no look here: no beat plays it
    looked: ["clip-p1", "clip-p2", "clip-p3", "clip-f", "clip-g"],
  });
  TW = world({
    beats: [BASE_BEATS()[0], { n: 2, kind: "clip", source: "clip-e", seconds: 0.6 }, BASE_BEATS()[2], { n: 4, kind: "clip", source: "clip-e3", seconds: 0.5 }],
    edits: [E_EDIT, E3_EDIT],
  });
  TS = world({
    beats: [BASE_BEATS()[0], { n: 2, kind: "two-shot", source: "clip-p3", source_bottom: "clip-e", seconds: 0.6 }, BASE_BEATS()[2], { n: 4, kind: "clip", source: "clip-p3", seconds: 0.5 }],
    edits: [E_EDIT, E3_EDIT],
  });
  // the mirror worlds: P is the test pattern, M its flip, Q P encoded again; beat 2 plays the mirror clip M (LM, the lossless flip, there)
  MW = world({ beats: MIRROR_BEATS("clip-m"), edits: [M_EDIT, Q_EDIT], paid: patternPaid() });
  const mirror = mirrorBuild(MW);
  MW_OUT = mirror.outDir as string;
  MW_RES = runCut(mirror.argv);
  BW = world({ beats: MIRROR_BEATS("clip-m2"), edits: [M2_EDIT, M3_EDIT], paid: patternPaid() });
  LW = world({ beats: MIRROR_BEATS("clip-lm"), edits: [LM_EDIT], paid: patternPaid(0) });
  // the mirror record deeper in a chain: M is made first, then C over it (so is D over N, which needs P alone)
  CW = world({ beats: MIRROR_BEATS("clip-c"), edits: [M_EDIT, C_EDIT], paid: patternPaid() });
  DW = world({ beats: MIRROR_BEATS("clip-c"), edits: [N_EDIT, D_EDIT], paid: patternPaid() });
  const two = buildArgv(TS);
  TWO_SHOT_OUT = outDirOf(two);
  // the result is kept: the first case of [7b] reads it, so a switch-off of the bottom clip shows there
  TWO_SHOT_RES = runCut(two);
});

const P1 = (): string => shaOf(X, "clip-p1");
const P2 = (): string => shaOf(X, "clip-p2");
const P3 = (): string => shaOf(X, "clip-p3");
const E = (): string => shaOf(X, "clip-e");
const A1 = (): string => X.a["clip-p1"];
const A2 = (): string => X.a["clip-p2"];
/** The sha256s ascending, as the record writes a list of parents. */
const ascending = (...shas: string[]): string[] => [...shas].sort();
const FREE_KINDS = "reverse, trim, join, speed, scale, fps, pad, hold, mirror";

/** Run `make` with the file of E replaced by another free edit (P2 reversed alone) of the sha256 it gives; the file is put back after the run. */
const withOtherEdit = (make: (sha256: string, outDir: string) => Omit<Run, "outDir" | "after">): Run => {
  const file = path.join(X.w.clips, "clip-e.mp4");
  const before = fs.readFileSync(file);
  const other = path.join(tmp("other"), "clip-x.mp4");
  reverse(path.join(X.w.clips, "clip-p2.mp4"), other);
  fs.copyFileSync(other, file);
  const run = make(shaFile(file), outOf());
  return { ...run, after: () => fs.writeFileSync(file, before) };
};
/** A recut of the criterion 1 cut of `beats`, into `outDir`. */
const recutOf = (beats: number[], outDir: string): Omit<Run, "outDir" | "after"> => ({ argv: ["recut", "--spec", X.w.spec, "--from", OUT, "--beats", beats.join(","), "--out", outDir, "--clips", X.w.clips, "--screens", X.w.screens, ...flags(X)] });
/** The criterion 1 cut copied and its record changed by `edit`. */
const tmpClone = (edit: (rec: Any) => void): string => {
  const dir = cloneCut(OUT);
  editRecordOf(dir, edit);
  return dir;
};
/** A folder that does not exist, under the root of a world. */
const noFolder = (root: string): string => path.join(root, "no-such-folder");
/** A cut of the world X whose beats play paid clips alone (beat 2 plays P2), with the spec it was built from: no clip is on the edit way. Built once. */
let PAID: { spec: string; out: string };
const paidCut = (): { spec: string; out: string } => {
  if (PAID === undefined) {
    const spec = specLike(X, (v) => void (v.beats[1].source = "clip-p2"));
    const out = outOf();
    const r = runCut(["build", "--spec", spec, "--clips", X.w.clips, "--screens", X.w.screens, "--out", out, ...flags(X)]);
    expect([r.code, r.err]).toEqual([0, ""]);
    PAID = { spec, out };
  }
  return PAID;
};

// (2) no way round
const ROWS2: Arm[] = [
  { name: "[2] E with no --clip-edits at all refuses not-in-spend, the line of today", run: () => buildRun(X, flags(X, { edits: false })), code: "not-in-spend", detail: () => `not-in-spend clip clip-e sha256=${E()} has no outcome line of status ok with that sha256 in --spend` },
  { name: "[2] E with --clip-edits naming a folder that holds no record of E refuses not-in-spend", run: () => buildRun(X, flags(X, { edits: tmp("no-record") })), code: "not-in-spend", detail: () => "--clip-edits holds no edit record of it" },
  { name: "[2] --clip-edits naming a folder that does not exist refuses edit-record-bad", run: () => buildRun(X, flags(X, { edits: path.join(X.w.root, "no-such-folder") })), code: "edit-record-bad", detail: () => "is not a real folder" },
  {
    // a link to the real folder of the world, which holds the record of E: a build read through it would pass
    name: "[2] --clip-edits naming a symlink to the real folder of edit records refuses edit-record-bad",
    posix: true,
    run: () => {
      const link = path.join(tmp("link"), "edits");
      fs.symlinkSync(X.edits, link);
      return buildRun(X, flags(X, { edits: link }));
    },
    code: "edit-record-bad",
    detail: () => "is not a real folder",
  },
  {
    name: "[2] --clip-edits naming a folder that does not exist refuses edit-record-bad on the fixture's own four beats, where no clip needs the edit way",
    run: () => {
      const argv = ["build", "--spec", PLAIN.spec, "--clips", PLAIN.clips, "--screens", PLAIN.screens, "--out", outOf(), "--spend", PLAIN.spendFile, "--clip-look", PLAIN.look, "--captions", PLAIN.captions, "--card-logo", PLAIN.logo, "--watermark", PLAIN.pill, "--clip-edits", path.join(PLAIN.root, "no-such-folder")];
      return { argv, outDir: outDirOf(argv) };
    },
    code: "edit-record-bad",
    detail: () => "is not a real folder",
  },
  {
    name: "[2] no --spend, a spec with no clip beat and --clip-edits naming a folder that does not exist refuse edit-record-bad",
    run: () => {
      // the card and the screen of the fixture: the gate has no clip to show and no spend file to read
      const spec = respec(PLAIN, { ...PLAIN.specValue, beats: [BASE_BEATS()[0], BASE_BEATS()[2]] });
      const argv = ["build", "--spec", spec, "--clips", PLAIN.clips, "--screens", PLAIN.screens, "--out", outOf(), "--card-logo", PLAIN.logo, "--clip-edits", noFolder(PLAIN.root)];
      return { argv, outDir: outDirOf(argv) };
    },
    code: "edit-record-bad",
    detail: () => "is not a real folder",
  },
  {
    name: "[2] recut --beats 1 (the card beat), no --spend and --clip-edits naming a folder that does not exist refuse edit-record-bad",
    run: () => {
      const argv = recutArgv(X, OUT, [1], X.w.spec, flags(X, { spend: false, edits: noFolder(X.w.root) }));
      return { argv, outDir: outDirOf(argv) };
    },
    code: "edit-record-bad",
    detail: () => "is not a real folder",
  },
  { name: "[2] E with --clip-edits and no --spend refuses spend-missing, as today", run: () => buildRun(X, flags(X, { spend: false })), code: "spend-missing", detail: () => "spend-missing the spec holds a clip or a two-shot beat and --spend names no file" },
  { name: "[2] E with an edit record and passing parents but no clip look of the sha256 of E refuses clip-not-looked, naming the id of E", run: () => buildRun(X, flags(X, { look: looksLike(X, (rs) => dropLook(rs, E())) })), code: "clip-not-looked", detail: () => `clip-not-looked source clip-e sha256=${E()}` },
  {
    name: "[2] E with a clip look of another checklist version refuses clip-look-stale",
    run: () => buildRun(X, flags(X, { look: looksLike(X, (rs) => void (lookOf(rs, E()).checklist_version = "000000000000")) })),
    code: "clip-look-stale",
    detail: () => whole(`clip-look-stale source clip-e sha256=${E()}: its clip look record holds checklist version 000000000000, this code holds ${CLIP_CHECKLIST_VERSION}; look at the clip again and ack it under the current lines`),
  },
  {
    name: "[2] a clip whose sha256 has a failed outcome line only and no edit record refuses not-in-spend",
    run: () => buildRun(X, flags(X, { edits: editsLike(X, (rs) => dropEdit(rs, E())), spend: [X.ledger, spendLike(X, (ls) => void ls.push({ ...outcomeOf(ls, P2()), file_sha256: E(), status: "failed" }))] })),
    code: "not-in-spend",
    detail: () => `not-in-spend clip clip-e sha256=${E()} has no outcome line of status ok with that sha256 in --spend`,
  },
  {
    name: "[2] E with no look and P2 unpaid refuses edit-parent: the parent before the clip's own look",
    run: () => buildRun(X, flags(X, { look: looksLike(X, (rs) => dropLook(rs, E())), spend: [spendLike(X, noOutcome(P2()))] })),
    code: "edit-parent",
    detail: () => `edit-parent clip clip-e parent sha256=${P2()} not-in-spend`,
  },
];

// (3) a parent that is not paid or not looked
const ROWS3: Arm[] = [
  { name: "[3] P2 with no outcome line refuses edit-parent, then not-in-spend", run: () => buildRun(X, flags(X, { spend: [spendLike(X, noOutcome(P2()))] })), code: "edit-parent", detail: () => `edit-parent clip clip-e parent sha256=${P2()} not-in-spend: the parent has no outcome line of status ok with that sha256 in --spend` },
  { name: "[3] P2 with an outcome line of status failed only refuses edit-parent, then not-in-spend", run: () => buildRun(X, flags(X, { spend: [spendLike(X, (ls) => void (outcomeOf(ls, P2()).status = "failed"))] })), code: "edit-parent", detail: () => `edit-parent clip clip-e parent sha256=${P2()} not-in-spend` },
  { name: "[3] P2 only on an ok outcome line of service gemini-image refuses edit-parent, then spend-not-video", run: () => buildRun(X, flags(X, { spend: [spendLike(X, (ls) => void (outcomeOf(ls, P2()).service = STILL_SERVICE))] })), code: "edit-parent", detail: () => `edit-parent clip clip-e parent sha256=${P2()} spend-not-video` },
  { name: "[3] P2 with a spend line and no clip look refuses edit-parent, then clip-not-looked", run: () => buildRun(X, flags(X, { look: looksLike(X, (rs) => dropLook(rs, P2())) })), code: "edit-parent", detail: () => `edit-parent clip clip-e parent sha256=${P2()} clip-not-looked` },
  // the fixture's record keeps the current checklist version: the line names the schema alone
  { name: "[3] P2 with a clip-look/1 record refuses edit-parent, then clip-look-stale", run: () => buildRun(X, flags(X, { look: looksLike(X, (rs) => void (lookOf(rs, P2()).schema = "clip-look/1")) })), code: "edit-parent", detail: () => whole(`edit-parent clip clip-e parent sha256=${P2()} clip-look-stale: ${PARENT_OLD_SCHEMA}`) },
  {
    name: "[3] P2 with a clip-look/1 record that holds no checklist version refuses edit-parent, then clip-look-stale with the same detail",
    run: () =>
      buildRun(
        X,
        flags(X, {
          look: looksLike(X, (rs) => {
            const rec = lookOf(rs, P2());
            rec.schema = "clip-look/1";
            delete rec.checklist_version;
          }),
        }),
      ),
    code: "edit-parent",
    detail: () => whole(`edit-parent clip clip-e parent sha256=${P2()} clip-look-stale: ${PARENT_OLD_SCHEMA}`),
  },
  { name: "[3] P1 and P2 both with clip-look/1 records refuse one edit-parent line naming P1, the first parent in record order", run: () => buildRun(X, flags(X, { look: looksLike(X, (rs) => [P1(), P2()].forEach((s) => void (lookOf(rs, s).schema = "clip-look/1"))) })), code: "edit-parent", detail: () => whole(`edit-parent clip clip-e parent sha256=${P1()} clip-look-stale: ${PARENT_OLD_SCHEMA}`) },
  { name: "[3] P2 with a clip look of another checklist version refuses edit-parent, then clip-look-stale naming both versions", run: () => buildRun(X, flags(X, { look: looksLike(X, (rs) => void (lookOf(rs, P2()).checklist_version = "000000000000")) })), code: "edit-parent", detail: () => whole(`edit-parent clip clip-e parent sha256=${P2()} clip-look-stale: ${PARENT_VERSION_STALE}`) },
];

// (4) the faults of an edit record
const ROWS4: Arm[] = [
  { name: "[4] a record that is not JSON refuses edit-record-bad", run: () => buildRun(X, flags(X, { edits: editsLike(X, (rs) => void (editAt(rs, E()).text = "{ not json")) })), code: "edit-record-bad", detail: () => "is not JSON" },
  { name: "[4] a schema other than clip-free-edit/1 refuses edit-record-bad", run: () => buildRun(X, flags(X, { edits: changeEdit(X, E(), (r) => void (r.schema = "clip-free-edit/2")) })), code: "edit-record-bad", detail: () => 'schema "clip-free-edit/2" is not clip-free-edit/1' },
  { name: "[4] a record under the file name of the sha256 of E whose clip_sha256 is of another file refuses edit-record-bad", run: () => buildRun(X, flags(X, { edits: changeEdit(X, E(), (r) => void (r.clip_sha256 = sha("another made-up file"))) })), code: "edit-record-bad", detail: () => "is not the sha256 of its file name" },
  { name: "[4] a parent sha256 of 63 hex refuses edit-record-bad", run: () => buildRun(X, flags(X, { edits: changeEdit(X, E(), (r) => void (r.parents[0] = "a".repeat(63))) })), code: "edit-record-bad", detail: () => "parents[0] " },
  { name: "[4] an empty parents refuses edit-record-bad", run: () => buildRun(X, flags(X, { edits: changeEdit(X, E(), (r) => void (r.parents = [])) })), code: "edit-record-bad", detail: () => "parents is not a list with at least one sha256" },
  { name: "[4] a parent equal to clip_sha256 refuses edit-record-bad", run: () => buildRun(X, flags(X, { edits: changeEdit(X, E(), (r) => void (r.parents = [E()])) })), code: "edit-record-bad", detail: () => "is the edited clip itself" },
  { name: "[4] a parent named twice refuses edit-record-bad", run: () => buildRun(X, flags(X, { edits: changeEdit(X, E(), (r) => void (r.parents = [P1(), P1()])) })), code: "edit-record-bad", detail: () => "is named twice" },
  { name: "[4] an empty steps refuses edit-record-bad", run: () => buildRun(X, flags(X, { edits: changeEdit(X, E(), (r) => void (r.steps = [])) })), code: "edit-record-bad", detail: () => "steps is not a list with at least one step" },
  { name: "[4] no by refuses edit-record-bad", run: () => buildRun(X, flags(X, { edits: changeEdit(X, E(), (r) => void delete r.by) })), code: "edit-record-bad", detail: () => "by is not a non-empty string" },
  { name: "[4] a by of an empty string refuses edit-record-bad", run: () => buildRun(X, flags(X, { edits: changeEdit(X, E(), (r) => void (r.by = "")) })), code: "edit-record-bad", detail: () => "by is not a non-empty string" },
  { name: "[4] a key the schema does not hold refuses edit-record-bad", run: () => buildRun(X, flags(X, { edits: changeEdit(X, E(), (r) => void (r.tool = "ffmpeg")) })), code: "edit-record-bad", detail: () => 'holds the key "tool"' },
  {
    name: "[4] a right record of E copied under the file name of another sha256, with no file under the name of E, refuses not-in-spend for E",
    run: () => buildRun(X, flags(X, { edits: editsLike(X, (rs) => void (editAt(rs, E()).at = sha("another made-up clip"))) })),
    code: "not-in-spend",
    detail: () => `not-in-spend clip clip-e sha256=${E()} has no outcome line of status ok with that sha256 in --spend, and --clip-edits holds no edit record of it`,
  },
  {
    name: "[4] a record file that is a symlink refuses edit-record-bad",
    posix: true,
    run: () => {
      const dir = editsLike(X, (rs) => dropEdit(rs, E()));
      const away = path.join(tmp("away"), "record.clipedit.json");
      fs.copyFileSync(path.join(X.edits, `${E()}.clipedit.json`), away);
      fs.symlinkSync(away, path.join(dir, `${E()}.clipedit.json`));
      return buildRun(X, flags(X, { edits: dir }));
    },
    code: "edit-record-bad",
    detail: () => "it is not a plain file",
  },
  {
    // lstat reads a file of mode 000 as a plain file, so the record is found; the read that follows fails
    name: "[4] an edit record of mode 000, which cannot be read, refuses edit-record-bad with a fault of its own",
    cannot: mode000Skip,
    run: () => {
      const dir = editsLike(X, (rs) => dropEdit(rs, E()));
      const file = path.join(dir, `${E()}.clipedit.json`);
      fs.copyFileSync(path.join(X.edits, `${E()}.clipedit.json`), file);
      fs.chmodSync(file, 0o000);
      const argv = buildArgv(X, X.w.spec, flags(X, { edits: dir }));
      return { argv, outDir: outDirOf(argv), after: () => fs.chmodSync(file, 0o644) };
    },
    code: "edit-record-bad",
    detail: () => `${E()}.clipedit.json: it cannot be read`,
  },
];

// (5) a step that claims a paid call
const ROWS5: Arm[] = [
  { name: "[5] a step of kind image_to_video refuses edit-step-not-free, naming the step number", run: () => buildRun(X, flags(X, { edits: changeEdit(X, E(), (r) => void (r.steps = [{ kind: "image_to_video" }])) })), code: "edit-step-not-free", detail: () => `edit-step-not-free clip clip-e sha256=${E()} step 1 kind "image_to_video" is not one of ${FREE_KINDS}` },
  { name: "[5] a step of kind reverse that holds a service key refuses edit-step-not-free", run: () => buildRun(X, flags(X, { edits: changeEdit(X, E(), (r) => void (r.steps = [{ kind: "reverse", service: "runway" }])) })), code: "edit-step-not-free", detail: () => "step 1 holds the key service, which speaks of a paid call" },
  { name: "[5] a step that holds an attempt_id refuses edit-step-not-free", run: () => buildRun(X, flags(X, { edits: changeEdit(X, E(), (r) => void (r.steps = [{ kind: "reverse", attempt_id: att(9) }])) })), code: "edit-step-not-free", detail: () => "step 1 holds the key attempt_id" },
  { name: "[5] a step that holds cost_usd 0.5 refuses edit-step-not-free", run: () => buildRun(X, flags(X, { edits: changeEdit(X, E(), (r) => void (r.steps = [{ kind: "join", cost_usd: 0.5 }])) })), code: "edit-step-not-free", detail: () => "step 1 holds the key cost_usd" },
  { name: "[5] a step that holds cost_usd 0 refuses edit-step-not-free", run: () => buildRun(X, flags(X, { edits: changeEdit(X, E(), (r) => void (r.steps = [{ kind: "join", cost_usd: 0 }])) })), code: "edit-step-not-free", detail: () => "step 1 holds the key cost_usd" },
];

// (6) a chain of edits, on the world whose beat 2 plays F
const CH_E = (): string => shaOf(CH, "clip-e");
const CH_F = (): string => shaOf(CH, "clip-f");
const ROWS6: Arm[] = [
  { name: "[6] the record of E removed refuses edit-parent, naming E, then not-in-spend", run: () => buildRun(CH, flags(CH, { edits: editsLike(CH, (rs) => dropEdit(rs, CH_E())) })), code: "edit-parent", detail: () => `edit-parent clip clip-f parent sha256=${CH_E()} not-in-spend` },
  { name: "[6] P1 unpaid refuses edit-parent, naming P1", run: () => buildRun(CH, flags(CH, { spend: [spendLike(CH, noOutcome(shaOf(CH, "clip-p1")))] })), code: "edit-parent", detail: () => `edit-parent clip clip-f parent sha256=${shaOf(CH, "clip-p1")} not-in-spend` },
  {
    name: "[6] two records that name each other as parent refuse edit-chain",
    run: () =>
      buildRun(
        CH,
        flags(CH, {
          edits: editsLike(CH, (rs) => {
            editAt(rs, CH_E()).text = `${JSON.stringify(editRecord(CH_E(), [CH_F()], [{ kind: "trim", of: CH_F() }]), null, 2)}\n`;
          }),
        }),
      ),
    code: "edit-chain",
    // F's record names E, E's record names F: from F the walk reads E's record and meets F again
    detail: () => `edit-chain clip clip-f sha256=${CH_F()}: the edit records reach the clip ${CH_F()} again`,
  },
  {
    name: "[6] a chain of 4 edit records refuses edit-chain",
    run: () => buildRun(CH, flags(CH), specLike(CH, (v) => void (v.beats[1].source = "clip-h"))),
    code: "edit-chain",
    detail: () => `edit-chain clip clip-h sha256=${shaOf(CH, "clip-h")}: more than 3 edit records lie between the clip a beat plays and a paid clip`,
  },
  {
    // the record of F names the edited clip E, then P3, and the record of E is not JSON: the walk reads E's record where it meets E
    name: "[6] a record that names an edited clip and, after it, a paid clip on no outcome line: the record of the edited clip, not JSON, refuses edit-record-bad before the paid clip is asked",
    run: () => buildRun(CH, flags(CH, { edits: chainEdits([CH_E(), shaOf(CH, "clip-p3")]), spend: [spendLike(CH, noOutcome(shaOf(CH, "clip-p3")))] })),
    code: "edit-record-bad",
    detail: () => `${CH_E()}.clipedit.json: it is not JSON`,
  },
  {
    // the paid clip comes first in the record, so it is asked first
    name: "[6] the same with the paid clip named first in the record: the parents are asked in record order, so edit-parent names it before the record of the edited clip is read",
    run: () => buildRun(CH, flags(CH, { edits: chainEdits([shaOf(CH, "clip-p3"), CH_E()]), spend: [spendLike(CH, noOutcome(shaOf(CH, "clip-p3")))] })),
    code: "edit-parent",
    detail: () => `edit-parent clip clip-f parent sha256=${shaOf(CH, "clip-p3")} not-in-spend`,
  },
];

/** An edit folder of the chain world where the record of F names `parents` and the record of E is not JSON. */
const chainEdits = (parents: string[]): string =>
  editsLike(CH, (rs) => {
    editAt(rs, CH_F()).text = `${JSON.stringify(editRecord(CH_F(), parents, [{ kind: "trim", of: CH_E() }, { kind: "join", of: shaOf(CH, "clip-p3") }]), null, 2)}\n`;
    editAt(rs, CH_E()).text = "{ not json";
  });

// (7) a two-shot beat, a recut and an edited record
const ROWS7: Arm[] = [
  {
    name: "[7] a two-shot beat with the bottom clip E and P2 unpaid refuses edit-parent",
    run: () => buildRun(TS, flags(TS, { spend: [spendLike(TS, noOutcome(shaOf(TS, "clip-p2")))] })),
    code: "edit-parent",
    detail: () => `edit-parent clip clip-e parent sha256=${shaOf(TS, "clip-p2")} not-in-spend`,
  },
  {
    name: "[7] recut --beats 2 with the file of E replaced by another free edit that has no edit record refuses not-in-spend",
    run: () => withOtherEdit((sha256, outDir) => recutOf([2], outDir)),
    code: "not-in-spend",
    detail: () => /^not-in-spend clip clip-e sha256=[0-9a-f]{64} has no outcome line of status ok with that sha256 in --spend, and --clip-edits holds no edit record of it$/,
  },
  {
    name: "[7] recut --beats 4 with the file of E replaced by another free edit, beat 2 not named, refuses beat-changed 2",
    run: () => withOtherEdit((_sha256, outDir) => recutOf([4], outDir)),
    code: "beat-changed",
    detail: () => "beat-changed 2 is not named in --beats and differs from the old cut",
  },
  { name: "[7] verify of a record with an entry of 63 hex in clip_parents of beat 2 refuses record-bad", run: () => verifyRun(tmpClone((rec) => void (rec.beats[1].clip_parents = [P1(), "a".repeat(63)]))), code: "record-bad", detail: () => "clip_parents holds an entry that is not 64 hex" },
  { name: "[7] verify of a record with an empty clip_parents refuses record-bad", run: () => verifyRun(tmpClone((rec) => void (rec.beats[1].clip_parents = []))), code: "record-bad", detail: () => "clip_parents is not a list with at least one sha256" },
  { name: "[7] verify of a record with a clip_parents on the card beat refuses record-bad", run: () => verifyRun(tmpClone((rec) => void (rec.beats[0].clip_parents = [P1()]))), code: "record-bad", detail: () => "beat 1 of the kind card holds a clip_parents" },
  { name: "[7] verify of a record with a clip_bottom_parents on a clip beat refuses record-bad", run: () => verifyRun(tmpClone((rec) => void (rec.beats[1].clip_bottom_parents = [P1()]))), code: "record-bad", detail: () => "beat 2 of the kind clip holds a clip_bottom_parents" },
];

const HOSTILE: Arm[] = [...ROWS2, ...ROWS3, ...ROWS4, ...ROWS5, ...ROWS6, ...ROWS7];

// (8) the folder of --clip-edits in film:check, a refusal of an input
const ROWS8: Arm[] = [
  { name: "[8] film:check with --clip-edits naming a folder that does not exist refuses edit-record-bad, exit 2", run: () => ({ argv: checkArgv(X, OUT, { edits: noFolder(X.w.root) }) }), code: "edit-record-bad", detail: () => "is not a real folder" },
  {
    name: "[8] film:check with no clip of the cut on the edit way and --clip-edits naming a folder that does not exist refuses edit-record-bad",
    run: () => {
      const p = paidCut();
      return { argv: checkArgv(X, p.out, { spec: p.spec, edits: noFolder(X.w.root) }) };
    },
    code: "edit-record-bad",
    detail: () => "is not a real folder",
  },
];

/** A refusal: exit 2, nothing on stdout, one stderr line with the code word first that holds the detail, and the out folder holds nothing. Returns the line. */
function judge(arm: Arm, call: (argv: string[]) => CliResult): string {
  const run = arm.run();
  let r: CliResult;
  try {
    r = call(run.argv);
  } finally {
    run.after?.();
  }
  expect([r.code, r.out]).toEqual([2, ""]);
  const text = r.err.trimEnd();
  expect(r.err).toBe(`${text}\n`);
  expect(text.split("\n")).toHaveLength(1);
  expect([arm.code, text.split(" ")[0]]).toEqual([arm.code, arm.code]);
  const detail = arm.detail();
  if (typeof detail === "string") expect(text).toContain(detail);
  else expect(text).toMatch(detail);
  if (run.outDir !== undefined) expect(fs.readdirSync(run.outDir)).toEqual([]);
  return text;
}

/** A built tool, as npm run starts it: node, tsx and the thin CLI; its real exit code, stdout and stderr. */
function built(cli: "tools/filmCut.ts" | "tools/filmCheck.ts", argv: string[]): CliResult {
  const r = spawnSync(process.execPath, ["node_modules/tsx/dist/cli.mjs", cli, ...argv], { cwd: REPO, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (r.error) throw r.error;
  return { code: r.status === null ? -1 : r.status, out: r.stdout, err: r.stderr };
}
/** The built film:cut. */
const tool = (argv: string[]): CliResult => built("tools/filmCut.ts", argv);
/** The built film:check. */
const checkTool = (argv: string[]): CliResult => built("tools/filmCheck.ts", argv);

const REPORT_3 = (): string => `spend-report clips paid=3 reached=3 not-reached=0 not-reached usd=0 clips usd=0.45 other usd=0`;

// ── [1] the pass run ──────────────────────────────────────────────────────────────────────

describe("[1] pass run", () => {
  ffTest("[1] the world: E is a free edit of P1 and P2 made by the system ffmpeg, on no spend line, with its record, its look and the papers of its parents", () => {
    expect(STILL_SERVICE).toBe("gemini-image");
    // two clips of 1 s at 24 fps, one reversed and joined after the other: 48 frames
    expect(framesOf(path.join(X.w.clips, "clip-p1.mp4"))).toBe(24);
    expect(framesOf(path.join(X.w.clips, "clip-e.mp4"))).toBe(48);
    // four clips, four files
    expect(new Set([P1(), P2(), P3(), E()]).size).toBe(4);
    const ledger = jsonl(X.ledger);
    // the attempt line names no file; the ok outcome line names the clip
    expect(ledger.map((l) => [l.kind, l.status, l.file_sha256, l.attempt_id])).toEqual([
      ["attempt", "attempted", undefined, A1()],
      ["outcome", "ok", P1(), A1()],
      ["attempt", "attempted", undefined, A2()],
      ["outcome", "ok", P2(), A2()],
      ["attempt", "attempted", undefined, X.a["clip-p3"]],
      ["outcome", "ok", P3(), X.a["clip-p3"]],
    ]);
    const rec = JSON.parse(fs.readFileSync(path.join(X.edits, `${E()}.clipedit.json`), "utf8"));
    expect(rec).toEqual({ schema: "clip-free-edit/1", clip_sha256: E(), parents: [P1(), P2()], steps: [{ kind: "reverse", of: P2() }, { kind: "join", of: P1() }], by: "made-up editor" });
    expect(fs.existsSync(path.join(X.w.look, `${E()}.cliplook.json`))).toBe(true);
  });

  ffTest("[1] a beat on a free edit of two paid clips, with its edit record, the papers of its parents and a look of its own, builds: the beat line of beat 2, PASS film-cut last, and verify prints FRAMES-IDENTICAL", () => {
    expect([RES.code, RES.err]).toEqual([0, ""]);
    const lines = outLines(RES);
    expect(lines.filter((l) => l.startsWith("film-cut beat=2 "))).toEqual([`film-cut beat=2 kind=clip frames=6 sha256=${shaFile(path.join(OUT, "seg", "beat-2.mp4"))}`]);
    expect(lines).toHaveLength(6);
    expect(lines[lines.length - 1]).toBe("PASS film-cut");
    expect(verify(OUT)).toEqual({ code: 0, out: "FRAMES-IDENTICAL frames=20\n", err: "" });
  });

  ffTest("[1] in the record beat 2 holds inputs.clip_sha256 equal to the sha256 of E and clip_parents equal to the sha256 of P1 and of P2 in ascending order, and beat 4 holds no clip_parents key", () => {
    const rec = readRecord(OUT);
    expect(rec.schema).toBe("film-cut/1");
    expect(rec.beats[1].inputs).toEqual({ clip_sha256: E() });
    expect(rec.beats[1].clip_parents).toEqual(ascending(P1(), P2()));
    expect("clip_parents" in rec.beats[3]).toBe(false);
    expect("clip_bottom_parents" in rec.beats[3]).toBe(false);
    // beat 2 alone holds a list: the key sits on the beat, next to source, not in inputs
    expect(rec.beats.map((b: Any) => "clip_parents" in b)).toEqual([false, true, false, false]);
    expect(Object.keys(rec.beats[1]).slice(0, 8)).toEqual(["n", "kind", "seconds", "frames", "start_frame", "source", "clip_parents", "caption"]);
    expect(rec.beats.map((b: Any) => "clip_bottom_parents" in b)).toEqual([false, false, false, false]);
  });

  ffTest("[1] a second build of the same inputs into a new folder gives a picture and a record of equal sha256", () => {
    const again = outOf();
    const r = runCut(["build", "--spec", X.w.spec, "--clips", X.w.clips, "--screens", X.w.screens, "--out", again, ...flags(X)]);
    expect([r.code, r.err, r.out]).toEqual([0, "", RES.out]);
    expect(shaFile(path.join(again, PICTURE))).toBe(shaFile(path.join(OUT, PICTURE)));
    expect(shaFile(path.join(again, RECORD))).toBe(shaFile(path.join(OUT, RECORD)));
  });

  ffTest("[1] a build of the fixture's own four beats (no edited clip) with --clip-edits and one without it give a record of equal sha256", () => {
    const base = ["build", "--spec", PLAIN.spec, "--clips", PLAIN.clips, "--screens", PLAIN.screens, "--spend", PLAIN.spendFile, "--clip-look", PLAIN.look, "--captions", PLAIN.captions, "--card-logo", PLAIN.logo, "--watermark", PLAIN.pill];
    const withOption = outOf();
    const without = outOf();
    const a = runCut([...base, "--out", withOption, "--clip-edits", X.edits]);
    const b = runCut([...base, "--out", without]);
    expect([a.code, a.err, b.code, b.err]).toEqual([0, "", 0, ""]);
    expect(shaFile(path.join(withOption, RECORD))).toBe(shaFile(path.join(without, RECORD)));
    expect(JSON.stringify(readRecord(withOption))).not.toContain("clip_parents");
  });

  ffTest("[1] a paid clip with an edit record of its own sha256 beside it builds, and its beat holds no clip_parents", () => {
    // P3 (beat 4) is on an ok outcome line: the record beside it is not read, and the beat holds no list
    const edits = editsLike(X, (rs) => {
      rs.push({ at: P3(), text: `${JSON.stringify(editRecord(P3(), [P1()], [{ kind: "reverse" }]), null, 2)}\n` });
    });
    const r = buildRun(X, flags(X, { edits }));
    const res = runCut(r.argv);
    expect([res.code, res.err]).toEqual([0, ""]);
    const rec = readRecord(r.outDir as string);
    expect("clip_parents" in rec.beats[3]).toBe(false);
    expect(rec.beats[1].clip_parents).toEqual(ascending(P1(), P2()));
  });

  ffTest("[1] a broken record of a sha256 no beat plays, in the same folder, does not stop the build", () => {
    const edits = editsLike(X, (rs) => void rs.push({ at: sha("a sha256 no beat plays"), text: "{ not json" }));
    const r = buildRun(X, flags(X, { edits }));
    expect(runCut(r.argv).code).toBe(0);
  });

  ffTest("[1] the sha256 and the mtime of the spend file are equal before and after the build", () => {
    const before = [shaFile(X.ledger), fs.statSync(X.ledger).mtimeMs];
    const r = buildRun(X);
    expect(runCut(r.argv).code).toBe(0);
    expect([shaFile(X.ledger), fs.statSync(X.ledger).mtimeMs]).toEqual(before);
  });
});

// ── [2] to [7]: the refusals, in-process ──────────────────────────────────────────────────

describe("[2] no way round", () => {
  rows(ROWS2, (arm) => judge(arm, runCut));
});

describe("[3] a parent that is not paid or not looked", () => {
  rows(ROWS3, (arm) => judge(arm, runCut));

  ffTest("[3] P2 with a passing look that holds a waived line passes", () => {
    const look = looksLike(X, (rs) => {
      const rec = lookOf(rs, P2());
      rec.answers.C1 = "waived";
      rec.waived = [{ line: "C1", by: "made-up looker", reason: "a made-up reason" }];
    });
    const r = buildRun(X, flags(X, { look }));
    const res = runCut(r.argv);
    expect([res.code, res.err]).toEqual([0, ""]);
    expect(readRecord(r.outDir as string).beats[1].clip_parents).toEqual(ascending(P1(), P2()));
  });

  ffTest("[3] the spend line of P2 present only in a second --spend file passes", () => {
    const first = spendLike(X, noOutcome(P2()));
    const second = spendLike(X, (ls) => keepOnly(ls, (l) => l.attempt_id === A2()));
    const r = buildRun(X, flags(X, { spend: [first, second] }));
    const res = runCut(r.argv);
    expect([res.code, res.err]).toEqual([0, ""]);
    expect(readRecord(r.outDir as string).beats[1].clip_parents).toEqual(ascending(P1(), P2()));
  });
});

describe("[4] the faults of an edit record", () => {
  rows(ROWS4, (arm) => judge(arm, runCut));
});

describe("[5] a step that claims a paid call", () => {
  rows(ROWS5, (arm) => judge(arm, runCut));
});

describe("[6] a chain of edits", () => {
  rows(ROWS6, (arm) => judge(arm, runCut));

  ffTest("[6] a beat on F, a free edit of E, builds with E on no look, and its clip_parents holds P1 and P2", () => {
    expect(fs.existsSync(path.join(CH.w.look, `${CH_E()}.cliplook.json`))).toBe(false);
    const r = buildRun(CH);
    const res = runCut(r.argv);
    expect([res.code, res.err]).toEqual([0, ""]);
    const rec = readRecord(r.outDir as string);
    expect(rec.beats[1].inputs.clip_sha256).toBe(CH_F());
    expect(rec.beats[1].clip_parents).toEqual(ascending(shaOf(CH, "clip-p1"), shaOf(CH, "clip-p2")));
    expect(verify(r.outDir as string).code).toBe(0);
  });

  ffTest("[6] a chain of 3 edit records between the played clip and the paid clips builds", () => {
    // H is played by no passing cut: G, F and E are the three records between G's clip and P1 and P2
    const r = buildRun(CH, flags(CH), specLike(CH, (v) => void (v.beats[1].source = "clip-g")));
    const res = runCut(r.argv);
    expect([res.code, res.err]).toEqual([0, ""]);
    const rec = readRecord(r.outDir as string);
    expect(rec.beats[1].inputs.clip_sha256).toBe(shaOf(CH, "clip-g"));
    expect(rec.beats[1].clip_parents).toEqual(ascending(shaOf(CH, "clip-p1"), shaOf(CH, "clip-p2")));
  });
});

describe("[7] two edits of one parent, a two-shot beat and a recut", () => {
  rows(ROWS7, (arm) => judge(arm, runCut));

  const listKeys = (dir: string): string[][] => readRecord(dir).beats.map((b: Any) => ["clip_parents" in b, "clip_bottom_parents" in b]);

  ffTest("[7a] beats 2 and 4 play E and E3, two edits that share the parent P1: the build exits 0 and both beats list P1", () => {
    const r = buildRun(TW);
    const res = runCut(r.argv);
    expect([res.code, res.err]).toEqual([0, ""]);
    const rec = readRecord(r.outDir as string);
    const p1 = shaOf(TW, "clip-p1");
    expect(rec.beats[1].clip_parents).toEqual(ascending(p1, shaOf(TW, "clip-p2")));
    expect(rec.beats[3].clip_parents).toEqual([p1]);
    expect(listKeys(r.outDir as string)).toEqual([
      [false, false],
      [true, false],
      [false, false],
      [true, false],
    ]);
    expect(verify(r.outDir as string).code).toBe(0);
  });

  ffTest("[7a] a cut whose beat 2 plays E and whose beat 4 plays P1 itself builds too, and beat 4 holds no list", () => {
    const r = buildRun(TW, flags(TW), specLike(TW, (v) => void (v.beats[3].source = "clip-p1")));
    const res = runCut(r.argv);
    expect([res.code, res.err]).toEqual([0, ""]);
    const rec = readRecord(r.outDir as string);
    expect(rec.beats[1].clip_parents).toEqual(ascending(shaOf(TW, "clip-p1"), shaOf(TW, "clip-p2")));
    expect("clip_parents" in rec.beats[3]).toBe(false);
  });

  ffTest("[7b] a two-shot beat with the paid clip P3 on top and the edited clip E below: the build exits 0, and the beat holds clip_bottom_parents (P1, P2) and no clip_parents", () => {
    expect([TWO_SHOT_RES.code, TWO_SHOT_RES.err]).toEqual([0, ""]);
    const rec = readRecord(TWO_SHOT_OUT);
    expect(rec.beats[1].kind).toBe("two-shot");
    expect("clip_parents" in rec.beats[1]).toBe(false);
    expect(rec.beats[1].clip_bottom_parents).toEqual(ascending(shaOf(TS, "clip-p1"), shaOf(TS, "clip-p2")));
    expect(listKeys(TWO_SHOT_OUT)).toEqual([
      [false, false],
      [false, true],
      [false, false],
      [false, false],
    ]);
    expect(verify(TWO_SHOT_OUT).code).toBe(0);
  });

  ffTest("[7b] with top and bottom swapped the beat holds clip_parents and no clip_bottom_parents", () => {
    const r = buildRun(TS, flags(TS), specLike(TS, (v) => {
      v.beats[1].source = "clip-e";
      v.beats[1].source_bottom = "clip-p3";
    }));
    const res = runCut(r.argv);
    expect([res.code, res.err]).toEqual([0, ""]);
    const rec = readRecord(r.outDir as string);
    expect(rec.beats[1].clip_parents).toEqual(ascending(shaOf(TS, "clip-p1"), shaOf(TS, "clip-p2")));
    expect("clip_bottom_parents" in rec.beats[1]).toBe(false);
  });

  ffTest("[7b] with source the edited clip E3 and source_bottom the edited clip E it builds, and the beat holds clip_parents (P1) and clip_bottom_parents (P1, P2)", () => {
    const r = buildRun(TS, flags(TS), specLike(TS, (v) => {
      v.beats[1].source = "clip-e3";
      v.beats[1].source_bottom = "clip-e";
    }));
    const res = runCut(r.argv);
    expect([res.code, res.err]).toEqual([0, ""]);
    const rec = readRecord(r.outDir as string);
    expect(rec.beats[1].clip_parents).toEqual([shaOf(TS, "clip-p1")]);
    expect(rec.beats[1].clip_bottom_parents).toEqual(ascending(shaOf(TS, "clip-p1"), shaOf(TS, "clip-p2")));
    expect(verify(r.outDir as string).code).toBe(0);
  });

  ffTest("[7c] recut --beats 4 of the criterion 1 cut, beat 2 not named: the new record holds beat 2's clip_parents as the old one, verify prints FRAMES-IDENTICAL, and film:check of the recut exits 0 with three paid clips reached", () => {
    const argv = recutArgv(X, OUT, [4]);
    const r = runCut(argv);
    expect([r.code, r.err]).toEqual([0, ""]);
    const dir = outDirOf(argv);
    expect(readRecord(dir).beats[1].clip_parents).toEqual(readRecord(OUT).beats[1].clip_parents);
    expect(readRecord(dir).recut_beats).toEqual([4]);
    expect(verify(dir)).toEqual({ code: 0, out: "FRAMES-IDENTICAL frames=20\n", err: "" });
    const c = runCheck(checkArgv(X, dir));
    expect([c.code, c.err]).toEqual([0, ""]);
    expect(outLines(c)).toContain(REPORT_3());
  });

  ffTest("[7c] recut --beats 4 of the two-shot cut, beat 2 not named: the new record holds beat 2 as the old one, clip_bottom_parents in place and no clip_parents, verify prints FRAMES-IDENTICAL, and film:check of the recut exits 0 with three paid clips reached", () => {
    const argv = recutArgv(TS, TWO_SHOT_OUT, [4]);
    const r = runCut(argv);
    expect([r.code, r.err]).toEqual([0, ""]);
    const rec = readRecord(outDirOf(argv));
    expect(rec.beats[1]).toEqual(readRecord(TWO_SHOT_OUT).beats[1]);
    expect(rec.beats[1].clip_bottom_parents).toEqual(ascending(shaOf(TS, "clip-p1"), shaOf(TS, "clip-p2")));
    expect("clip_parents" in rec.beats[1]).toBe(false);
    expect(verify(outDirOf(argv))).toEqual({ code: 0, out: "FRAMES-IDENTICAL frames=20\n", err: "" });
    const c = runCheck(checkArgv(TS, outDirOf(argv)));
    expect([c.code, c.err]).toEqual([0, ""]);
    expect(outLines(c)).toContain("spend-report clips paid=3 reached=3 not-reached=0 not-reached usd=0 clips usd=0.45 other usd=0");
  });

  ffTest("[7c] the new edit with its record, parents and look in place and beat 2 named: recut --beats 2 exits 0, the beat lists the parent of the new edit, and verify prints FRAMES-IDENTICAL", () => {
    const file = path.join(X.w.clips, "clip-e.mp4");
    const before = fs.readFileSync(file);
    const other = path.join(tmp("other"), "clip-x.mp4");
    reverse(path.join(X.w.clips, "clip-p2.mp4"), other);
    fs.copyFileSync(other, file);
    const sha256 = shaFile(file);
    const record = path.join(X.edits, `${sha256}.clipedit.json`);
    const look = path.join(X.w.look, `${sha256}.cliplook.json`);
    try {
      writeJson(record, editRecord(sha256, [P2()], [{ kind: "reverse", of: P2() }]));
      writeClipLook(X.w.look, sha256);
      const argv = recutArgv(X, OUT, [2]);
      const r = runCut(argv);
      expect([r.code, r.err]).toEqual([0, ""]);
      const dir = outDirOf(argv);
      expect(readRecord(dir).beats[1]).toMatchObject({ inputs: { clip_sha256: sha256 }, clip_parents: [P2()] });
      expect(readRecord(dir).beats[3]).toEqual(readRecord(OUT).beats[3]);
      expect(verify(dir)).toEqual({ code: 0, out: "FRAMES-IDENTICAL frames=20\n", err: "" });
    } finally {
      fs.writeFileSync(file, before);
      fs.rmSync(record, { force: true });
      fs.rmSync(look, { force: true });
    }
  });
});

// ── [11] the mirror record ─────────────────────────────────────────────────────────────────

const P = (): string => shaOf(MW, "clip-p1");
const M = (): string => shaOf(MW, "clip-m");
const Q = (): string => shaOf(MW, "clip-q");
const fileOf = (x: World, name: string): string => path.join(x.w.clips, `${name}.mp4`);
/** The spec change that makes beat 2 play `source`. */
const beat2 = (source: string) => (v: Any): void => void (v.beats[1].source = source);
/** The refusal a call throws, as an object; null when it throws nothing. */
function thrownBy(call: () => unknown): Any | null {
  try {
    call();
    return null;
  } catch (e) {
    return e as Any;
  }
}

/**
 * A build of the world `x` into a fresh out folder: from `clips` (its own clips folder by
 * default), the spec `o.spec`, and the spend files, the look folder or the edit folder `o`
 * names in place of the ones the world holds.
 */
const mirrorBuild = (x: World, o: { clips?: string; spec?: string; spend?: string[]; look?: string; edits?: string } = {}): Run => {
  const extra = flags(x, {
    ...(o.spend === undefined ? {} : { spend: o.spend }),
    ...(o.look === undefined ? {} : { look: o.look }),
    ...(o.edits === undefined ? {} : { edits: o.edits }),
  });
  const argv = ["build", "--spec", o.spec ?? x.w.spec, "--clips", o.clips ?? x.w.clips, "--screens", x.w.screens, "--out", outOf(), ...extra];
  return { argv, outDir: outDirOf(argv) };
};

/** A copy of the clips folder of a world without the files `without`, in a new temp folder; `add` may put more entries into it. */
function clipsLike(x: World, without: string[] = [], add?: (dir: string) => void): string {
  const dir = tmp("clips");
  for (const n of fs.readdirSync(x.w.clips)) {
    if (n.endsWith(".mp4") && !without.includes(n)) fs.copyFileSync(path.join(x.w.clips, n), path.join(dir, n));
  }
  add?.(dir);
  return dir;
}

const MISSING_LINE = (): string => `edit-mirror-parent-missing clip clip-m sha256=${M()} parent sha256=${P()} is in no *.mp4 file of --clips`;

/** A build of the mirror world from its own spec with another folder of edit records. */
const editsRun = (edits: string): Run => {
  const argv = buildArgv(MW, MW.w.spec, flags(MW, { edits }));
  return { argv, outDir: outDirOf(argv) };
};

/** Q under its mirror record: the build of the spec whose beat 2 plays Q. */
const Q_ARM: Arm = {
  name: "[11] a mirror record for Q, which is P encoded again with no flip: the build refuses edit-mirror-mismatch",
  run: () => mirrorBuild(MW, { spec: specLike(MW, beat2("clip-q")) }),
  code: "edit-mirror-mismatch",
  detail: () => new RegExp(`^edit-mirror-mismatch clip clip-q sha256=${Q()} parent sha256=${P()} psnr=\\d+\\.\\d{2,6} is under the floor 35$`),
};

/** P not in the clips folder, on its spend line still: the build of the mirror world. */
const MISSING_ARM: Arm = {
  name: "[11] P removed from --clips: the build refuses edit-mirror-parent-missing, naming P",
  run: () => mirrorBuild(MW, { clips: clipsLike(MW, ["clip-p1.mp4"]) }),
  code: "edit-mirror-parent-missing",
  detail: MISSING_LINE,
};

const M2_ARM: Arm = {
  name: "[11] M2, the flip of the first half of the frames of P, under a mirror record of P: the build refuses edit-mirror-mismatch naming both frame counts",
  run: () => mirrorBuild(BW, { spec: specLike(BW, beat2("clip-m2")) }),
  code: "edit-mirror-mismatch",
  detail: () => whole(`edit-mirror-mismatch clip clip-m2 sha256=${shaOf(BW, "clip-m2")} parent sha256=${shaOf(BW, "clip-p1")} frames=12 parent_frames=24`),
};

const M3_ARM: Arm = {
  name: "[11] M3, the flip of P of another size, under a mirror record of P: the build refuses edit-mirror-mismatch naming both sizes",
  run: () => mirrorBuild(BW, { spec: specLike(BW, beat2("clip-m3")) }),
  code: "edit-mirror-mismatch",
  detail: () => whole(`edit-mirror-mismatch clip clip-m3 sha256=${shaOf(BW, "clip-m3")} parent sha256=${shaOf(BW, "clip-p1")} size=232x396 parent_size=240x400`),
};

/** How the lines name the clip of a mirror record deeper in the chain of the played clip `id`: by its sha256, next to the id of the clip the beat plays. */
const deep = (id: string): string => `a clip of the edit chain of clip ${id}`;
/** A lowest PSNR under the floor, as ffmpeg prints it on a refusal of the mirror check. */
const UNDER_FLOOR = "\\d+\\.\\d{2,6} is under the floor 35";
/** The line of DEEP_CLIP_ARM. */
const DEEP_CLIP_LINE = (): string => `edit-mirror-clip-missing ${deep("clip-c")} sha256=${shaOf(CW, "clip-m")} is in no *.mp4 file of --clips`;

/**
 * D, the flip of P itself, under a record that calls it a scale of N, while the record of N
 * calls N the mirror of P and N is P encoded again: a check made on the clip the beat plays
 * would pass. The build of DW, whose beat 2 plays D.
 */
const FALSE_DEEP_ARM: Arm = {
  name: "[11] a mirror record deeper in an edit chain is checked on its own clip, not on the clip the beat plays: D, the flip of P itself, under a record that calls it a scale of N, is not let in while the record of N calls N the mirror of P and N is P encoded again: the build refuses edit-mirror-mismatch naming N",
  run: () => mirrorBuild(DW),
  code: "edit-mirror-mismatch",
  detail: () => new RegExp(`^edit-mirror-mismatch ${deep("clip-c")} sha256=${shaOf(DW, "clip-m")} parent sha256=${shaOf(DW, "clip-p1")} psnr=${UNDER_FLOOR}$`),
};

/** A mirror record deeper in an edit chain whose own clip is in no file of --clips: the build of the chain from a copy of its clips folder without the file of M. */
const DEEP_CLIP_ARM: Arm = {
  name: "[11] a mirror record deeper in an edit chain whose own clip is in no file of --clips refuses edit-mirror-clip-missing, naming that clip and not the clip the beat plays",
  run: () => mirrorBuild(CW, { clips: clipsLike(CW, ["clip-m.mp4"]) }),
  code: "edit-mirror-clip-missing",
  detail: () => DEEP_CLIP_LINE(),
};

/** The papers of the parent of a mirror record deeper in the chain come first: P on no outcome line, in the world DW. */
const DEEP_PAPERS_ARM: Arm = {
  name: "[11] the papers of the parent of a mirror record deeper in an edit chain come first: with P on no outcome line the build refuses edit-parent, not the mirror check of N",
  run: () => mirrorBuild(DW, { spend: [spendLike(DW, noOutcome(shaOf(DW, "clip-p1")))] }),
  code: "edit-parent",
  detail: () => `edit-parent clip clip-c parent sha256=${shaOf(DW, "clip-p1")} not-in-spend`,
};

const ROWS11: Arm[] = [
  {
    name: "[11] a record whose step kind is flip refuses edit-step-not-free, the closed list naming mirror last",
    run: () => editsRun(changeEdit(MW, M(), (r) => void (r.steps = [{ kind: "flip", of: P() }]))),
    code: "edit-step-not-free",
    detail: () => whole(`edit-step-not-free clip clip-m sha256=${M()} step 1 kind "flip" is not one of ${FREE_KINDS}`),
  },
  {
    name: "[11] a mirror record with a second step, a mirror then a trim, refuses edit-record-bad",
    run: () => editsRun(changeEdit(MW, M(), (r) => void (r.steps = [{ kind: "mirror", of: P() }, { kind: "trim", of: P(), from: 0, to: 0.5 }]))),
    code: "edit-record-bad",
    detail: () => whole(`edit-record-bad ${M()}.clipedit.json: a mirror record holds one step; it holds 2`),
  },
  {
    name: "[11] a record of a trim then a mirror is a mirror record with a second step too: edit-record-bad, the same detail",
    run: () => editsRun(changeEdit(MW, M(), (r) => void (r.steps = [{ kind: "trim", of: P(), from: 0, to: 0.5 }, { kind: "mirror", of: P() }]))),
    code: "edit-record-bad",
    detail: () => whole(`edit-record-bad ${M()}.clipedit.json: a mirror record holds one step; it holds 2`),
  },
  {
    name: "[11] a mirror record with two parents refuses edit-record-bad",
    run: () => editsRun(changeEdit(MW, M(), (r) => void (r.parents = [P(), shaOf(MW, "clip-p3")]))),
    code: "edit-record-bad",
    detail: () => whole(`edit-record-bad ${M()}.clipedit.json: a mirror record names one parent; it names 2`),
  },
  {
    // two faults of the shape at once: the step is asked first
    name: "[11] a mirror record with two steps and two parents refuses on its steps first",
    run: () =>
      editsRun(
        changeEdit(MW, M(), (r) => {
          r.parents = [P(), shaOf(MW, "clip-p3")];
          r.steps = [{ kind: "mirror", of: P() }, { kind: "trim", of: P(), from: 0, to: 0.5 }];
        }),
      ),
    code: "edit-record-bad",
    detail: () => whole(`edit-record-bad ${M()}.clipedit.json: a mirror record holds one step; it holds 2`),
  },
  {
    name: "[11] a mirror record whose step of is not its one parent refuses edit-record-bad",
    run: () => editsRun(changeEdit(MW, M(), (r) => void (r.steps = [{ kind: "mirror", of: shaOf(MW, "clip-p3") }]))),
    code: "edit-record-bad",
    detail: () => whole(`edit-record-bad ${M()}.clipedit.json: the mirror step of is not the parent of the record`),
  },
  {
    name: "[11] a mirror step that holds no of refuses edit-record-bad, the same detail",
    run: () => editsRun(changeEdit(MW, M(), (r) => void (r.steps = [{ kind: "mirror" }]))),
    code: "edit-record-bad",
    detail: () => whole(`edit-record-bad ${M()}.clipedit.json: the mirror step of is not the parent of the record`),
  },
  {
    // the shape passes (one step, one parent, of the parent): the paid key is asked by the free check
    name: "[11] a mirror step that holds a cost_usd key, its shape right, refuses edit-step-not-free",
    run: () => editsRun(changeEdit(MW, M(), (r) => void (r.steps = [{ kind: "mirror", of: P(), cost_usd: 0 }]))),
    code: "edit-step-not-free",
    detail: () => `edit-step-not-free clip clip-m sha256=${M()} step 1 holds the key cost_usd, which speaks of a paid call`,
  },
  Q_ARM,
  {
    name: "[11] the papers of the parent come first: Q with P on no outcome line refuses edit-parent, not edit-mirror-mismatch",
    run: () => mirrorBuild(MW, { spec: specLike(MW, beat2("clip-q")), spend: [spendLike(MW, noOutcome(P()))] }),
    code: "edit-parent",
    detail: () => `edit-parent clip clip-q parent sha256=${P()} not-in-spend`,
  },
  MISSING_ARM,
  M2_ARM,
  M3_ARM,
  FALSE_DEEP_ARM,
  DEEP_CLIP_ARM,
  DEEP_PAPERS_ARM,
];

// ── the built tool ────────────────────────────────────────────────────────────────────────

describe("the built tool", () => {
  // the temp folder of the machine is a placeholder in the tables: the lines go into the PR body
  const shown = (table: string[]): string[] => {
    const TMP = [os.tmpdir(), fs.realpathSync(os.tmpdir())].sort((a, b) => b.length - a.length);
    return table.map((l) => TMP.reduce((s, d) => s.split(d).join("<tmp>"), l));
  };

  ffTest("the built tool, node with tsx and tools/filmCut.ts, prints the line and the exit code of each refusal of criteria 2 to 7", () => {
    const table: string[] = [];
    for (const arm of HOSTILE) {
      // the arms that cannot run on this machine are left out, as the in-process rows are
      if (arm.posix === true && process.platform === "win32") continue;
      if (arm.cannot !== undefined && arm.cannot() !== null) continue;
      table.push(`2 | ${judge(arm, tool)} | ${arm.name}`);
    }
    // written to stdout itself: jest shows the console of a passing file to nobody
    const lines = shown(table);
    process.stdout.write(`\n[built tool] ${lines.length} refusals through node, tsx and tools/filmCut.ts: exit | line | case\n${lines.map((l) => `[built tool] ${l}\n`).join("")}`);
  });

  ffTest("the built tool prints the line and the exit code of each refusal of the mirror cases", () => {
    const table = ROWS11.map((arm) => `2 | ${judge(arm, tool)} | ${arm.name}`);
    const lines = shown(table);
    process.stdout.write(`\n[built tool] ${lines.length} mirror refusals through node, tsx and tools/filmCut.ts: exit | line | case\n${lines.map((l) => `[built tool] ${l}\n`).join("")}`);
  });

  ffTest("the built film:check, node with tsx and tools/filmCheck.ts, prints the line and the exit code of the mirror check without --clips", () => {
    const r = checkTool(checkArgv(MW, MW_OUT));
    expect([r.code, r.err]).toEqual([1, ""]);
    expect(outLines(r).filter((l) => l.startsWith("FAIL spend"))).toEqual([`FAIL spend clip 2 edit-mirror-parent-missing clip clip-m sha256=${M()} parent sha256=${P()} is in no clips folder: --clips is not given`]);
    const line = `1 | ${outLines(r).find((l) => l.startsWith("FAIL spend")) as string}`;
    process.stdout.write(`\n[built film:check] ${line}\n`);
  });

  ffTest("the built film:check, node with tsx and tools/filmCheck.ts, prints the line and the exit code of each refusal of the folder of --clip-edits", () => {
    const table = ROWS8.map((arm) => `2 | ${judge(arm, checkTool)} | ${arm.name}`);
    const lines = shown(table);
    process.stdout.write(`\n[built film:check] ${lines.length} refusals through node, tsx and tools/filmCheck.ts: exit | line | case\n${lines.map((l) => `[built film:check] ${l}\n`).join("")}`);
  });
});

// ── [8] film:check ────────────────────────────────────────────────────────────────────────

describe("[8] film:check", () => {
  const reportOf = (lines: string[]): string => lines.find((l) => l.startsWith("spend-report")) as string;
  const editLines = (lines: string[]): string[] => lines.filter((l) => l.includes("reached=edit"));
  /** The FAIL spend lines of a run. */
  const spendFails = (r: CliResult): string[] => outLines(r).filter((l) => l.startsWith("FAIL spend"));

  // a given --clip-edits names a real folder, whether or not a clip of the cut is on the edit way
  rows(ROWS8, (arm) => judge(arm, runCheck));

  ffTest("[8] film:check of a cut with no clip on the edit way passes with a real --clip-edits folder", () => {
    const p = paidCut();
    // beat 2 plays P2: the cut holds no clip_parents
    expect(JSON.stringify(readRecord(p.out))).not.toContain("clip_parents");
    const r = runCheck(checkArgv(X, p.out, { spec: p.spec }));
    expect([r.code, r.err]).toEqual([0, ""]);
    const lines = outLines(r);
    expect(lines[lines.length - 1]).toBe("PASS film-check");
    expect(lines.filter((l) => l.startsWith("FAIL "))).toEqual([]);
  });

  ffTest("[8] the criterion 1 cut passes: the part lines, no FAIL spend clip line, paid=3 reached=3 not-reached=0, two reached=edit lines (P1, P2), none for P3, and PASS film-check last", () => {
    const r = runCheck(checkArgv(X, OUT));
    expect([r.code, r.err]).toEqual([0, ""]);
    expect(outLines(r)).toEqual([
      "PASS shape",
      "PASS beats",
      "PASS picture",
      "PASS flicker 3",
      "PASS spend total usd=0.45 cap usd=1",
      REPORT_3(),
      `spend-item attempt=${A1()} reached=edit`,
      `spend-item attempt=${A2()} reached=edit`,
      "PASS film-check",
    ]);
  });

  ffTest("[8] on the cut with two edits of P1, P1 gives one reached=edit line and paid= is the number of paid attempt ids", () => {
    const r = buildRun(TW);
    expect(runCut(r.argv).code).toBe(0);
    const c = runCheck(checkArgv(TW, r.outDir as string));
    expect([c.code, c.err]).toEqual([0, ""]);
    const lines = outLines(c);
    // P3 is played by no beat of that cut; P1 is reached by both edits and prints one line, P2 by E
    expect(reportOf(lines)).toBe("spend-report clips paid=3 reached=2 not-reached=1 not-reached usd=0.15 clips usd=0.45 other usd=0");
    expect(editLines(lines)).toEqual([`spend-item attempt=${TW.a["clip-p1"]} reached=edit`, `spend-item attempt=${TW.a["clip-p2"]} reached=edit`]);
  });

  ffTest("[8] on the cut that plays E and P1 itself, P1 gives no reached=edit line", () => {
    const dir = outOf();
    const spec = specLike(TW, (v) => void (v.beats[3].source = "clip-p1"));
    const r = runCut(["build", "--spec", spec, "--clips", TW.w.clips, "--screens", TW.w.screens, "--out", dir, ...flags(TW)]);
    expect([r.code, r.err]).toEqual([0, ""]);
    const c = runCheck(checkArgv(TW, dir, { spec }));
    expect([c.code, c.err]).toEqual([0, ""]);
    const lines = outLines(c);
    // P1 is reached by its own frames and prints no reached=edit line; P3 is played by no beat of this cut
    expect(reportOf(lines)).toBe(`spend-report clips paid=3 reached=2 not-reached=1 not-reached usd=0.15 clips usd=0.45 other usd=0`);
    expect(editLines(lines)).toEqual([`spend-item attempt=${TW.a["clip-p2"]} reached=edit`]);
  });

  ffTest("[8] with the lines of P2 moved to an extra --spend file: exit 0, paid=2, and P2 prints reused=yes", () => {
    const moved = spendLike(X, (ls) => keepOnly(ls, (l) => l.attempt_id === A2()));
    const rest = jsonl(X.ledger).filter((l) => l.attempt_id !== A2());
    const lines = withLedger(X, rest, () => {
      const r = runCheck(checkArgv(X, OUT, { spend: [moved] }));
      expect([r.code, r.err]).toEqual([0, ""]);
      return outLines(r);
    });
    expect(lines).toContain("PASS spend total usd=0.3 cap usd=1");
    expect(lines).toContain("spend-report clips paid=2 reached=2 not-reached=0 not-reached usd=0 clips usd=0.3 other usd=0");
    expect(lines).toContain(`spend-item sha256=${short(P2())} reused=yes`);
    expect(editLines(lines)).toEqual([`spend-item attempt=${A1()} reached=edit`]);
  });

  ffTest("[8] the chain cut passes with reached=edit lines for P1 and P2", () => {
    const r = buildRun(CH);
    expect(runCut(r.argv).code).toBe(0);
    const c = runCheck(checkArgv(CH, r.outDir as string));
    expect([c.code, c.err]).toEqual([0, ""]);
    const lines = outLines(c);
    expect(reportOf(lines)).toBe("spend-report clips paid=3 reached=3 not-reached=0 not-reached usd=0 clips usd=0.45 other usd=0");
    expect(editLines(lines)).toEqual([`spend-item attempt=${CH.a["clip-p1"]} reached=edit`, `spend-item attempt=${CH.a["clip-p2"]} reached=edit`]);
  });

  ffTest("[8] the two-shot cut passes", () => {
    const c = runCheck(checkArgv(TS, TWO_SHOT_OUT));
    expect([c.code, c.err]).toEqual([0, ""]);
    expect(outLines(c)).toContain("spend-report clips paid=3 reached=3 not-reached=0 not-reached usd=0 clips usd=0.45 other usd=0");
  });

  ffTest("[8] the two-shot cut with clip_bottom_parents removed from beat 2: FAIL spend clip 2 bottom edit-parents-differ, the line naming the shot", () => {
    const dir = cloneCut(TWO_SHOT_OUT);
    editRecordOf(dir, (rec) => void delete rec.beats[1].clip_bottom_parents);
    const r = runCheck(checkArgv(TS, dir));
    expect([r.code, r.err]).toEqual([1, ""]);
    expect(spendFails(r)).toEqual([`FAIL spend clip 2 bottom edit-parents-differ record= edits=${ascending(shaOf(TS, "clip-p1"), shaOf(TS, "clip-p2")).map(short).join(",")}`]);
    expect(outLines(r)).not.toContain("PASS film-check");
  });

  ffTest("[8] the outcome line of P2 removed from the spend file: FAIL spend clip 2 not-in-spend with the hash of P2, and the report shows reached=2 not-reached=1", () => {
    const lines = withLedger(X, jsonl(X.ledger).filter((l) => !(l.kind === "outcome" && l.file_sha256 === P2())), () => {
      const r = runCheck(checkArgv(X, OUT));
      expect([r.code, r.err]).toEqual([1, ""]);
      return outLines(r);
    });
    expect(lines).toContain(`FAIL spend clip 2 not-in-spend sha256=${short(P2())}`);
    expect(lines.filter((l) => l.startsWith("FAIL "))).toHaveLength(1);
    expect(lines).not.toContain("PASS film-check");
    // P3 by its own frames and P1 by the edit record are reached; P2, left with its attempt line of USD 0.05, is not
    expect(lines).toContain("spend-report clips paid=3 reached=2 not-reached=1 not-reached usd=0.05 clips usd=0.35 other usd=0");
  });

  /** A copy of the criterion 1 cut whose record is changed; the lines film:check prints on it. */
  const onEdited = (edit: (rec: Any) => void, o: { edits?: string | false } = {}): CliResult => {
    const dir = tmpClone(edit);
    return runCheck(checkArgv(X, dir, o));
  };

  ffTest("[8] clip_parents of beat 2 edited to hold P3 in place of P2: FAIL spend clip 2 edit-parents-differ", () => {
    const r = onEdited((rec) => void (rec.beats[1].clip_parents = ascending(P1(), P3())));
    expect([r.code, r.err]).toEqual([1, ""]);
    expect(spendFails(r)).toEqual([`FAIL spend clip 2 edit-parents-differ record=${ascending(P1(), P3()).map(short).join(",")} edits=${ascending(P1(), P2()).map(short).join(",")}`]);
    expect(outLines(r)).not.toContain("PASS film-check");
    expect(outLines(r)).toContain("PASS picture");
  });

  ffTest("[8] clip_parents removed from beat 2: FAIL spend clip 2 edit-parents-differ", () => {
    const r = onEdited((rec) => void delete rec.beats[1].clip_parents);
    expect([r.code, r.err]).toEqual([1, ""]);
    expect(spendFails(r)).toEqual([`FAIL spend clip 2 edit-parents-differ record= edits=${ascending(P1(), P2()).map(short).join(",")}`]);
    expect(outLines(r)).not.toContain("PASS film-check");
  });

  ffTest("[8] a clip_parents holding P1 added by hand to beat 4, whose clip P3 is paid directly: FAIL spend clip 4 edit-parents-differ", () => {
    const r = onEdited((rec) => void (rec.beats[3].clip_parents = [P1()]));
    expect([r.code, r.err]).toEqual([1, ""]);
    expect(spendFails(r)).toEqual([`FAIL spend clip 4 edit-parents-differ record=${short(P1())} edits=`]);
  });

  ffTest("[8] the edit record of E absent from --clip-edits, and no --clip-edits at all: each FAIL spend clip 2 not-in-spend with the hash of E", () => {
    for (const o of [{ edits: editsLike(X, (rs) => dropEdit(rs, E())) }, { edits: false as const }]) {
      const r = runCheck(checkArgv(X, OUT, o));
      expect([r.code, r.err]).toEqual([1, ""]);
      expect(spendFails(r)).toEqual([`FAIL spend clip 2 not-in-spend sha256=${short(E())}`]);
      expect(outLines(r)).not.toContain("PASS film-check");
    }
  });

  ffTest("[8] the edit record of E not JSON: FAIL spend clip 2 edit-record-bad, and no stack trace on stderr", () => {
    const r = runCheck(checkArgv(X, OUT, { edits: editsLike(X, (rs) => void (editAt(rs, E()).text = "{ not json")) }));
    expect([r.code, r.err]).toEqual([1, ""]);
    expect(spendFails(r)).toEqual([expect.stringMatching(/^FAIL spend clip 2 edit-record-bad [0-9a-f]{64}\.clipedit\.json: it is not JSON$/)]);
    expect(outLines(r)).not.toContain("PASS film-check");
  });

  ffTest("[8] a record of E with a key the schema does not hold: FAIL spend clip 2 edit-record-bad, and the paid parents it names, P1 and P2, are not reached", () => {
    // the refused record adds none of the parents it names: only P3, by its own frames, is reached
    const r = runCheck(checkArgv(X, OUT, { edits: changeEdit(X, E(), (e) => void (e.tool = "ffmpeg")) }));
    expect([r.code, r.err]).toEqual([1, ""]);
    expect(outLines(r)).toEqual([
      "PASS shape",
      "PASS beats",
      "PASS picture",
      "PASS flicker 3",
      `FAIL spend clip 2 edit-record-bad ${E()}.clipedit.json: it holds the key "tool", which the schema does not hold`,
      "spend-report clips paid=3 reached=1 not-reached=2 not-reached usd=0.3 clips usd=0.45 other usd=0",
      `spend-item attempt=${A1()} usd=0.15 reached=no`,
      `spend-item attempt=${A2()} usd=0.15 reached=no`,
    ]);
  });

  test("[8] the records past a record refused edit-record-bad on its path are not read: the answer of the edit way holds no parent", () => {
    // the path: F, then A, whose record holds a key the schema does not hold and names B and the paid clip Q, then B, whose record names the paid clip P
    const [f, a, b, q, p] = ["played", "refused", "past the refused record", "a paid parent of the refused record", "a paid parent past the refused record"].map((k) => sha(`a made-up clip ${k}`));
    /** The text of a record of the edited clip `at`, with one trim step and the keys `extra` adds. */
    const text = (at: string, parents: string[], extra: Any = {}): string => `${JSON.stringify({ ...editRecord(at, parents, [{ kind: "trim", of: parents[0] }]), ...extra }, null, 2)}\n`;
    const dir = tmp("edits");
    const chain: [string, string[], Any][] = [
      [f, [a], {}],
      [a, [b, q], { tool: "ffmpeg" }],
      [b, [p], {}],
    ];
    for (const [at, parents, extra] of chain) fs.writeFileSync(path.join(dir, `${at}.clipedit.json`), text(at, parents, extra));
    const paid = [q, p];
    const origin = filmCut.clipOrigin({ id: "clip-f", sha256: f, edits: dir, state: (s) => (paid.includes(s) ? "ok" : "not-in-spend"), unpaid: () => ({ code: "edit-parent", detail: "" }) });
    // the fault is about A: Q, which the record of A names, and P, which the record of B past it names, are left out
    expect(origin).toMatchObject({ state: "refused", code: "edit-record-bad", at: a, parents: [] });
  });

  ffTest("[8] a refused edit way: clip_parents removed from beat 2 and a step of the record of E that holds cost_usd 0 fails the clip with edit-step-not-free, and the paid parents the records name still count, with no edit-parents-differ line", () => {
    // the lists of the cut record are not compared on a refused way: the record passes the record checks, so P1 and P2 count whatever beat 2 holds
    const r = onEdited((rec) => void delete rec.beats[1].clip_parents, { edits: changeEdit(X, E(), (e) => void (e.steps[0].cost_usd = 0)) });
    expect([r.code, r.err]).toEqual([1, ""]);
    expect(spendFails(r)).toEqual([`FAIL spend clip 2 edit-step-not-free clip clip-e sha256=${E()} step 1 holds the key cost_usd, which speaks of a paid call`]);
    expect(outLines(r)).not.toContain("PASS film-check");
    expect(outLines(r)).toContain(REPORT_3());
    expect(editLines(outLines(r))).toEqual([`spend-item attempt=${A1()} reached=edit`, `spend-item attempt=${A2()} reached=edit`]);
  });

  ffTest("[8] a chain of 4 edit records at the check: FAIL spend clip 2 edit-chain, and only the paid parents of the first 3 records count: P2, which the third record names, prints reached=edit, and P1, which the fourth names, is not reached", () => {
    // the path of E at the check: E, then A, B and C, three made-up edited clips; the record of B names P2, the record of C names P1
    const abc = ["a", "b", "c"].map((k) => sha(`made-up clip ${k} between E and the paid clips`));
    /** A record of the edited clip `at`: `parents`, and one trim step of `of`. */
    const record = (at: string, parents: string[], of: string): { at: string; text: string } => ({ at, text: `${JSON.stringify(editRecord(at, parents, [{ kind: "trim", of }]), null, 2)}\n` });
    const edits = editsLike(X, (rs) => {
      void (editAt(rs, E()).text = record(E(), [abc[0]], abc[0]).text);
      rs.push(record(abc[0], [abc[1]], abc[1]), record(abc[1], [abc[2], P2()], abc[2]), record(abc[2], [P1()], P1()));
    });
    // the answer of the edit way on its own: refused edit-chain, with the parents P2 alone
    const paid = [P1(), P2(), P3()];
    const origin = filmCut.clipOrigin({ id: "clip-e", sha256: E(), edits, state: (s) => (paid.includes(s) ? "ok" : "not-in-spend"), unpaid: () => ({ code: "edit-parent", detail: "" }) });
    expect(origin).toMatchObject({ state: "refused", code: "edit-chain", parents: [P2()] });
    // P3 by its own frames and P2 by the third record are reached; P1, named by the fourth record, is not
    const r = runCheck(checkArgv(X, OUT, { edits }));
    expect([r.code, r.err]).toEqual([1, ""]);
    expect(outLines(r)).toEqual([
      "PASS shape",
      "PASS beats",
      "PASS picture",
      "PASS flicker 3",
      `FAIL spend clip 2 edit-chain clip clip-e sha256=${E()}: more than 3 edit records lie between the clip a beat plays and a paid clip`,
      "spend-report clips paid=3 reached=2 not-reached=1 not-reached usd=0.15 clips usd=0.45 other usd=0",
      `spend-item attempt=${A1()} usd=0.15 reached=no`,
      `spend-item attempt=${A2()} reached=edit`,
    ]);
  });
});

// ── [11] the mirror cases ──────────────────────────────────────────────────────────────────

describe("[11] the mirror cases", () => {
  /** checkMirror on two clips of a world, as the build and the check call it. */
  const measured = (x: World, clip: string, parent: string): number =>
    filmCut.checkMirror(contactSheet.resolveSystemFfmpeg(), { file: fileOf(x, clip), sha256: shaOf(x, clip) }, { file: fileOf(x, parent), sha256: shaOf(x, parent) }, `clip ${clip}`);
  /** The FAIL spend lines of a run of film:check. */
  const spendFails = (r: CliResult): string[] => outLines(r).filter((l) => l.startsWith("FAIL spend"));
  const reportOf = (lines: string[]): string => lines.find((l) => l.startsWith("spend-report")) as string;

  rows(ROWS11, (arm) => judge(arm, runCut));

  ffTest("[11] the mirror world: P is the test pattern of 24 frames, on an ok outcome line; M, its flip, and Q, P encoded again, hold 24 frames too, sit on no spend line, and each holds a look and a record with parents [P] and the one mirror step of P", () => {
    for (const name of ["clip-p1", "clip-m", "clip-q"]) expect(framesOf(fileOf(MW, name))).toBe(24);
    const rec = (sha256: string): Any => JSON.parse(fs.readFileSync(path.join(MW.edits, `${sha256}.clipedit.json`), "utf8")) as Any;
    for (const sha256 of [M(), Q()]) expect(rec(sha256)).toEqual({ schema: "clip-free-edit/1", clip_sha256: sha256, parents: [P()], steps: [{ kind: "mirror", of: P() }], by: "made-up editor" });
    const outcomes = jsonl(MW.ledger).filter((l) => l.kind === "outcome").map((l) => l.file_sha256);
    expect(outcomes).toContain(P());
    expect(outcomes).not.toContain(M());
    expect(outcomes).not.toContain(Q());
    for (const sha256 of [P(), M(), Q()]) expect(fs.existsSync(path.join(MW.w.look, `${sha256}.cliplook.json`))).toBe(true);
  });

  ffTest("[11] the mirror green arm: the build exits 0, and the beat that plays M holds inputs.clip_sha256 equal to the sha256 of M and clip_parents equal to [P]", () => {
    expect([MW_RES.code, MW_RES.err]).toEqual([0, ""]);
    expect(outLines(MW_RES)[outLines(MW_RES).length - 1]).toBe("PASS film-cut");
    const rec = readRecord(MW_OUT);
    expect(rec.beats[1].source).toBe("clip-m");
    expect(rec.beats[1].inputs).toEqual({ clip_sha256: M() });
    expect(rec.beats[1].clip_parents).toEqual([P()]);
    expect(verify(MW_OUT)).toEqual({ code: 0, out: "FRAMES-IDENTICAL frames=20\n", err: "" });
  });

  ffTest("[11] the mirror check is one exported function used by film:cut and film:check: on M against P, checkMirror gives a lowest per-frame PSNR of at least MIRROR_PSNR_FLOOR_DB, which is 35", () => {
    expect(filmCut.MIRROR_PSNR_FLOOR_DB).toBe(35);
    const lowest = measured(MW, "clip-m", "clip-p1");
    expect(Number.isFinite(lowest)).toBe(true);
    expect(lowest).toBeGreaterThanOrEqual(35);
  });

  ffTest("[11] the mirror red arm: the build of Q exits 2, holds no picture in its out folder, and its line holds the code, the sha256 of Q and a measured lowest PSNR under 35", () => {
    const line = judge(Q_ARM, runCut);
    expect(line).toContain(Q());
    // the PSNR as ffmpeg printed it: two decimals on some releases, six on others
    const m = line.match(/ psnr=(\d+\.\d{2,6}) is under the floor 35$/);
    expect(m).not.toBeNull();
    expect(Number((m as RegExpMatchArray)[1])).toBeLessThan(35);
    // measured by the function itself, the same value
    const e = thrownBy(() => measured(MW, "clip-q", "clip-p1"));
    expect([e?.code, e?.detail]).toEqual(["edit-mirror-mismatch", `clip clip-q sha256=${Q()} parent sha256=${P()} psnr=${(m as RegExpMatchArray)[1]} is under the floor 35`]);
  });

  ffTest("[11] the parent of a mirror record is found by its sha256, whatever its file name: the build passes from a clips folder where P lies under another name", () => {
    const clips = clipsLike(MW, ["clip-p1.mp4"], (dir) => fs.copyFileSync(fileOf(MW, "clip-p1"), path.join(dir, "another-name.mp4")));
    const r = runCut(mirrorBuild(MW, { clips }).argv);
    expect([r.code, r.err]).toEqual([0, ""]);
  });

  ffTest("[11] the parent of a mirror record is looked for at the top of --clips alone: P in a folder inside it is not found, and the build refuses edit-mirror-parent-missing", () => {
    const clips = clipsLike(MW, ["clip-p1.mp4"], (dir) => {
      fs.mkdirSync(path.join(dir, "older"));
      fs.copyFileSync(fileOf(MW, "clip-p1"), path.join(dir, "older", "clip-p1.mp4"));
    });
    const r = runCut(mirrorBuild(MW, { clips }).argv);
    expect([r.code, r.out]).toEqual([2, ""]);
    expect(r.err).toBe(`${MISSING_LINE()}\n`);
  });

  ffTest("[11] a symlink of the name of P that points out of --clips is left out of the search: the build refuses edit-mirror-parent-missing, naming one entry left out", () => {
    const clips = clipsLike(MW, ["clip-p1.mp4"], (dir) => fs.symlinkSync(fileOf(MW, "clip-p1"), path.join(dir, "clip-p1.mp4")));
    const r = runCut(mirrorBuild(MW, { clips }).argv);
    expect([r.code, r.out]).toEqual([2, ""]);
    expect(r.err).toBe(`${MISSING_LINE()} (1 *.mp4 entries of --clips are not regular files inside the folder or could not be read)\n`);
  });

  ffTest("[11] an entry of --clips that is a folder, or a file that cannot be read, is left out of the search and counted on a refusal; with P found after them the build passes", () => {
    const left = " *.mp4 entries of --clips are not regular files inside the folder or could not be read)";
    // a file of mode 000 can still be read by a root user
    const dark = mode000Skip() === null;
    const fill = (dir: string): void => {
      fs.mkdirSync(path.join(dir, "junk.mp4"));
      if (dark) {
        fs.writeFileSync(path.join(dir, "dark.mp4"), "made-up bytes, not a video");
        fs.chmodSync(path.join(dir, "dark.mp4"), 0o000);
      }
    };
    try {
      const without = clipsLike(MW, ["clip-p1.mp4"], fill);
      const r = runCut(mirrorBuild(MW, { clips: without }).argv);
      expect(r.err).toBe(`${MISSING_LINE()} (${dark ? 2 : 1}${left}\n`);
      expect([r.code, r.out]).toEqual([2, ""]);
      const found = clipsLike(MW, [], fill);
      const ok = runCut(mirrorBuild(MW, { clips: found }).argv);
      expect([ok.code, ok.err]).toEqual([0, ""]);
    } finally {
      // the folder is removed after the file: its mode is put back
      for (const d of made) {
        const file = path.join(d, "dark.mp4");
        if (fs.existsSync(file)) fs.chmodSync(file, 0o644);
      }
    }
  });

  ffTest("[11] two runs in a row keep nothing of a search: a build refused on a folder without P, then a build of the world's own folder that passes, then the refusal again", () => {
    expect(judge(MISSING_ARM, runCut)).toBe(MISSING_LINE());
    expect(runCut(mirrorBuild(MW).argv).code).toBe(0);
    expect(judge(MISSING_ARM, runCut)).toBe(MISSING_LINE());
  });

  ffTest("[11] the clip's own look comes after the mirror check: M with no look of its own refuses clip-not-looked once the mirror check passes, and Q with no look refuses edit-mirror-mismatch first", () => {
    const m = runCut(mirrorBuild(MW, { look: looksLike(MW, (rs) => dropLook(rs, M())) }).argv);
    expect(m.code).toBe(2);
    expect(m.out).toBe("");
    expect(m.err).toMatch(new RegExp(`^clip-not-looked source clip-m sha256=${M()}[\\s\\S]*\\n$`));
    const q = runCut(mirrorBuild(MW, { spec: specLike(MW, beat2("clip-q")), look: looksLike(MW, (rs) => dropLook(rs, Q())) }).argv);
    expect([q.code, q.out]).toEqual([2, ""]);
    expect(q.err).toMatch(new RegExp(`^edit-mirror-mismatch clip clip-q sha256=${Q()} parent sha256=${P()} psnr=\\d+\\.\\d{2,6} is under the floor 35\\n$`));
  });

  ffTest("[11] no system ffmpeg: a mirror record refuses ffmpeg-missing inside the paid clip gate, and the out folder holds nothing", () => {
    const spy = jest.spyOn(contactSheet, "hasSystemFfmpeg").mockReturnValue(false);
    try {
      const run = mirrorBuild(MW);
      const r = runCut(run.argv);
      expect([r.code, r.out]).toEqual([2, ""]);
      expect(r.err).toMatch(/^ffmpeg-missing no system ffmpeg \(film:cut mirror needs its scale, crop, fps, overlay, trim, concat, setparams, hflip and psnr filters\)\n$/);
      expect(fs.readdirSync(run.outDir as string)).toEqual([]);
    } finally {
      spy.mockRestore();
    }
  });

  ffTest("[11] a clip the probe cannot read as video is not passed by the mirror check: mp4-bad, as a run that reads no frame of the clip", () => {
    const spy = jest.spyOn(filmCut.filmCutProbe, "shape").mockReturnValue(null);
    try {
      const e = thrownBy(() => measured(MW, "clip-m", "clip-p1"));
      expect([e?.code, e?.detail]).toEqual(["mp4-bad", `clip clip-m sha256=${M()} parent sha256=${P()}: the clip cannot be read as video by ffprobe`]);
    } finally {
      spy.mockRestore();
    }
  });

  ffTest("[11] the edit way asks its mirror check once, with the sha256 of the one parent, and a refusal of the check is the refusal of the way, about the clip", () => {
    const asked: string[][] = [];
    const origin = filmCut.clipOrigin({
      id: "clip-m",
      sha256: M(),
      edits: MW.edits,
      state: (s) => (s === P() ? "ok" : "not-in-spend"),
      unpaid: () => ({ code: "edit-parent", detail: "" }),
      mirror: (clip, parent) => {
        asked.push([clip, parent]);
        return { code: "edit-mirror-mismatch", detail: "a made-up refusal of the mirror check" };
      },
    });
    // [the sha256 of the clip of the record, the sha256 of its parent]
    expect(asked).toEqual([[M(), P()]]);
    expect(origin).toMatchObject({ state: "refused", code: "edit-mirror-mismatch", detail: "a made-up refusal of the mirror check", at: M() });
  });

  test("[11] the edit way asks its mirror check once for each mirror record of a chain, with the sha256 of the clip of that record and of its parent: for the record of the played clip, for a mirror record two records deeper, and for two mirror records, the deeper one first", () => {
    const [played, mid, mirror, paid] = ["played", "an edited clip between", "the mirror clip", "the paid clip"].map((k) => sha(`a made-up clip ${k}`));
    /** The text of a record of the edited clip `at`, with one step of `kind` acting on `of`. */
    const record = (at: string, kind: string, of: string): string => `${JSON.stringify(editRecord(at, [of], [{ kind, of }]), null, 2)}\n`;
    /** The asks of the mirror check of the way of the clip `at` through `records` (a record a line), where `paid` is the one paid clip. */
    const asksOf = (records: string[], at: string): string[][] => {
      const dir = tmp("edits");
      for (const text of records) fs.writeFileSync(path.join(dir, `${JSON.parse(text).clip_sha256}.clipedit.json`), text);
      const asked: string[][] = [];
      const origin = filmCut.clipOrigin({
        id: "clip-c",
        sha256: at,
        edits: dir,
        state: (s) => (s === paid ? "ok" : "not-in-spend"),
        unpaid: () => ({ code: "edit-parent", detail: "" }),
        mirror: (clip, parent) => {
          asked.push([clip, parent]);
          return null;
        },
      });
      expect(origin).toEqual({ state: "edited", parents: [paid] });
      return asked;
    };
    // the record of the played clip is the mirror record
    expect(asksOf([record(played, "mirror", paid)], played)).toEqual([[played, paid]]);
    // played (a trim of mid), mid (a trim of mirror), mirror (the mirror record of paid)
    expect(asksOf([record(played, "trim", mid), record(mid, "trim", mirror), record(mirror, "mirror", paid)], played)).toEqual([[mirror, paid]]);
    // played (the mirror of mid), mid (the mirror of paid): the walk meets the record of mid first
    expect(asksOf([record(played, "mirror", mid), record(mid, "mirror", paid)], played)).toEqual([
      [mid, paid],
      [played, mid],
    ]);
  });

  ffTest("[11] the clip that is the flip of half the frames of P holds 12 frames where P holds 24, and the line names both frame counts", () => {
    expect([framesOf(fileOf(BW, "clip-m2")), framesOf(fileOf(BW, "clip-p1"))]).toEqual([12, 24]);
    expect(judge(M2_ARM, runCut)).toBe(`edit-mirror-mismatch clip clip-m2 sha256=${shaOf(BW, "clip-m2")} parent sha256=${shaOf(BW, "clip-p1")} frames=12 parent_frames=24`);
    // the gate comes before the clip probe: the line is the one of the mirror check, not clip-short
    expect(judge(M3_ARM, runCut)).toBe(`edit-mirror-mismatch clip clip-m3 sha256=${shaOf(BW, "clip-m3")} parent sha256=${shaOf(BW, "clip-p1")} size=232x396 parent_size=240x400`);
  });

  ffTest("[11] a mirror pair made losslessly, both libx264 -qp 0: the psnr filter gives inf (its lowest value over the 24 frames, and each line of a frame it prints, is inf), the mirror check passes it, and the build exits 0", () => {
    // the run of the mirror check itself, read here as the check reads it
    const r = spawnSync(contactSheet.resolveSystemFfmpeg(), ["-hide_banner", "-nostats", "-i", fileOf(LW, "clip-lm"), "-i", fileOf(LW, "clip-p1"), "-filter_complex", "[1:v]hflip[flip];[0:v][flip]psnr", "-an", "-f", "null", "-"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    expect(r.status).toBe(0);
    const lines = r.stderr.split("\n");
    const summary = lines.filter((l) => l.includes("PSNR y:"));
    expect(summary).toHaveLength(1);
    expect(summary[0]).toMatch(/PSNR y:inf u:inf v:inf average:inf min:inf max:inf/);
    // some ffmpeg releases print a line a frame on the log; ffmpeg 8.1 prints the summary alone
    const perFrame = lines.filter((l) => l.includes(" psnr_avg:"));
    expect(perFrame.filter((l) => /psnr_avg:inf/.test(l))).toHaveLength(perFrame.length);
    expect(measured(LW, "clip-lm", "clip-p1")).toBe(Infinity);
    const run = mirrorBuild(LW);
    const res = runCut(run.argv);
    expect([res.code, res.err]).toEqual([0, ""]);
    expect(readRecord(run.outDir as string).beats[1]).toMatchObject({ inputs: { clip_sha256: shaOf(LW, "clip-lm") }, clip_parents: [shaOf(LW, "clip-p1")] });
  });

  ffTest("[11] a two-shot beat with the mirror clip M below: the build exits 0 and the beat holds clip_bottom_parents [P]; with Q below it refuses edit-mirror-mismatch naming Q, and film:check names the shot", () => {
    const twoShot = (bottom: string): string =>
      specLike(MW, (v) => void (v.beats[1] = { n: 2, kind: "two-shot", source: "clip-p3", source_bottom: bottom, seconds: 0.6 }));
    const run = mirrorBuild(MW, { spec: twoShot("clip-m") });
    expect([runCut(run.argv).code]).toEqual([0]);
    const rec = readRecord(run.outDir as string);
    expect(rec.beats[1]).toMatchObject({ kind: "two-shot", clip_bottom_parents: [P()] });
    expect("clip_parents" in rec.beats[1]).toBe(false);
    const bad = runCut(mirrorBuild(MW, { spec: twoShot("clip-q") }).argv);
    expect([bad.code, bad.out]).toEqual([2, ""]);
    expect(bad.err).toMatch(new RegExp(`^edit-mirror-mismatch clip clip-q sha256=${Q()} parent sha256=${P()} psnr=\\d+\\.\\d{2,6} is under the floor 35\\n$`));
    // at the check: the cut copied, its bottom clip named by the sha256 of Q in the record
    const dir = cloneCut(run.outDir as string);
    editRecordOf(dir, (r) => void (r.beats[1].inputs.clip_bottom_sha256 = Q()));
    const c = runCheck(checkArgv(MW, dir, { clips: MW.w.clips }));
    expect([c.code, c.err]).toEqual([1, ""]);
    expect(spendFails(c)).toHaveLength(1);
    expect(spendFails(c)[0]).toMatch(new RegExp(`^FAIL spend clip 2 bottom edit-mirror-mismatch clip clip-m sha256=${Q()} parent sha256=${P()} psnr=\\d+\\.\\d{2,6} is under the floor 35$`));
  });

  ffTest("[11] recut --beats 2 of the mirror cut asks the mirror check again: from a clips folder without P it refuses edit-mirror-parent-missing, and from its own folder it exits 0 with the parent list", () => {
    const from = outOf();
    const without = ["recut", "--spec", MW.w.spec, "--from", MW_OUT, "--beats", "2", "--out", from, "--clips", clipsLike(MW, ["clip-p1.mp4"]), "--screens", MW.w.screens, ...flags(MW)];
    expect(runCut(without)).toEqual({ code: 2, out: "", err: `${MISSING_LINE()}\n` });
    expect(fs.readdirSync(from)).toEqual([]);
    const argv = recutArgv(MW, MW_OUT, [2]);
    const r = runCut(argv);
    expect([r.code, r.err]).toEqual([0, ""]);
    expect(readRecord(outDirOf(argv)).beats[1]).toMatchObject({ inputs: { clip_sha256: M() }, clip_parents: [P()] });
  });

  ffTest("[11] the mirror check reads the clips and writes nothing: the sha256 of each clip file, of the spend file, of each edit record and of each look record is equal before and after a build and a film:check with --clips", () => {
    const papers = (): string[] => [MW.ledger, ...[MW.w.clips, MW.edits, MW.w.look].flatMap((d) => fs.readdirSync(d).sort().map((n) => path.join(d, n)))].map(shaFile);
    const before = papers();
    expect(fs.readdirSync(MW.w.clips).filter((n) => n.endsWith(".mp4"))).toHaveLength(5);
    expect(runCut(mirrorBuild(MW).argv).code).toBe(0);
    expect(papers()).toEqual(before);
    expect(runCheck(checkArgv(MW, MW_OUT, { clips: MW.w.clips })).code).toBe(0);
    expect(papers()).toEqual(before);
  });

  // film:check
  ffTest("[11] film:check of the mirror cut with --clips prints the spend part with PASS and no FAIL spend line; the same check without --clips prints FAIL spend clip 2 edit-mirror-parent-missing", () => {
    const withClips = runCheck(checkArgv(MW, MW_OUT, { clips: MW.w.clips }));
    expect([withClips.code, withClips.err]).toEqual([0, ""]);
    const lines = outLines(withClips);
    expect(lines.filter((l) => l.startsWith("PASS spend"))).toEqual(["PASS spend total usd=0.45 cap usd=1"]);
    expect(spendFails(withClips)).toEqual([]);
    expect(lines[lines.length - 1]).toBe("PASS film-check");
    expect(lines).toContain(`spend-item attempt=${MW.a["clip-p1"]} reached=edit`);
    const without = runCheck(checkArgv(MW, MW_OUT));
    expect([without.code, without.err]).toEqual([1, ""]);
    expect(spendFails(without)).toEqual([`FAIL spend clip 2 edit-mirror-parent-missing clip clip-m sha256=${M()} parent sha256=${P()} is in no clips folder: --clips is not given`]);
    expect(outLines(without)).not.toContain("PASS film-check");
  });

  ffTest("[11] a copy of the mirror cut whose record names the sha256 of Q for beat 2, checked with the clip-edits of the mirror world and --clips holding P and Q: FAIL spend clip 2 edit-mirror-mismatch, and P still prints reached=edit", () => {
    const dir = cloneCut(MW_OUT);
    editRecordOf(dir, (rec) => void (rec.beats[1].inputs.clip_sha256 = Q()));
    const r = runCheck(checkArgv(MW, dir, { clips: MW.w.clips }));
    expect([r.code, r.err]).toEqual([1, ""]);
    const fails = spendFails(r);
    expect(fails).toHaveLength(1);
    expect(fails[0]).toMatch(new RegExp(`^FAIL spend clip 2 edit-mirror-mismatch clip clip-m sha256=${Q()} parent sha256=${P()} psnr=\\d+\\.\\d{2,6} is under the floor 35$`));
    const lines = outLines(r);
    expect(lines).toContain("PASS picture");
    expect(lines).toContain(`spend-item attempt=${MW.a["clip-p1"]} reached=edit`);
    expect(lines).not.toContain("PASS film-check");
  });

  ffTest("[11] film:check with --clips naming a folder that is missing, or a file: FAIL spend clip 2 edit-mirror-parent-missing naming it, exit 1, and the same line for each mirror clip of the cut", () => {
    for (const clips of [noFolder(MW.w.root), MW.ledger]) {
      const dir = cloneCut(MW_OUT);
      // beat 4 plays the paid clip P3: the record edited to name the sha256 of Q puts it on the mirror way too
      editRecordOf(dir, (rec) => void (rec.beats[3].inputs.clip_sha256 = Q()));
      const r = runCheck(checkArgv(MW, dir, { clips }));
      expect([r.code, r.err]).toEqual([1, ""]);
      const fails = spendFails(r);
      expect(fails).toHaveLength(2);
      expect(fails[0]).toBe(`FAIL spend clip 2 edit-mirror-parent-missing clip clip-m sha256=${M()} parent sha256=${P()} is not looked for: --clips ${clips} is not a real folder`);
      expect(fails[1]).toBe(`FAIL spend clip 4 edit-mirror-parent-missing clip clip-p3 sha256=${Q()} parent sha256=${P()} is not looked for: --clips ${clips} is not a real folder`);
    }
  });

  ffTest("[11] film:check with --clips holding no file of the sha256 of the clip: FAIL spend clip 2 edit-mirror-clip-missing, before the parent is asked", () => {
    const r = runCheck(checkArgv(MW, MW_OUT, { clips: clipsLike(MW, ["clip-m.mp4"]) }));
    expect([r.code, r.err]).toEqual([1, ""]);
    expect(spendFails(r)).toEqual([`FAIL spend clip 2 edit-mirror-clip-missing clip clip-m sha256=${M()} is in no *.mp4 file of --clips`]);
  });

  ffTest("[11] film:check reads --clips only when a mirror record is met: a cut with no mirror clip passes with a --clips that names no folder, printing the lines of a run without the option", () => {
    const plain = runCheck(checkArgv(X, OUT));
    const bogus = runCheck(checkArgv(X, OUT, { clips: noFolder(X.w.root) }));
    expect([plain.code, bogus.code, bogus.err]).toEqual([0, 0, ""]);
    expect(bogus.out).toBe(plain.out);
    const p = paidCut();
    expect([runCheck(checkArgv(X, p.out, { spec: p.spec, clips: noFolder(X.w.root) })).code]).toEqual([0]);
  });

  ffTest("[11] a mirror record with a second step at the check: FAIL spend clip 2 edit-record-bad with the detail of the shape rule, and P, which no record that passes names, is not reached", () => {
    const r = runCheck(checkArgv(MW, MW_OUT, { clips: MW.w.clips, edits: changeEdit(MW, M(), (e) => void (e.steps.push({ kind: "trim", of: P(), from: 0, to: 0.5 }))) }));
    expect([r.code, r.err]).toEqual([1, ""]);
    expect(spendFails(r)).toEqual([`FAIL spend clip 2 edit-record-bad ${M()}.clipedit.json: a mirror record holds one step; it holds 2`]);
    const lines = outLines(r);
    expect(lines).toContain(`spend-item attempt=${MW.a["clip-p1"]} usd=0.15 reached=no`);
    expect(lines).not.toContain("reached=edit");
  });

  ffTest("[11] the film check and the build agree on the lossless pair: film:check of its cut with --clips passes, with the parent reached by the edit record", () => {
    const run = mirrorBuild(LW);
    expect(runCut(run.argv).code).toBe(0);
    const c = runCheck(checkArgv(LW, run.outDir as string, { clips: LW.w.clips }));
    expect([c.code, c.err]).toEqual([0, ""]);
    expect(spendFails(c)).toEqual([]);
    expect(outLines(c)).toContain(`spend-item attempt=${LW.a["clip-p1"]} reached=edit`);
  });

  // the mirror record deeper in an edit chain: the clip checked is the clip of the record
  /** A cut of the chain world, whose beat 2 plays C, built once. */
  let chainOut: string | undefined;
  const chainCut = (): string => {
    if (chainOut === undefined) {
      const run = mirrorBuild(CW);
      const res = runCut(run.argv);
      expect([res.code, res.err]).toEqual([0, ""]);
      chainOut = run.outDir as string;
    }
    return chainOut;
  };
  /** The sha256 of N, the false mirror clip of the world DW (its file is clip-m.mp4). */
  const N = (): string => shaOf(DW, "clip-m");
  const DP = (): string => shaOf(DW, "clip-p1");

  ffTest("[11] a mirror record deeper in an edit chain is checked on its own clip: C (M reversed) over M (the mirror of P) builds, though C is not the flip of P; the beat holds clip_parents [P], and film:check of the cut with --clips passes", () => {
    // the clip the beat plays is no flip of P: a check made on it refuses; the clip of the record passes it
    expect(thrownBy(() => measured(CW, "clip-c", "clip-p1"))?.code).toBe("edit-mirror-mismatch");
    expect(measured(CW, "clip-m", "clip-p1")).toBeGreaterThanOrEqual(35);
    const out = chainCut();
    expect(readRecord(out).beats[1]).toMatchObject({ source: "clip-c", inputs: { clip_sha256: shaOf(CW, "clip-c") }, clip_parents: [shaOf(CW, "clip-p1")] });
    expect(verify(out)).toEqual({ code: 0, out: "FRAMES-IDENTICAL frames=20\n", err: "" });
    const c = runCheck(checkArgv(CW, out, { clips: CW.w.clips }));
    expect([c.code, c.err]).toEqual([0, ""]);
    expect(spendFails(c)).toEqual([]);
    const lines = outLines(c);
    expect(lines[lines.length - 1]).toBe("PASS film-check");
    expect(lines).toContain(`spend-item attempt=${CW.a["clip-p1"]} reached=edit`);
  });

  ffTest("[11] the other direction: the clip the beat plays is the flip of P, and the build still refuses on the clip of the record deeper in the chain, with exit 2 and nothing written; film:check of a cut that plays that clip fails the same line, and P still prints reached=edit", () => {
    // a check made on the clip the beat plays would pass: D is the flip of P
    expect(measured(DW, "clip-c", "clip-p1")).toBeGreaterThanOrEqual(35);
    // the record deeper in the chain calls N the mirror of P, and N is P encoded again
    expect(thrownBy(() => measured(DW, "clip-m", "clip-p1"))?.code).toBe("edit-mirror-mismatch");
    const run = mirrorBuild(DW);
    const r = runCut(run.argv);
    expect([r.code, r.out]).toEqual([2, ""]);
    expect(r.err).toMatch(new RegExp(`^edit-mirror-mismatch ${deep("clip-c")} sha256=${N()} parent sha256=${DP()} psnr=${UNDER_FLOOR}\\n$`));
    expect(fs.readdirSync(run.outDir as string)).toEqual([]);
    // at the check: a cut built where no record of the way is a mirror record (the record of N calls N a scale of P), checked with the records that call N the mirror of P
    const plain = changeEdit(DW, N(), (e) => void (e.steps = [{ kind: "scale", of: DP() }]));
    const built = mirrorBuild(DW, { edits: plain });
    const b = runCut(built.argv);
    expect([b.code, b.err]).toEqual([0, ""]);
    const c = runCheck(checkArgv(DW, built.outDir as string, { clips: DW.w.clips }));
    expect([c.code, c.err]).toEqual([1, ""]);
    expect(spendFails(c)).toEqual([expect.stringMatching(new RegExp(`^FAIL spend clip 2 edit-mirror-mismatch ${deep("clip-c")} sha256=${N()} parent sha256=${DP()} psnr=${UNDER_FLOOR}$`))]);
    const lines = outLines(c);
    expect(lines).not.toContain("PASS film-check");
    expect(lines).toContain(`spend-item attempt=${DW.a["clip-p1"]} reached=edit`);
  });

  ffTest("[11] a mirror record deeper in an edit chain whose own clip is in no file of --clips refuses edit-mirror-clip-missing, each way a file can be left out of the search: absent, of its name but not its bytes, a symlink pointing out of the folder, a folder of its name, inside a folder of --clips, of a name that does not end in .mp4; with both clips out the clip is named first; under another file name it is found", () => {
    const m = fileOf(CW, "clip-m");
    /** A copy of the clips folder of the chain without `without`, changed by `put`. */
    const folder = (without: string[], put?: (dir: string) => void): string => clipsLike(CW, without, put);
    const left: [string, string][] = [
      ["absent", folder(["clip-m.mp4"])],
      ["a file of its name that holds other bytes", folder(["clip-m.mp4"], (dir) => fs.writeFileSync(path.join(dir, "clip-m.mp4"), ""))],
      ["a symlink of its name that points out of the folder", folder(["clip-m.mp4"], (dir) => fs.symlinkSync(m, path.join(dir, "clip-m.mp4")))],
      ["a folder of its name", folder(["clip-m.mp4"], (dir) => fs.mkdirSync(path.join(dir, "clip-m.mp4")))],
      [
        "a file inside a folder of --clips",
        folder(["clip-m.mp4"], (dir) => {
          fs.mkdirSync(path.join(dir, "older"));
          fs.copyFileSync(m, path.join(dir, "older", "clip-m.mp4"));
        }),
      ],
      ["a file of its bytes whose name does not end in .mp4", folder(["clip-m.mp4"], (dir) => fs.copyFileSync(m, path.join(dir, "clip-m.MP4")))],
    ];
    for (const [how, clips] of left) {
      const run = mirrorBuild(CW, { clips });
      const r = runCut(run.argv);
      expect([how, r.code, r.out, r.err]).toEqual([how, 2, "", `${DEEP_CLIP_LINE()}\n`]);
      expect(fs.readdirSync(run.outDir as string)).toEqual([]);
    }
    // the clip of the record is asked before its parent
    const both = mirrorBuild(CW, { clips: folder(["clip-m.mp4", "clip-p1.mp4"]) });
    expect(runCut(both.argv).err).toBe(`${DEEP_CLIP_LINE()}\n`);
    // the parent comes after it: with the clip found under another name and P out of the folder, the line names the clip of the record and P
    const noParent = runCut(mirrorBuild(CW, { clips: folder(["clip-p1.mp4"], (dir) => fs.copyFileSync(m, path.join(dir, "older-m.mp4"))) }).argv);
    expect([noParent.code, noParent.out, noParent.err]).toEqual([2, "", `edit-mirror-parent-missing ${deep("clip-c")} sha256=${shaOf(CW, "clip-m")} parent sha256=${shaOf(CW, "clip-p1")} is in no *.mp4 file of --clips\n`]);
    // by its sha256, whatever its file name, the clip is found and the build passes
    expect(runCut(mirrorBuild(CW, { clips: folder(["clip-m.mp4"], (dir) => fs.copyFileSync(m, path.join(dir, "older-m.mp4"))) }).argv).code).toBe(0);
    // two runs in a row keep nothing of a search
    expect(judge(DEEP_CLIP_ARM, runCut)).toBe(DEEP_CLIP_LINE());
    expect(runCut(mirrorBuild(CW).argv).code).toBe(0);
    expect(judge(DEEP_CLIP_ARM, runCut)).toBe(DEEP_CLIP_LINE());
  });

  ffTest("[11] film:check holds a mirror record deeper in an edit chain to its own clip too: with --clips holding no file of M the chain cut fails edit-mirror-clip-missing naming M, and with no --clips it fails edit-mirror-parent-missing, each line naming the clip of the record and not the clip the beat plays", () => {
    const out = chainCut();
    const r = runCheck(checkArgv(CW, out, { clips: clipsLike(CW, ["clip-m.mp4"]) }));
    expect([r.code, r.err]).toEqual([1, ""]);
    expect(spendFails(r)).toEqual([`FAIL spend clip 2 edit-mirror-clip-missing ${deep("clip-c")} sha256=${shaOf(CW, "clip-m")} is in no *.mp4 file of --clips`]);
    expect(outLines(r)).not.toContain("PASS film-check");
    const without = runCheck(checkArgv(CW, out));
    expect([without.code, without.err]).toEqual([1, ""]);
    expect(spendFails(without)).toEqual([`FAIL spend clip 2 edit-mirror-parent-missing ${deep("clip-c")} sha256=${shaOf(CW, "clip-m")} parent sha256=${shaOf(CW, "clip-p1")} is in no clips folder: --clips is not given`]);
  });

  ffTest("[11] the order of the code words holds at a mirror record deeper in an edit chain: its parent's papers come before its mirror check, and its mirror check comes before the next parent of the record above it", () => {
    expect(judge(DEEP_PAPERS_ARM, runCut)).toBe(`edit-parent clip clip-c parent sha256=${DP()} not-in-spend: the parent has no outcome line of status ok with that sha256 in --spend`);
    // the record of D names N and P3, and P3 is on no outcome line: N is walked first, so its mirror check refuses before P3 is asked
    const p3 = shaOf(DW, "clip-p3");
    const records = (parents: string[]): string => changeEdit(DW, shaOf(DW, "clip-c"), (e) => {
      e.parents = parents;
      e.steps = [{ kind: "scale", of: N() }, { kind: "join", of: p3 }];
    });
    const spend = [spendLike(DW, noOutcome(p3))];
    const first = runCut(mirrorBuild(DW, { edits: records([N(), p3]), spend }).argv);
    expect([first.code, first.out]).toEqual([2, ""]);
    expect(first.err).toMatch(new RegExp(`^edit-mirror-mismatch ${deep("clip-c")} sha256=${N()} parent sha256=${DP()} psnr=${UNDER_FLOOR}\\n$`));
    // P3 named first in the record is asked first
    const swapped = runCut(mirrorBuild(DW, { edits: records([p3, N()]), spend }).argv);
    expect(swapped.err).toBe(`edit-parent clip clip-c parent sha256=${p3} not-in-spend: the parent has no outcome line of status ok with that sha256 in --spend\n`);
  });
});

// ── [9] free and read-only ────────────────────────────────────────────────────────────────

describe("[9] free and read-only", () => {
  // the patterns are joined from parts: written whole, this file would hold what it searches for
  const CALL = ["fet" + "ch\\(", "real" + "VideoCaller", "run" + "VideoGen"];
  const KEY = "process" + "\\.env\\.[A-Z0-9_]*(KEY|TOKEN|SECRET)";

  posixTest("[9] this file holds no request call, no video generation call and no key read: the grep prints nothing", () => {
    const r = spawnSync("grep", ["-nE", [...CALL, KEY].join("|"), "video/__tests__/filmEditedClip.test.ts"], { cwd: REPO, encoding: "utf8" });
    expect(r.error).toBeUndefined();
    expect([r.status, r.stdout]).toEqual([1, ""]);
  });

  posixTest("[9] the two modules and the two tools hold no request call, no video generation call and no write of a spend file", () => {
    const files = ["video/filmCut.ts", "video/filmCheck.ts", "tools/filmCut.ts", "tools/filmCheck.ts"];
    for (const file of files) {
      const r = spawnSync("grep", ["-cE", [...CALL, "append" + "FileSync", "write" + "Spend"].join("|"), file], { cwd: REPO, encoding: "utf8" });
      expect(r.error).toBeUndefined();
      expect([file, r.stdout.trim()]).toEqual([file, "0"]);
    }
  });

  ffTest("[9] the sha256 of each spend file, of each edit record and of each look record is equal before and after a build, a recut and a film:check run, and a build with a spend file of mode 0444 still passes", () => {
    const x = world({ beats: MAIN_BEATS(), edits: [E_EDIT] });
    const papers = (): string[] => [shaFile(x.ledger), ...fs.readdirSync(x.edits).sort().map((n) => shaFile(path.join(x.edits, n))), ...fs.readdirSync(x.w.look).sort().map((n) => shaFile(path.join(x.w.look, n)))];
    const before = papers();
    expect(before.length).toBeGreaterThanOrEqual(5);
    const built = buildRun(x);
    expect(runCut(built.argv).code).toBe(0);
    expect(papers()).toEqual(before);
    const recutDir = outOf();
    expect(runCut(["recut", "--spec", x.w.spec, "--from", built.outDir as string, "--beats", "4", "--out", recutDir, "--clips", x.w.clips, "--screens", x.w.screens, ...flags(x)]).code).toBe(0);
    expect(papers()).toEqual(before);
    expect(runCheck(checkArgv(x, built.outDir as string)).code).toBe(0);
    expect(papers()).toEqual(before);
    fs.chmodSync(x.ledger, 0o444);
    try {
      expect(runCut(buildArgv(x)).code).toBe(0);
    } finally {
      fs.chmodSync(x.ledger, 0o644);
    }
    expect(papers()).toEqual(before);
    // the tool writes no spend line for the edited clip: the six lines are those of the three paid clips
    expect(jsonl(x.ledger)).toHaveLength(6);
    expect(jsonl(x.ledger).filter((l) => l.kind === "outcome").map((l) => l.file_sha256)).toEqual([shaOf(x, "clip-p1"), shaOf(x, "clip-p2"), shaOf(x, "clip-p3")]);
  });

  test("[9] the edit way is one rule: the schema, the most records of a chain and the file name of a record are constants of the module", () => {
    expect([filmCut.EDIT_SCHEMA, filmCut.EDIT_CHAIN_MAX, filmCut.editFileName("a".repeat(64))]).toEqual(["clip-free-edit/1", 3, `${"a".repeat(64)}.clipedit.json`]);
  });
});

// ── [10] the docs and the usual checks ────────────────────────────────────────────────────

describe("[10] the docs and the usual checks", () => {
  const read = (file: string): string => fs.readFileSync(path.join(REPO, file), "utf8").replace(/\r\n/g, "\n");

  test("[10] docs/film-cut.md names the option, the record keys and the code words of the edit way, and its run lines end with --clip-edits", () => {
    const doc = read("docs/film-cut.md");
    expect(["--clip-edits", "clip-free-edit/1", "clip_parents", "clip_bottom_parents", "edit-record-bad", "edit-step-not-free", "edit-parent", "edit-chain"].filter((word) => !doc.includes(word))).toEqual([]);
    expect(doc).toContain("npm run film:cut -- build --spec <file> --clips <dir> --screens <dir> --out <dir> [--spend <file>]... [--clip-look <dir>] [--captions <dir>] [--card-logo <png>] [--watermark <png>] [--clip-edits <dir>]");
    expect(doc).toContain("npm run film:cut -- recut --spec <file> --from <cut dir> --beats <n,n,..> --out <new dir> [--spend <file>]... [--clip-look <dir>] [--captions <dir>] [--card-logo <png>] [--watermark <png>] [--clip-edits <dir>]");
    // the known limits of the edit record, in plain words; the walk goes record by record; the folder is read when the option is given
    for (const sentence of ["does not prove that the clip came from the parents it names", "At most 3 edit records", "--waive <line id> --reason <text>", "reached=edit", "The walk goes record by record", "A parent that is itself an edited clip is walked the same way", "The folder of `--clip-edits` is read when the option is", "that cannot be read, that is not JSON"]) expect(doc).toContain(sentence);
  });

  test("[10] docs/film-check.md names the option, the parent rule, edit-parents-differ and reached=edit", () => {
    const doc = read("docs/film-check.md");
    expect(["--clip-edits", "edit-parents-differ", "reached=edit", "FAIL spend clip <n> edit-record-bad"].filter((word) => !doc.includes(word))).toEqual([]);
    expect(doc).toContain("npm run film:check -- --spec <file> --film <mp4> --cut <dir> [--spend <file>]...");
    // the folder of --clip-edits is an input: a folder that is not real refuses
    expect(doc).toContain("| `edit-record-bad` | a `--clip-edits` that is missing, a file or a symlink");
    expect(doc).toContain("else `edit-record-bad`");
    // the sentences with their line breaks folded
    const flat = doc.replace(/\s+/g, " ");
    // the report counts the parents of a refused edit way whatever the cut record holds, as the code does
    for (const sentence of ["the lists are not compared", "count whatever the cut record holds"]) expect(flat).toContain(sentence);
    // for edit-chain only those of the first 3 records on a path: a fourth record is not read
    expect(flat).toContain("A record past the first 3 on a path is not read (`edit-chain` names that fault), so for `edit-chain` only the paid parents of the first 3 records on a path count.");
    // a record refused edit-record-bad adds none of its parents: the collect pass of the edit way returns on it
    for (const sentence of ["the paid parents of the records that pass the record checks count whatever the cut record holds", "A record refused `edit-record-bad` adds none of the parents it names, and neither do the records past it on its path."]) {
      expect(flat).toContain(sentence);
    }
    // on a two-shot beat the edit-parents-differ line names the shot
    expect(flat).toContain("`FAIL spend clip <n> bottom edit-parents-differ ...`");
  });

  test("[10] the header of tools/filmCut.ts and of tools/filmCheck.ts each name --clip-edits once", () => {
    for (const file of ["tools/filmCut.ts", "tools/filmCheck.ts"]) {
      expect({ file, count: read(file).split("--clip-edits").length - 1 }).toEqual({ file, count: 1 });
    }
  });

  test("[10] the two docs, the two modules and the two tools hold no every, always or never claim, and no home path sits in them or in this file", () => {
    for (const file of ["docs/film-cut.md", "docs/film-check.md", "video/filmCut.ts", "video/filmCheck.ts", "tools/filmCut.ts", "tools/filmCheck.ts", "video/__tests__/filmEditedClip.test.ts"]) {
      const text = read(file);
      expect(text).not.toMatch(/\/Users\/|\/home\/[a-z]/);
      if (file.endsWith(".test.ts")) continue;
      // the word, not a method call (.every)
      const words = text.match(/(?<![.\w])(every|always|never)\b/gi) ?? [];
      expect({ file, words }).toEqual({ file, words: [] });
      expect(text).not.toMatch(/\/Users\/|\/home\/[a-z]/);
    }
  });

  test("[10] the options parse: --clip-edits is one flag of build, of recut and of film:check, and it is not given twice", () => {
    const inputs = ["--clips", "c", "--screens", "s", "--clip-edits", "e"];
    expect(filmCut.parseFilmCutArgs(["build", "--spec", "s", "--out", "o", ...inputs])).toMatchObject({ verb: "build", clipEdits: "e" });
    expect(filmCut.parseFilmCutArgs(["recut", "--spec", "s", "--from", "f", "--beats", "2", "--out", "o", ...inputs])).toMatchObject({ verb: "recut", clipEdits: "e" });
    expect("clipEdits" in filmCut.parseFilmCutArgs(["build", "--spec", "s", "--out", "o", "--clips", "c", "--screens", "s"])).toBe(false);
    expect(filmCheck.parseFilmCheckArgs(["--spec", "s", "--film", "f.mp4", "--cut", "c", "--clip-edits", "e"])).toEqual({ spec: "s", film: "f.mp4", cut: "c", clipEdits: "e" });
    expect(filmCheck.parseFilmCheckArgs(["--spec", "s", "--film", "f.mp4", "--cut", "c"])).toEqual({ spec: "s", film: "f.mp4", cut: "c" });
    for (const argv of [
      ["build", "--spec", "s", "--out", "o", "--clips", "c", "--screens", "s", "--clip-edits", "e", "--clip-edits", "f"],
      ["verify", "--cut", "d", "--clip-edits", "e"],
      ["--spec", "s", "--film", "f.mp4", "--cut", "c", "--clip-edits"],
    ]) {
      const r = argv[0] === "--spec" ? runCheck(argv) : runCut(argv);
      expect([r.code, r.out]).toEqual([2, ""]);
      expect(r.err.trimEnd().split("\n")).toHaveLength(1);
      expect(r.err).toMatch(/^usage /);
    }
  });

  test("[10] docs/film-cut.md names mirror in the closed list of step kinds, states the shape rule of a mirror record, says what the mirror check proves against the frames of the parent, and holds rows for its two code words", () => {
    const doc = read("docs/film-cut.md");
    // the sentences with their line breaks folded
    const flat = doc.replace(/\s+/g, " ");
    expect(flat).toContain("reverse, trim, join, speed, scale, fps, pad, hold, mirror");
    for (const sentence of [
      // the one-step one-parent shape rule
      "a mirror record holds one step and one parent, and the `of` of its step is that parent.",
      "A second step (a mirror, then a trim), a second parent, or a step whose `of` is not the parent of the record refuses `edit-record-bad`.",
      // the parent is found by hash, with no new flag
      "found by its sha256 among the `*.mp4` files at the top of `--clips`, whatever its file name: no flag is added to build or recut.",
      // what the check proves: the flip of this parent within the floor, not another picture (the clip is the clip of the record, as the next test of the docs holds)
      "compares the clip with the hflip of the parent, frame by frame, by its `psnr` filter",
      "`MIRROR_PSNR_FLOOR_DB`, 35 dB",
      "So the check proves that the clip is the flip of this parent within a floor of 35 dB; it does not stop at telling that the clip differs from the parent.",
      "gives `inf` on each frame, so the lowest value is `inf` too, which counts as above the floor.",
    ]) {
      expect(flat).toContain(sentence);
    }
    expect(doc).toContain("| `edit-mirror-mismatch` |");
    expect(doc).toContain("| `edit-mirror-parent-missing` |");
  });

  test("[10] docs/film-check.md names the --clips option and holds rows for edit-mirror-mismatch and for edit-mirror-parent-missing", () => {
    const doc = read("docs/film-check.md");
    expect(doc).toContain("npm run film:check -- --spec <file> --film <mp4> --cut <dir> [--spend <file>]... [--clip-edits <dir>] [--clips <dir>]");
    expect(doc).toContain("- `--clips <dir>`:");
    // the two code words the ticket names: one row in the spend table, one in the table of the code words; the clip that is in no file has its spend row alone
    const rowsOf = (code: string): number => doc.split("\n").filter((l) => l.startsWith("| ") && l.includes(`<n> ${code} `) && l.endsWith(" |")).length;
    expect(["edit-mirror-mismatch", "edit-mirror-parent-missing", "edit-mirror-clip-missing"].map((code) => [code, rowsOf(code)])).toEqual([
      ["edit-mirror-mismatch", 2],
      ["edit-mirror-parent-missing", 2],
      ["edit-mirror-clip-missing", 1],
    ]);
    const flat = doc.replace(/\s+/g, " ");
    expect(flat).toContain("It is needed only when a clip of the cut went in by a mirror record");
  });

  test("[10] docs/film-cut.md says the mirror check is made on the clip of the record at any place in the chain, how a deeper clip is looked for and named, and holds a row for edit-mirror-clip-missing", () => {
    const doc = read("docs/film-cut.md");
    // the sentences with their line breaks folded
    const flat = doc.replace(/\s+/g, " ");
    for (const sentence of [
      // the clip checked is the clip of the record, at any place in the chain
      "The record may sit at any place in the chain of records, and the clip checked is the clip of that record (`clip_sha256`): for a record deeper in the chain an edited clip of the chain, not the clip the beat plays.",
      "The check is made for each mirror record met on the way of a clip that is not on an ok outcome line, on the clip of that record: the clip the beat plays when the record is its own, and for a record deeper in the chain the edited clip the record names as its own.",
      // a deeper clip is looked for by its sha256, and one that is not found refuses rather than being skipped
      "a record deeper in the chain has its clip looked for by its sha256 among the `*.mp4` files at the top of `--clips`, and a folder that holds no file of that hash refuses `edit-mirror-clip-missing`: the check is not skipped.",
      // the two sentences that say "the clip" say whose clip it is
      "here and below, the clip is the clip of the record, whoever the beat plays.",
      "So the check proves that the clip is the flip of this parent within a floor of 35 dB; it does not stop at telling that the clip differs from the parent.",
      "Then the clip of the record and the parent are read by the bundled ffprobe",
      // how a deeper clip is named, and the order of the checks at a record of the chain
      "On a refusal the clip of the record is named after the code word: `clip <id>` when the record is the clip the beat plays, and `a clip of the edit chain of clip <id>` when it is an edited clip of the chain, with the sha256 of that clip next.",
      "That holds inside the chain too: a mirror record deeper in the chain is checked after the papers of its own parent and before the next parent of the record above it is asked.",
      "Steps 2 and 3 hold at each record of the chain: a mirror record deeper in the chain is checked where the walk meets it, on its own clip, before the next parent of the record above it.",
      "So in a chain `edit-parent` for an earlier parent comes before the fault of a later parent's record, and the mirror check of an earlier parent's record comes before `edit-parent` for a later parent.",
      // the clip of a mirror record is held to its parent, at each record of the chain
      "The mirror record is the exception: the clip of each mirror record of the chain is held to the frames of its parent",
      // the check order names the code words of the mirror check, the clip of the record first
      "then the mirror check of each mirror record of the way, on the clip of that record (`edit-mirror-clip-missing`, `edit-mirror-parent-missing`, `edit-mirror-mismatch`, `mp4-bad`;",
    ]) {
      expect(flat).toContain(sentence);
    }
    for (const row of ["| `edit-mirror-clip-missing` |", "| `edit-mirror-parent-missing` |", "| `edit-mirror-mismatch` |"]) expect(doc).toContain(row);
    // the row of the new code word holds the line as the build prints it for a deeper clip
    expect(doc).toContain("(`edit-mirror-clip-missing a clip of the edit chain of clip <id> sha256=<hex> is in no *.mp4 file of --clips`)");
  });

  test("[10] docs/film-check.md says the mirror check is made on the clip of the record at any place in the chain, and neither doc holds a doubled word", () => {
    const flat = read("docs/film-check.md").replace(/\s+/g, " ");
    for (const sentence of [
      "the check finds the clip of each mirror record met on the way of such a clip (the clip of the cut, or an edited clip of its chain of records) and its parent by their sha256 among the `*.mp4` files of the folder, and holds the clip of the record to the frames of the parent again.",
      "The check is made for each mirror record met on the way of a clip of the cut, on the clip of that record: the clip of the beat when the record is its own, and for a record deeper in the chain of records the edited clip the record names as its own, not the clip of the beat.",
      "the clip of the record and its parent are found by their sha256 among the `*.mp4` files of `--clips`, and the lowest per-frame PSNR of the clip of the record against the hflip of the parent has to be at least 35 dB, with the same size and the same frame count.",
      "On the line, a clip deeper in the chain is named `a clip of the edit chain of clip <id>`, where `<id>` is the clip of the beat.",
      "The order of the code words is the one of `film:cut`: the record, the papers of the parent, then the mirror check, at each record of the chain.",
      // the spend table says the three lines cover a record deeper in the chain
      "the way of the clip of beat `n` holds a mirror record whose clip is in no `*.mp4` file at the top of `--clips`",
      // a refused mirror check of any of its three code words leaves the parents counting
      "The same holds for a refused mirror check (`edit-mirror-mismatch`, `edit-mirror-parent-missing`, `edit-mirror-clip-missing`), of the clip of the beat or of an edited clip deeper in its chain: the parent that record names passed the record checks and the spend line, so it counts.",
    ]) {
      expect(flat).toContain(sentence);
    }
    // the doubled word of the review is gone ("the hflip of the the parent"), and no other function word stands twice in a row
    for (const file of ["docs/film-check.md", "docs/film-cut.md"]) {
      const text = read(file).replace(/\s+/g, " ");
      for (const w of ["the", "a", "an", "of", "to", "and", "is", "in", "on", "for", "with", "that", "as"]) {
        expect({ file, doubled: w, found: new RegExp(`\\b${w} ${w}\\b`).test(text) }).toEqual({ file, doubled: w, found: false });
      }
    }
  });

  test("[10] the header of tools/filmCheck.ts names --clips once", () => {
    expect(read("tools/filmCheck.ts").match(/^ \*   --clips </gm)).toHaveLength(1);
  });

  test("[10] film:check parses --clips as one optional flag, and refuses it when it is given twice", () => {
    expect(filmCheck.parseFilmCheckArgs(["--spec", "s", "--film", "f.mp4", "--cut", "c", "--clips", "d"])).toEqual({ spec: "s", film: "f.mp4", cut: "c", clips: "d" });
    const r = runCheck(["--spec", "s", "--film", "f.mp4", "--cut", "c", "--clips", "d", "--clips", "e"]);
    expect([r.code, r.out]).toEqual([2, ""]);
    expect(r.err.trimEnd().split("\n")).toHaveLength(1);
    expect(r.err).toMatch(/^usage /);
    // film:cut has no new flag: --clips is the folder it read before
    expect(filmCut.parseFilmCutArgs(["build", "--spec", "s", "--out", "o", "--clips", "c", "--screens", "s"])).toMatchObject({ verb: "build", clips: "c" });
  });

  test("[10] on linux the system ffmpeg is present: the ffmpeg cases of this file ran there, not skipped", () => {
    needFfmpeg(process.platform, FF);
    expect(SKIP).toBe(ffmpegSkipReason(process.platform, FF));
  });
});
