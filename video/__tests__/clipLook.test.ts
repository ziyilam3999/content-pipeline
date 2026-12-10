/**
 * Row A70 — clip:look tests: the sheet verb, the ack verb, the lines, the frame rule and the
 * verdict of the gate. Made-up values: the clips are made at test time by the system ffmpeg
 * (flat colours, a few dozen frames), the film specs are built here, look folders live under
 * the OS temp folder. The rule cases need no ffmpeg; the sheet and ack cases need it and are
 * skipped, with the reason in the name, when it is missing.
 */

import { spawnSync } from "child_process";
import * as crypto from "crypto";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import * as contactSheet from "../contactSheet";
import { resolveSystemFfmpeg } from "../contactSheet";
import { passingClipLook, writeClipLook } from "../clipEditFixture";import {
  CLIP_CHECKLIST_VERSION,
  CLIP_LINES,
  CLIP_LOOK_SCHEMA,
  CLIP_SHEET_SCHEMA,
  MAX_GAP_S,
  MIN_FRAMES,
  SHEET_TILE_WIDTH,
  checkClipLook,
  checklistVersion,
  clipLookRecordFault,
  clipLookRefusal,
  frameTimes,
  runClipLook,
  sheetGrid,
  type CliResult,
} from "../clipLook";
import { checkFilmSpec } from "../filmSpec";
import { countMatching, decodePng } from "../pngProbe";
import * as sl from "../../adapters/stillLook";

jest.setTimeout(120000);

const REPO = path.resolve(__dirname, "..", "..");
const DOC = path.join(REPO, "docs", "getspace-clip-look.md");
/** The answer yes on each of the seven lines. */
const YES_ALL = { C1: "yes", C2: "yes", C3: "yes", C4: "yes", C5: "yes", C6: "yes", C7: "yes" };
/** na on each line that takes it for a clip of place other, with cars: [] and people: []. */
const NA_OTHER = { C1: "na", C2: "na", C3: "na", C4: "yes", C5: "na", C6: "na", C7: "na" };
/** na on the three car-only lines, yes on the rest: passes for a clip of place other with cars: []. */
const NA_CAR = { ...YES_ALL, C1: "na", C2: "na", C5: "na" };

const made: string[] = [];
const fixtures: { cleanup: () => void }[] = [];
afterAll(() => {
  for (const f of fixtures) f.cleanup();
  for (const d of made) fs.rmSync(d, { recursive: true, force: true });
});

function tmp(name: string): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), `a71-clip-look-${name}-`));
  made.push(d);
  return d;
}

function ff(args: string[]): void {
  const r = spawnSync(resolveSystemFfmpeg(), ["-y", "-v", "error", ...args], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`ffmpeg failed: ${r.stderr}`);
}

function ffTest(name: string, fn: () => void): void {
  if (process.platform === "win32") test.skip(`${name} (win32)`, fn);
  else if (!contactSheet.hasSystemFfmpeg()) test.skip(`${name} (no-system-ffmpeg)`, fn);
  else test(name, fn);
}

function sha(b: Buffer | string): string {
  return crypto.createHash("sha256").update(b).digest("hex");
}

function writeJson(file: string, value: unknown): string {
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + "\n");
  return file;
}

/** The names under a folder, each folder and file, in walking order. */
function tree(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string, pre: string): void => {
    for (const n of fs.readdirSync(d).sort()) {
      out.push(pre + n);
      if (fs.statSync(path.join(d, n)).isDirectory()) walk(path.join(d, n), `${pre}${n}/`);
    }
  };
  walk(dir, "");
  return out;
}

// ── a film spec made in the test ─────────────────────────────────────────────────────────

type Any = Record<string, any>;
const LAYOUT = "The parking bays are in straight rows side by side";
const STILL_TAIL = "no licence plate is visible on any car; no brand logos, badges or readable text anywhere";
const GIVER = { id: "giver-car", role: "giver", colour: "white", body: "hatchback" };
/** The one made-up person of the film: the seeker, whose reference still is still-p1. */
const SEEKER = { id: "p1", role: "seeker", name: "Example Seeker", ref_still: "still-p1" };

/**
 * A film spec that passes film:spec check: the place reference of the car park is still-clip-a;
 * four clips: clip-a shows the giver's car in the car park, clip-b an empty bay outside it,
 * clip-p the person p1 in the car park, clip-o the giver's car outside it.
 */
function filmSpec(): Any {
  const noCar = { scene: "no-car", place: "car-park", cars: [], people: [], price_usd: 0.04 };
  const clip = (id: string, withCar: boolean, place: string, people: string[] = []): Any => ({
    id,
    start_still: `still-${id}`,
    place,
    cars: withCar ? [GIVER.id] : [],
    people,
    prompt: withCar
      ? `One continuous shot from the passenger footwell: the door opens into the clear space beside the car; the giver's car is a white hatchback. ${LAYOUT}. No text on screen.`
      : `One continuous shot from the passenger footwell of an empty bay. ${LAYOUT}. No text on screen.`,
    seconds: 5,
    model: "made-up-model",
    price_usd: 0.25,
  });
  const personPrompt = "Photorealistic portrait of a person in a plain jacket against a plain wall, soft daylight, portrait format.";
  return {
    schema: "film-spec/1",
    film: { slug: "made-up-film", width: 720, height: 1280, fps: 30, max_seconds: 20 },
    budget: { ledger: "made-up-spend.jsonl", cap_usd: 2, reserve_usd: 0.1 },
    beats: [{ n: 1, kind: "card", seconds: 2, line: "line-1" }],
    lines: [{ id: "line-1", words: "The car waits.", language: "en", voice: "made-up-voice" }],
    captions: [],
    cars: [GIVER],
    car_park: { layout: "straight-rows" },
    place_refs: { "car-park": { still: "still-clip-a" } },
    cast: [SEEKER],
    // the place reference still-clip-a and still-clip-b in the car park; the start still of clip-o and the reference of p1 outside it
    stills: [
      ...[0, 1].map((i) => ({ ...noCar, id: `still-clip-${i === 0 ? "a" : "b"}`, prompt: `Photorealistic empty walkway of an indoor car park, soft daylight, portrait format. ${LAYOUT}. ${STILL_TAIL}` })),
      { ...noCar, id: "still-clip-o", place: "other", prompt: `Photorealistic empty walkway outside a car park, soft daylight, portrait format. ${STILL_TAIL}` },
      { ...noCar, id: SEEKER.ref_still, place: "other", people: [SEEKER.id], prompt: `${personPrompt} ${STILL_TAIL}` },
    ],
    clips: [
      clip("clip-a", true, "car-park"),
      clip("clip-b", false, "other"),
      { ...clip("clip-p", false, "car-park", [SEEKER.id]), start_still: SEEKER.ref_still, prompt: `One continuous shot: a figure in a plain jacket waves from the far row. ${LAYOUT}. No text on screen.` },
      clip("clip-o", true, "other"),
    ],
    screens: [],
    facts: [],
  };
}

interface World {
  root: string;
  spec: string;
  /** The still look folder: the passing records of still-clip-a (the place reference) and still-p1 (the reference of p1). */
  look: string;
  /** The reference stills as flat colours: the place reference dark, the person red. */
  file: { place: string; cast: string };
}

let world: World | null = null;

/** A flat PNG still of 96 x 160 made by ffmpeg. */
function stillPng(dir: string, name: string, colour: string): string {
  const file = path.join(dir, name);
  ff(["-f", "lavfi", "-i", `color=c=${colour}:s=96x160:r=10:d=0.2`, "-frames:v", "1", file]);
  return file;
}

/** The made-up film once: its spec, its two reference stills, and their passing records in a look folder. */
function theWorld(): World {
  if (world !== null) return world;
  const root = tmp("world");
  const spec = writeJson(path.join(root, "film-spec.json"), filmSpec());
  expect(checkFilmSpec(JSON.parse(fs.readFileSync(spec, "utf8")))).toEqual([]);
  const file = { place: stillPng(root, "place.png", "0x101010"), cast: stillPng(root, "cast.png", "0xE02020") };
  const look = path.join(root, "look");
  fs.mkdirSync(look);
  const yes = writeJson(path.join(root, "yes.json"), { S1: "yes", S2: "yes", S3: "yes", S4: "yes", S5: "yes", S6: "yes", S7: "yes", S8: "yes", S9: "yes" });
  for (const [item, still] of [["still-clip-a", file.place], ["still-p1", file.cast]] as const) {
    const r = sl.ackLook(sl.parseAckArgs(["ack", "--still", still, "--spec", spec, "--item", item, "--scene", "no-car", "--answers", yes, "--by", "made-up-looker", "--out", look]));
    expect([item, r.code, r.err]).toEqual([item, 0, ""]);
  }
  world = { root, spec, look, file };
  return world;
}

/** The reference flags of the clip `item`: the look folder, the place file for a car-park clip, and the file of p1. */
function refArgs(item: string, w: World = theWorld(), look: string = w.look): string[] {
  const inPark = item !== "clip-b" && item !== "clip-o";
  return [...(inPark ? ["--still-look", look, "--place-ref", w.file.place] : []), ...(item === "clip-p" ? ["--cast-ref", `p1=${w.file.cast}`] : [])];
}

// ── a sheet made once, shared by the ack cases ───────────────────────────────────────────

