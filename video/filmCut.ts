/**
 * Row A69 — film:cut build, verify and recut (thin CLI: tools/filmCut.ts; npm run film:cut).
 *
 * build turns the beats of a film spec (film-spec/1) into one silent picture: one segment per
 * beat under <out>/seg/, joined by stream copy to <slug>.picture.mp4, and a record
 * <slug>.cut.json (film-cut/1). verify decodes the picture and the segments and compares them
 * frame by frame (FRAMES-IDENTICAL). recut rebuilds the named beats of an earlier cut and
 * copies each other segment byte for byte, into a new folder; the old folder is not touched.
 *
 * A card or a clip beat is encoded with the encode of film:screens (SCREENS_ENCODE, plus no
 * scene-cut and no GOP key frames), so its stream header is that of the screen mp4s. A screen
 * beat is a byte copy of the screen mp4 film:screens built: a re-encode, and a held tail encoded
 * apart, each moved flicker-strip pixels on one of four real screens. So the screen mp4 has to
 * hold exactly the frames of its beat.
 *
 * Before the first encode each clip beat shows two papers: an outcome line of status ok, of a
 * service of the AI video group, with the sha256 of the clip file (by file hash, as film-spec/1
 * holds no attempt id), and a passing clip look record for that sha256.
 *
 * A clip that is a free edit of paid clips sits on no spend line. It goes in by an edit record
 * (clip-free-edit/1) in --clip-edits: the record names the clips it was made from, a paid clip at
 * the end of the chain of records shows the two papers, and the edited clip shows a clip look of
 * its own sha256. The record is a statement by the person it names: the steps are not replayed and
 * no frame is compared.
 *
 * A mirror record (its one step is of the kind mirror, of its one parent) is the exception: the
 * clip of the record is held to the frames of the parent, at any place in the chain of records,
 * and not the clip a beat plays alone. The parent is found by its sha256 among the *.mp4 files of
 * --clips, and so is the clip of a record that is not the clip a beat plays; the clip of the
 * record is compared with the hflip of the parent by the psnr filter of ffmpeg, and the lowest
 * per-frame PSNR has to be at least MIRROR_PSNR_FLOOR_DB (35 dB), with the same size and the same
 * frame count (edit-mirror-clip-missing, edit-mirror-parent-missing, edit-mirror-mismatch).
 *
 * A two-shot beat (for video 3) shows two clips at once, top over bottom: each clip is treated
 * as a clip beat treats its clip, into a window of the film width and half the film height, and
 * the two windows are stacked. Each rule of a clip beat holds for both clips. No line and no
 * label is drawn between the shots.
 *
 * The commands read files and run the local ffmpeg and the bundled ffprobe. No paid call, no
 * network request, no key read, no spend file write. docs/film-cut.md holds the rules and the
 * code words.
 */

import { spawnSync } from "child_process";
import * as fs from "fs";
import * as path from "path";

import { Refusal, SERVICE_CAP_GROUPS } from "../adapters/videogen";
import * as contactSheet from "./contactSheet";
import { pathInsideRepo, resolveProbeTool, type ProbeTool } from "./clipIntake";
import { readSpend, type SpendLine } from "./clipEdit";
import { checkClipLook, clipLookRefusal, clipLookStaleClause, type ClipLookVerdict } from "./clipLook";
import { FPS_MAX, SCREENS_ENCODE, WATERMARK_MARGIN_X, WATERMARK_Y, stepFrames } from "./filmScreens";
import { SLUG_RE, checkFilmSpec } from "./filmSpec";
import { decodePng } from "./pngProbe";

// ── constants ──────────────────────────────────────────────────────────────────────────

export const CUT_SCHEMA = "film-cut/1";
export const PASS_LINE = "PASS film-cut";
/** The staging folder inside --out while a cut is made: its outputs (seg/, picture, record) are renamed into --out at the end and the folder is removed, and it is removed on a fault. */
export const STAGING = ".film-cut.part";
/** The most a beat n can be: a whole number from 1 to this. */
export const BEAT_N_MAX = 9999;

/**
 * The encode of each segment film:cut encodes: the codec, the args and the pixel format of
 * SCREENS_ENCODE (libx264, a fixed QP of 14, preset slow, no B-frames, yuv420p), plus no
 * scene-cut key frame and no GOP key frame. No colour tag option sits on the encode: the tags
 * are set on the frames by setparams, per film.
 */
export const CUT_ENCODE: Readonly<{ codec: string; args: readonly string[]; pixelFormat: string }> = Object.freeze({
  codec: SCREENS_ENCODE.codec,
  args: Object.freeze([...SCREENS_ENCODE.args, "-g", "100000", "-sc_threshold", "0"]),
  pixelFormat: SCREENS_ENCODE.pixelFormat,
});

const TAG_NAMES = ["color_range", "color_space", "color_transfer", "color_primaries"] as const;
type TagName = (typeof TAG_NAMES)[number];
/** The colour tags of a segment as ffprobe prints them; undefined where it prints none. */
export type Tags = Record<TagName, string | undefined>;
/** ffprobe name -> the setparams option of the tag. */
const TAG_OPTION: Record<TagName, string> = { color_range: "range", color_space: "colorspace", color_primaries: "color_primaries", color_transfer: "color_trc" };

/**
 * The colour tags of the segments of a film with no screen beat: the set of the v2 files, as
 * the named pairs given to setparams: range=tv, colorspace=unknown, color_primaries=bt709,
 * color_trc=iec61966-2-1. A colorspace of unknown leaves no tag on the stream.
 */
export const DEFAULT_TAGS: Readonly<Tags> = Object.freeze({ color_range: "tv", color_space: undefined, color_primaries: "bt709", color_transfer: "iec61966-2-1" });

/** The stream fields a segment probe has to print; a field it does not print refuses. */
const REQUIRED_FIELDS = ["codec_name", "profile", "level", "pix_fmt", "width", "height", "r_frame_rate", "has_b_frames", "extradata_hash"] as const;
const INPUT_KEYS = ["clip_sha256", "clip_bottom_sha256", "screen_sha256", "caption_sha256", "card_logo_sha256", "watermark_sha256"] as const;
const SHA_RE = /^[0-9a-f]{64}$/;
const MD5_RE = /^[0-9a-f]{32}$/;

// ── small JSON helpers ─────────────────────────────────────────────────────────────────

type Json = Record<string, unknown>;
const asObj = (v: unknown): Json => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Json) : {});
const asArr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const isWhole = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v);
const show = (v: unknown): string => (typeof v === "string" ? JSON.stringify(v) : String(v));
const tail = (s: string): string => s.slice(-400).replace(/\s+/g, " ").trim();

/** The lines checkFilmSpec found in a spec; the first is printed after spec-not-passed. */
class SpecFaults extends Error {
  constructor(readonly faults: string[]) {
    super(faults[0]);
  }
}

// ── the frame count and the beats ──────────────────────────────────────────────────────

export type BeatKind = "card" | "clip" | "screen" | "two-shot";

export interface Film {
  slug: string;
  width: number;
  height: number;
  fps: number;
}

/** A beat as film:cut reads it; `watermark` is normalized: false on a screen beat. */
export interface BeatShape {
  n: number;
  kind: BeatKind;
  seconds: number;
  frames: number;
  source: string | null;
  /** The clips[] id of the bottom shot; a two-shot beat holds it and no other kind does. */
  source_bottom?: string;
  caption: string | null;
  watermark: boolean;
}

/** A beat with its input files and the sha256 of each, ready for the gate, the probe and the encode. */
export interface BeatPlan extends BeatShape {
  /** The real path of each input file that applies. */
  files: { clip?: string; clipBottom?: string; screen?: string; caption?: string; logo?: string; pill?: string };
  /** The sha256 of each input file that applies, in the order of INPUT_KEYS. */
  inputs: Record<string, string>;
  /** The paid clips the top clip is a free edit of; a beat whose clip is one holds it and no other beat does. */
  parents?: string[];
  /** The paid clips the bottom clip of a two-shot beat is a free edit of. */
  parentsBottom?: string[];
  segment: string;
}

const segmentName = (n: number): string => `beat-${n}.mp4`;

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
  return { slug: String(film.slug), width, height, fps };
}

function isId(v: unknown): v is string {
  return typeof v === "string" && SLUG_RE.test(v);
}

/**
 * The beats of the spec and the flags a beat needs (check steps 4 and 5 of docs/film-cut.md).
 * A beat n is a whole number from 1 to BEAT_N_MAX that makes at least one frame; the
 * clip-inset kind is not built; a two-shot beat needs a film height that is a multiple of 4,
 * so its two windows are even; an id a beat names is lower-case letters, digits and dash; a
 * caption on a screen beat refuses; a card needs --card-logo, a watermark true on a clip, a
 * two-shot or a card beat needs --watermark, a caption needs --captions.
 */
function readBeats(root: Json, film: Film, f: InputFlags): BeatShape[] {
  const raw = asArr(root.beats);
  if (raw.length === 0) throw new Refusal("beat-bad", "the spec holds no beat");
  const idOk = (v: unknown, what: string): void => {
    if (!isId(v)) throw new Refusal("id-bad", `${what} id ${show(v)} is not lower-case letters, digits and dash`);
  };
  const shapes: BeatShape[] = [];
  for (let i = 0; i < raw.length; i++) {
    const o = asObj(raw[i]);
    const n = o.n;
    if (!isWhole(n) || n < 1 || n > BEAT_N_MAX) throw new Refusal("beat-bad", `${show(n)} is not a whole number from 1 to ${BEAT_N_MAX} (beats[${i}])`);
    const seconds = o.seconds;
    const frames = typeof seconds === "number" ? stepFrames(seconds, film.fps) : 0;
    if (typeof seconds !== "number" || !(seconds > 0) || frames < 1) throw new Refusal("beat-bad", `${show(n)}: seconds ${show(seconds)} does not make at least one frame`);
    shapes.push({ n, kind: "card", seconds, frames, source: null, caption: null, watermark: false });
  }
  // the kind: a beat of a kind this tool does not build
  for (let i = 0; i < raw.length; i++) {
    const kind = asObj(raw[i]).kind;
    if (kind !== "card" && kind !== "clip" && kind !== "screen" && kind !== "two-shot") throw new Refusal("kind-not-built", `${shapes[i].n} is of the kind ${show(kind)}, which film:cut does not build`);
    shapes[i].kind = kind;
  }
  // a two-shot beat cuts the film height in two: both windows have to be even (yuv420p)
  const split = shapes.find((b) => b.kind === "two-shot");
  if (split !== undefined && film.height % 4 !== 0) throw new Refusal("two-shot-size", `${split.n} is a two-shot beat and film.height ${show(film.height)} is not a multiple of 4 (two even windows)`);
  // the ids a beat names: they are joined to the input folders
  for (let i = 0; i < raw.length; i++) {
    const o = asObj(raw[i]);
    if (o.source !== undefined) idOk(o.source, shapes[i].kind === "screen" ? "screens[]" : "clips[]");
    if (o.source_bottom !== undefined) idOk(o.source_bottom, "clips[]");
    if (o.caption !== undefined) idOk(o.caption, "captions[]");
  }
  // caption and watermark
  for (let i = 0; i < raw.length; i++) {
    const o = asObj(raw[i]);
    const b = shapes[i];
    if (b.kind !== "card") b.source = String(o.source);
    if (b.kind === "two-shot") b.source_bottom = String(o.source_bottom);
    if (o.caption !== undefined) b.caption = String(o.caption);
    if (b.caption !== null && b.kind === "screen") throw new Refusal("caption-on-screen", `${b.n} is a screen beat with a caption; words on a screen go into its step PNGs`);
    if (b.kind !== "screen") {
      // the key of a screen beat is not read here: film:screens owns it
      if (o.watermark !== undefined && typeof o.watermark !== "boolean") throw new Refusal("spec-invalid", `beat ${b.n} watermark ${show(o.watermark)} is not a boolean`);
      b.watermark = o.watermark === true;
    }
  }
  // the flags a beat needs
  for (const b of shapes) {
    if (b.kind === "card" && f.cardLogo === undefined) throw new Refusal("card-logo-missing", `beat ${b.n} is a card and --card-logo is not given`);
    if (b.watermark && f.watermark === undefined) throw new Refusal("watermark-missing", `${b.n} asks for the watermark and --watermark is not given`);
    if (b.caption !== null && f.captions === undefined) throw new Refusal("caption-bad", `beat ${b.n} has the caption ${b.caption} and --captions is not given`);
  }
  return shapes;
}

