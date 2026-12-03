/**
 * Row A69 — film:spec check, the one file of a film before money is spent (schema film-spec/1).
 *
 * A film-spec/1 file holds the beats, the lines, the stills, the clips, the screens, the facts
 * and the budget of one video. check reads it and refuses with one stderr line per fault; the
 * last line of a passing stdout is "PASS film-spec". It writes nothing and makes no call.
 *
 * still:edit and video:tryout send the prompt of their OWN plan file, so a spec check alone does
 * not reach the paid prompt: --still-plan and --tryout-plan tie the spec to those two files.
 *
 * Not in this check: the items of screens[] (id only), facts[], the watermark flag, the spend
 * file that budget.ledger names. docs/film-spec.md holds the shape and the fixed texts.
 */

import * as crypto from "crypto";
import * as fs from "fs";
import * as path from "path";

import { loadPlan as loadStillPlan, StillPlan } from "../adapters/stillEdit";
import { loadPlan as loadTryoutPlan, RunwayPlan } from "../adapters/runway";
import { PAID_SPEND_CAP_USD, usdToMicro } from "../adapters/videogen";
import { HOME_RE, NUMBER_WORDS } from "./getspaceStoryboard";

export const SPEC_SCHEMA = "film-spec/1";
export const PASS_LINE = "PASS film-spec";

export const TOP_KEYS = ["schema", "film", "budget", "beats", "lines", "captions", "stills", "clips", "screens", "facts"];
export const BEAT_KINDS = ["card", "clip", "screen", "clip-inset"];
export const SCENES = ["car", "no-car"];

/** The words a still prompt ends with (letter case is ignored). */
export const STILL_TAIL_CLAUSE = "no licence plate is visible on any car; no brand logos, badges or readable text anywhere";
/** The words a clip prompt holds. */
export const CLIP_WORDS = "one continuous shot";

/** field -> value -> the clause a car still's prompt holds for that value (letter case is ignored). */
export const LOOK_CLAUSES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  driver_side: { right: "the driver sits on the right side of the car" },
  pillar_side: {
    left: "the pillar is on the left side of the car",
    right: "the pillar is on the right side of the car",
  },
  door_room: { yes: "the car door has room to open" },
};
export const LOOK_FIELDS = Object.keys(LOOK_CLAUSES);

/** A caption text holds none of these: a note to the viewer, not caption words. */
export const CAPTION_NOTE_CHARS = ["(", ")", "[", "]", "（", "）"];

const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;
const DIGIT_RE = /\p{Nd}/u;

// ── small JSON helpers ─────────────────────────────────────────────────────────────────

type Json = Record<string, unknown>;
const asObj = (v: unknown): Json => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Json) : {});
const asArr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const positive = (v: unknown): v is number => num(v) && v > 0;
const nonNegative = (v: unknown): v is number => num(v) && v >= 0;
const show = (v: unknown): string => (v === undefined ? "missing" : JSON.stringify(v));
const has = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);

function sha256(text: string): string {
  return crypto.createHash("sha256").update(Buffer.from(text, "utf8")).digest("hex");
}

/** The prompt with its trailing white space and one closing full stop taken off. */
function withoutTail(prompt: string): string {
  let s = prompt.trimEnd();
  if (s.endsWith(".")) s = s.slice(0, -1).trimEnd();
  return s;
}

/** A ledger path that leaves the spec's folder: absolute, a .. part, or a tilde at the start. */
function ledgerEscapes(p: string): boolean {
  return p.startsWith("~") || path.isAbsolute(p) || /^[\\/]/.test(p) || /^[A-Za-z]:/.test(p) || p.split(/[\\/]+/).includes("..");
}

function usd(micro: number): string {
  return (micro / 1e6).toFixed(6);
}

// ── the check ──────────────────────────────────────────────────────────────────────────

export interface PlanTie {
  still?: StillPlan;
  tryout?: RunwayPlan;
}