interface Sheeted {
  root: string;
  clip: string;
  sha: string;
  spec: string;
  out: string;
  sidecar: Any;
}

let sharedA: Sheeted | null = null;
let sharedB: Sheeted | null = null;
let sharedP: Sheeted | null = null;
let sharedO: Sheeted | null = null;

/** A 3 s 10 fps flat clip and the sheet of one item of the spec, made by the real command once. */
function sheetOnce(item: "clip-a" | "clip-b" | "clip-p" | "clip-o"): Sheeted {
  const cached = { "clip-a": sharedA, "clip-b": sharedB, "clip-p": sharedP, "clip-o": sharedO }[item];
  if (cached !== null) return cached;
  const root = tmp("sheet");
  const clip = path.join(root, `${item}.mp4`);
  ff(["-f", "lavfi", "-i", "color=c=0x008080:s=240x400:r=10:d=3", "-c:v", "libx264", "-pix_fmt", "yuv420p", clip]);
  const spec = writeJson(path.join(root, "film-spec.json"), filmSpec());
  const out = path.join(root, "out");
  fs.mkdirSync(out);
  const r = sheet(clip, spec, item, out);
  if (r.code !== 0) throw new Error(`the shared sheet of ${item} failed: ${r.err}`);
  const shaOf = sha(fs.readFileSync(clip));
  const s: Sheeted = { root, clip, sha: shaOf, spec, out, sidecar: JSON.parse(fs.readFileSync(path.join(out, `${shaOf}.clipsheet.json`), "utf8")) };
  if (item === "clip-a") sharedA = s;
  else if (item === "clip-b") sharedB = s;
  else if (item === "clip-p") sharedP = s;
  else sharedO = s;
  return s;
}

/** The sheet command of `item` with the reference flags it needs, and `extra`; a flag in `drop` is left out. */
function sheet(clip: string, spec: string, item: string, out: string, extra: string[] = [], drop: string[] = [], look?: string): CliResult {
  const full = ["sheet", "--clip", clip, "--spec", spec, "--item", item, "--out", out, ...refArgs(item, theWorld(), look ?? theWorld().look), ...extra];
  for (let i = 0; i < full.length; i++) {
    if (drop.includes(full[i])) full.splice(i, 2);
  }
  return runClipLook(full);
}

/** A fresh look folder that holds the sidecar of `s` alone; an ack case writes its record there. */
function freshOut(s: Sheeted): string {
  const out = tmp("ack-out");
  fs.copyFileSync(path.join(s.out, `${s.sha}.clipsheet.json`), path.join(out, `${s.sha}.clipsheet.json`));
  return out;
}

/** The names in a look folder after a refused ack: the sidecar alone, no record. */
function onlySidecar(s: Sheeted, out: string): void {
  expect(fs.readdirSync(out).sort()).toEqual([`${s.sha}.clipsheet.json`]);
}

/**
 * ack of the sheet `s` with `answers` (an object written as JSON, or a raw text) in the look
 * folder `out`. `drop` names a flag the call leaves out; `extra` holds --waive pairs.
 */
function ack(
  s: Sheeted,
  out: string,
  answers: unknown,
  extra: string[] = [],
  over: Record<string, string> = {},
  drop: string[] = [],
): CliResult {
  const file = path.join(s.root, "answers.json");
  fs.writeFileSync(file, typeof answers === "string" ? answers : JSON.stringify(answers));
  const vals: Record<string, string> = {
    "--clip": s.clip,
    "--spec": s.spec,
    "--item": s.sidecar.item,
    "--answers": file,
    "--by": "made-up-looker",
    "--out": out,
    "--still-look": theWorld().look,
    ...over,
  };
  const argv: string[] = [];
  for (const k of Object.keys(vals)) {
    if (drop.includes(k)) continue;
    argv.push(k, vals[k]);
  }
  return runClipLook(["ack", ...argv, ...extra]);
}

function refused(r: CliResult, code: string): void {
  expect(r.code).toBe(2);
  expect(r.out).toBe("");
  expect(r.err.split("\n").filter((l) => l !== "")).toEqual([expect.stringMatching(new RegExp(`^${code}\\b`))]);
}

/** The pixel of a PNG at the fraction fx, fy of its size. */
function pixel(file: string, fx: number, fy: number): [number, number, number] {
  const img = decodePng(fs.readFileSync(file));
  const i = (Math.floor(fy * img.height) * img.width + Math.floor(fx * img.width)) * 4;
  return [img.data[i], img.data[i + 1], img.data[i + 2]];
}

/** The flat colour of the sheet clips (0x008080) and the block colour of the replay clip (0xFF0000), after h264. */
const near = (hex: number, tol: number) => (r: number, g: number, b: number): boolean =>
  Math.abs(r - ((hex >> 16) & 255)) <= tol && Math.abs(g - ((hex >> 8) & 255)) <= tol && Math.abs(b - (hex & 255)) <= tol;
const isTeal = near(0x008080, 14);
const isRed = near(0xff0000, 40);

// ── (2) the frame times ──────────────────────────────────────────────────────────────────

describe("clip:look frame times", () => {
  const cases: [number, number][] = [
    [1, 10],
    [5, 24],
    [10.2, 30],
  ];
  for (const [d, f] of cases) {
    test(`(2) frame times of a ${d} s clip at ${f} fps: first 0, last ${d} - 1/${f}, increasing, no gap above ${MAX_GAP_S} s, at least ${MIN_FRAMES} times`, () => {
      const t = frameTimes(d, f);
      expect(t.length).toBeGreaterThanOrEqual(MIN_FRAMES);
      expect(t.length).toBe(Math.max(MIN_FRAMES, Math.ceil((d - 1 / f) / MAX_GAP_S) + 1));
      expect(t[0]).toBe(0);
      expect(t[t.length - 1]).toBeCloseTo(d - 1 / f, 6);
      for (let i = 1; i < t.length; i++) {
        expect(t[i]).toBeGreaterThan(t[i - 1]);
        expect(t[i] - t[i - 1]).toBeLessThanOrEqual(MAX_GAP_S + 1e-9);
      }
    });
  }

  test("(2b) a frame rate of 0 or not a number, and a length not above one frame, give no frame times", () => {
    expect(frameTimes(3, 0)).toEqual([]);
    expect(frameTimes(3, NaN)).toEqual([]);
    expect(frameTimes(0.1, 10)).toEqual([]);
    expect(frameTimes(NaN, 24)).toEqual([]);
    expect(frameTimes(0.2, 10).length).toBeGreaterThanOrEqual(MIN_FRAMES); // one frame interval past one frame
  });

  test("(2c) the sheet grid: 8 frames give 3 columns and 3 rows, 9 give 3 and 3, 16 give 4 and 4", () => {
    expect(sheetGrid(8)).toEqual({ cols: 3, rows: 3 });
    expect(sheetGrid(9)).toEqual({ cols: 3, rows: 3 });
    expect(sheetGrid(16)).toEqual({ cols: 4, rows: 4 });
  });
});

// ── (5) the version and the doc ──────────────────────────────────────────────────────────

describe("clip:look checklist version", () => {
  test("(5) the exported version is the first 12 hex of the sha256 of the line texts joined by LF; seven lines, C1 to C7", () => {
    expect(CLIP_LINES.map((l) => l.id)).toEqual(["C1", "C2", "C3", "C4", "C5", "C6", "C7"]);
    expect(CLIP_LINES.map((l) => l.na)).toEqual(["car-only", "car-only", "place", "none", "car-only", "people", "bays"]);
    // C3, C6 and C7 hold the words of S7, S8 and S9, as literals
    const byId = Object.fromEntries(CLIP_LINES.map((l) => [l.id, l.text])) as Record<string, string>;
    expect(byId.C3).toBe("The place matches the place reference frame shown beside it: same floor, walls, light and bay layout.");
    expect(byId.C6).toBe("Each person matches the character reference shown beside them: same face, hair, body shape and clothes.");
    expect(byId.C7).toBe("Every parking bay in view is taken by a car (no empty bay), and the pillars match the place reference frame (same count and paint).");
    expect(byId.C3).toBe(sl.PLACE_LINE_TEXT);
    expect(byId.C6).toBe(sl.PEOPLE_LINE_TEXT);
    expect(byId.C7).toBe(sl.BAYS_LINE_TEXT);
    expect(CLIP_CHECKLIST_VERSION).toMatch(/^[0-9a-f]{12}$/);
    const computed = crypto.createHash("sha256").update(CLIP_LINES.map((l) => l.text).join("\n"), "utf8").digest("hex").slice(0, 12);
    expect(CLIP_CHECKLIST_VERSION).toBe(computed);
  });

  test("(5b) a list with one word of one line changed gives another version", () => {
    const changed = CLIP_LINES.map((l, i) => (i === 1 ? { ...l, text: l.text.replace("colour", "color") } : l));
    expect(changed[1].text).not.toBe(CLIP_LINES[1].text);
    expect(checklistVersion(changed)).toMatch(/^[0-9a-f]{12}$/);
    expect(checklistVersion(changed)).not.toBe(CLIP_CHECKLIST_VERSION);
    expect(checklistVersion([...CLIP_LINES].reverse())).not.toBe(CLIP_CHECKLIST_VERSION); // the order counts
    expect(checklistVersion()).toBe(CLIP_CHECKLIST_VERSION);
  });

  test("(5c) docs/getspace-clip-look.md holds each line text, the na marks, the version, MIN_FRAMES and MAX_GAP_S", () => {
    const doc = fs.readFileSync(DOC, "utf8").replace(/\r\n/g, "\n");
    expect(doc).toContain(`checklist version \`${CLIP_CHECKLIST_VERSION}\``);
    for (const l of CLIP_LINES) {
      expect(doc).toContain(`| ${l.id} | ${l.na} | ${l.text} |`);
    }
    expect(doc).toContain(`MIN_FRAMES = ${MIN_FRAMES}`);
    expect(doc).toContain(`MAX_GAP_S = ${MAX_GAP_S}`);
  });
});

