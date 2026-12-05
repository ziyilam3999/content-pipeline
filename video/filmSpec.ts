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
 * Not in this check: the items of screens[] beyond id and car_text, facts[], the watermark flag,
 * the spend file that budget.ledger names. docs/film-spec.md holds the shape and the fixed texts.
 *
 * A70: each car is declared once with its colour, and a car-park shot requires a declared car_park
 * layout; a prompt carries the clause of each car its shot shows, names no other colour in a colour
 * phrase (see Known limits in docs/film-spec.md), and when car_park is declared carries the layout
 * clause on a car-park shot and holds no clash word of the declared layout. The check reads the
 * words of a prompt, not a picture.
 *
 * A70 (ticket 8b): each place a shot shows has one reference still (`place_refs`) and each
 * made-up person of the film one (`cast`); a shot names the people it shows (`people`). The
 * still and clip looks set a shot beside those references (docs/getspace-still-look.md).
 *
 * A69 (two-shot, for video 3): a beat of the kind `two-shot` shows two clips at once, `source`
 * on top and `source_bottom` below. Both are clips[] ids and they differ.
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

export const TOP_KEYS = ["schema", "film", "budget", "beats", "lines", "captions", "stills", "clips", "screens", "cars", "car_park", "place_refs", "cast", "facts"];
export const BEAT_KINDS = ["card", "clip", "screen", "clip-inset", "two-shot"];
export const SCENES = ["car", "no-car"];
/** Where a still or a clip is shot. */
export const PLACES = ["car-park", "other"];

/** The role of a car of cars[]; matched exactly. */
export const CAR_ROLES = ["giver", "seeker", "other"];
/** role -> the clause a prompt holds for a car of that role; <a> is a or an (see carClause). */
export const CAR_CLAUSES: Readonly<Record<string, string>> = {
  giver: "the giver's car is <a> <colour> <body>",
  seeker: "the seeker's car is <a> <colour> <body>",
  other: "<a> <colour> <body>",
};
/** The last word of a car's colour is one of these; gray counts as grey. */
export const COLOUR_WORDS = [
  "white", "black", "grey", "gray", "silver", "red", "blue", "green", "yellow", "orange", "brown", "beige", "gold",
  "purple", "pink", "navy", "maroon", "burgundy", "teal", "cream", "bronze", "charcoal", "tan", "turquoise",
];
/** A colour word before one of these, or before the body of a cars[] item, is a colour phrase. */
export const CAR_WORDS = [
  "car", "hatchback", "sedan", "saloon", "suv", "mpv", "van", "estate", "coupe", "vehicle", "truck", "pickup", "taxi",
  "minivan", "wagon",
];
/** The bay layouts of a car park; the value of car_park.layout is one of these. */
export const LAYOUTS = ["straight-rows"];
/** layout -> the clause a prompt of place car-park holds. */
export const LAYOUT_CLAUSES: Readonly<Record<string, string>> = {
  "straight-rows": "the parking bays are in straight rows side by side",
};
const CLASH_HEADS = ["corner", "angled", "diagonal", "slanted"];
const BAY_WORDS = ["bay", "bays", "space", "spaces", "parking", "row", "rows"];
/** layout -> the words that name another bay layout (in the word form, whole words). */
export const LAYOUT_CLASH_WORDS: Readonly<Record<string, Readonly<string[]>>> = {
  "straight-rows": [
    "u shape", "u shaped", "u shapes", "herringbone", "end bay", "end bays",
    ...CLASH_HEADS.flatMap((head) => BAY_WORDS.map((bay) => `${head} ${bay}`)),
  ],
};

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

export const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;
const DIGIT_RE = /\p{Nd}/u;

/** The keys of one cast[] item, and no other. */
export const CAST_KEYS = ["id", "role", "name", "ref_still"];
/** The role of a person of cast[]: the same closed list as a car's, matched exactly. */
export const CAST_ROLES = CAR_ROLES;
/** The name of a made-up person: one or two words of letters, one space between. */
const NAME_RE = /^[A-Za-z]+( [A-Za-z]+)?$/;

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

// ── cars, colours and bay layouts (A70) ──────────────────────────────────────────────────

const COLOUR_SET = new Set(COLOUR_WORDS);
const PARK_WORDS = new Set(["park", "parks", "parking"]);
const ONE_WORD_RE = /^[a-z]+$/;
const COLOUR_RE = /^[a-z]+( [a-z]+)?$/;
const VOWEL_RE = /^[aeiou]/;