// ── the input files (check step 6) ─────────────────────────────────────────────────────

const inside = (dir: string, file: string): boolean => file === dir || file.startsWith(dir + path.sep);
const realDir = (dir: string): string => {
  try {
    return fs.realpathSync(dir);
  } catch {
    return path.resolve(dir);
  }
};

/** A clip or a screen mp4 under its folder: a regular file whose real path lies inside the folder. */
function readMp4Input(dir: string, id: string, what: "clip" | "screen"): string {
  const file = path.join(dir, `${id}.mp4`);
  let real: string;
  try {
    real = fs.realpathSync(file);
  } catch {
    throw new Refusal(`${what}-missing`, `${id}.mp4 is not in the --${what === "clip" ? "clips" : "screens"} folder`);
  }
  let st: fs.Stats;
  try {
    st = fs.statSync(real);
  } catch {
    throw new Refusal(`${what}-missing`, `${id}.mp4 cannot be read`);
  }
  if (!st.isFile()) throw new Refusal(`${what}-path`, `${id}.mp4 is not a regular file`);
  if (!inside(realDir(dir), real)) throw new Refusal(`${what}-path`, `${id}.mp4 does not lie inside the --${what === "clip" ? "clips" : "screens"} folder`);
  return real;
}

interface Png {
  file: string;
  width: number;
  height: number;
}

function readPng(file: string, code: string, what: string): Png {
  let img: { width: number; height: number; data: Uint8Array };
  try {
    img = decodePng(fs.readFileSync(file));
  } catch {
    throw new Refusal(code, `${what} ${file} is not an 8-bit, non-interlaced RGB or RGBA PNG`);
  }
  return { file, width: img.width, height: img.height };
}

interface Shared {
  logo?: Png;
  pill?: Png;
}

/** The caption PNG of a beat: film size, under --captions. */
function readCaption(dir: string, id: string, film: Film): Png {
  const file = path.join(dir, `${id}.png`);
  let real: string;
  try {
    real = fs.realpathSync(file);
  } catch {
    throw new Refusal("caption-bad", `${id}: ${id}.png is not in the --captions folder`);
  }
  if (!inside(realDir(dir), real)) throw new Refusal("caption-bad", `${id}: ${id}.png does not lie inside the --captions folder`);
  const img = readPng(real, "caption-bad", id);
  if (img.width !== film.width || img.height !== film.height) {
    throw new Refusal("caption-bad", `${id}: ${id}.png is ${img.width}x${img.height}, not the film size ${film.width}x${film.height}`);
  }
  return img;
}

/**
 * The shared PNGs of the flags, read when given: the logo of a card, the pill of a watermark.
 */
function readShared(f: InputFlags, film: Film, shapes: readonly BeatShape[]): Shared {
  const shared: Shared = {};
  if (f.cardLogo !== undefined) {
    const logo = readPng(f.cardLogo, "card-logo-bad", "card logo");
    if (logo.width < 1 || logo.height < 1 || logo.width > film.width || logo.height > film.height) {
      throw new Refusal("card-logo-bad", `card logo ${f.cardLogo} is ${logo.width}x${logo.height}, above the film size ${film.width}x${film.height}`);
    }
    shared.logo = logo;
  }
  if (f.watermark !== undefined && shapes.some((b) => b.watermark)) {
    const pill = readPng(f.watermark, "watermark-bad", "watermark");
    if (pill.width > film.width - WATERMARK_MARGIN_X || pill.height > film.height - WATERMARK_Y) {
      throw new Refusal("watermark-bad", `watermark ${f.watermark} is ${pill.width}x${pill.height}, above ${film.width - WATERMARK_MARGIN_X}x${film.height - WATERMARK_Y}`);
    }
    shared.pill = pill;
  }
  return shared;
}

/**
 * The input files of a beat and the sha256 of each (check step 6). For a beat a recut does not
 * name (`unchanged`) a file that cannot be read means the beat changed, so the refusal is
 * beat-changed there.
 */
function readInputs(s: BeatShape, f: InputFlags, film: Film, shared: Shared, unchanged: boolean): BeatPlan {
  const plan: BeatPlan = { ...s, files: {}, inputs: {}, segment: segmentName(s.n) };
  try {
    if (s.kind === "two-shot") {
      plan.files.clip = readMp4Input(f.clips, s.source as string, "clip");
      plan.files.clipBottom = readMp4Input(f.clips, s.source_bottom as string, "clip");
    } else if (s.kind === "clip") {
      plan.files.clip = readMp4Input(f.clips, s.source as string, "clip");
    } else if (s.kind === "screen") {
      plan.files.screen = readMp4Input(f.screens, s.source as string, "screen");
    } else {
      if (shared.logo === undefined) throw new Refusal("card-logo-missing", `beat ${s.n} is a card and --card-logo is not given`);
      plan.files.logo = shared.logo.file;
    }
    if (s.caption !== null) plan.files.caption = readCaption(f.captions as string, s.caption, film).file;
    if (s.watermark) {
      if (shared.pill === undefined) throw new Refusal("watermark-missing", `beat ${s.n} asks for the watermark and --watermark is not given`);
      plan.files.pill = shared.pill.file;
    }
  } catch (e) {
    if (!unchanged) throw e;
    throw new Refusal("beat-changed", `${s.n}: its input files are not those of the old cut (${e instanceof Refusal ? `${e.code} ${e.detail}` : e instanceof Error ? e.message : String(e)})`);
  }
  const sha = (key: string, file: string | undefined): void => {
    if (file !== undefined) plan.inputs[key] = contactSheet.sha256File(file);
  };
  sha("clip_sha256", plan.files.clip);
  sha("clip_bottom_sha256", plan.files.clipBottom);
  sha("screen_sha256", plan.files.screen);
  sha("caption_sha256", plan.files.caption);
  sha("card_logo_sha256", plan.files.logo);
  sha("watermark_sha256", plan.files.pill);
  return plan;
}

// ── the paid clip gate (check step 7) ──────────────────────────────────────────────────

/** Is the service of a spend line in the AI video cap group (the table's own keys only)? */
function isVideoService(service: unknown): boolean {
  return typeof service === "string" && Object.prototype.hasOwnProperty.call(SERVICE_CAP_GROUPS, service) && SERVICE_CAP_GROUPS[service] === "ai-video";
}

/** The clip or the two clips a beat plays, as [clips[] id, sha256 of the file]: a clip beat one, a two-shot beat the top shot then the bottom. */
const paidClipsOf = (p: BeatPlan): [string, string][] =>
  p.kind === "two-shot"
    ? [
        [p.source as string, p.inputs.clip_sha256],
        [p.source_bottom as string, p.inputs.clip_bottom_sha256],
      ]
    : p.kind === "clip"
      ? [[p.source as string, p.inputs.clip_sha256]]
      : [];

// ── the edit records (clip-free-edit/1) ─────────────────────────────────────────────────

export const EDIT_SCHEMA = "clip-free-edit/1";
const EDIT_SUFFIX = ".clipedit.json";
/** The kinds of step a free edit is made of. */
const EDIT_STEP_KINDS = ["reverse", "trim", "join", "speed", "scale", "fps", "pad", "hold", "mirror"] as const;
const EDIT_KEYS = ["schema", "clip_sha256", "parents", "steps", "by"] as const;
/** The keys a step holds next to its kind: the clip it acts on, two seconds, a note. */
const EDIT_STEP_KEYS = ["kind", "of", "from", "to", "note"] as const;
/** The keys of a step that speak of a paid call. */
const PAID_STEP_KEYS = ["service", "attempt_id", "cost_usd"] as const;
/** The most edit records that may lie between the clip a beat plays and a paid clip. */
export const EDIT_CHAIN_MAX = 3;
/** The words of the two spend faults, for a parent of an edit record. */
const PARENT_SPEND_TEXT: Record<"not-in-spend" | "spend-not-video", string> = {
  "not-in-spend": "the parent has no outcome line of status ok with that sha256 in --spend",
  "spend-not-video": "the parent has no outcome line of status ok of a service of the AI video group in --spend",
};

export const editFileName = (sha256: string): string => `${sha256}${EDIT_SUFFIX}`;

/** Is a record a mirror record: one of its steps is of the kind mirror. */
export const isMirrorRecord = (steps: readonly Json[]): boolean => steps.some((s) => s.kind === "mirror");

/** The folder of the edit records has to be a real folder (not a symlink); exported for the film check, which reads it as an input. */
export function checkEditFolder(dir: string): void {
  let ok = false;
  try {
    const st = fs.lstatSync(dir);
    ok = st.isDirectory() && !st.isSymbolicLink();
  } catch {
    ok = false;
  }
  if (!ok) throw new Refusal("edit-record-bad", `--clip-edits ${dir} is not a real folder`);
}

/** The path of the edit record of a sha256 in its folder; null when no file of that name lies there. */
function findEditRecord(dir: string, sha256: string): string | null {
  checkEditFolder(dir);
  const file = path.join(dir, editFileName(sha256));
  try {
    fs.lstatSync(file);
    return file;
  } catch {
    return null;
  }
}

export interface EditRecord {
  clip_sha256: string;
  parents: string[];
  by: string;
  /** The steps as the record holds them. */
  steps: Json[];
}