// ── the verdict of the gate, on content ──────────────────────────────────────────────────

describe("clip:look verdict on content", () => {
  const SHA = "ab".repeat(32);
  /** The verdict of a record `over` writes over the passing one, in a fresh look folder. */
  const verdictOf = (over: Record<string, unknown>, lines = CLIP_LINES): ReturnType<typeof checkClipLook> => {
    const dir = tmp("verdict");
    writeClipLook(dir, SHA, over);
    return checkClipLook(dir, SHA, lines);
  };

  test("(6v) no look folder, a folder without the record, a file that is not JSON, a record for another clip: missing", () => {
    expect(checkClipLook(undefined, SHA)).toEqual({ state: "missing", detail: expect.any(String) });
    expect(checkClipLook(tmp("no-record"), SHA).state).toBe("missing");
    const notJson = tmp("not-json");
    fs.writeFileSync(path.join(notJson, `${SHA}.cliplook.json`), "not json\n");
    expect(checkClipLook(notJson, SHA).state).toBe("missing");
    const dir = tmp("other-clip");
    writeClipLook(dir, "cd".repeat(32));
    expect(checkClipLook(dir, SHA).state).toBe("missing");
    // the record of another clip in the folder does not pass for this one, and vice versa
    expect(checkClipLook(dir, "cd".repeat(32))).toEqual({ state: "ok", version: CLIP_CHECKLIST_VERSION });
  });

  test("(6w) the record the fixture writes passes; the faults of content each give missing, naming the fault", () => {
    expect(passingClipLook(SHA).checklist_version).toBe(CLIP_CHECKLIST_VERSION);
    expect(verdictOf({})).toEqual({ state: "ok", version: CLIP_CHECKLIST_VERSION });
    const faults: [string, Record<string, unknown>, RegExp][] = [
      ["another schema", { schema: "clip-look/3" }, /another schema/],
      ["another clip", { clip_sha256: "cd".repeat(32) }, /another clip/],
      ["no person", { by: "  " }, /names no person/],
      ["no time", { time: "" }, /holds no time/],
      ["frame rate 0", { fps: 0 }, /frame rate 0/],
      ["length of one frame", { duration_s: 1 / 24 }, /not above one frame/],
      ["two frame times", { frame_times: [0, 3.958333], frame_sha256: ["ab".repeat(32), "cd".repeat(32)] }, /frame times are not the \d+ times/],
      ["a frame sha256 short", { frame_sha256: (passingClipLook(SHA).frame_sha256 as string[]).slice(1) }, /one sha256 per frame time/],
      ["a frame sha256 not hex", { frame_sha256: (passingClipLook(SHA).frame_sha256 as string[]).map((h, i) => (i === 0 ? `zz${h.slice(2)}` : h)) }, /one sha256 per frame time/],
      ["a no", { answers: { ...YES_ALL, C1: "no" } }, /line C1: the answer "no"/],
      ["na on C4", { answers: { ...YES_ALL, C4: "na" } }, /line C4: na is taken on a line that is not car-only/],
      ["na on C1 with a car", { cars: [GIVER], answers: { ...YES_ALL, C1: "na" } }, /line C1: na is taken on an item that shows a car/],
      ["an unknown line", { answers: { ...YES_ALL, C8: "yes" } }, /line C8 is not a line/],
      ["a waived entry with no reason", { answers: { ...YES_ALL, C4: "waived" }, waived: [{ line: "C4", by: "made-up looker", reason: "" }] }, /line C4: the waive holds no reason/],
      ["a waived entry with no by name", { answers: { ...YES_ALL, C4: "waived" }, waived: [{ line: "C4", by: "", reason: "made-up reason" }] }, /line C4: the waive holds no by name/],
      ["waived with no waive", { answers: { ...YES_ALL, C4: "waived" }, waived: [] }, /line C4: waived with no waive/],
      ["a waive on a line answered yes", { answers: YES_ALL, waived: [{ line: "C4", by: "made-up looker", reason: "made-up reason" }] }, /line C4: a waive is given but the answer is yes/],
    ];
    for (const [named, over, fault] of faults) {
      const v = verdictOf(over);
      expect([named, v.state]).toEqual([named, "missing"]);
      expect([named, (v as { detail: string }).detail]).toEqual([named, expect.stringMatching(fault)]);
    }
    // na on the three car-only lines passes for an item with no car, and a waiver passes with a name and a reason
    expect(verdictOf({ answers: NA_CAR })).toEqual({ state: "ok", version: CLIP_CHECKLIST_VERSION });
    // na on C3, C6 and C7 passes for a clip of place other with no person
    expect(verdictOf({ answers: NA_OTHER })).toEqual({ state: "ok", version: CLIP_CHECKLIST_VERSION });
    // a clip of the car park with a person and their reference passes; na on its C6 refuses
    expect(verdictOf({ place: "car-park", place_ref_sha256: "ab".repeat(32), people: ["p1"], cast_ref_sha256: { p1: "cd".repeat(32) }, answers: { ...YES_ALL, C6: "na" } }).state).toBe("missing");
    expect(verdictOf({ place: "car-park", place_ref_sha256: "ab".repeat(32), people: ["p1"], cast_ref_sha256: { p1: "cd".repeat(32) } })).toEqual({ state: "ok", version: CLIP_CHECKLIST_VERSION });
    expect(
      verdictOf({ answers: { ...YES_ALL, C4: "waived" }, waived: [{ line: "C4", by: "made-up looker", reason: "made-up reason" }] }),
    ).toEqual({ state: "ok", version: CLIP_CHECKLIST_VERSION });
  });

  test("(8) hostile clip-look/2: na on C3 with place car-park refuses clip-not-looked", () => {
    const v = verdictOf({ place: "car-park", place_ref_sha256: "ab".repeat(32), answers: { ...YES_ALL, C3: "na" } });
    expect(v.state).toBe("missing");
    expect((v as { detail: string }).detail).toMatch(/line C3: na is taken on a shot with a place reference/);
  });

  test("(8) hostile clip-look/2: na on C7 with place car-park refuses clip-not-looked", () => {
    const v = verdictOf({ place: "car-park", place_ref_sha256: "ab".repeat(32), answers: { ...YES_ALL, C7: "na" } });
    expect(v.state).toBe("missing");
    expect((v as { detail: string }).detail).toMatch(/line C7: na is taken on a car-park shot/);
  });

  test("(8) hostile clip-look/2: na on C6 with people refuses clip-not-looked", () => {
    const v = verdictOf({ people: ["p1"], cast_ref_sha256: { p1: "cd".repeat(32) }, answers: { ...YES_ALL, C6: "na" } });
    expect(v.state).toBe("missing");
    expect((v as { detail: string }).detail).toMatch(/line C6: na is taken on a shot with a person to match/);
  });

  test("(8) hostile clip-look/2: place car-park with a null place_ref_sha256 refuses clip-not-looked", () => {
    const v = verdictOf({ place: "car-park" });
    expect(v.state).toBe("missing");
    expect((v as { detail: string }).detail).toMatch(/car-park shot holds no place reference/);
  });

  test("(8) hostile clip-look/2: place other with a non-null place_ref_sha256 refuses clip-not-looked", () => {
    const v = verdictOf({ place: "other", place_ref_sha256: "ab".repeat(32) });
    expect(v.state).toBe("missing");
    expect((v as { detail: string }).detail).toMatch(/place other holds a place reference/);
  });

  test("(8) hostile clip-look/2: no film refuses clip-not-looked", () => {
    const v = verdictOf({ film: "" });
    expect(v.state).toBe("missing");
    expect((v as { detail: string }).detail).toMatch(/names no film/);
  });

  test("(8) hostile clip-look/2: people not a list refuses clip-not-looked", () => {
    const v = verdictOf({ people: "p1" });
    expect(v.state).toBe("missing");
    expect((v as { detail: string }).detail).toMatch(/list of distinct ids/);
  });

  test("(8) hostile clip-look/2: cast_ref_sha256 {} with one person refuses clip-not-looked", () => {
    const v = verdictOf({ people: ["p1"] });
    expect(v.state).toBe("missing");
    expect((v as { detail: string }).detail).toMatch(/do not match its people/);
  });

  test("(6s) a record of another checklist version is stale, before its content is read", () => {
    expect(verdictOf({ checklist_version: "000000000000" })).toEqual({ state: "stale", recordVersion: "000000000000", oldSchema: false, judged: CLIP_CHECKLIST_VERSION });
    expect(verdictOf({ checklist_version: "000000000000", answers: { C1: "no" } })).toEqual({ state: "stale", recordVersion: "000000000000", oldSchema: false, judged: CLIP_CHECKLIST_VERSION });
    // under the lines with one word changed the current record reads as stale
    const changed = CLIP_LINES.map((l, i) => (i === 1 ? { ...l, text: l.text.replace("colour", "color") } : l));
    const dir = tmp("old-lines");
    writeClipLook(dir, SHA);
    expect(checkClipLook(dir, SHA, changed)).toEqual({ state: "stale", recordVersion: CLIP_CHECKLIST_VERSION, oldSchema: false, judged: checklistVersion(changed) });
    expect(clipLookRecordFault(passingClipLook(SHA), SHA)).toBeNull();
  });

  test("(6sa) a clip-look/1 record, or one of the four lines C1, C2, C4, C5, reads as stale with that version", () => {
    const four = checklistVersion(
      ["No car door or other moving part touches another car, a pillar or a wall in any frame.", "Each car keeps the colour and body the film spec gives it in every frame.", "No logo, badge, readable text or readable licence plate shows, and no real person is shown, in any frame.", "Every car body stays whole in every frame: nothing shows through it and no part is missing."].map(
        (text, i) => ({ id: ["C1", "C2", "C4", "C5"][i], text, na: "car-only" as const }),
      ),
    );
    expect(four).toBe("b583f9a1dcea");
    expect(verdictOf({ schema: "clip-look/1", checklist_version: four, answers: { C1: "yes", C2: "yes", C4: "yes", C5: "yes" } })).toEqual({ state: "stale", recordVersion: four, oldSchema: true, judged: CLIP_CHECKLIST_VERSION });
    expect(verdictOf({ schema: "clip-look/1", checklist_version: four, answers: { C1: "no" } })).toEqual({ state: "stale", recordVersion: four, oldSchema: true, judged: CLIP_CHECKLIST_VERSION });
    expect(verdictOf({ schema: "clip-look/1", checklist_version: undefined })).toEqual({ state: "stale", recordVersion: "clip-look/1", oldSchema: true, judged: CLIP_CHECKLIST_VERSION });
    expect(clipLookRefusal("ai", SHA, { state: "stale", recordVersion: four, oldSchema: false, judged: CLIP_CHECKLIST_VERSION })?.detail).toContain(four);
  });

  test("(6sb) a clip-look/1 record is named by its schema in the clip-look-stale detail, with no checklist version: the current version, absent, empty, blanks, a number, the four-line version", () => {
    const OLD = `source ai sha256=${SHA}: its clip look record is of the old schema clip-look/1, this code reads clip-look/2; look at the clip again and ack it under the current lines`;
    expect(OLD).not.toContain(CLIP_CHECKLIST_VERSION);
    const held: [string, unknown][] = [
      ["the current version", CLIP_CHECKLIST_VERSION],
      ["absent", undefined],
      ["an empty string", ""],
      ["three blanks", "   "],
      ["the number 5", 5],
      ["the four-line version", "b583f9a1dcea"],
    ];
    for (const [named, version] of held) {
      const v = verdictOf({ schema: "clip-look/1", checklist_version: version });
      const r = clipLookRefusal("ai", SHA, v);
      // the verdict keeps the version the record holds; the schema name when it holds none
      expect([named, v]).toEqual([named, { state: "stale", recordVersion: typeof version === "string" && version.trim() !== "" ? version : "clip-look/1", oldSchema: true, judged: CLIP_CHECKLIST_VERSION }]);
      expect([named, r?.code, r?.detail]).toEqual([named, "clip-look-stale", OLD]);
    }
  });

  test("(6sc) a record of another checklist version is named by its version and the current one in the clip-look-stale detail: 000000000000, and the text clip-look/1 as a version of a clip-look/2 record", () => {
    const tail = "; look at the clip again and ack it under the current lines";
    const other = verdictOf({ checklist_version: "000000000000" });
    expect(other).toEqual({ state: "stale", recordVersion: "000000000000", oldSchema: false, judged: CLIP_CHECKLIST_VERSION });
    expect(clipLookRefusal("ai", SHA, other)?.detail).toBe(`source ai sha256=${SHA}: its clip look record holds checklist version 000000000000, this code holds ${CLIP_CHECKLIST_VERSION}${tail}`);
    // the text of the old schema name in the version field of a clip-look/2 record is a version, not a schema
    const named = verdictOf({ checklist_version: "clip-look/1" });
    expect(named).toEqual({ state: "stale", recordVersion: "clip-look/1", oldSchema: false, judged: CLIP_CHECKLIST_VERSION });
    expect(clipLookRefusal("ai", SHA, named)?.detail).toBe(`source ai sha256=${SHA}: its clip look record holds checklist version clip-look/1, this code holds ${CLIP_CHECKLIST_VERSION}${tail}`);
  });

  test("(6sd) a record of the current version judged under lines with one word changed: the detail names the record's version and the judged one, each once", () => {
    const changed = CLIP_LINES.map((l, i) => (i === 1 ? { ...l, text: l.text.replace("colour", "color") } : l));
    const judged = checklistVersion(changed);
    expect(judged).not.toBe(CLIP_CHECKLIST_VERSION);
    const dir = tmp("old-lines");
    writeClipLook(dir, SHA);
    const detail = clipLookRefusal("ai", SHA, checkClipLook(dir, SHA, changed))?.detail;
    const times = (text: string | undefined, part: string): number => (text === undefined ? -1 : text.split(part).length - 1);
    expect([times(detail, CLIP_CHECKLIST_VERSION), times(detail, judged)]).toEqual([1, 1]);
    expect(detail).toBe(`source ai sha256=${SHA}: its clip look record holds checklist version ${CLIP_CHECKLIST_VERSION}, this code holds ${judged}; look at the clip again and ack it under the current lines`);
  });

  test("(6x) a hand record with a huge duration_s refuses clip-not-looked without throwing RangeError", () => {
    const v = verdictOf({ duration_s: 1e12 });
    expect(v.state).toBe("missing");
    expect((v as { detail: string }).detail).toMatch(/frame times are not/);
  });

  test("(6y) a record with no checklist_version reads as clip-not-looked, not clip-look-stale", () => {
    const dir = tmp("no-version");
    const rec = passingClipLook(SHA) as Record<string, unknown>;
    delete rec.checklist_version;
    fs.writeFileSync(path.join(dir, `${SHA}.cliplook.json`), `${JSON.stringify(rec, null, 2)}\n`);
    const v = checkClipLook(dir, SHA);
    expect(v.state).toBe("missing");
    expect((v as { detail: string }).detail).toMatch(/checklist version/);
  });

  test("(6z) a record whose cars is not an array refuses clip-not-looked even with na on C1/C2/C5", () => {
    for (const cars of [null, "none", {}, undefined]) {
      const dir = tmp("bad-cars");
      const rec = { ...passingClipLook(SHA), answers: NA_CAR, cars } as Record<string, unknown>;
      if (cars === undefined) delete rec.cars;
      fs.writeFileSync(path.join(dir, `${SHA}.cliplook.json`), `${JSON.stringify(rec, null, 2)}\n`);
      const v = checkClipLook(dir, SHA);
      expect(v.state).toBe("missing");
      expect((v as { detail: string }).detail).toMatch(/cars list/);
    }
  });
});