/** The clause a prompt holds for a car; a becomes an before a colour that starts with a vowel. */
export function carClause(role: string, colour: string, body: string): string {
  const a = VOWEL_RE.test(colour) ? "an" : "a";
  return (CAR_CLAUSES[role] ?? CAR_CLAUSES.other).replace("<a>", a).replace("<colour>", colour).replace("<body>", body);
}

/** The word form: lower case, U+2019 read as ', split at each run of characters that are not letters. */
export function wordsOf(text: string): string[] {
  return text.toLowerCase().replace(/’/g, "'").split(/[^\p{L}]+/u).filter((w) => w !== "");
}

/** gray read as grey. */
function grey(word: string): string {
  return word === "gray" ? "grey" : word;
}

/** The last word of a car's colour, gray read as grey; "" for a colour that is not a string. */
function lastColour(colour: unknown): string {
  return grey(String(str(colour)?.split(" ").pop() ?? ""));
}

/** A car word as it is, with an s added, or the body of a cars[] item. */
function isCarWord(word: string, bodies: readonly string[]): boolean {
  const bare = word.endsWith("s") ? word.slice(0, -1) : word;
  return CAR_WORDS.includes(word) || CAR_WORDS.includes(bare) || bodies.includes(word) || bodies.includes(bare);
}

/** The colour phrases of a text, each once: a colour word, a car word, and not park, parks or parking after it. */
export function colourPhrases(text: string, bodies: readonly string[] = []): string[] {
  const w = wordsOf(text);
  const out: string[] = [];
  for (let i = 0; i + 1 < w.length; i++) {
    if (!COLOUR_SET.has(w[i]) || !isCarWord(w[i + 1], bodies) || PARK_WORDS.has(w[i + 2])) continue;
    const phrase = `${w[i]} ${w[i + 1]}`;
    if (!out.includes(phrase)) out.push(phrase);
  }
  return out;
}

/** The entries of the layout's clash words that a text holds, each once. */
export function layoutClashes(text: string, layout: string): string[] {
  const w = wordsOf(text);
  const out: string[] = [];
  for (const entry of LAYOUT_CLASH_WORDS[layout] ?? []) {
    const parts = entry.split(" ");
    if (w.some((_, i) => parts.every((part, j) => w[i + j] === part))) out.push(entry);
  }
  return out;
}

/** The text of a prompt as the clause tests read it: lower case, U+2019 read as '. */
function flat(prompt: string): string {
  return prompt.toLowerCase().replace(/’/g, "'");
}

interface Car {
  id: string;
  role: string;
  colour: string;
  body: string;
  lastColour: string;
  /** false when a field of the car refused: its clause is not tested. */
  ok: boolean;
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

  // cars: the shape of each car; an id once; the giver and the seeker one car each
  const cars = new Map<string, Car>();
  if (!Array.isArray(root.cars)) f.push("car-invalid cars is not a list");
  asArr(root.cars).forEach((item, i) => {
    const o = asObj(item);
    const id = str(o.id);
    const at = id !== undefined && SLUG_RE.test(id) ? id : `cars[${i}]`;
    if (at !== id) f.push(`car-invalid ${at} id ${show(o.id)} is not lower-case letters, digits and dash`);
    else if (cars.has(id as string)) {
      f.push(`car-twice ${id}`);
      return;
    }
    const role = str(o.role);
    const colour = str(o.colour);
    const body = str(o.body);
    let ok = true;
    if (role === undefined || !CAR_ROLES.includes(role)) {
      f.push(`car-invalid ${at} role ${show(o.role)} is not one of ${CAR_ROLES.join(", ")}`);
      ok = false;
    }
    if (colour === undefined || !COLOUR_RE.test(colour) || !COLOUR_SET.has(colour.split(" ").pop() as string)) {
      f.push(`car-invalid ${at} colour ${show(o.colour)} is not one or two words of lower-case letters whose last word is a colour word`);
      ok = false;
    }
    if (body === undefined || !ONE_WORD_RE.test(body) || COLOUR_SET.has(body)) {
      f.push(`car-invalid ${at} body ${show(o.body)} is not one word of lower-case letters that is not a colour word`);
      ok = false;
    }
    if (role !== undefined && ok) {
      const first = [...cars.values()].find((c) => c.role === role);
      if (first && role !== "other") f.push(`car-twice ${at} role ${role}, which ${first.id} already holds`);
    }
    cars.set(at, { id: at, role: role ?? "", colour: colour ?? "", body: body ?? "", lastColour: lastColour(colour), ok });
  });
  const bodies = [...cars.values()].map((c) => c.body);