/** An edit record read on content; a fault of its shape refuses edit-record-bad. */
function readEditRecord(file: string, sha256: string): EditRecord {
  const bad = (detail: string): Refusal => new Refusal("edit-record-bad", `${editFileName(sha256)}: ${detail}`);
  let plain = false;
  try {
    plain = fs.lstatSync(file).isFile();
  } catch {
    plain = false;
  }
  if (!plain) throw bad("it is not a plain file (a symlink, a folder or it went away)");
  // a read failure and a parse failure are told apart: a file that cannot be read is not a JSON fault
  let text: string;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch {
    throw bad("it cannot be read");
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw bad("it is not JSON");
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw bad("it is not a JSON object");
  const o = raw as Json;
  if (o.schema !== EDIT_SCHEMA) throw bad(`schema ${show(o.schema)} is not ${EDIT_SCHEMA}`);
  if (o.clip_sha256 !== sha256) throw bad(`clip_sha256 ${show(o.clip_sha256)} is not the sha256 of its file name`);
  for (const k of Object.keys(o)) {
    if (!(EDIT_KEYS as readonly string[]).includes(k)) throw bad(`it holds the key ${JSON.stringify(k)}, which the schema does not hold`);
  }
  const parents = asArr(o.parents);
  if (!Array.isArray(o.parents) || parents.length === 0) throw bad("parents is not a list with at least one sha256");
  const seen = new Set<string>();
  parents.forEach((p, i) => {
    if (!isSha(p)) throw bad(`parents[${i}] ${show(p)} is not 64 hex`);
    if (p === sha256) throw bad(`parents[${i}] is the edited clip itself`);
    if (seen.has(p)) throw bad(`parents[${i}] ${p} is named twice`);
    seen.add(p);
  });
  const steps = asArr(o.steps);
  if (!Array.isArray(o.steps) || steps.length === 0) throw bad("steps is not a list with at least one step");
  const readSteps: Json[] = [];
  steps.forEach((item, i) => {
    // a key that speaks of a paid call passes the shape and is refused by the free check
    if (typeof item !== "object" || item === null || Array.isArray(item)) throw bad(`steps[${i}] is not an object`);
    const step = asObj(item);
    if (typeof step.kind !== "string" || step.kind === "") throw bad(`steps[${i}] holds no kind`);
    for (const k of Object.keys(step)) {
      if (!(EDIT_STEP_KEYS as readonly string[]).includes(k) && !(PAID_STEP_KEYS as readonly string[]).includes(k)) throw bad(`steps[${i}] holds the key ${JSON.stringify(k)}, which the schema does not hold`);
    }
    if (step.of !== undefined && !isSha(step.of)) throw bad(`steps[${i}] of ${show(step.of)} is not 64 hex`);
    for (const k of ["from", "to"]) {
      if (step[k] !== undefined && typeof step[k] !== "number") throw bad(`steps[${i}] ${k} ${show(step[k])} is not a number`);
    }
    if (step.note !== undefined && typeof step.note !== "string") throw bad(`steps[${i}] note ${show(step.note)} is not a string`);
    readSteps.push(step);
  });
  // a mirror record holds one step and one parent, and its step acts on that parent
  if (isMirrorRecord(readSteps)) {
    if (readSteps.length !== 1) throw bad(`a mirror record holds one step; it holds ${readSteps.length}`);
    if (parents.length !== 1) throw bad(`a mirror record names one parent; it names ${parents.length}`);
    if (readSteps[0].of !== parents[0]) throw bad("the mirror step of is not the parent of the record");
  }
  const by = o.by;
  if (typeof by !== "string" || by.trim() === "") throw bad("by is not a non-empty string");
  return { clip_sha256: sha256, parents: parents as string[], by, steps: readSteps };
}

/**
 * The steps of a record held to the free list: a step of another kind, or one with a key that
 * speaks of a paid call, refuses edit-step-not-free. Steps are counted from 1.
 */
function checkStepsFree(id: string, rec: EditRecord): void {
  rec.steps.forEach((step, i) => {
    const refuse = (detail: string): Refusal => new Refusal("edit-step-not-free", `clip ${id} sha256=${rec.clip_sha256} step ${i + 1} ${detail}`);
    if (!(EDIT_STEP_KINDS as readonly string[]).includes(step.kind as string)) throw refuse(`kind ${JSON.stringify(step.kind)} is not one of ${EDIT_STEP_KINDS.join(", ")}`);
    const paidKeys = PAID_STEP_KEYS.filter((k) => Object.prototype.hasOwnProperty.call(step, k));
    if (paidKeys.length > 0) throw refuse(`holds the key ${paidKeys.join(", ")}, which speaks of a paid call`);
  });
}

/** How a sha256 stands in the spend lines a run read. */
export type SpendState = "ok" | "not-in-spend" | "spend-not-video";

/**
 * The answer of the edit way for a clip that is on no ok outcome line. edited: a free edit of
 * paid clips, with the sha256 of each paid clip the chain ends in, ascending, each once.
 * refused: the clip goes no further (not-in-spend when no record of it was found, else a code
 * word of the edit way); `at` is the sha256 the fault is about, and `parents` holds each paid
 * clip the records of the chain name, for the report of film:check. A record past the first
 * EDIT_CHAIN_MAX on a path is not read, so a refused answer holds the parents of those first
 * records alone (edit-chain for a fourth record).
 */
export type ClipOrigin = { state: "edited"; parents: string[] } | { state: "refused"; code: string; detail: string; at: string; parents: string[] };

/** A fault of the edit way, with the sha256 it is about. */
class OriginFault extends Error {
  constructor(readonly code: string, readonly detail: string, readonly at: string) {
    super(detail);
  }
}

export interface OriginAsk {
  /** The clips[] id of the clip a beat plays, for the lines. */
  id: string;
  sha256: string;
  /** The folder of the edit records; undefined when the option was not given. */
  edits?: string;
  /** The spend state of a sha256 among the lines the run read. */
  state: (sha256: string) => SpendState;
  /** The look refusal of a paid parent, or null when its record passes; undefined asks for no look. */
  look?: (sha256: string) => { code: string; detail: string } | null;
  /** The refusal for a parent that is neither paid nor an edited clip. */
  unpaid: (sha256: string, state: SpendState) => { code: string; detail: string };
  /**
   * The mirror check of a mirror record, on the sha256 of the clip of that record (`clip`: the
   * played clip, or an edited clip of its chain) and on the sha256 of its one parent, once each
   * parent has shown its papers: the refusal of the check, or null when the clip of the record
   * is the flip of the parent.
   */
  mirror?: (clip: string, parent: string) => { code: string; detail: string } | null;
}

/** The refusal of the clip look of a paid parent; null when the record passes. */
function parentLookRefusal(sha256: string, v: ClipLookVerdict): { code: string; detail: string } | null {
  if (v.state === "ok") return null;
  if (v.state === "stale") return { code: "clip-look-stale", detail: clipLookStaleClause("the parent's", v) };
  return { code: "clip-not-looked", detail: `the parent has no passing clip look record (${v.detail})` };
}

/**
 * The way in for a clip that is on no ok outcome line: its edit record, read on content, and
 * the chain of its records to the paid clips. A parent with no ok outcome line may be an edited
 * clip with a record of its own; a parent with one of a service outside the AI video group
 * refuses. At most EDIT_CHAIN_MAX edit records lie on the path, and a record that reaches a clip
 * already read refuses. On a refused answer `parents` holds the paid clips of the records read:
 * those of the first EDIT_CHAIN_MAX on a path alone. Each parent in record order shows its spend
 * line, then (when `look` is given) its clip look. The walk is record by record: an edited
 * parent's record is read before the next parent is asked. A mirror record is then held to its
 * mirror check (`mirror`), on the clip of that record and after the papers of its parent, before
 * the next clip: a mirror record deeper in the chain is checked on its own clip, not on the clip
 * the beat plays. The look of the clip the beat plays is not asked here.
 */
export function clipOrigin(a: OriginAsk): ClipOrigin {
  const { id, sha256 } = a;
  const dir = a.edits;
  const first = dir === undefined ? null : findEditRecord(dir, sha256);
  if (first === null) {
    return { state: "refused", code: "not-in-spend", detail: `clip ${id} sha256=${sha256} has no outcome line of status ok with that sha256 in --spend${dir === undefined ? "" : ", and --clip-edits holds no edit record of it"}`, at: sha256, parents: [] };
  }
  const paid = new Set<string>();
  /** Each paid clip the records of the chain name, read with no refusal: a record that cannot be read, or lies past the first EDIT_CHAIN_MAX on its path, ends its own path. */
  const collect = (sha: string, file: string, chain: readonly string[]): void => {
    // the walk refuses such a record (edit-chain), so its parents stay out
    if (chain.length > EDIT_CHAIN_MAX) return;
    let rec: EditRecord;
    try {
      rec = readEditRecord(file, sha);
    } catch {
      return;
    }
    for (const p of rec.parents) {
      if (chain.includes(p)) continue;
      const st = a.state(p);
      if (st === "ok") paid.add(p);
      else if (st === "not-in-spend") {
        const next = findEditRecord(dir as string, p);
        if (next !== null) collect(p, next, [...chain, p]);
      }
    }
  };
  try {
    collect(sha256, first, [sha256]);
  } catch (e) {
    if (!(e instanceof Refusal)) throw e;
  }
  /** Walk the record of the clip `sha`, `chain` holding the edited clips read so far, the played clip first. */
  const walk = (sha: string, file: string, chain: readonly string[]): void => {
    if (chain.length > EDIT_CHAIN_MAX) throw new OriginFault("edit-chain", `clip ${id} sha256=${sha256}: more than ${EDIT_CHAIN_MAX} edit records lie between the clip a beat plays and a paid clip`, sha256);
    let rec: EditRecord;
    try {
      rec = readEditRecord(file, sha);
      checkStepsFree(id, rec);
    } catch (e) {
      if (!(e instanceof Refusal)) throw e;
      throw new OriginFault(e.code, e.detail, sha);
    }
    for (const p of rec.parents) {
      if (chain.includes(p)) throw new OriginFault("edit-chain", `clip ${id} sha256=${sha256}: the edit records reach the clip ${p} again`, sha256);
      const st = a.state(p);
      // a parent on no ok outcome line may be an edited clip with a record of its own
      const next = st === "not-in-spend" ? findEditRecord(dir as string, p) : null;
      if (st !== "ok" && next === null) {
        const r = a.unpaid(p, st);
        throw new OriginFault(r.code, r.detail, p);
      }
      if (next !== null) {
        walk(p, next, [...chain, p]);
        continue;
      }
      const refusal = a.look === undefined ? null : a.look(p);
      if (refusal !== null) throw new OriginFault("edit-parent", `clip ${id} parent sha256=${p} ${refusal.code}: ${refusal.detail}`, p);
      paid.add(p);
    }
    // the mirror check comes after the papers of the parent, and it is made on the clip of this record
    if (a.mirror !== undefined && isMirrorRecord(rec.steps)) {
      const refusal = a.mirror(sha, rec.parents[0]);
      if (refusal !== null) throw new OriginFault(refusal.code, refusal.detail, sha);
    }
  };
  try {
    walk(sha256, first, [sha256]);
  } catch (e) {
    if (!(e instanceof OriginFault)) throw e;
    return { state: "refused", code: e.code, detail: e.detail, at: e.at, parents: [...paid].sort() };
  }
  return { state: "edited", parents: [...paid].sort() };
}

/**
 * Each clip beat, and each clip of a two-shot beat, shows its two papers before the first
 * encode, in beat order. The spend rule reads by file hash (film-spec/1 holds no attempt id):
 * among the lines of the --spend files whose file_sha256 is the sha256 of the clip file, one is
 * a kind outcome of status ok, and one of those has a service of the AI video group. Then the
 * clip look record of that sha256 passes (the verdict of video/clipLook.ts, which clip:edit
 * asks for too). A clip on no ok outcome line takes the edit way (clipOrigin): each paid parent
 * shows the same two papers, and the clip shows the look of its own sha256. A clip of the edit
 * way leaves the paid clips it came from on its beat, as clip_parents. Each mirror record of the
 * way is held to the mirror check on the clip of that record, the clip the beat plays or an
 * edited clip of its chain: the clip of the record and its parent are found among the *.mp4
 * files of the clips folder (`clips`), and the ffmpeg lookup is made there, for that record
 * alone.
 */
function paidClipGate(plans: readonly BeatPlan[], spend: readonly string[] | undefined, lookDir: string | undefined, edits: string | undefined, clips: string): void {
  // the bottom clip of a two-shot beat is the second of its two
  const played = plans.flatMap((p) => paidClipsOf(p).map(([id, sha256], k) => ({ p, id, sha256, bottom: p.kind === "two-shot" && k === 1 })));
  // a given --clip-edits names a real folder, whether or not a clip needs the edit way: read before the spend files
  if (edits !== undefined) checkEditFolder(edits);
  if (spend === undefined || spend.length === 0) {
    if (played.length > 0) throw new Refusal("spend-missing", "the spec holds a clip or a two-shot beat and --spend names no file");
    return;
  }
  const read = readSpend([...spend]);
  if ("unreadable" in read) throw new Refusal("spend-unreadable", read.unreadable);
  const lines: SpendLine[] = read.lines;
  // the clips of --clips by sha256, for the mirror check: the parent, and the clip of a record that is not the clip the beat plays
  const finder = clipFinder(clips);
  /**
   * The mirror check of a mirror record for clipOrigin, on the sha256 of the clip of the record
   * (`clip`) and of its one parent. The clip of the record is the file the beat plays (`file`)
   * when the record is the clip's own; a record deeper in the chain names an edited clip, which
   * is looked for by its sha256 among the *.mp4 files of --clips like the parent. A clip of the
   * record that is in no file of the folder refuses edit-mirror-clip-missing: the check is not
   * skipped, and it is made on the clip of the record, not on the clip the beat plays.
   */
  const mirror = (id: string, sha256: string, file: string, clip: string, parent: string): { code: string; detail: string } | null => {
    // the lines name the clip of the record by the id of the clip the beat plays when the record is the clip's own, and as a clip of its edit chain, by sha256, otherwise
    const what = clip === sha256 ? `clip ${id}` : `a clip of the edit chain of clip ${id}`;
    const clipFile = clip === sha256 ? file : finder.file(clip);
    if (clipFile === null) throw new Refusal("edit-mirror-clip-missing", `${what} sha256=${clip} is in no *.mp4 file of --clips`);
    const parentFile = finder.file(parent);
    if (parentFile === null) {
      const left = finder.unreadable();
      throw new Refusal("edit-mirror-parent-missing", `${what} sha256=${clip} parent sha256=${parent} is in no *.mp4 file of --clips${left > 0 ? ` (${left} *.mp4 entries of --clips are not regular files inside the folder or could not be read)` : ""}`);
    }
    checkMirror(systemFfmpeg("mirror"), { file: clipFile, sha256: clip }, { file: parentFile, sha256: parent }, what);
    return null;
  };
  /** The state of a sha256 among the spend lines. */
  const stateOf = (sha256: string): SpendState => {
    const ok = lines.filter((l) => l.file_sha256 === sha256 && l.kind === "outcome" && l.status === "ok");
    if (ok.length === 0) return "not-in-spend";
    return ok.some((l) => isVideoService(l.service)) ? "ok" : "spend-not-video";
  };
  for (const { p, id, sha256, bottom } of played) {
    const state = stateOf(sha256);
    if (state === "spend-not-video") throw new Refusal("spend-not-video", `clip ${id} sha256=${sha256} has no outcome line of status ok of a service of the AI video group in --spend`);
    let parents: string[] = [];
    if (state === "not-in-spend") {
      // a clip on no ok outcome line goes in by an edit record; a clip on one is held to the gate as it stands
      const origin = clipOrigin({
        id,
        sha256,
        edits,
        state: stateOf,
        look: (parent) => parentLookRefusal(parent, checkClipLook(lookDir, parent)),
        unpaid: (parent, st) => ({ code: "edit-parent", detail: `clip ${id} parent sha256=${parent} ${st}: ${st === "ok" ? "" : PARENT_SPEND_TEXT[st]}` }),
        mirror: (clip, parent) => mirror(id, sha256, (bottom ? p.files.clipBottom : p.files.clip) as string, clip, parent),
      });
      if (origin.state === "refused") throw new Refusal(origin.code, origin.detail);
      else parents = origin.parents;
    }
    const refusal = clipLookRefusal(id, sha256, checkClipLook(lookDir, sha256));
    if (refusal !== null) throw new Refusal(refusal.code, refusal.detail);
    if (parents.length > 0) {
      if (bottom) p.parentsBottom = parents;
      else p.parents = parents;
    }
  }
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
  if (!contactSheet.hasSystemFfmpeg()) throw new Refusal("ffmpeg-missing", `no system ffmpeg (film:cut ${what} needs its scale, crop, fps, overlay, trim, concat, setparams, hflip and psnr filters)`);
  try {
    return contactSheet.resolveSystemFfmpeg();
  } catch (e) {
    throw new Refusal("ffmpeg-missing", `no system ffmpeg (${e instanceof Error ? e.message : String(e)})`);
  }
}

/** The size, the frame rate, the frame count and the colour tags of an mp4. */
export interface Mp4Shape {
  width: number;
  height: number;
  /** The frame rate as a fraction, as ffprobe prints it. */
  rate: string;
  /** The mean frame rate as a fraction, as ffprobe prints it (0/0 when unknown). */
  avgRate: string;
  frames: number;
  /** The rotation of the display matrix in degrees, 0 when none. */
  rotation: number;
  tags: Tags;
}

/** The stream fields of a segment, and its frame count, for the seg-params check. */
export interface SegmentProbe {
  /** codec_name, profile, level, pix_fmt, width, height, r_frame_rate, has_b_frames, extradata_hash and the colour tags it prints. */
  fields: Record<string, string>;
  frames: number;
}

/** The degree of the display matrix side data as ffprobe prints it (0 when there is none). */
function rotationOf(stream: Json): number {
  let rotation = 0;
  for (const sd of asArr(stream.side_data_list)) {
    const r = Number(asObj(sd).rotation);
    if (Number.isFinite(r) && r !== 0) rotation = r;
  }
  const tag = Number(asObj(stream.tags).rotate);
  if (rotation === 0 && Number.isFinite(tag)) rotation = tag;
  return rotation;
}

let probeTool: ProbeTool | null = null;

/** The bundled ffprobe, found once per run (it is run once to prove it starts); a tool error when it cannot be. */
function bundledProbe(): ProbeTool {
  if (probeTool === null) {
    try {
      probeTool = resolveProbeTool();
    } catch (e) {
      throw new Error(`the bundled ffprobe cannot be run (${e instanceof Error ? e.message : String(e)})`);
    }
  }
  return probeTool;
}

/** The video stream of an mp4 by the bundled ffprobe, counting its frames; null when it cannot be read as video of whole frames. */
function probeFile(file: string): { shape: Mp4Shape; fields: Record<string, string> } | null {
  const tool = bundledProbe();
  const res = spawnSync(tool.bin, ["-v", "error", "-print_format", "json", "-show_streams", "-count_frames", "-show_data_hash", "sha256", file], {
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
  const fields: Record<string, string> = {};
  for (const k of [...REQUIRED_FIELDS, ...TAG_NAMES]) {
    if (stream[k] !== undefined && stream[k] !== null) fields[k] = String(stream[k]);
  }
  return {
    shape: {
      width: Number(stream.width),
      height: Number(stream.height),
      rate: String(stream.r_frame_rate ?? ""),
      avgRate: String(stream.avg_frame_rate ?? ""),
      frames,
      rotation: rotationOf(stream),
      tags: { color_range: fields.color_range, color_space: fields.color_space, color_transfer: fields.color_transfer, color_primaries: fields.color_primaries },
    },
    fields,
  };
}

/**
 * The bundled ffprobe, as an object so that a jest spy takes effect: build and recut read
 * inputs and segments through it.
 */
export const filmCutProbe = {
  /** The shape of an mp4; null when ffprobe cannot read it as video of whole frames. */
  shape(file: string): Mp4Shape | null {
    const r = probeFile(file);
    return r === null ? null : r.shape;
  },
  /** The stream fields and the frame count of a segment; null when ffprobe cannot read it. */
  segment(file: string): SegmentProbe | null {
    const r = probeFile(file);
    return r === null ? null : { fields: r.fields, frames: r.shape.frames };
  },
};

/** A frame rate as ffprobe prints it, as a fraction; null when it is not one above 0. */
function fraction(s: string): { n: number; d: number } | null {
  const m = s.match(/^(\d+)\/(\d+)$/);
  if (m === null || Number(m[1]) <= 0 || Number(m[2]) <= 0) return null;
  return { n: Number(m[1]), d: Number(m[2]) };
}

/**
 * The clips (check step 8): each clip of a clip beat and of a two-shot beat is read as video,
 * upright, and holds at least the frames of its beat once its frames run at the film fps. A
 * short clip is refused, not padded. Both clips of a two-shot beat are read: the stack would
 * pad a short bottom clip with its last frame and give no error.
 */
function probeClips(plans: readonly BeatPlan[], film: Film): void {
  for (const p of plans) {
    if (p.kind !== "clip" && p.kind !== "two-shot") continue;
    const files: [string, string][] = p.kind === "two-shot" ? [[p.source as string, p.files.clip as string], [p.source_bottom as string, p.files.clipBottom as string]] : [[p.source as string, p.files.clip as string]];
    for (const [id, file] of files) {
      const shape = filmCutProbe.shape(file);
      if (shape === null || !Number.isInteger(shape.width) || shape.width < 2 || shape.height < 2) throw new Refusal("clip-bad", `${id} (beat ${p.n}) cannot be read as video by ffprobe`);
      if (shape.rotation % 360 !== 0) throw new Refusal("clip-bad", `${id} (beat ${p.n}) is turned by ${shape.rotation} degrees; film:cut reads no display matrix`);
      const rate = fraction(shape.avgRate) ?? fraction(shape.rate);
      if (rate === null) throw new Refusal("clip-bad", `${id} (beat ${p.n}) has no frame rate above 0`);
      // the clip's frames times the film fps, divided by the clip's rate, against the frames of the beat
      if (shape.frames * film.fps * rate.d < p.frames * rate.n) {
        throw new Refusal("clip-short", `${id} (beat ${p.n}) holds ${shape.frames} frames at ${rate.n}/${rate.d}, under the ${p.frames} frames of the beat at ${film.fps} fps`);
      }
    }
  }
}

/**
 * The screens (check step 8): each mp4 has the film size and rate and exactly the frames of
 * its beat. Their colour tags are the tags of the film's encoded segments, so they agree.
 */
function probeScreens(plans: readonly BeatPlan[], film: Film): Tags | null {
  let tags: Tags | null = null;
  for (const p of plans) {
    if (p.kind !== "screen") continue;
    const shape = filmCutProbe.shape(p.files.screen as string);
    const bad = (why: string): Refusal => new Refusal("screen-shape", `screen ${p.source} of beat ${p.n} ${why}`);
    if (shape === null) throw bad("cannot be read as video by ffprobe");
    if (shape.width !== film.width || shape.height !== film.height) throw bad(`is ${shape.width}x${shape.height}, not the film size ${film.width}x${film.height}`);
    if (shape.rate !== `${film.fps}/1`) throw bad(`runs at ${shape.rate}, not ${film.fps}/1`);
    if (shape.frames > p.frames) throw new Refusal("screen-long", `${p.n}: screen ${p.source} holds ${shape.frames} frames, above the ${p.frames} of the beat; set the last step of the screen to fill the beat and build it again`);
    if (shape.frames < p.frames) throw new Refusal("screen-short", `${p.n}: screen ${p.source} holds ${shape.frames} frames, under the ${p.frames} of the beat`);
    const seen = tags;
    if (seen !== null && TAG_NAMES.some((t) => seen[t] !== shape.tags[t])) throw bad("holds other colour tags than the screen mp4 before it");
    tags = { ...shape.tags };
  }
  return tags;
}

// ── the mirror check ───────────────────────────────────────────────────────────────────

/** The floor of the mirror check, in dB: the lowest per-frame PSNR of the clip of the record against the hflip of its parent has to be at least this. */
export const MIRROR_PSNR_FLOOR_DB = 35;

/** The clips of a folder by sha256, for the mirror check: the parent of a mirror record, and the clip of a record that is not the clip a beat plays. */
export interface ClipFinder {
  /** The real path of a `*.mp4` file at the top of the folder whose sha256 it is; null when the folder holds none. */
  file(sha256: string): string | null;
  /** How many `*.mp4` entries met so far were not hashed: not a regular file inside the folder (a symlink pointing out of it, a folder), or a file that could not be read. */
  unreadable(): number;
}

/**
 * The clip of a folder by sha256: each `*.mp4` file at the top of the folder, in name order, is
 * hashed until one is found; those hashed are kept, so a second ask reads no file again. An
 * entry that is not a regular file inside the folder, or that cannot be read, is left out and
 * counted, as a clip a beat plays refuses `clip-path` or `clip-missing` for the same fault.
 */
export function clipFinder(dir: string): ClipFinder {
  const real = realDir(dir);
  const found = new Map<string, string>();
  let names: string[] | null = null;
  let left = 0;
  return {
    file(sha256: string): string | null {
      if (found.has(sha256)) return found.get(sha256) as string;
      if (names === null) {
        try {
          names = fs.readdirSync(dir).filter((n) => n.endsWith(".mp4")).sort();
        } catch {
          names = [];
        }
      }
      const rest = names as string[];
      while (rest.length > 0) {
        const name = rest.shift() as string;
        let hashed: string | null = null;
        try {
          const r = fs.realpathSync(path.join(dir, name));
          if (fs.statSync(r).isFile() && inside(real, r)) hashed = contactSheet.sha256File(r);
        } catch {
          hashed = null;
        }
        if (hashed === null) left++;
        else found.set(hashed, path.join(dir, name));
        if (found.has(sha256)) return found.get(sha256) as string;
      }
      return null;
    },
    unreadable: () => left,
  };
}

/** A PSNR as the psnr filter prints it: inf, or a number; NaN where the text is neither. */
const psnrValue = (text: string | undefined): number => (text === "inf" ? Infinity : text !== undefined && /^[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?$/.test(text) ? Number(text) : NaN);

/**
 * The summary of the psnr filter, the line it prints once its frames are through: the lowest
 * (min) of the psnr_avg of its frames, as a number and as printed. Null where the log holds no
 * such line, holds more than one, or holds a min that is neither a number nor inf.
 */
function psnrSummary(stderr: string): { lowest: number; text: string } | null {
  const lines = stderr.split("\n").filter((l) => l.includes("PSNR y:"));
  if (lines.length !== 1) return null;
  const m = lines[0].match(/PSNR y:(\S+) u:(\S+) v:(\S+) average:(\S+) min:(\S+) max:(\S+)/);
  if (m === null) return null;
  const lowest = psnrValue(m[5]);
  return Number.isNaN(lowest) ? null : { lowest, text: m[5] };
}

/**
 * The per-frame lines of the psnr filter, a psnr_avg a line, where the ffmpeg run prints them
 * on its log (ffmpeg 8.1 prints the summary alone; a run that prints these lines is held to
 * them too). Null where the log holds none; else one PSNR a line, NaN where a line holds no
 * value.
 */
function psnrPerFrame(stderr: string): number[] | null {
  const values = stderr
    .split("\n")
    .filter((l) => l.includes(" psnr_avg:"))
    .map((l) => psnrValue((l.match(/ psnr_avg:(\S+)/) ?? [])[1]));
  return values.length === 0 ? null : values;
}

/** A clip of the mirror check: its real path and its sha256. */
export interface MirrorClip {
  file: string;
  sha256: string;
}

/**
 * The mirror check of the clip of a mirror record (`clip`) against its one parent (check step
 * 7, for each mirror record of the way, the clip a beat plays or an edited clip of its chain;
 * the film check runs it too). Both are read by the bundled ffprobe: they have to be video of
 * the same size and the same frame count. Then ffmpeg decodes both and compares the clip with
 * the hflip of the parent, frame by frame, by its psnr filter, run with no output file
 * (`-f null`). The summary of the filter gives the lowest psnr_avg over the frames. Returns that
 * lowest PSNR in dB (Infinity where the lowest is inf: no difference on any frame). Refuses
 * (edit-mirror-mismatch) another size, another frame count, or a lowest PSNR under
 * MIRROR_PSNR_FLOOR_DB, and (mp4-bad) a file that cannot be read as video, a run that fails,
 * that prints no summary, or whose per-frame lines (where the run prints them) are fewer than
 * the frames of the clip or hold no value. `about` names the two clips on a refusal, after the
 * code word; the two sha256 follow.
 */
export function checkMirror(ffmpeg: string, clip: MirrorClip, parent: MirrorClip, about: string): number {
  // each line names the clip and the parent by their sha256, whatever the fault
  const named = `${about} sha256=${clip.sha256} parent sha256=${parent.sha256}`;
  const bad = (detail: string): Refusal => new Refusal("edit-mirror-mismatch", `${named} ${detail}`);
  const shape = filmCutProbe.shape(clip.file);
  const parentShape = filmCutProbe.shape(parent.file);
  const unreadable = (what: "the clip" | "the parent"): Refusal => new Refusal("mp4-bad", `${named}: ${what} cannot be read as video by ffprobe`);
  if (shape === null) throw unreadable("the clip");
  if (parentShape === null) throw unreadable("the parent");
  if (shape.width !== parentShape.width || shape.height !== parentShape.height) throw bad(`size=${shape.width}x${shape.height} parent_size=${parentShape.width}x${parentShape.height}`);
  if (shape.frames !== parentShape.frames) throw bad(`frames=${shape.frames} parent_frames=${parentShape.frames}`);
  // the summary of psnr goes to the log at the level info, so the level is not error here
  const r = run(ffmpeg, ["-hide_banner", "-nostats", "-nostdin", "-i", clip.file, "-i", parent.file, "-filter_complex", "[1:v]hflip[flip];[0:v][flip]psnr", "-an", "-f", "null", "-"]);
  const summary = psnrSummary(r.stderr);
  const perFrame = psnrPerFrame(r.stderr);
  // a frame with no difference gives inf, the best value there is: it is read, not refused
  if (r.status !== 0 || summary === null || (perFrame !== null && (perFrame.length !== shape.frames || perFrame.some((v) => Number.isNaN(v))))) {
    // the log of ffmpeg holds paths, so the line gives the exit code alone
    const frameFault = perFrame === null ? "" : `; it prints the PSNR of ${perFrame.length} lines of psnr_avg against ${shape.frames} frames`;
    throw new Refusal("mp4-bad", `${named}: the psnr filter of ffmpeg prints no one summary line with a lowest PSNR for the clip against the hflip of the parent (exit ${r.status}${frameFault})`);
  }
  if (summary.lowest < MIRROR_PSNR_FLOOR_DB) throw bad(`psnr=${summary.text} is under the floor ${MIRROR_PSNR_FLOOR_DB}`);
  return summary.lowest;
}

// ── the segments (check step 9) ────────────────────────────────────────────────────────

/** The setparams filter that gives the frames the colour tags of the film (an absent tag is written as unknown so a tagged clip cannot keep its own tags). */
function setparamsOf(tags: Tags): string {
  const pairs = TAG_NAMES.map((t) => `${TAG_OPTION[t]}=${tags[t] ?? "unknown"}`);
  return `,setparams=${pairs.join(":")}`;
}

/**
 * Encode the segment of a card, a clip or a two-shot beat into the staging folder. A card is a
 * white frame with the logo in the centre. A clip runs at the film fps, is scaled to cover the
 * film size and centre-cropped, and its first frames are used. A two-shot beat does the same to
 * each of its two clips into a window of the film width and half the film height, and stacks
 * the top window over the bottom one (`vstack`); frame k of the beat shows frame k of each
 * clip. The tail of the graphs, in this order: the caption overlay, the pill overlay, yuv420p,
 * the colour tags.
 */
function encodeSegment(ffmpeg: string, film: Film, p: BeatPlan, tags: Tags, file: string): void {
  const inputs: string[] = [];
  const graph: string[] = [];
  const f = p.frames;
  const fps = film.fps;
  let cur = "base";
  let next = 1;
  /** A clip into a window of w x h: the film fps, cover, centre crop, the first frames of the beat. */
  const window = (k: number, w: number, h: number, out: string): string => `[${k}:v]fps=${fps},scale=${w}:${h}:force_original_aspect_ratio=increase:flags=lanczos,crop=${w}:${h},trim=end_frame=${f},setpts=N/${fps}/TB,format=yuv420p,setsar=1[${out}]`;
  if (p.kind === "card") {
    inputs.push("-f", "lavfi", "-i", `color=c=white:s=${film.width}x${film.height}:r=${fps}`, "-i", p.files.logo as string);
    graph.push("[0:v]format=yuv420p[bg]", "[1:v]format=yuva420p[logo]", `[bg][logo]overlay=(W-w)/2:(H-h)/2:format=yuv420,trim=end_frame=${f},setpts=N/${fps}/TB[base]`);
    next = 2;
  } else if (p.kind === "two-shot") {
    // two windows of the film width and half the film height: the top shot over the bottom one
    const half = film.height / 2;
    inputs.push("-i", p.files.clip as string, "-i", p.files.clipBottom as string);
    graph.push(window(0, film.width, half, "top"), window(1, film.width, half, "bottom"), "[top][bottom]vstack=inputs=2[base]");
    next = 2;
  } else {
    inputs.push("-i", p.files.clip as string);
    graph.push(window(0, film.width, film.height, "base"));
  }
  const layer = (place: string, png: string | undefined): void => {
    if (png === undefined) return;
    const k = next++;
    inputs.push("-i", png);
    graph.push(`[${k}:v]format=yuva420p[in${k}]`, `[${cur}][in${k}]overlay=${place}:format=yuv420[o${k}]`);
    cur = `o${k}`;
  };
  if (p.caption !== null) layer("0:0", p.files.caption);
  if (p.watermark) layer(`W-w-${WATERMARK_MARGIN_X}:${WATERMARK_Y}`, p.files.pill);
  graph.push(`[${cur}]format=yuv420p${setparamsOf(tags)}[out]`);
  const r = run(ffmpeg, [
    "-y", "-hide_banner", "-loglevel", "error", "-nostdin",
    ...inputs,
    "-filter_complex", graph.join(";"),
    "-map", "[out]", "-an", "-frames:v", String(f),
    "-c:v", CUT_ENCODE.codec, ...CUT_ENCODE.args,
    "-pix_fmt", CUT_ENCODE.pixelFormat,
    file,
  ]);
  if (r.status !== 0 || !fs.existsSync(file) || fs.statSync(file).size === 0) {
    throw new Refusal("encode-failed", `${p.segment} was not written by ffmpeg (${tail(r.stderr) || `exit ${r.status}`})`);
  }
}

/** The stream header of a segment, as the record holds it. */
export interface CutStream {
  profile: string;
  level: string;
  pix_fmt: string;
  color_range: string | null;
  color_space: string | null;
  color_transfer: string | null;
  color_primaries: string | null;
  extradata_sha256: string;
}

const EXTRADATA_PREFIX = "SHA256:";

function readStream(f: Record<string, string>): CutStream {
  const tag = (t: TagName): string | null => f[t] ?? null;
  return {
    profile: f.profile,
    level: f.level,
    pix_fmt: f.pix_fmt,
    color_range: tag("color_range"),
    color_space: tag("color_space"),
    color_transfer: tag("color_transfer"),
    color_primaries: tag("color_primaries"),
    extradata_sha256: f.extradata_hash.startsWith(EXTRADATA_PREFIX) ? f.extradata_hash.slice(EXTRADATA_PREFIX.length) : f.extradata_hash,
  };
}

/**
 * The fail-closed read of the segments after they exist (the seg-params check). The bundled
 * ffprobe reads each; the nine stream fields must be printed for each segment, also when no
 * segment prints one of them. The size, the rate, the codec and the frame order are the
 * film's. Then each field is compared with the first segment's; a colour tag absent on one
 * segment and present on another differs.
 */
function checkSegments(segDir: string, plans: readonly BeatPlan[], film: Film): CutStream {
  let first: Record<string, string> | null = null;
  const firstN = plans[0].n;
  const filmFields: Record<string, string> = { codec_name: "h264", pix_fmt: CUT_ENCODE.pixelFormat, width: String(film.width), height: String(film.height), r_frame_rate: `${film.fps}/1`, has_b_frames: "0" };
  for (const p of plans) {
    const fault = (field: string, detail: string): Refusal => new Refusal("seg-params", `${p.n} ${field} ${detail}`);
    const r = filmCutProbe.segment(path.join(segDir, p.segment));
    if (r === null) throw new Refusal("encode-failed", `${p.segment} cannot be read by ffprobe after it was made`);
    const f = r.fields;
    if (r.frames !== p.frames) throw new Refusal("encode-failed", `${p.segment} holds ${r.frames} frames, ${p.frames} wanted`);
    for (const field of REQUIRED_FIELDS) {
      if (f[field] === undefined) throw fault(field, "is not printed by ffprobe");
    }
    for (const [field, want] of Object.entries(filmFields)) {
      if (f[field] !== want) throw fault(field, `is ${f[field]}, and the film's encode gives ${want}`);
    }
    if (first === null) {
      first = f;
      continue;
    }
    for (const field of REQUIRED_FIELDS) {
      const a = first[field];
      const b = f[field];
      if (a === undefined || b === undefined) throw fault(field, "is not printed by ffprobe");
      if (a !== b) throw fault(field, `${b} differs from the first segment (beat ${firstN}: ${a})`);
    }
    for (const field of TAG_NAMES) {
      // a colour tag the segment does not carry reads as null, also on the first segment
      if ((first[field] ?? null) !== (f[field] ?? null)) throw fault(field, `${f[field] ?? "no tag"} differs from the first segment (beat ${firstN}: ${first[field] ?? "no tag"})`);
    }
  }
  return readStream(first as Record<string, string>);
}

// ── the frame compare (step 2 of verify) ────────────────────────────────────────────────

/** The md5 of each frame of an mp4, by ffmpeg framemd5; the comment lines are dropped. */
function frameMd5s(ffmpeg: string, file: string, name: string): string[] {
  const r = run(ffmpeg, ["-hide_banner", "-loglevel", "error", "-nostdin", "-i", file, "-map", "0:v:0", "-an", "-f", "framemd5", "-"]);
  const md5s = r.stdout
    .toString("utf8")
    .split("\n")
    .filter((l) => l.trim() !== "" && !l.startsWith("#"))
    .map((l) => l.split(",").map((s) => s.trim()).reverse().find((s) => MD5_RE.test(s)));
  if (r.status !== 0 || md5s.length === 0 || md5s.some((m) => m === undefined)) {
    // the pointers ffmpeg prints in its bracket tags say nothing to a reader
    throw new Refusal("mp4-bad", `${name} cannot be decoded by ffmpeg (${tail(`${r.stderr}`.replace(/\[\S+ @ 0x[0-9a-f]+\] ?/g, "")) || "no frame"})`);
  }
  return md5s as string[];
}

interface FrameBeat {
  n: number;
  frames: number;
  start_frame: number;
  segment: string;
}

type FrameCompare = { ok: true; frames: number } | { ok: false; line: string };

/**
 * The picture and the segments are decoded (step 2 of verify), and compared frame by frame
 * after their counts: the first fault found gives the line.
 */
function compareFrames(ffmpeg: string, segDir: string, picture: string, beats: readonly FrameBeat[], recordFrames: number): FrameCompare {
  const segments = beats.flatMap((b) => frameMd5s(ffmpeg, path.join(segDir, b.segment), b.segment));
  const pic = frameMd5s(ffmpeg, picture, path.basename(picture));
  if (pic.length !== segments.length || pic.length !== recordFrames) {
    return { ok: false, line: `FRAMES-DIFFER frames picture=${pic.length} segments=${segments.length} record=${recordFrames}` };
  }
  for (let k = 0; k < pic.length; k++) {
    if (pic[k] === segments[k]) continue;
    const beat = beats.find((b) => k >= b.start_frame && k < b.start_frame + b.frames);
    return { ok: false, line: `FRAMES-DIFFER frame=${k} beat=${beat === undefined ? "-" : beat.n} picture=${pic[k]} segment=${segments[k]}` };
  }
  return { ok: true, frames: pic.length };
}

/** The sha256 of a plain file; a symlink, a folder or a missing file gives null. */
function plainSha(file: string): string | null {
  try {
    if (!fs.lstatSync(file).isFile()) return null;
  } catch {
    return null;
  }
  return contactSheet.sha256File(file);
}

export type VerifyResult = { code: 0; frames: number } | { code: 1; line: string };

/**
 * film:cut verify: the record is read (a bad record refuses), the sha256 of each segment and
 * of the picture is compared with the record, and the frames are compared whether or not the
 * hashes agree. A file that is a symlink or not a plain file reads as missing.
 */
export function verifyCut(dir: string): VerifyResult {
  const rec = readCutRecord(dir);
  const ffmpeg = systemFfmpeg("verify");
  const segDir = path.join(dir, "seg");
  let segOk = false;
  try {
    segOk = fs.lstatSync(segDir).isDirectory();
  } catch {
    segOk = false;
  }
  const files: [string, string, string][] = rec.beats.map((b) => [b.segment, path.join(segDir, b.segment), b.segment_sha256]);
  files.push([rec.picture.file, path.join(dir, rec.picture.file), rec.picture.sha256]);
  for (const [name, file, want] of files) {
    const sha = name !== rec.picture.file && !segOk ? null : plainSha(file);
    if (sha === null) return { code: 1, line: `FRAMES-DIFFER file=${name} why=missing` };
    if (sha !== want) return { code: 1, line: `FRAMES-DIFFER file=${name} why=sha256` };
  }
  const c = compareFrames(ffmpeg, segDir, path.join(dir, rec.picture.file), rec.beats, rec.picture.frames);
  return c.ok ? { code: 0, frames: c.frames } : { code: 1, line: c.line };
}

// ── the record (film-cut/1) ────────────────────────────────────────────────────────────

/** A beat of the record: the beat, where it starts in the picture, its inputs and its segment. */
export interface CutBeat extends BeatShape {
  start_frame: number;
  inputs: Record<string, string>;
  /** The sha256 of each paid clip the top clip is a free edit of, ascending, each once; a beat whose clip is an edited clip holds it and no other beat does. */
  clip_parents?: string[];
  /** The sha256 of each paid clip the bottom clip is a free edit of; a two-shot beat whose bottom clip is an edited clip holds it. */
  clip_bottom_parents?: string[];
  segment: string;
  segment_sha256: string;
}

export interface CutRecord {
  /** The path of the record file. */
  file: string;
  schema: typeof CUT_SCHEMA;
  film: string;
  spec_sha256: string;
  width: number;
  height: number;
  fps: number;
  stream: CutStream;
  /** In cut order. */
  beats: CutBeat[];
  picture: { file: string; sha256: string; frames: number };
  /** A recut only: the sha256 of the record file of the cut it was cut from. */
  recut_of?: string;
  /** A recut only: the beats that were built again. */
  recut_beats?: number[];
}

const isSha = (v: unknown): v is string => typeof v === "string" && SHA_RE.test(v);

/** The input keys a beat of this kind, caption and watermark names, in the order of the record. */
function inputKeysOf(kind: BeatKind, caption: string | null, watermark: boolean): string[] {
  const keys: string[] = [];
  if (kind === "two-shot") keys.push("clip_sha256", "clip_bottom_sha256");
  if (kind === "clip") keys.push("clip_sha256");
  if (kind === "screen") keys.push("screen_sha256");
  if (kind === "card") keys.push("card_logo_sha256");
  if (caption !== null) keys.push("caption_sha256");
  if (watermark) keys.push("watermark_sha256");
  return keys;
}

/**
 * The reader of a cut folder, for verify, for recut and for film:check. It refuses (record-bad)
 * a folder that does not hold exactly one `*.cut.json` file, a file that is not JSON of the
 * schema film-cut/1, a name that would leave the folder (`segment` is `beat-<n>.mp4` with n a
 * whole number from 1 to BEAT_N_MAX; `picture.file` is `<slug>.picture.mp4` of the record's
 * film), a sha256 that is not 64 hex, a beat of 0 frames, and a beat n used twice. A two-shot
 * beat has to name its `source_bottom` id and its `clip_bottom_sha256`; a beat of another kind
 * holds neither. `clip_parents` lies on a clip or a two-shot beat alone and
 * `clip_bottom_parents` on a two-shot beat alone; each is a list of at least one sha256.
 */
export function readCutRecord(dir: string): CutRecord {
  const bad = (detail: string): Refusal => new Refusal("record-bad", `${dir}: ${detail}`);
  let names: string[];
  try {
    names = fs.readdirSync(dir).filter((n) => n.endsWith(".cut.json")).sort();
  } catch {
    names = [];
  }
  if (names.length === 0) throw bad("the folder holds no *.cut.json file");
  if (names.length > 1) throw bad(`the folder holds ${names.length} record files (${names.join(", ")})`);
  const file = path.join(dir, names[0]);
  let raw: unknown;
  try {
    if (!fs.lstatSync(file).isFile()) throw new Error("not a file");
    raw = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    throw bad(`${names[0]} is not a readable JSON file`);
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw bad(`${names[0]} is not a JSON object`);
  const o = raw as Json;
  if (o.schema !== CUT_SCHEMA) throw bad(`schema ${show(o.schema)} is not ${CUT_SCHEMA}`);
  const film = o.film;
  if (!isId(film)) throw bad(`film ${show(film)} is not lower-case letters, digits and dash`);
  const specSha = o.spec_sha256;
  if (!isSha(specSha)) throw bad(`spec_sha256 ${show(specSha)} is not 64 hex`);
  const width = o.width;
  const height = o.height;
  if (!isWhole(width) || width < 2 || width % 2 !== 0) throw bad(`width ${show(width)} is not an even whole number`);
  if (!isWhole(height) || height < 2 || height % 2 !== 0) throw bad(`height ${show(height)} is not an even whole number`);
  const fps = o.fps;
  if (!isWhole(fps) || fps < 1 || fps > FPS_MAX) throw bad(`fps ${show(fps)} is not a whole number from 1 to ${FPS_MAX}`);
  const st = asObj(o.stream);
  const stream: CutStream = {
    profile: String(st.profile),
    level: String(st.level),
    pix_fmt: String(st.pix_fmt),
    color_range: null,
    color_space: null,
    color_transfer: null,
    color_primaries: null,
    extradata_sha256: String(st.extradata_sha256),
  };
  for (const k of ["profile", "level", "pix_fmt", "extradata_sha256"]) {
    if (typeof st[k] !== "string" || st[k] === "") throw bad(`stream.${k} ${show(st[k])} is not a string`);
  }
  if (!isSha(st.extradata_sha256)) throw bad(`stream.extradata_sha256 ${show(st.extradata_sha256)} is not 64 hex`);
  for (const t of TAG_NAMES) {
    const v = st[t];
    if (v !== null && v !== undefined && typeof v !== "string") throw bad(`stream.${t} ${show(v)} is neither a tag nor null`);
    stream[t] = typeof v === "string" ? v : null;
  }
  if (!Array.isArray(o.beats) || o.beats.length === 0) throw bad("beats is not a list with at least one beat");
  const seenN = new Set<number>();
  let start = 0;
  const beats: CutBeat[] = o.beats.map((item, i) => {
    const b = asObj(item);
    const at = `beats[${i}]`;
    if (!isWhole(b.n) || b.n < 1 || b.n > BEAT_N_MAX) throw bad(`${at} n ${show(b.n)} is not a whole number from 1 to ${BEAT_N_MAX}`);
    if (seenN.has(b.n)) throw bad(`beat ${b.n} is used twice`);
    seenN.add(b.n);
    if (b.kind !== "card" && b.kind !== "clip" && b.kind !== "screen" && b.kind !== "two-shot") throw bad(`beat ${b.n} kind ${show(b.kind)} is not card, clip, screen or two-shot`);
    const kind = b.kind;
    if (typeof b.seconds !== "number" || !(b.seconds > 0)) throw bad(`beat ${b.n} seconds ${show(b.seconds)} is not a number above 0`);
    if (!isWhole(b.frames) || b.frames < 1) throw bad(`beat ${b.n} frames ${show(b.frames)} is not a whole number above 0`);
    if (b.start_frame !== start) throw bad(`beat ${b.n} start_frame ${show(b.start_frame)} is not ${start}`);
    for (const k of ["source", "caption"]) {
      if (b[k] !== null && !isId(b[k])) throw bad(`beat ${b.n} ${k} ${show(b[k])} is neither an id nor null`);
    }
    const source = b.source as string | null;
    // the bottom shot of a two-shot beat: an id on that kind alone
    const bottom = b.source_bottom;
    if (kind === "two-shot" ? !isId(bottom) : bottom !== undefined) {
      throw bad(`beat ${b.n} ${kind === "two-shot" ? (bottom === undefined ? "source_bottom is missing" : `source_bottom ${show(bottom)} is not an id`) : `of the kind ${kind} holds a source_bottom`}`);
    }
    const caption = b.caption as string | null;
    if ((kind === "card") !== (source === null)) throw bad(`beat ${b.n} of the kind ${kind} ${source === null ? "names no source" : "names a source"}`);
    if (kind === "screen" && caption !== null) throw bad(`beat ${b.n} is a screen beat with a caption`);
    if (typeof b.watermark !== "boolean") throw bad(`beat ${b.n} watermark ${show(b.watermark)} is not a boolean`);
    const watermark = b.watermark;
    if (kind === "screen" && watermark) throw bad(`beat ${b.n} is a screen beat with the watermark true`);
    const inputs = asObj(b.inputs);
    const want = inputKeysOf(kind, caption, watermark);
    if (Object.keys(inputs).length !== want.length || !want.every((k) => isSha(inputs[k]))) throw bad(`beat ${b.n} inputs ${show(JSON.stringify(b.inputs))} are not the sha256 of ${want.join(", ")}`);
    /** The list of paid parents under `key`, when the beat holds it; the beat has to be of a kind that may hold the key. */
    const parentsUnder = (key: "clip_parents" | "clip_bottom_parents", mayHold: boolean): string[] | undefined => {
      const v = b[key];
      if (v === undefined) return undefined;
      if (!mayHold) throw bad(`beat ${b.n} of the kind ${kind} holds a ${key}`);
      if (!Array.isArray(v) || v.length === 0) throw bad(`beat ${b.n} ${key} is not a list with at least one sha256`);
      if (v.some((s) => !isSha(s))) throw bad(`beat ${b.n} ${key} holds an entry that is not 64 hex`);
      return v as string[];
    };
    const parents = parentsUnder("clip_parents", kind === "clip" || kind === "two-shot");
    const parentsBottom = parentsUnder("clip_bottom_parents", kind === "two-shot");
    if (b.segment !== segmentName(b.n)) throw bad(`beat ${b.n} segment ${show(b.segment)} is not ${segmentName(b.n)}`);
    const segmentSha = b.segment_sha256;
    if (!isSha(segmentSha)) throw bad(`beat ${b.n} segment_sha256 ${show(segmentSha)} is not 64 hex`);
    const beat: CutBeat = { n: b.n, kind, seconds: b.seconds, frames: b.frames, start_frame: start, source, caption, watermark, inputs: {}, segment: segmentName(b.n), segment_sha256: segmentSha };
    for (const k of want) beat.inputs[k] = inputs[k] as string;
    if (kind === "two-shot") beat.source_bottom = bottom as string;
    // the lists of paid parents sit on the beat, not in inputs: a beat that holds none keeps the bytes of its record
    if (parents !== undefined) beat.clip_parents = parents;
    if (parentsBottom !== undefined) beat.clip_bottom_parents = parentsBottom;
    start += b.frames;
    return beat;
  });
  const pic = asObj(o.picture);
  const picFile = pic.file;
  const picSha = pic.sha256;
  const picFrames = pic.frames;
  if (picFile !== `${film}.picture.mp4`) throw bad(`picture.file ${show(picFile)} is not ${JSON.stringify(`${film}.picture.mp4`)}`);
  if (!isSha(picSha)) throw bad(`picture.sha256 ${show(picSha)} is not 64 hex`);
  if (!isWhole(picFrames) || picFrames < 1) throw bad(`picture.frames ${show(picFrames)} is not a whole number above 0`);
  const record: CutRecord = {
    file,
    schema: CUT_SCHEMA,
    film,
    spec_sha256: specSha,
    width,
    height,
    fps,
    stream,
    beats,
    picture: { file: picFile, sha256: picSha, frames: picFrames },
  };
  if (o.recut_of !== undefined || o.recut_beats !== undefined) {
    if (!isSha(o.recut_of)) throw bad(`recut_of ${show(o.recut_of)} is not 64 hex`);
    if (!Array.isArray(o.recut_beats) || o.recut_beats.length === 0 || !o.recut_beats.every((n) => isWhole(n) && n >= 1 && n <= BEAT_N_MAX)) {
      throw bad(`recut_beats ${show(JSON.stringify(o.recut_beats))} is not a list of beat numbers`);
    }
    record.recut_of = o.recut_of;
    record.recut_beats = o.recut_beats as number[];
  }
  return record;
}

// ── the out folder ─────────────────────────────────────────────────────────────────────

/**
 * The out folder of a build or a recut: a real folder outside any repo that holds no cut
 * yet (no record, no picture, no seg/ and no staging folder).
 */
function checkOutFolder(p: string): string {
  const insideRepo = (): void => {
    throw new Refusal("out-inside-repo", `out folder ${p} is inside a repo; keep the mp4s outside it`);
  };
  if (pathInsideRepo(path.resolve(p))) insideRepo();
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
  if (pathInsideRepo(real)) insideRepo();
  const held = fs.readdirSync(real).filter((name) => name.endsWith(".cut.json") || name.endsWith(".picture.mp4") || name === "seg" || name === STAGING);
  if (held.length > 0) throw new Refusal("out-exists", `${held[0]} is already in the out folder ${p}; build into a new folder`);
  return real;
}

// ── the command line ───────────────────────────────────────────────────────────────────

export interface CliResult {
  code: number;
  out: string;
  err: string;
}

/** The flags of the inputs, shared by build and recut. */
export interface InputFlags {
  clips: string;
  screens: string;
  /** The JSON-lines files of the spend record; a clip or a two-shot beat needs them. */
  spend?: string[];
  /** The look folder of the clip look records; a clip or a two-shot beat needs a passing one. */
  clipLook?: string;
  /** The folder of the edit records (clip-free-edit/1) of the clips that are free edits of paid clips. */
  clipEdits?: string;
  /** The folder of the caption PNGs. */
  captions?: string;
  /** The logo of each card beat. */
  cardLogo?: string;
  /** The pill of each clip or card beat with watermark true. */
  watermark?: string;
}

export interface BuildArgs extends InputFlags {
  verb: "build";
  spec: string;
  out: string;
}

export interface VerifyArgs {
  verb: "verify";
  cut: string;
}

export interface RecutArgs extends InputFlags {
  verb: "recut";
  spec: string;
  from: string;
  beats: number[];
  out: string;
}

export type FilmCutArgs = BuildArgs | VerifyArgs | RecutArgs;

const INPUT_FLAGS = ["--clips", "--screens", "--spend", "--clip-look", "--captions", "--card-logo", "--watermark", "--clip-edits"] as const;
const BUILD_LINE = "film:cut build --spec <file> --clips <dir> --screens <dir> --out <dir> [--spend <file>]... [--clip-look <dir>] [--captions <dir>] [--card-logo <png>] [--watermark <png>] [--clip-edits <dir>]";

const USAGE =
  `usage ${BUILD_LINE} | ` +
  "film:cut verify --cut <dir> | " +
  "film:cut recut --spec <file> --from <cut dir> --beats <n,n,..> --out <new dir> with the --clips, --screens, --spend, --clip-look, --captions, --card-logo, --watermark and --clip-edits of build";

const FLAGS: Readonly<Record<string, readonly string[]>> = {
  build: ["--spec", "--out", ...INPUT_FLAGS],
  verify: ["--cut"],
  recut: ["--spec", "--from", "--beats", "--out", ...INPUT_FLAGS],
};
const REQUIRED: Readonly<Record<string, readonly string[]>> = {
  build: ["--spec", "--clips", "--screens", "--out"],
  verify: ["--cut"],
  recut: ["--spec", "--from", "--beats", "--out", "--clips", "--screens"],
};

/** The arguments of the three verbs; a fault of the command line refuses with usage. */
export function parseFilmCutArgs(argv: string[]): FilmCutArgs {
  const verb = argv[0];
  if (verb !== "build" && verb !== "verify" && verb !== "recut") {
    throw new Refusal("usage", `unknown verb ${verb === undefined ? "(none)" : JSON.stringify(verb)}: ${USAGE}`);
  }
  const vals: Record<string, string> = {};
  const spend: string[] = [];
  for (let i = 1; i < argv.length; i++) {
    const k = argv[i];
    if (!FLAGS[verb].includes(k) || i + 1 >= argv.length) throw new Refusal("usage", `bad or incomplete argument ${k}: ${USAGE}`);
    if (k === "--spend") {
      spend.push(argv[++i]);
      continue;
    }
    if (k in vals) throw new Refusal("usage", `${k} is given twice: ${USAGE}`);
    vals[k] = argv[++i];
  }
  for (const r of REQUIRED[verb]) {
    if (!vals[r]) throw new Refusal("usage", `missing required argument ${r}: ${USAGE}`);
  }
  const input = (): InputFlags => {
    const f: InputFlags = { clips: vals["--clips"], screens: vals["--screens"] };
    if (spend.length > 0) f.spend = [...spend];
    if (vals["--clip-look"] !== undefined) f.clipLook = vals["--clip-look"];
    if (vals["--captions"] !== undefined) f.captions = vals["--captions"];
    if (vals["--card-logo"] !== undefined) f.cardLogo = vals["--card-logo"];
    if (vals["--watermark"] !== undefined) f.watermark = vals["--watermark"];
    if (vals["--clip-edits"] !== undefined) f.clipEdits = vals["--clip-edits"];
    return f;
  };
  if (verb === "verify") return { verb, cut: vals["--cut"] };
  if (verb === "build") return { verb, ...input(), spec: vals["--spec"], out: vals["--out"] };
  const beats: number[] = [];
  for (const token of (vals["--beats"] as string).split(",")) {
    const n = Number(token);
    if (!/^\d+$/.test(token) || !isWhole(n) || n < 1 || n > BEAT_N_MAX || beats.includes(n)) {
      throw new Refusal("usage", `--beats holds ${JSON.stringify(token)}, not a beat number from 1 to ${BEAT_N_MAX} used once: ${USAGE}`);
    }
    beats.push(n);
  }
  return { verb, ...input(), spec: vals["--spec"], from: vals["--from"], beats, out: vals["--out"] };
}

// ── the spec ───────────────────────────────────────────────────────────────────────────

interface Loaded {
  raw: Json;
  film: Film;
  specSha: string;
}

/** The spec of a build or a recut: one film:spec check passes, with an even size and a whole fps. */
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
  if (!isId(film.slug)) throw new Refusal("spec-invalid", `film.slug ${show(film.slug)} is not lower-case letters, digits and dash`);
  return { raw: root, film, specSha: contactSheet.sha256File(specFile) };
}

// ── build and recut ────────────────────────────────────────────────────────────────────

interface Copy {
  /** The segment of the old cut. */
  file: string;
  sha: string;
}

interface Assemble {
  ffmpeg: string;
  out: string;
  film: Film;
  specSha: string;
  plans: readonly BeatPlan[];
  /** The beats a recut does not name: their old segment, copied byte for byte. */
  copies: ReadonlyMap<number, Copy>;
  tags: Tags;
  recut?: { of: string; beats: readonly number[] };
}

/**
 * The steps after the checks: each segment is made under <out>/.film-cut.part/seg (an encode,
 * or a byte copy), the segments are read back, joined by stream copy, and the picture is
 * compared frame by frame with the segments. Then seg/, the picture and last the record are
 * renamed into the out folder. A fault after the staging folder exists leaves nothing there.
 */
function assemble(o: Assemble): { lines: string[]; record: CutRecord } {
  const { out, film, plans } = o;
  const staging = path.join(out, STAGING);
  const segDir = path.join(staging, "seg");
  const picName = `${film.slug}.picture.mp4`;
  const recName = `${film.slug}.cut.json`;
  fs.mkdirSync(segDir, { recursive: true });
  const lines: string[] = [];
  let segMoved = false;
  let picMoved = false;
  let record: CutRecord;
  try {
    let start = 0;
    const beats: CutBeat[] = [];
    for (const p of plans) {
      const file = path.join(segDir, p.segment);
      const copy = o.copies.get(p.n);
      if (copy !== undefined) {
        fs.copyFileSync(copy.file, file);
        if (contactSheet.sha256File(file) !== copy.sha) throw new Refusal("from-changed", `${p.segment} of --from is not the segment of its record`);
      } else if (p.kind === "screen") {
        // a screen beat is a byte copy of the screen mp4 film:screens built: it is not encoded again
        fs.copyFileSync(p.files.screen as string, file);
      } else {
        encodeSegment(o.ffmpeg, film, p, o.tags, file);
      }
      const sha = contactSheet.sha256File(file);
      lines.push(`film-cut beat=${p.n} kind=${p.kind} frames=${p.frames} sha256=${sha}`);
      // source_bottom sits on a two-shot beat alone: a beat of another kind keeps the bytes of its record
      beats.push({
        n: p.n,
        kind: p.kind,
        seconds: p.seconds,
        frames: p.frames,
        start_frame: start,
        source: p.source,
        source_bottom: p.kind === "two-shot" ? (p.source_bottom as string) : undefined,
        // the lists of paid parents sit on a beat whose clip is an edited clip alone
        clip_parents: p.parents === undefined ? undefined : [...p.parents],
        clip_bottom_parents: p.parentsBottom === undefined ? undefined : [...p.parentsBottom],
        caption: p.caption,
        watermark: p.watermark,
        inputs: { ...p.inputs },
        segment: p.segment,
        segment_sha256: sha,
      });
      start += p.frames;
    }
    const stream = checkSegments(segDir, plans, film);
    const list = path.join(staging, "concat.txt");
    fs.writeFileSync(list, `ffconcat version 1.0\n${plans.map((p) => `file 'seg/${p.segment}'`).join("\n")}\n`);
    const stagedPic = path.join(staging, picName);
    const j = run(o.ffmpeg, ["-y", "-hide_banner", "-loglevel", "error", "-nostdin", "-f", "concat", "-safe", "0", "-i", list, "-map", "0:v:0", "-c", "copy", stagedPic]);
    if (j.status !== 0 || !fs.existsSync(stagedPic) || fs.statSync(stagedPic).size === 0) {
      throw new Refusal("encode-failed", `the picture was not joined by ffmpeg (${tail(j.stderr) || `exit ${j.status}`})`);
    }
    const compare = compareFrames(o.ffmpeg, segDir, stagedPic, beats, start);
    if (!compare.ok) throw new Refusal("encode-failed", `the picture does not decode to the frames of its segments (${compare.line})`);
    record = {
      file: path.join(out, recName),
      schema: CUT_SCHEMA,
      film: film.slug,
      spec_sha256: o.specSha,
      width: film.width,
      height: film.height,
      fps: film.fps,
      stream,
      beats,
      picture: { file: picName, sha256: contactSheet.sha256File(stagedPic), frames: start },
    };
    if (o.recut !== undefined) {
      record.recut_of = o.recut.of;
      record.recut_beats = [...o.recut.beats];
    }
    // the record on disk holds no path and no time stamp, so two builds give equal bytes
    fs.writeFileSync(path.join(staging, recName), `${JSON.stringify({ ...record, file: undefined }, null, 2)}\n`);
    fs.renameSync(segDir, path.join(out, "seg"));
    segMoved = true;
    fs.renameSync(stagedPic, path.join(out, picName));
    picMoved = true;
    fs.renameSync(path.join(staging, recName), path.join(out, recName));
    fs.rmSync(staging, { recursive: true, force: true });
  } catch (e) {
    // a fault after the staging folder exists leaves nothing of the run in the out folder
    fs.rmSync(staging, { recursive: true, force: true });
    if (segMoved) fs.rmSync(path.join(out, "seg"), { recursive: true, force: true });
    if (picMoved) fs.rmSync(path.join(out, picName), { force: true });
    if (e instanceof Refusal) throw e;
    throw new Refusal("encode-failed", `ffmpeg could not finish (${e instanceof Error ? e.message : String(e)})`);
  }
  lines.push(`film-cut picture frames=${record.picture.frames} sha256=${record.picture.sha256}`);
  lines.push(PASS_LINE);
  return { lines, record };
}

/** One segment per beat, joined to one picture, and the record; a refusal throws before anything stays in the out folder. */
function buildCut(a: BuildArgs): string[] {
  const out = checkOutFolder(a.out);
  const { raw, film, specSha } = loadSpec(a.spec);
  const shapes = readBeats(raw, film, a);
  const shared = readShared(a, film, shapes);
  const plans = shapes.map((s) => readInputs(s, a, film, shared, false));
  // the paid clip gate sits before the ffmpeg lookup; the mirror check of a mirror record looks ffmpeg up on its own
  paidClipGate(plans, a.spend, a.clipLook, a.clipEdits, a.clips);
  const ffmpeg = systemFfmpeg("build");
  probeClips(plans, film);
  const tags = probeScreens(plans, film) ?? DEFAULT_TAGS;
  return assemble({ ffmpeg, out, film, specSha, plans, copies: new Map(), tags }).lines;
}

/**
 * A recut of the cut in --from into --out. The named beats are built again with the checks of
 * a build. A beat that is not named keeps its old segment when its kind, seconds, source,
 * source_bottom, caption and watermark and the sha256 of its input files equal the old record;
 * else beat-changed. The paid clip gate runs on the named beats alone, on each clip they play.
 */
function recutCut(a: RecutArgs): string[] {
  const out = checkOutFolder(a.out);
  const { raw, film, specSha } = loadSpec(a.spec);
  const old = readCutRecord(a.from);
  const fromSeg = path.join(a.from, "seg");
  for (const b of old.beats) {
    if (plainSha(path.join(fromSeg, b.segment)) !== b.segment_sha256) throw new Refusal("from-changed", `${b.segment} is not the segment the record of --from names`);
  }
  if (plainSha(path.join(a.from, old.picture.file)) !== old.picture.sha256) throw new Refusal("from-changed", `${old.picture.file} is not the picture the record of --from names`);
  const shapes = readBeats(raw, film, a);
  const sameFilm = old.film === film.slug && old.width === film.width && old.height === film.height && old.fps === film.fps && old.beats.length === shapes.length && old.beats.every((b, i) => b.n === shapes[i].n);
  if (!sameFilm) throw new Refusal("film-changed", `the spec is not the film of the old cut (${old.film} ${old.width}x${old.height} at ${old.fps} fps, beats ${old.beats.map((b) => b.n).join(",")})`);
  for (const n of a.beats) {
    if (!shapes.some((s) => s.n === n)) throw new Refusal("beat-unknown", `${n} is named in --beats and is not in the spec`);
  }
  const named = new Set(a.beats);
  const shared = readShared(a, film, shapes);
  const oldOf = new Map(old.beats.map((b) => [b.n, b]));
  const plans: BeatPlan[] = [];
  const copies = new Map<number, Copy>();
  for (const s of shapes) {
    const ob = oldOf.get(s.n) as CutBeat;
    if (named.has(s.n)) {
      plans.push(readInputs(s, a, film, shared, false));
      continue;
    }
    const p = readInputs(s, a, film, shared, true);
    const same = ob.kind === s.kind && ob.seconds === s.seconds && ob.frames === s.frames && ob.source === s.source && ob.source_bottom === s.source_bottom && ob.caption === s.caption && ob.watermark === s.watermark && INPUT_KEYS.every((k) => (ob.inputs[k] ?? null) === (p.inputs[k] ?? null));
    if (!same) {
      throw new Refusal("beat-changed", `${s.n} is not named in --beats and differs from the old cut; name it in --beats, or keep its kind, seconds, source, source_bottom, caption, watermark and input files`);
    }
    // the lists of paid parents of the beat come from the old record: the edit way is not asked again
    plans.push({ ...p, inputs: { ...ob.inputs }, ...(ob.clip_parents === undefined ? {} : { parents: ob.clip_parents }), ...(ob.clip_bottom_parents === undefined ? {} : { parentsBottom: ob.clip_bottom_parents }) });
    copies.set(s.n, { file: path.join(fromSeg, ob.segment), sha: ob.segment_sha256 });
  }
  const namedPlans = plans.filter((p) => named.has(p.n));
  // the paid clip gate runs on the named beats alone; an unchanged clip beat is held to the old cut by the hash of its file
  paidClipGate(namedPlans, a.spend, a.clipLook, a.clipEdits, a.clips);
  const ffmpeg = systemFfmpeg("recut");
  probeClips(namedPlans, film);
  const tags = probeScreens(plans, film) ?? DEFAULT_TAGS;
  return assemble({
    ffmpeg,
    out,
    film,
    specSha,
    plans,
    copies,
    tags,
    recut: { of: contactSheet.sha256File(old.file), beats: [...a.beats].sort((x, y) => x - y) },
  }).lines;
}

/** The three verbs. Exit 0 with the lines of the verb, 2 with a refusal on stderr (one line, except spec-not-passed which prints further faults on their own lines), 1 on a failed verify or an error of the tool. */
export function runFilmCut(argv: string[]): CliResult {
  try {
    const a = parseFilmCutArgs(argv);
    if (a.verb === "verify") {
      const v = verifyCut(a.cut);
      return { code: v.code, out: `${v.code === 0 ? `FRAMES-IDENTICAL frames=${v.frames}` : v.line}\n`, err: "" };
    }
    const lines = a.verb === "build" ? buildCut(a) : recutCut(a);
    return { code: 0, out: lines.map((l) => `${l}\n`).join(""), err: "" };
  } catch (e) {
    if (e instanceof SpecFaults) {
      return { code: 2, out: "", err: [`spec-not-passed ${e.faults[0]}`, ...e.faults.slice(1)].map((l) => `${l}\n`).join("") };
    }
    if (e instanceof Refusal) return { code: 2, out: "", err: `${e.message}\n` };
    return { code: 1, out: "", err: `film-cut: error: ${e instanceof Error ? e.message : String(e)}\n` };
  }
}