// ── (1) the sheet verb ───────────────────────────────────────────────────────────────────

describe("clip:look sheet", () => {
  test("(1) package.json holds the script line", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(REPO, "package.json"), "utf8")) as { scripts: Record<string, string> };
    expect(pkg.scripts["clip:look"]).toBe("tsx tools/clipLook.ts");
    expect(fs.existsSync(path.join(REPO, "tools", "clipLook.ts"))).toBe(true);
  });

  test("(1) the made-up film spec passes film:spec check", () => {
    expect(checkFilmSpec(filmSpec())).toEqual([]);
    const bad = filmSpec();
    bad.schema = "film-spec/2";
    expect(checkFilmSpec(bad).length).toBeGreaterThan(0);
  });

  ffTest("(1) sheet on a 3 s 10 fps clip exits 0 and writes the three outputs; the sidecar holds the clip sha256, duration_s, fps, the N frame times, one sha256 per frame, the item and its cars", () => {
    const s = sheetOnce("clip-a");
    expect(Object.keys(s.sidecar).sort()).toEqual(
      ["cars", "cast_ref_sha256", "clip_sha256", "duration_s", "film", "fps", "frame_sha256", "frame_times", "grid", "item", "people", "place", "place_ref_sha256", "schema", "tile"].sort(),
    );
    expect(s.sidecar.schema).toBe(CLIP_SHEET_SCHEMA);
    expect(s.sidecar.clip_sha256).toBe(s.sha);
    expect(s.sidecar.duration_s).toBe(3);
    expect(s.sidecar.fps).toBe(10);
    // the reference fields of a clip of the car park with no person
    expect(s.sidecar).toMatchObject({ film: "made-up-film", place: "car-park", place_ref_sha256: sha(fs.readFileSync(theWorld().file.place)), people: [], cast_ref_sha256: {} });
    const times = frameTimes(3, 10);
    expect(times).toHaveLength(MIN_FRAMES);
    expect(s.sidecar.frame_times).toEqual(times);
    const framesDir = path.join(s.out, `${s.sha}.frames`);
    const names = fs.readdirSync(framesDir).sort();
    expect(names).toHaveLength(times.length);
    expect(names.filter((n) => n.endsWith(".png"))).toHaveLength(times.length);
    expect(s.sidecar.frame_sha256).toEqual(names.map((n) => sha(fs.readFileSync(path.join(framesDir, n)))));
    expect(s.sidecar.item).toBe("clip-a");
    expect(s.sidecar.cars).toEqual([{ id: "giver-car", colour: "white", body: "hatchback" }]);
    expect(fs.readdirSync(s.out).sort()).toEqual([`${s.sha}.clipsheet.json`, `${s.sha}.frames`, `${s.sha}.place.png`, `${s.sha}.sheet.png`].sort());
    // each frame is a PNG of the clip size on the flat colour; the sheet picture tiles them
    for (const n of names) {
      const img = decodePng(fs.readFileSync(path.join(framesDir, n)));
      expect([img.width, img.height]).toEqual([240, 400]);
      expect(countMatching(img, { sx: 0, sy: 0, sw: 1, sh: 1 }, isTeal)).toBeGreaterThan((240 * 400) / 2);
    }
    const sheet = decodePng(fs.readFileSync(path.join(s.out, `${s.sha}.sheet.png`)));
    const { cols, rows } = sheetGrid(times.length);
    expect(s.sidecar.grid).toEqual({ cols, rows });
    expect(sheet.width).toBe(cols * SHEET_TILE_WIDTH);
    expect(sheet.height).toBe(rows * s.sidecar.tile.height);
  });

  /** A look folder for one refused sheet run. */
  const newOut = (): string => tmp("sheet-out");

  ffTest("(1) a text file as the clip refuses clip-unreadable and writes nothing", () => {
    const root = tmp("text");
    const clip = path.join(root, "not-a-video.mp4");
    fs.writeFileSync(clip, "made-up text, not a video\n");
    const out = newOut();
    const r = sheet(clip, theWorld().spec, "clip-a", out);
    refused(r, "clip-unreadable");
    expect(fs.readdirSync(out)).toEqual([]);
  });

  ffTest("(1) a clip with no video stream (sound only) refuses clip-unreadable and writes nothing", () => {
    const root = tmp("audio-only");
    const clip = path.join(root, "sound.mp4");
    ff(["-f", "lavfi", "-i", "sine=frequency=440:duration=1", "-c:a", "aac", clip]);
    const out = newOut();
    const r = sheet(clip, theWorld().spec, "clip-a", out);
    refused(r, "clip-unreadable");
    expect(fs.readdirSync(out)).toEqual([]);
  });

  ffTest("(1) a one-frame clip, whose length is not above one frame, refuses clip-unreadable and writes nothing", () => {
    const root = tmp("one-frame");
    const clip = path.join(root, "one-frame.mp4");
    ff(["-f", "lavfi", "-i", "color=c=0x008080:s=240x400:r=10:d=0.1", "-frames:v", "1", "-c:v", "libx264", "-pix_fmt", "yuv420p", clip]);
    const out = newOut();
    const r = sheet(clip, theWorld().spec, "clip-a", out);
    refused(r, "clip-unreadable");
    expect(fs.readdirSync(out)).toEqual([]);
  });

  ffTest("(1) a clip whose header names three seconds but whose data stops early: ffmpeg gives fewer than N frames, clip-unreadable, and the frames of the run stay out of --out", () => {
    const root = tmp("cut-short");
    const full = path.join(root, "full.mp4");
    ff(["-f", "lavfi", "-i", "color=c=0x008080:s=240x400:r=10:d=3", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart", full]);
    const bytes = fs.readFileSync(full);
    const clip = path.join(root, "cut-short.mp4");
    fs.writeFileSync(clip, bytes.subarray(0, Math.floor(bytes.length * 0.4))); // the index (moov) is in front; the frames stop early
    const out = newOut();
    const r = sheet(clip, theWorld().spec, "clip-a", out);
    refused(r, "clip-unreadable");
    expect(fs.readdirSync(out)).toEqual([]);
  });

  ffTest("(1) a second sheet into the same --out refuses sheet-exists and leaves the first as it was", () => {
    const s = sheetOnce("clip-a");
    const before = tree(s.out);
    const r = sheet(s.clip, s.spec, "clip-a", s.out);
    refused(r, "sheet-exists");
    expect(tree(s.out)).toEqual(before);
  });

  ffTest("(1) a leftover .<sha>.frames.part folder refuses sheet-exists and writes nothing", () => {
    const s = sheetOnce("clip-a");
    const out = newOut();
    const part = path.join(out, `.${s.sha}.frames.part`);
    fs.mkdirSync(part);
    const before = tree(out);
    const r = sheet(s.clip, s.spec, "clip-a", out);
    refused(r, "sheet-exists");
    expect(tree(out)).toEqual(before);
  });

  ffTest("(1) --out inside a repo refuses out-inside-repo", () => {
    const work = tmp("work");
    fs.mkdirSync(path.join(work, ".git"));
    const out = path.join(work, "look");
    fs.mkdirSync(out);
    const r = sheet("made-up.mp4", theWorld().spec, "clip-a", out);
    refused(r, "out-inside-repo");
    expect(fs.readdirSync(out)).toEqual([]);
  });

  ffTest("(1) a missing flag refuses usage", () => {
    const out = newOut();
    refused(sheet("made-up.mp4", theWorld().spec, "clip-a", out, [], ["--item"]), "usage");
    refused(sheet("made-up.mp4", theWorld().spec, "clip-a", out, [], ["--out"]), "usage"); // --out without a value
    refused(runClipLook(["ack", "--clip", "made-up.mp4"]), "usage");
    refused(runClipLook(["look", "--clip", "made-up.mp4"]), "usage"); // no such verb
    expect(fs.readdirSync(out)).toEqual([]);
  });

  ffTest("(1) a spec that film:spec check refuses gives spec-invalid", () => {
    const root = tmp("bad-spec");
    const clip = path.join(root, "clip.mp4");
    ff(["-f", "lavfi", "-i", "color=c=0x008080:s=240x400:r=10:d=3", "-c:v", "libx264", "-pix_fmt", "yuv420p", clip]);
    const bad = filmSpec();
    bad.clips[0].prompt = "A door opens.";
    expect(checkFilmSpec(bad).length).toBeGreaterThan(0);
    const spec = writeJson(path.join(root, "film-spec.json"), bad);
    const out = newOut();
    const r = sheet(clip, spec, "clip-a", out);
    refused(r, "spec-invalid");
    // a spec file that is not JSON is refused the same way
    const notJson = path.join(root, "not-json.json");
    fs.writeFileSync(notJson, "{ not json");
    refused(sheet(clip, notJson, "clip-a", out), "spec-invalid");
    expect(fs.readdirSync(out)).toEqual([]);
  });

  ffTest("(1) an --item that is not a clips[] id of the spec refuses usage", () => {
    const root = tmp("no-item");
    const clip = path.join(root, "clip.mp4");
    ff(["-f", "lavfi", "-i", "color=c=0x008080:s=240x400:r=10:d=3", "-c:v", "libx264", "-pix_fmt", "yuv420p", clip]);
    const out = newOut();
    const r = sheet(clip, theWorld().spec, "still-clip-a", out);
    refused(r, "usage");
    expect(fs.readdirSync(out)).toEqual([]);
  });

  test("(1) no system ffmpeg refuses ffmpeg-missing and writes nothing", () => {
    const before = contactSheet.hasSystemFfmpeg();
    const mock = jest.spyOn(contactSheet, "hasSystemFfmpeg").mockReturnValue(false);
    try {
      const root = tmp("no-ffmpeg");
      const spec = writeJson(path.join(root, "film-spec.json"), filmSpec());
      const out = path.join(root, "look");
      fs.mkdirSync(out);
      const r = runClipLook(["sheet", "--clip", path.join(root, "clip.mp4"), "--spec", spec, "--item", "clip-b", "--out", out]);
      refused(r, "ffmpeg-missing");
      expect(fs.readdirSync(out)).toEqual([]);
    } finally {
      mock.mockRestore();
    }
    expect(contactSheet.hasSystemFfmpeg()).toBe(before);
  });

  ffTest("(1) the sidecar of an item with no car holds cars: []", () => {
    const s = sheetOnce("clip-b");
    expect(s.sidecar.item).toBe("clip-b");
    expect(s.sidecar.cars).toEqual([]);
    expect(s.sidecar).toMatchObject({ place: "other", place_ref_sha256: null, people: [], cast_ref_sha256: {} });
    // a clip of place other with people: [] needs none of the reference flags and writes neither reference picture
    expect(fs.readdirSync(s.out).some((n) => n.endsWith(".place.png") || n.endsWith(".cast.png"))).toBe(false);
  });
});