/** The refusals of one parsed spec, each one line that starts with its code word; [] is a pass. */
export function checkFilmSpec(raw: unknown, tie: PlanTie = {}): string[] {
  const f: string[] = [];
  const root = asObj(raw);
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return ["spec-invalid the spec is not a JSON object"];
  if (root.schema !== SPEC_SCHEMA) return [`spec-invalid schema ${show(root.schema)} is not ${SPEC_SCHEMA}`];
  for (const k of Object.keys(root)) {
    if (!TOP_KEYS.includes(k)) f.push(`spec-invalid unknown top-level key ${k}`);
  }

  // the five lists with ids: a Map of id -> item; no id and a twice-used id refuse
  const index = (key: string): Map<string, Json> => {
    const m = new Map<string, Json>();
    asArr(root[key]).forEach((item, i) => {
      const o = asObj(item);
      const id = str(o.id);
      if (id === undefined || id === "") f.push(`spec-invalid ${key}[${i}] has no id`);
      else if (m.has(id)) f.push(`spec-invalid ${key} id ${id} is used twice`);
      else m.set(id, o);
    });
    if (!Array.isArray(root[key])) f.push(`spec-invalid ${key} is not a list`);
    return m;
  };
  const lines = index("lines");
  const captions = index("captions");
  const stills = index("stills");
  const clips = index("clips");
  const screens = index("screens");

  // film
  const film = asObj(root.film);
  if (!str(film.slug) || !SLUG_RE.test(film.slug as string)) f.push(`spec-invalid film.slug ${show(film.slug)} is not lower-case letters, digits and dash`);
  for (const k of ["width", "height", "fps"]) {
    if (!positive(film[k])) f.push(`spec-invalid film.${k} ${show(film[k])} is not a number above 0`);
  }
  const maxSeconds = film.max_seconds;
  if (!positive(maxSeconds)) f.push(`spec-invalid film.max_seconds ${show(maxSeconds)} is not a number above 0`);

  // beats: kind, source, inset screen, line and caption; seconds count to the length
  const beats = asArr(root.beats);
  if (!Array.isArray(root.beats)) f.push("spec-invalid beats is not a list");
  let lengthMs = 0;
  const seenN = new Set<number>();
  beats.forEach((b, i) => {
    const o = asObj(b);
    const at = num(o.n) ? `beat ${o.n}` : `beats[${i}]`;
    if (!positive(o.n)) f.push(`spec-invalid ${at} n ${show(o.n)} is not a number above 0`);
    else if (seenN.has(o.n)) f.push(`spec-invalid beat ${o.n} is used twice`);
    else seenN.add(o.n);
    if (positive(o.seconds)) lengthMs += Math.round(o.seconds * 1000);
    else f.push(`spec-invalid ${at} seconds ${show(o.seconds)} is not a number above 0`);

    const kind = str(o.kind);
    if (kind === undefined || !BEAT_KINDS.includes(kind)) {
      f.push(`spec-invalid ${at} kind ${show(o.kind)} is not one of ${BEAT_KINDS.join("|")}`);
    }
    const takesClip = kind === "clip" || kind === "clip-inset";
    const takesScreen = kind === "screen";
    const source = str(o.source);
    if (source === undefined && o.source !== undefined) f.push(`ref-missing ${at} source ${show(o.source)}`);
    else if (source === undefined && (takesClip || takesScreen)) f.push(`ref-missing ${at} source is missing`);
    else if (source !== undefined && kind === "card") f.push(`ref-missing ${source} beat ${at} is a card and takes no source`);
    else if (source !== undefined && (takesClip || takesScreen)) {
      const pool = takesScreen ? screens : clips;
      if (!pool.has(source)) f.push(`ref-missing ${source}`);
    }
    // a clip-inset beat is one with a screen inset: absent, not a string or unknown all refuse
    const inset = str(o.inset_screen);
    if (o.inset_screen !== undefined && kind !== "clip-inset") f.push(`ui-over-footage ${show(o.n)}`);
    else if (o.inset_screen !== undefined && inset === undefined) f.push(`ref-missing ${at} inset_screen ${show(o.inset_screen)}`);
    else if (kind === "clip-inset" && inset === undefined) f.push(`ref-missing ${at} inset_screen is missing`);
    else if (inset !== undefined && !screens.has(inset)) f.push(`ref-missing ${inset}`);
    for (const [field, pool] of [["line", lines], ["caption", captions]] as const) {
      const id = str(o[field]);
      if (id === undefined ? o[field] !== undefined : !pool.has(id)) f.push(`ref-missing ${String(o[field])}`);
    }
  });
  if (positive(maxSeconds) && lengthMs > Math.round(maxSeconds * 1000)) {
    f.push(`too-long the beat seconds sum to ${lengthMs / 1000}, above film.max_seconds ${maxSeconds}`);
  }

  // lines: no digit and no number word (numbers go on screen)
  for (const [id, o] of lines) {
    const words = str(o.words);
    if (words === undefined || words === "") f.push(`spec-invalid line ${id} words is not a non-empty string`);
    else if (DIGIT_RE.test(words) || words.toLowerCase().split(/[^a-z]+/).some((w) => NUMBER_WORDS.has(w))) {
      f.push(`line-digit ${id}`);
    }
    for (const k of ["language", "voice"]) {
      if (!str(o[k])) f.push(`spec-invalid line ${id} ${k} ${show(o[k])} is not a string`);
    }
  }

  // captions: no bracket, the mark of a note
  for (const [id, o] of captions) {
    const text = str(o.text);
    if (text === undefined || text === "") f.push(`spec-invalid caption ${id} text is not a non-empty string`);
    else if (CAPTION_NOTE_CHARS.some((c) => text.includes(c))) f.push(`caption-note ${id}`);
  }

  // stills: scene, the three look fields, their clauses in the prompt, the tail words, the price
  for (const [id, o] of stills) {
    const prompt = str(o.prompt);
    if (prompt === undefined || prompt === "") f.push(`spec-invalid still ${id} prompt is not a non-empty string`);
    if (o.scene === undefined || !SCENES.includes(o.scene as string)) {
      f.push(`scene-missing ${id}${o.scene === undefined ? "" : ` scene ${show(o.scene)}`}`);
    }
    // the look rules run for a car still and for a still whose scene is missing or unknown: it may be a car still
    if (o.scene !== "no-car") {
      for (const field of LOOK_FIELDS) {
        const allowed = LOOK_CLAUSES[field];
        const v = o[field];
        if (v === undefined) {
          f.push(`look-field-missing ${id} ${field}`);
        } else if (typeof v !== "string" || !has(allowed, v)) {
          if (field === "driver_side") f.push(`driver-side ${id} driver_side ${show(v)}`);
          else if (field === "door_room") f.push(`door-room ${id} door_room ${show(v)}`);
          else f.push(`spec-invalid still ${id} pillar_side ${show(v)} is not left or right`);
        } else if (prompt !== undefined && !prompt.toLowerCase().includes(allowed[v].toLowerCase())) {
          f.push(`look-clause-missing ${id} ${field}`);
        }
      }
    }
    if (prompt !== undefined && !withoutTail(prompt).toLowerCase().endsWith(STILL_TAIL_CLAUSE)) f.push(`tail-clause-missing ${id}`);
    if (!nonNegative(o.price_usd)) f.push(`spec-invalid stills.${id}.price_usd ${show(o.price_usd)} is not a finite number from 0`);
  }

  // clips: the start still, the prompt words, the model, the price
  for (const [id, o] of clips) {
    const prompt = str(o.prompt);
    if (prompt === undefined || prompt === "" || !prompt.toLowerCase().includes(CLIP_WORDS)) f.push(`clip-prompt ${id}`);
    const start = str(o.start_still);
    if (start === undefined ? o.start_still !== undefined : !stills.has(start)) f.push(`ref-missing ${String(o.start_still)}`);
    else if (start === undefined) f.push(`ref-missing clip ${id} start_still is missing`);
    if (!positive(o.seconds)) f.push(`spec-invalid clip ${id} seconds ${show(o.seconds)} is not a number above 0`);
    if (!str(o.model)) f.push(`spec-invalid clip ${id} model ${show(o.model)} is not a string`);
    if (!nonNegative(o.price_usd)) f.push(`spec-invalid clips.${id}.price_usd ${show(o.price_usd)} is not a finite number from 0`);
  }

  // budget: the ledger name, the cap, the reserve, the prices; whole micro-USD
  const budget = asObj(root.budget);
  const ledger = str(budget.ledger);
  if (ledger === undefined || ledger === "") f.push("budget-missing budget.ledger");
  else if (ledgerEscapes(ledger) || HOME_RE.test(ledger)) f.push(`ledger-path budget.ledger ${ledger} leaves the folder of the spec`);
  const cap = budget.cap_usd;
  if (!positive(cap)) f.push(`budget-missing budget.cap_usd ${show(cap)} is not a number above 0`);
  else if (cap > PAID_SPEND_CAP_USD) f.push(`cap-above-engine budget.cap_usd ${cap} is above ${PAID_SPEND_CAP_USD}`);
  const reserve = budget.reserve_usd;
  if (!nonNegative(reserve)) f.push(`spec-invalid budget.reserve_usd ${show(reserve)} is not a finite number from 0`);
  const prices = [...stills.values(), ...clips.values()].map((o) => o.price_usd);
  if (positive(cap) && nonNegative(reserve) && prices.every(nonNegative)) {
    const total = prices.reduce((s, p) => s + usdToMicro(p), usdToMicro(reserve));
    if (total > usdToMicro(cap)) {
      f.push(`over-budget the still and clip prices plus budget.reserve_usd make ${usd(total)}, above budget.cap_usd ${cap}`);
    }
  }

  // the tie to the two paid plan files
  if (tie.still) {
    const byId = new Map(tie.still.items.map((it) => [it.id, it]));
    for (const [id, o] of stills) {
      const item = byId.get(id);
      if (!item) {
        f.push(`plan-missing ${id}`);
        continue;
      }
      if (str(o.prompt) === undefined || sha256(o.prompt as string) !== item.promptSha) f.push(`plan-drift ${id} prompt`);
      if (num(o.price_usd) && o.price_usd < tie.still.priceUsdPerCall) {
        f.push(`price-low ${id} price_usd ${o.price_usd} is below the still plan price ${tie.still.priceUsdPerCall}`);
      }
    }
  }
  if (tie.tryout) {
    const byId = new Map(tie.tryout.clips.map((c) => [c.id, c]));
    for (const [id, o] of clips) {
      const clip = byId.get(id);
      if (!clip) {
        f.push(`plan-missing ${id}`);
        continue;
      }
      const differs = [
        ...(str(o.prompt) === undefined || sha256(o.prompt as string) !== clip.promptSha ? ["prompt"] : []),
        ...(o.seconds !== clip.seconds ? ["seconds"] : []),
        ...(o.model !== clip.model ? ["model"] : []),
      ];
      if (differs.length > 0) f.push(`plan-drift ${id} ${differs.join(",")}`);
      if (num(o.price_usd) && usdToMicro(o.price_usd) < clip.estimateMicro) {
        f.push(`price-low ${id} price_usd ${o.price_usd} is below the tryout plan estimate ${usd(clip.estimateMicro)}`);
      }
    }
  }
  return f;
}