  // cast: the shape of each made-up person; an id once; the giver and the seeker one person each
  const cast = new Map<string, string>();
  const refOwner = new Map<string, string>(); // ref_still id -> the first person that names it
  if (root.cast !== undefined && !Array.isArray(root.cast)) f.push("cast-invalid cast is not a list");
  asArr(root.cast).forEach((item, i) => {
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      f.push(`cast-invalid cast[${i}] is not an object`);
      return;
    }
    const o = item as Json;
    const id = str(o.id);
    const at = id !== undefined && SLUG_RE.test(id) ? id : `cast[${i}]`;
    if (at !== id) f.push(`cast-invalid ${at} id ${show(o.id)} is not lower-case letters, digits and dash`);
    else if (cast.has(id as string)) {
      f.push(`cast-twice ${id}`);
      return;
    }
    const role = str(o.role);
    const ref = str(o.ref_still);
    let ok = true;
    if (role === undefined || !CAST_ROLES.includes(role)) {
      f.push(`cast-invalid ${at} role ${show(o.role)} is not one of ${CAST_ROLES.join(", ")}`);
      ok = false;
    }
    if (str(o.name) === undefined || !NAME_RE.test(o.name as string)) {
      f.push(`cast-invalid ${at} name ${show(o.name)} is not one or two words of letters with one space between`);
      ok = false;
    }
    if (o.ref_still !== undefined && ref === undefined) {
      f.push(`cast-invalid ${at} ref_still ${show(o.ref_still)} is not a stills[] id`);
      ok = false;
    }
    for (const k of Object.keys(o)) {
      if (!CAST_KEYS.includes(k)) f.push(`cast-invalid ${at} unknown key ${k}`);
    }
    if (ok) {
      const first = [...cast.entries()].find(([, r]) => r === role);
      if (first && role !== "other") f.push(`cast-twice ${at} role ${role}, which ${first[0]} already holds`);
      cast.set(at, role as string);
    }
    // the reference still: a stills[] id, showing that person alone
    if (ref === undefined || !stills.has(ref)) f.push(`cast-ref-missing ${at}`);
    else if (refOwner.has(ref)) f.push(`cast-ref-people ${at} ${ref}`);
    else {
      refOwner.set(ref, at);
      const shown = stills.get(ref)?.people;
      if (!Array.isArray(shown) || shown.length !== 1 || shown[0] !== at) f.push(`cast-ref-people ${at} ${ref}`);
    }
  });

  // car_park: read whenever the key is present; asked for by a still or clip of place car-park
  const carPark = asObj(root.car_park);
  const hasCarPark = has(root, "car_park");
  const layout = str(carPark.layout);
  for (const k of Object.keys(carPark)) {
    if (k !== "layout") f.push(`spec-invalid car_park unknown key ${k}`);
  }
  if (hasCarPark && (layout === undefined || !LAYOUTS.includes(layout))) {
    f.push(`layout-missing car_park.layout ${show(carPark.layout)} is not one of ${LAYOUTS.join("|")}`);
  }
  const layoutOk = hasCarPark && layout !== undefined && LAYOUTS.includes(layout);
  const wantsCarPark = [...stills.values(), ...clips.values()].some((o) => o.place === "car-park");
  if (wantsCarPark && !hasCarPark) f.push("layout-missing car_park: a still or clip has place car-park");

  /** The car list, the place, the clauses and the clash words of one still or clip. */
  const shotFaults = (id: string, o: Json): string[] => {
    const out: string[] = [];
    // the people the picture shows: a list, each id once, each id a cast[] id
    if (!Array.isArray(o.people)) out.push(`people-missing ${id}`);
    else {
      const seen = new Set<string>();
      let twice = false;
      for (const entry of o.people) {
        const pid = str(entry);
        if (pid === undefined) twice = true; // one line for the shot, as for a twice-used id
        else if (seen.has(pid)) twice = true;
        else seen.add(pid);
      }
      if (twice) out.push(`people-missing ${id}`);
      for (const pid of seen) {
        if (!cast.has(pid)) out.push(`cast-missing ${id} ${pid}`);
      }
    }
    // the cars the picture shows: a list, each id once, each id a cars[] id
    let shown: string[] = [];
    if (!Array.isArray(o.cars)) out.push(`car-list-missing ${id}`);
    else {
      const seen = new Set<string>();
      let twice = false;
      for (const entry of o.cars) {
        const cid = str(entry);
        if (cid === undefined || !cars.has(cid)) out.push(`ref-missing ${String(entry)}`);
        else if (seen.has(cid)) twice = true; // the same id twice: one line
        else seen.add(cid);
      }
      shown = [...seen];
      if (twice) out.push(`car-list-missing ${id}`);
      // a car still shows a car; a no-car still shows none
      if ((o.scene === "car" && o.cars.length === 0) || (o.scene === "no-car" && o.cars.length > 0)) out.push(`car-list-missing ${id}`);
    }
    if (!PLACES.includes(o.place as string)) {
      out.push(`place-missing ${id}${o.place === undefined ? "" : ` place ${show(o.place)}`}`);
    }
    const prompt = str(o.prompt);
    if (prompt === undefined || prompt === "") return out;
    // the clause of each car the picture shows
    const text = flat(prompt);
    for (const cid of shown) {
      const c = cars.get(cid) as Car;
      if (c.ok && !text.includes(carClause(c.role, c.colour, c.body))) out.push(`car-colour-clause-missing ${id} ${cid}`);
    }
    // a colour phrase of a colour that no car of this picture has
    const own = new Set(shown.map((cid) => (cars.get(cid) as Car).lastColour));
    for (const phrase of colourPhrases(prompt, bodies)) {
      if (!own.has(grey(phrase.split(" ")[0]))) out.push(`car-colour-clash ${id} ${show(phrase)}`);
    }
    if (layoutOk && layout !== undefined) {
      if (o.place === "car-park" && !text.includes(LAYOUT_CLAUSES[layout].toLowerCase())) out.push(`layout-clause-missing ${id}`);
      for (const word of layoutClashes(prompt, layout)) out.push(`layout-clash ${id} ${show(word)}`);
    }
    return out;
  };

  // film
  const film = asObj(root.film);
  if (!str(film.slug) || !SLUG_RE.test(film.slug as string)) f.push(`spec-invalid film.slug ${show(film.slug)} is not lower-case letters, digits and dash`);
  for (const k of ["width", "height", "fps"]) {
    if (!positive(film[k])) f.push(`spec-invalid film.${k} ${show(film[k])} is not a number above 0`);
  }
  const maxSeconds = film.max_seconds;
  if (!positive(maxSeconds)) f.push(`spec-invalid film.max_seconds ${show(maxSeconds)} is not a number above 0`);

  // beats: kind, source, the bottom shot of a two-shot, inset screen, line and caption; seconds count to the length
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
    const takesClip = kind === "clip" || kind === "clip-inset" || kind === "two-shot";
    const takesScreen = kind === "screen";
    const source = str(o.source);
    if (source === undefined && o.source !== undefined) f.push(`ref-missing ${at} source ${show(o.source)}`);
    else if (source === undefined && (takesClip || takesScreen)) f.push(`ref-missing ${at} source is missing`);
    else if (source !== undefined && kind === "card") f.push(`ref-missing ${source} beat ${at} is a card and takes no source`);
    else if (source !== undefined && (takesClip || takesScreen)) {
      const pool = takesScreen ? screens : clips;
      // a two-shot beat is named with its field, as source_bottom is below
      if (!pool.has(source)) f.push(kind === "two-shot" ? `ref-missing ${at} source ${source} is not a clips[] id` : `ref-missing ${source}`);
    }
    // a two-shot beat shows two clips: source on top and source_bottom below; the key sits on that kind alone
    const bottom = str(o.source_bottom);
    if (kind === "two-shot") {
      if (bottom === undefined) f.push(`ref-missing ${at} source_bottom ${o.source_bottom === undefined ? "is missing" : show(o.source_bottom)}`);
      else if (!clips.has(bottom)) f.push(`ref-missing ${at} source_bottom ${bottom} is not a clips[] id`);
      else if (bottom === source) f.push(`two-shot-bad ${show(o.n)} same`);
    } else if (o.source_bottom !== undefined) f.push(`two-shot-bad ${show(o.n)} kind`);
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
    f.push(...shotFaults(id, o));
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
    f.push(...shotFaults(id, o));
  }

  // place_refs: one reference still for each place a still or clip shows; the still of an entry is
  // read for a place a shot shows (a key for a place no shot uses passes)
  const placeRefs = new Map<string, string>();
  const shownPlaces = new Set([...stills.values(), ...clips.values()].map((o) => o.place as string));
  if (root.place_refs !== undefined && (typeof root.place_refs !== "object" || root.place_refs === null || Array.isArray(root.place_refs))) {
    f.push("spec-invalid place_refs is not an object");
  }
  for (const [place, entry] of Object.entries(asObj(root.place_refs))) {
    if (place === "other" || !PLACES.includes(place)) {
      f.push(`spec-invalid place_refs key ${show(place)} is not a place that takes a reference`);
      continue;
    }
    const o = asObj(entry);
    if (typeof entry !== "object" || entry === null || Array.isArray(entry) || Object.keys(entry).length !== 1 || str(o.still) === undefined) {
      f.push(`spec-invalid place_refs ${place} is not an object with the one key still`);
      continue;
    }
    const ref = o.still as string;
    placeRefs.set(place, ref);
    if (!shownPlaces.has(place)) continue;
    const still = stills.get(ref);
    if (still === undefined) f.push(`ref-missing ${ref}`);
    else {
      // the reference still is of that place and shows no person
      if (still.place !== place) f.push(`place-ref-place ${place} ${ref}`);
      if (Array.isArray(still.people) && still.people.length > 0) f.push(`place-ref-people ${place} ${ref}`);
    }
  }
  for (const place of shownPlaces) {
    if (place !== "other" && PLACES.includes(place) && !placeRefs.has(place)) f.push(`place-ref-missing ${place}`);
  }

  // screens: the colour of a car as the app screen shows it
  for (const [id, o] of screens) {
    if (o.car_text === undefined) continue;
    if (!Array.isArray(o.car_text) || o.car_text.some((t) => str(asObj(t).car) === undefined || str(asObj(t).car) === "")) {
      f.push(`spec-invalid screens.${id}.car_text is not a list of { car, text }`);
      continue;
    }
    for (const t of o.car_text) {
      const cid = str(asObj(t).car) as string;
      const car = cars.get(cid);
      if (car === undefined) {
        f.push(`ref-missing ${cid}`);
        continue;
      }
      const text = str(asObj(t).text);
      const words = text === undefined ? [] : text.trim().split(/\s+/).filter((w) => w !== "");
      if (words.length < 1 || words.length > 2 || grey(words[words.length - 1].toLowerCase()) !== car.lastColour) {
        f.push(`screen-colour ${id} ${cid}`);
      }
    }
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

// ── the facts of one shot (the looks read them) ─────────────────────────────────────────

/** A person of cast[] whose reference a sheet sets beside the shot. */
export interface CastRow {
  id: string;
  name: string;
  /** The stills[] id of the person's reference still. */
  ref: string;
}

export interface ShotFacts {
  kind: "still" | "clip";
  /** The stills[] or clips[] id of the item. */
  item: string;
  film: string;
  /** The scene of a still; "" for a clip. */
  scene: string;
  place: string;
  /** The cast ids of the people the picture shows, each once. */
  people: string[];
  /** The stills[] id of the place reference; null for place other and for the place reference still itself. */
  placeRef: string | null;
  /** The people other than the one this still is the reference of. */
  castRows: CastRow[];
}

/**
 * The facts of the item `item` of a spec that passes checkFilmSpec; undefined when the spec
 * holds no still or clip of that id.
 */
export function shotFacts(raw: unknown, item: string): ShotFacts | undefined {
  const root = asObj(raw);
  const find = (key: string): Json | undefined => asArr(root[key]).map(asObj).find((o) => o.id === item);
  const still = find("stills");
  const shot = still ?? find("clips");
  if (shot === undefined) return undefined;
  const kind = still === undefined ? "clip" : "still";
  const place = str(shot.place) ?? "";
  const people = asArr(shot.people).map(String);
  const ref = place === "other" ? undefined : str(asObj(asObj(root.place_refs)[place]).still);
  const placeRef = ref === undefined || (kind === "still" && ref === item) ? null : ref;
  const byId = new Map(asArr(root.cast).map(asObj).map((c) => [String(c.id), c]));
  const castRows: CastRow[] = [];
  for (const id of people) {
    const c = byId.get(id);
    const refStill = str(c?.ref_still);
    if (c === undefined || refStill === undefined || (kind === "still" && refStill === item)) continue;
    castRows.push({ id, name: str(c.name) ?? "", ref: refStill });
  }
  return { kind, item, film: str(asObj(root.film).slug) ?? "", scene: kind === "still" ? (str(shot.scene) ?? "") : "", place, people, placeRef, castRows };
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