// ── (3) the door replay ──────────────────────────────────────────────────────────────────

describe("a71 replay", () => {
  ffTest("a71 replay: a door that touches mid clip shows on the sheet", () => {
    const root = tmp("replay");
    const clip = path.join(root, "replay.mp4");
    // one flat colour for 4 s at 10 fps, a block of a second colour from 1.5 s up to (not including) 2.2 s:
    // a made-up stand-in for the door that swung into the next car mid clip
    ff([
      "-f",
      "lavfi",
      "-i",
      "color=c=0x0000FF:s=240x400:r=10:d=4",
      "-vf",
      "drawbox=x=72:y=152:w=96:h=96:color=0xFF0000:t=fill:enable='gte(t,1.5)*lt(t,2.2)'",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      clip,
    ]);
    const spec = writeJson(path.join(root, "film-spec.json"), filmSpec());
    const out = path.join(root, "out");
    fs.mkdirSync(out);
    const r = sheet(clip, spec, "clip-a", out);
    expect(r.err).toBe("");
    expect(r.code).toBe(0);
    const shaOf = sha(fs.readFileSync(clip));
    const sidecar = JSON.parse(fs.readFileSync(path.join(out, `${shaOf}.clipsheet.json`), "utf8")) as Any;
    const times: number[] = sidecar.frame_times;
    expect(sidecar.fps).toBe(10);
    expect(times.length).toBeGreaterThanOrEqual(9); // 4 s at 10 fps: L 3.9 s, no gap above 0.5 s
    // the frame a time shows: the first frame at or after it, frame k at k / 10 s; the block is on frames 15 to 21
    const showsBlock = (timeS: number): boolean => {
      const k = Math.ceil(timeS * 10 - 1e-6);
      return k >= 15 && k <= 21;
    };
    expect(times.filter(showsBlock).length).toBeGreaterThanOrEqual(2);
    expect(showsBlock(times[0])).toBe(false);
    expect(showsBlock(times[times.length - 1])).toBe(false);

    const framesDir = path.join(out, `${shaOf}.frames`);
    const names = fs.readdirSync(framesDir).sort();
    expect(names).toHaveLength(times.length);
    const redPixels = (buf: Buffer, region: { sx: number; sy: number; sw: number; sh: number }): number => countMatching(decodePng(buf), region, isRed);
    const counts = names.map((n, i) => {
      const c = redPixels(fs.readFileSync(path.join(framesDir, n)), { sx: 0, sy: 0, sw: 1, sh: 1 });
      // a frame with the block holds a good part of its 96x96; a frame without it holds next to none
      expect([times[i], c > (96 * 96) / 2]).toEqual([times[i], showsBlock(times[i])]);
      return c;
    });
    expect(counts[0]).toBeLessThan(50);
    expect(counts[counts.length - 1]).toBeLessThan(50);

    const sheetImg = decodePng(fs.readFileSync(path.join(out, `${shaOf}.sheet.png`)));
    const { cols, rows } = sheetGrid(times.length);
    expect([sheetImg.width, sheetImg.height]).toEqual([cols * SHEET_TILE_WIDTH, rows * sidecar.tile.height]);
    const tileRed = (i: number): number => redPixels(fs.readFileSync(path.join(out, `${shaOf}.sheet.png`)), { sx: (i % cols) / cols, sy: Math.floor(i / cols) / rows, sw: 1 / cols, sh: 1 / rows });
    for (let i = 0; i < times.length; i++) {
      const c = tileRed(i);
      expect([times[i], c > 8000]).toEqual([times[i], showsBlock(times[i])]);
    }
    // the tile in the middle of the clip holds the block colour; the first and the last tile do not
    const middle = times.findIndex((t) => t >= 1.5 && t < 2.2);
    expect(middle).toBeGreaterThan(0);
    expect(middle).toBeLessThan(times.length - 1);
  });
});