// ── the command line ───────────────────────────────────────────────────────────────────

export interface FilmSpecArgs {
  spec: string;
  stillPlan?: string;
  tryoutPlan?: string;
}

const VALUE_FLAGS = new Set(["--spec", "--still-plan", "--tryout-plan"]);
const USAGE = "usage film:spec check --spec <file> [--still-plan <file>] [--tryout-plan <file>]";

class SpecRefusal extends Error {}

export function parseFilmSpecArgs(argv: string[]): FilmSpecArgs {
  if (argv[0] !== "check") throw new SpecRefusal(USAGE);
  const vals: Record<string, string> = {};
  for (let i = 1; i < argv.length; i++) {
    const k = argv[i];
    if (!VALUE_FLAGS.has(k) || i + 1 >= argv.length) throw new SpecRefusal(`usage bad or incomplete argument ${k}`);
    vals[k] = argv[++i];
  }
  if (!vals["--spec"]) throw new SpecRefusal(USAGE);
  return { spec: vals["--spec"], stillPlan: vals["--still-plan"], tryoutPlan: vals["--tryout-plan"] };
}

export interface CliResult {
  code: number;
  out: string;
  err: string;
}

function readSpec(file: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    throw new SpecRefusal(`spec-invalid spec ${file} is not readable JSON`);
  }
}