// ── (4) the ack verb ─────────────────────────────────────────────────────────────────────

describe("clip:look ack", () => {
  ffTest("(4) ack after sheet with yes on C1 to C7 exits 0 and writes the record with the sheet fields, the version, the answers, by and time", () => {
    const s = sheetOnce("clip-a");
    const out = freshOut(s);
    const r = ack(s, out, YES_ALL);
    expect(r.err).toBe("");
    expect(r.code).toBe(0);
    const file = path.join(out, `${s.sha}.cliplook.json`);
    // the line names the record (the out folder is printed as its real path)
    expect(r.out.startsWith("clip-look: wrote ")).toBe(true);
    expect(r.out).toContain(`${s.sha}.cliplook.json`);
    expect(r.out).toContain(`clip-sha256=${s.sha}`);
    const rec = JSON.parse(fs.readFileSync(file, "utf8")) as Any;
    expect(rec.schema).toBe(CLIP_LOOK_SCHEMA);
    expect(rec.clip_sha256).toBe(s.sha);
    for (const k of ["duration_s", "fps", "frame_times", "frame_sha256", "item", "cars", "film", "place", "place_ref_sha256", "people", "cast_ref_sha256"]) {
      expect(rec[k]).toEqual(s.sidecar[k]);
    }
    expect(rec.checklist_version).toBe(CLIP_CHECKLIST_VERSION);
    expect(rec.answers).toEqual(YES_ALL);
    expect(rec.waived).toEqual([]);
    expect(rec.by).toBe("made-up-looker");
    expect(new Date(rec.time).toISOString()).toBe(rec.time);
    expect(fs.readdirSync(out).sort()).toEqual([`${s.sha}.cliplook.json`, `${s.sha}.clipsheet.json`]);
  });

  ffTest("(4) no clipsheet.json for the clip sha256 in --out refuses sheet-missing", () => {
    const s = sheetOnce("clip-a");
    const out = tmp("ack-no-sheet");
    const r = ack(s, out, YES_ALL);
    refused(r, "sheet-missing");
    expect(fs.readdirSync(out)).toEqual([]);
  });

  ffTest("(4) a clipsheet.json made for another item refuses sheet-missing", () => {
    const s = sheetOnce("clip-a");
    const out = freshOut(s);
    const r = ack(s, out, YES_ALL, [], { "--item": "clip-b" });
    refused(r, "sheet-missing");
    onlySidecar(s, out);
  });

  ffTest("(4) a clipsheet.json made for the item with other cars than the spec gives it now refuses sheet-missing", () => {
    const s = sheetOnce("clip-a");
    const out = freshOut(s);
    const other = filmSpec();
    other.clips[0] = { ...other.clips[1], id: "clip-a", start_still: "still-clip-a" }; // clip-a now shows no car
    expect(checkFilmSpec(other)).toEqual([]);
    const spec = writeJson(path.join(s.root, "film-spec-no-car.json"), other);
    const r = ack(s, out, YES_ALL, [], { "--spec": spec });
    refused(r, "sheet-missing");
    onlySidecar(s, out);
  });

  ffTest("(4) an answers file that is not JSON refuses usage", () => {
    const s = sheetOnce("clip-a");
    const out = freshOut(s);
    refused(ack(s, out, "{ not json"), "usage");
    onlySidecar(s, out);
  });

  ffTest("(4) an answers file that is not an object refuses usage", () => {
    const s = sheetOnce("clip-a");
    const out = freshOut(s);
    refused(ack(s, out, ["yes", "yes", "yes", "yes"]), "usage");
    onlySidecar(s, out);
  });

  ffTest("(4) an answers file that holds a value that is not a string refuses usage", () => {
    const s = sheetOnce("clip-a");
    const out = freshOut(s);
    refused(ack(s, out, { ...YES_ALL, C1: true }), "usage");
    onlySidecar(s, out);
  });

  ffTest("(4) --by absent refuses usage", () => {
    const s = sheetOnce("clip-a");
    const out = freshOut(s);
    refused(ack(s, out, YES_ALL, [], {}, ["--by"]), "usage");
    onlySidecar(s, out);
  });

  ffTest("(4) --by blank refuses usage", () => {
    const s = sheetOnce("clip-a");
    const out = freshOut(s);
    refused(ack(s, out, YES_ALL, [], { "--by": "   " }), "usage");
    onlySidecar(s, out);
  });

  /** The ack cases that refuse look-not-passed for the line named: [the case, the answers, the extra flags, the line]. */
  const NOT_PASSED: [string, unknown, string[], string][] = [
    ["a no", { ...YES_ALL, C1: "no" }, [], "C1"],
    ["a blank", { ...YES_ALL, C2: "  " }, [], "C2"],
    ["a missing line", { C1: "yes", C2: "yes", C3: "yes", C4: "yes", C6: "yes", C7: "yes" }, [], "C5"],
    ["an unknown line id", { ...YES_ALL, C8: "yes" }, [], "C8"],
    ["na on C4", { ...YES_ALL, C4: "na" }, [], "C4"],
    ["na on C1 for an item with a car", { ...YES_ALL, C1: "na" }, [], "C1"],
    ["na on C2 for an item with a car", { ...YES_ALL, C2: "na" }, [], "C2"],
    ["na on C5 for an item with a car", { ...YES_ALL, C5: "na" }, [], "C5"],
    ["waived with no --waive for the line", { ...YES_ALL, C4: "waived" }, [], "C4"],
    ["a --waive with no --reason", { ...YES_ALL, C4: "waived" }, ["--waive", "C4"], "C4"],
    ["a --waive with a blank --reason", { ...YES_ALL, C4: "waived" }, ["--waive", "C4", "--reason", " "], "C4"],
    ["a --waive for a line not answered waived", YES_ALL, ["--waive", "C4", "--reason", "made-up reason"], "C4"],
  ];
  for (const [named, answers, extra, line] of NOT_PASSED) {
    ffTest(`(4) ${named} refuses look-not-passed naming ${line}, and writes no record`, () => {
      const s = sheetOnce("clip-a");
      const out = freshOut(s);
      const r = ack(s, out, answers, extra);
      refused(r, "look-not-passed");
      expect(r.err).toContain(`line ${line}`);
      onlySidecar(s, out);
    });
  }

  ffTest("(4) na on C1, C2, C5 for an item with cars: [] passes", () => {
    const s = sheetOnce("clip-b");
    expect(s.sidecar.cars).toEqual([]);
    const out = freshOut(s);
    const r = ack(s, out, NA_CAR);
    expect(r.err).toBe("");
    expect(r.code).toBe(0);
    const rec = JSON.parse(fs.readFileSync(path.join(out, `${s.sha}.cliplook.json`), "utf8")) as Any;
    expect(rec.answers).toEqual(NA_CAR);
    expect(rec.cars).toEqual([]);
  });

  ffTest("(4) --waive C4 --reason <text> with waived on C4 passes; the record holds the line, by and reason", () => {
    const s = sheetOnce("clip-a");
    const out = freshOut(s);
    const r = ack(s, out, { ...YES_ALL, C4: "waived" }, ["--waive", "C4", "--reason", "made-up text on screen, accepted"]);
    expect(r.err).toBe("");
    expect(r.code).toBe(0);
    const rec = JSON.parse(fs.readFileSync(path.join(out, `${s.sha}.cliplook.json`), "utf8")) as Any;
    expect(rec.answers).toEqual({ ...YES_ALL, C4: "waived" });
    expect(rec.waived).toEqual([{ line: "C4", by: "made-up-looker", reason: "made-up text on screen, accepted" }]);
    // the record the ack wrote passes the verdict of the gate
    expect(checkClipLook(out, s.sha)).toEqual({ state: "ok", version: CLIP_CHECKLIST_VERSION });
  });
});

// ── the refusal text of the gate ─────────────────────────────────────────────────────────

describe("clip:look refusal text", () => {
  test("the refusal names the source id and its sha256, and the code of the verdict", () => {
    const missing = clipLookRefusal("ai", "ab".repeat(32), { state: "missing", detail: "no look folder was named" });
    expect(missing?.code).toBe("clip-not-looked");
    expect(missing?.detail).toContain(`source ai sha256=${"ab".repeat(32)}`);
    const stale = clipLookRefusal("ai", "ab".repeat(32), { state: "stale", recordVersion: "000000000000", oldSchema: false, judged: CLIP_CHECKLIST_VERSION });
    expect(stale?.code).toBe("clip-look-stale");
    expect(stale?.detail).toContain("000000000000");
    expect(clipLookRefusal("ai", "ab".repeat(32), { state: "ok", version: CLIP_CHECKLIST_VERSION })).toBeNull();
  });
});

// ── A70: C3, C6 and C7 beside the references ─────────────────────────────────────────────

describe("A70 clip look beside the references", () => {
  const DARK = near(0x101010, 16);
  /** A fresh 3 s 10 fps flat teal clip. */
  const flatClip = (): string => {
    const clip = path.join(tmp("clip"), "clip.mp4");
    ff(["-f", "lavfi", "-i", "color=c=0x008080:s=240x400:r=10:d=3", "-c:v", "libx264", "-pix_fmt", "yuv420p", clip]);
    return clip;
  };
  /** The four parts of a reference picture of a clip: the reference, the first frame, the middle one and the last. */
  const PART_X = [0.12, 0.37, 0.62, 0.87];

  ffTest("sheet of a car-park clip showing p1 writes the place and the cast picture (the reference left of the first, the middle and the last frame) and the sidecar with the reference fields", () => {
    const s = sheetOnce("clip-p");
    const w = theWorld();
    expect(fs.readdirSync(s.out).sort()).toEqual([`${s.sha}.cast.png`, `${s.sha}.clipsheet.json`, `${s.sha}.frames`, `${s.sha}.place.png`, `${s.sha}.sheet.png`].sort());
    // the sheet line prints the cast row before its wrote line
    const again = sheet(s.clip, s.spec, "clip-p", s.out);
    expect(again.err.startsWith("sheet-exists")).toBe(true);
    const place = path.join(s.out, `${s.sha}.place.png`);
    const cast = path.join(s.out, `${s.sha}.cast.png`);
    expect(DARK(...pixel(place, PART_X[0], 0.5))).toBe(true);
    for (const x of PART_X.slice(1)) expect(isTeal(...pixel(place, x, 0.5))).toBe(true);
    expect(isRed(...pixel(cast, PART_X[0], 0.5))).toBe(true);
    for (const x of PART_X.slice(1)) expect(isTeal(...pixel(cast, x, 0.5))).toBe(true);
    expect(s.sidecar).toMatchObject({
      schema: CLIP_SHEET_SCHEMA,
      film: "made-up-film",
      place: "car-park",
      place_ref_sha256: sha(fs.readFileSync(w.file.place)),
      people: ["p1"],
      cast_ref_sha256: { p1: sha(fs.readFileSync(w.file.cast)) },
    });
    // a fresh out folder shows the cast row line
    const out = tmp("clip-p-out");
    const r = sheet(s.clip, s.spec, "clip-p", out);
    expect([r.code, r.err]).toEqual([0, ""]);
    expect(r.out.split("\n")[0]).toBe("cast row 1: p1 Example Seeker");
  });

  interface RefusalCase {
    name: string;
    code: string;
    run: (w: World, clip: string, out: string) => CliResult;
  }
  const args = (w: World, clip: string, item: string, out: string, flags: string[]): string[] => ["sheet", "--clip", clip, "--spec", w.spec, "--item", item, "--out", out, ...flags];
  /** A copy of the look folder of the world with a second still acked as `item`. */
  const lookWithSecond = (w: World, item: string, colour: string): string => {
    const look = tmp("look-second");
    for (const n of fs.readdirSync(w.look)) fs.copyFileSync(path.join(w.look, n), path.join(look, n));
    const file = stillPng(look, `second-${item}.png`, colour);
    expect(sl.ackLook(sl.parseAckArgs(["ack", "--still", file, "--spec", w.spec, "--item", item, "--scene", "no-car", "--answers", path.join(w.root, "yes.json"), "--by", "made-up-looker", "--out", look])).code).toBe(0);
    return look;
  };

  const CASES: RefusalCase[] = [
    { name: "no --place-ref for a clip of the car park", code: "place-ref-flag-missing", run: (w, c, o) => runClipLook(args(w, c, "clip-p", o, ["--still-look", w.look, "--cast-ref", `p1=${w.file.cast}`])) },
    { name: "a place file of other bytes", code: "place-ref-not-looked", run: (w, c, o) => runClipLook(args(w, c, "clip-p", o, ["--still-look", w.look, "--place-ref", w.file.cast, "--cast-ref", `p1=${w.file.cast}`])) },
    { name: "no --still-look record of the place reference", code: "place-ref-not-looked", run: (w, c, o) => runClipLook(args(w, c, "clip-p", o, ["--still-look", tmp("empty-look"), "--place-ref", w.file.place, "--cast-ref", `p1=${w.file.cast}`])) },
    {
      name: "two passing records of the place reference",
      code: "place-ref-ambiguous",
      run: (w, c, o) => runClipLook(args(w, c, "clip-p", o, ["--still-look", lookWithSecond(w, "still-clip-a", "0x303030"), "--place-ref", w.file.place, "--cast-ref", `p1=${w.file.cast}`])),
    },
    { name: "no --cast-ref for p1", code: "cast-ref-flag-missing p1", run: (w, c, o) => runClipLook(args(w, c, "clip-p", o, ["--still-look", w.look, "--place-ref", w.file.place])) },
    { name: "a --cast-ref for a person the clip does not show", code: "usage", run: (w, c, o) => runClipLook(args(w, c, "clip-p", o, ["--still-look", w.look, "--place-ref", w.file.place, "--cast-ref", `p2=${w.file.cast}`])) },
    { name: "the same person twice in --cast-ref", code: "usage", run: (w, c, o) => runClipLook(args(w, c, "clip-p", o, ["--still-look", w.look, "--place-ref", w.file.place, "--cast-ref", `p1=${w.file.cast}`, "--cast-ref", `p1=${w.file.cast}`])) },
    { name: "a --cast-ref value with no =", code: "usage", run: (w, c, o) => runClipLook(args(w, c, "clip-p", o, ["--still-look", w.look, "--place-ref", w.file.place, "--cast-ref", w.file.cast])) },
    { name: "another file given as the reference of p1", code: "cast-ref-not-looked p1", run: (w, c, o) => runClipLook(args(w, c, "clip-p", o, ["--still-look", w.look, "--place-ref", w.file.place, "--cast-ref", `p1=${w.file.place}`])) },
    {
      name: "two passing records of the reference of p1",
      code: "cast-ref-ambiguous p1",
      run: (w, c, o) => runClipLook(args(w, c, "clip-p", o, ["--still-look", lookWithSecond(w, "still-p1", "0x606060"), "--place-ref", w.file.place, "--cast-ref", `p1=${w.file.cast}`])),
    },
    { name: "a --still-look folder that is missing", code: "out-bad", run: (w, c, o) => runClipLook(args(w, c, "clip-p", o, ["--still-look", path.join(w.root, "no-such-look"), "--place-ref", w.file.place, "--cast-ref", `p1=${w.file.cast}`])) },
    {
      name: "a --still-look folder inside a repo",
      code: "out-inside-repo",
      run: (w, c, o) => {
        const work = tmp("repo");
        fs.mkdirSync(path.join(work, ".git"));
        const look = path.join(work, "look");
        fs.mkdirSync(look);
        return runClipLook(args(w, c, "clip-p", o, ["--still-look", look, "--place-ref", w.file.place, "--cast-ref", `p1=${w.file.cast}`]));
      },
    },
    {
      name: "a --item that is a stills[] id",
      code: "usage",
      run: (w, c, o) => runClipLook(args(w, c, "still-p1", o, ["--still-look", w.look, "--place-ref", w.file.place])),
    },
    {
      name: "a spec film:spec check refuses",
      code: "spec-invalid",
      run: (w, c, o) => runClipLook(args(w, c, "clip-p", o, ["--still-look", w.look, "--place-ref", w.file.place, "--cast-ref", `p1=${w.file.cast}`]).map((v, i, a) => (a[i - 1] === "--spec" ? writeJson(path.join(w.root, "bad.json"), { ...filmSpec(), captions: [{ id: "cap-1", text: "Door (opens)" }] }) : v))),
    },
  ];
  for (const c of CASES) {
    ffTest(`clip sheet: ${c.name}: ${c.code}, and nothing written`, () => {
      const w = theWorld();
      const out = tmp("case-out");
      const r = c.run(w, flatClip(), out);
      refused(r, c.code);
      expect(fs.readdirSync(out)).toEqual([]);
    });
  }

  ffTest("clip sheet: a --place-ref or a --cast-ref that is a symlink: usage, and nothing written", () => {
    const w = theWorld();
    const link = (target: string, name: string): string => {
      const p = path.join(w.root, name);
      fs.symlinkSync(target, p);
      return p;
    };
    const out = tmp("case-out");
    refused(runClipLook(args(w, flatClip(), "clip-p", out, ["--still-look", w.look, "--place-ref", link(w.file.place, "place-link.png"), "--cast-ref", `p1=${w.file.cast}`])), "usage");
    refused(runClipLook(args(w, flatClip(), "clip-p", out, ["--still-look", w.look, "--place-ref", w.file.place, "--cast-ref", `p1=${link(w.file.cast, "cast-link.png")}`])), "usage");
    expect(fs.readdirSync(out)).toEqual([]);
  });

  ffTest("clip sheet: a --clip that is a symlink: usage, and nothing written", () => {
    const w = theWorld();
    const link = path.join(w.root, "clip-link.mp4");
    fs.symlinkSync(flatClip(), link);
    const out = tmp("case-out");
    refused(runClipLook(args(w, link, "clip-p", out, ["--still-look", w.look, "--place-ref", w.file.place, "--cast-ref", `p1=${w.file.cast}`])), "usage");
    expect(fs.readdirSync(out)).toEqual([]);
  });

  ffTest("clip sheet: a --still-look folder that is a symlink: out-bad, and nothing written", () => {
    const w = theWorld();
    const link = path.join(w.root, "look-link");
    fs.symlinkSync(w.look, link);
    const out = tmp("case-out");
    refused(runClipLook(args(w, flatClip(), "clip-p", out, ["--still-look", link, "--place-ref", w.file.place, "--cast-ref", `p1=${w.file.cast}`])), "out-bad");
    expect(fs.readdirSync(out)).toEqual([]);
  });

  /** A fresh look folder with the sidecar of `s`, changed by `edit`. */
  const editedOut = (s: Sheeted, edit: (sheet: Record<string, any>) => void): string => {
    const out = freshOut(s);
    const file = path.join(out, `${s.sha}.clipsheet.json`);
    const sheetJson = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, any>;
    edit(sheetJson);
    fs.writeFileSync(file, JSON.stringify(sheetJson));
    return out;
  };

  const MISSING: [string, (s: Sheeted) => CliResult][] = [
    ["a clipsheet.json of another film", (s) => ack(s, editedOut(s, (j) => void (j.film = "other-film")), YES_ALL)],
    ["a clipsheet.json whose people differ from the spec's", (s) => ack(s, editedOut(s, (j) => void (j.people = [])), YES_ALL)],
    ["a clipsheet.json whose place reference sha256 is not the current one", (s) => ack(s, editedOut(s, (j) => void (j.place_ref_sha256 = "ab".repeat(32))), YES_ALL)],
    ["a clipsheet.json whose character reference sha256 is not the current one", (s) => ack(s, editedOut(s, (j) => void (j.cast_ref_sha256 = { p1: "cd".repeat(32) })), YES_ALL)],
    [
      "a second still looked as the reference of p1 after the sheet",
      (s) => {
        const w = theWorld();
        return ack(s, freshOut(s), YES_ALL, [], { "--still-look": lookWithSecond(w, "still-p1", "0x707070") });
      },
    ],
  ];
  for (const [named, run] of MISSING) {
    ffTest(`clip ack with ${named} refuses sheet-missing and writes no record`, () => {
      const s = sheetOnce("clip-p");
      refused(run(s), "sheet-missing");
    });
  }

  ffTest("clip ack of a car-park clip with sidecar place_ref_sha256 null and an empty --still-look refuses sheet-missing and writes no record", () => {
    const s = sheetOnce("clip-a");
    const out = editedOut(s, (j) => void (j.place_ref_sha256 = null));
    const r = ack(s, out, YES_ALL, [], { "--still-look": tmp("empty-still-look") });
    refused(r, "sheet-missing");
    onlySidecar(s, out);
  });

  ffTest("clip ack of an item that needs a reference with no --still-look refuses usage", () => {
    const s = sheetOnce("clip-p");
    refused(ack(s, freshOut(s), YES_ALL, [], {}, ["--still-look"]), "usage");
  });

  ffTest("clip ack: yes on C1 to C7 of the clip of p1 exits 0 and writes a clip-look/2 record with the reference fields", () => {
    const s = sheetOnce("clip-p");
    const out = freshOut(s);
    const r = ack(s, out, YES_ALL);
    expect([r.code, r.err]).toEqual([0, ""]);
    const rec = JSON.parse(fs.readFileSync(path.join(out, `${s.sha}.cliplook.json`), "utf8")) as Any;
    expect(rec.schema).toBe("clip-look/2");
    expect(rec).toMatchObject({ film: "made-up-film", place: "car-park", people: ["p1"], answers: YES_ALL });
    expect(rec.place_ref_sha256).toBe(sha(fs.readFileSync(theWorld().file.place)));
    expect(rec.cast_ref_sha256).toEqual({ p1: sha(fs.readFileSync(theWorld().file.cast)) });
    expect(checkClipLook(out, s.sha)).toEqual({ state: "ok", version: CLIP_CHECKLIST_VERSION });
  });

  /** Each na on the clip of p1 (cars: [], so the car-only rule would let it through) refuses with the full text. */
  const NA_REFUSED: [string, Record<string, string>, string][] = [
    ["C3", { ...YES_ALL, C3: "na" }, "line C3: na is taken on a shot with a place reference"],
    ["C7", { ...YES_ALL, C7: "na" }, "line C7: na is taken on a car-park shot"],
    ["C6", { ...YES_ALL, C6: "na" }, "line C6: na is taken on a shot with a person to match"],
  ];
  for (const [line, answers, text] of NA_REFUSED) {
    ffTest(`clip ack: na on ${line} of a clip of the car park showing p1 refuses look-not-passed with the full text`, () => {
      const s = sheetOnce("clip-p");
      expect(s.sidecar.cars).toEqual([]);
      const out = freshOut(s);
      const r = ack(s, out, answers);
      refused(r, "look-not-passed");
      expect(r.err).toContain(text);
      onlySidecar(s, out);
    });
  }

  /** Each na on a clip with a car (so the car-only rule would refuse it) passes. */
  const NA_PASSES: [string, "clip-a" | "clip-o", Record<string, string>][] = [
    ["C3 and C7 for place other", "clip-o", { ...YES_ALL, C3: "na", C7: "na" }],
    ["C6 for people: []", "clip-a", { ...YES_ALL, C6: "na" }],
  ];
  for (const [named, item, answers] of NA_PASSES) {
    ffTest(`clip ack: na on ${named} passes`, () => {
      const s = sheetOnce(item);
      expect(s.sidecar.cars.length).toBeGreaterThan(0);
      const out = freshOut(s);
      const r = ack(s, out, answers);
      expect([r.code, r.err]).toEqual([0, ""]);
      expect(JSON.parse(fs.readFileSync(path.join(out, `${s.sha}.cliplook.json`), "utf8"))).toMatchObject({ answers });
    });
  }

  ffTest("clip ack: na on C3, C6 and C7 for a clip of place other with people: [] passes with no --still-look", () => {
    const s = sheetOnce("clip-b");
    const out = freshOut(s);
    const r = ack(s, out, NA_OTHER, [], {}, ["--still-look"]);
    expect([r.code, r.err]).toEqual([0, ""]);
    expect(JSON.parse(fs.readFileSync(path.join(out, `${s.sha}.cliplook.json`), "utf8"))).toMatchObject({ schema: "clip-look/2", place: "other", place_ref_sha256: null, people: [], cast_ref_sha256: {}, answers: NA_OTHER });
  });
});