function loadTie(file: string | undefined, kind: "still" | "tryout", tie: PlanTie): "checked" | "not-checked" {
  if (!file) return "not-checked";
  try {
    if (kind === "still") tie.still = loadStillPlan(file);
    else tie.tryout = loadTryoutPlan(file);
  } catch (e) {
    throw new SpecRefusal(`plan-invalid ${kind} plan ${file}: ${e instanceof Error ? e.message : String(e)}`);
  }
  return "checked";
}

/** The check; exit 2 with one stderr line per fault, exit 0 with PASS film-spec as the last stdout line. */
export function runFilmSpec(argv: string[]): CliResult {
  try {
    const a = parseFilmSpecArgs(argv);
    const tie: PlanTie = {};
    const still = loadTie(a.stillPlan, "still", tie);
    const tryout = loadTie(a.tryoutPlan, "tryout", tie);
    const raw = readSpec(a.spec);
    // a spec with a fault of its own prints no plan-tie line: the tie did not run
    const own = checkFilmSpec(raw);
    if (own.length > 0) return { code: 2, out: "", err: own.map((l) => `${l}\n`).join("") };
    // the tie runs on a spec that passes its own checks, so its lines name plan faults only
    const faults = checkFilmSpec(raw, tie);
    const out = `plan-tie still=${still} tryout=${tryout}\n`;
    if (faults.length > 0) return { code: 2, out, err: faults.map((l) => `${l}\n`).join("") };
    return { code: 0, out: `${out}${PASS_LINE}\n`, err: "" };
  } catch (e) {
    if (e instanceof SpecRefusal) return { code: 2, out: "", err: `${e.message}\n` };
    return { code: 1, out: "", err: `film-spec: error: ${e instanceof Error ? e.message : String(e)}\n` };
  }
}
