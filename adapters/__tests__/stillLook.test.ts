/**
 * Row A69 — unit tests for still:look (the sheet and ack verbs) and the look lines. A70
 * (ticket 8b): S7 to S9, still-look/2, the reference sheets and their tie. Made-up values:
 * the rule cases use a PNG or JPEG signature plus a few bytes, drawn here; the sheet cases
 * use flat-colour stills made by the system ffmpeg at test time; look folders live under the
 * OS temp folder. Nothing here reads a key or sends a call.
 */

import { spawnSync } from "child_process";
import * as crypto from "crypto";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import type { CliResult } from "../stillLook";
import { checkFilmSpec } from "../../video/filmSpec";
import * as contactSheet from "../../video/contactSheet";
import { runClipLook } from "../../video/clipLook";
import { decodePng } from "../../video/pngProbe";

type SL = typeof import("../stillLook");

let sl: SL;

beforeAll(() => {
  jest.isolateModules(() => {
    sl = require("../stillLook");
  });
});

jest.setTimeout(120000);

// ── made-up values and helpers ─────────────────────────────────────────────────────────

const REPO = path.resolve(__dirname, "..", "..");
const DOC = path.join(REPO, "docs", "getspace-still-look.md");
const CLIP_DOC = path.join(REPO, "docs", "getspace-clip-look.md");

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPG_SIG = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
const png = (tail = "made-up-a69-png"): Buffer => Buffer.concat([PNG_SIG, Buffer.from(tail)]);
const jpg = (tail = "made-up-a69-jpg"): Buffer => Buffer.concat([JPG_SIG, Buffer.from(tail)]);
const sha = (b: Buffer): string => crypto.createHash("sha256").update(b).digest("hex");
const shaOfFile = (file: string): string => sha(fs.readFileSync(file));

const YES_ALL: Record<string, string> = { S1: "yes", S2: "yes", S3: "yes", S4: "yes", S5: "yes", S6: "yes", S7: "yes", S8: "yes", S9: "yes" };
/** The six line texts of A69, as the old records held them. */
const OLD_LINES = [
  "The driver sits on the right side of the car.",
  "The car is parked in a full row of cars, not alone.",
  "The car door has room to open: no pillar and no car right at it.",
  "No logo, badge or readable text is in the picture.",
  "The car body is whole: nothing shows through it and no part is missing.",
  "No licence plate can be read and no real person is shown.",
];

// Folders made by mkTmp; the afterAll below removes them, also after a failed test.
const MADE_TMP: string[] = [];
function mkTmp(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "a69-look-test-"));
  MADE_TMP.push(d);
  return d;
}
afterAll(() => {
  for (const d of MADE_TMP) fs.rmSync(d, { recursive: true, force: true });
});

function writeJson(file: string, value: unknown): string {
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + "\n");
  return file;
}

function ff(args: string[]): void {
  const r = spawnSync(contactSheet.resolveSystemFfmpeg(), ["-y", "-v", "error", ...args], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`ffmpeg failed: ${r.stderr}`);
}

/** A test that needs the system ffmpeg: skipped, with the reason in the name, when it is missing. */
function ffTest(name: string, fn: jest.ProvidesCallback): void {
  if (process.platform === "win32") test.skip(`${name} (win32)`, fn);
  else if (!contactSheet.hasSystemFfmpeg()) test.skip(`${name} (no-system-ffmpeg)`, fn);
  else test(name, fn);
}

/** A flat-colour PNG still of 96 x 160 made by ffmpeg. */
function stillPng(dir: string, name: string, colour: string): string {
  const file = path.join(dir, name);
  ff(["-f", "lavfi", "-i", `color=c=${colour}:s=96x160:r=10:d=0.2`, "-frames:v", "1", file]);
  return file;
}

/** The pixel of a PNG at the fraction fx, fy of its size. */
function pixel(file: string, fx: number, fy: number): [number, number, number] {
  const img = decodePng(fs.readFileSync(file));
  const i = (Math.floor(fy * img.height) * img.width + Math.floor(fx * img.width)) * 4;
  return [img.data[i], img.data[i + 1], img.data[i + 2]];
}
const near = (hex: number, tol: number) => (p: [number, number, number]): boolean => Math.abs(p[0] - ((hex >> 16) & 255)) <= tol && Math.abs(p[1] - ((hex >> 8) & 255)) <= tol && Math.abs(p[2] - (hex & 255)) <= tol;

function refused(r: CliResult, code: string): void {
  expect(r.code).toBe(2);
  expect(r.out).toBe("");
  expect(r.err.split("\n").filter((l) => l !== "")).toEqual([expect.stringMatching(new RegExp(`^${code}`))]);
}

// ── a plain spec: two stills of place other, so an ack of them needs no sheet ────────────

const TAIL = "no licence plate is visible on any car; no brand logos, badges or readable text anywhere";

/** A spec whose stills are of place other: look-car (scene car) and look-no-car (scene no-car), no person. */
function plainSpec(): Record<string, unknown> {
  return {
    schema: "film-spec/1",
    film: { slug: "plain-film", width: 720, height: 1280, fps: 30, max_seconds: 20 },
    budget: { ledger: "made-up-spend.jsonl", cap_usd: 1, reserve_usd: 0 },
    beats: [{ n: 1, kind: "card", seconds: 2, line: "line-1" }],
    lines: [{ id: "line-1", words: "The car waits.", language: "en", voice: "made-up-voice" }],
    captions: [],
    cars: [{ id: "giver-car", role: "giver", colour: "white", body: "hatchback" }],
    stills: [
      {
        id: "look-car",
        scene: "car",
        place: "other",
        cars: ["giver-car"],
        people: [],
        driver_side: "right",
        pillar_side: "left",
        door_room: "yes",
        prompt:
          "Photorealistic view from the passenger footwell of a parked hatchback, portrait format. The driver sits on the right side of the car " +
          `and the pillar is on the left side of the car; the car door has room to open, and the giver's car is a white hatchback. ${TAIL}.`,
        price_usd: 0.04,
      },
      { id: "look-no-car", scene: "no-car", place: "other", cars: [], people: [], prompt: `Photorealistic plain grey wall in soft daylight, portrait format. ${TAIL}.`, price_usd: 0.04 },
    ],
    clips: [],
    screens: [],
    facts: [],
  };
}

const PLAIN_SPEC = writeJson(path.join(mkTmp(), "plain-spec.json"), plainSpec());

interface Ctx {
  tmp: string;
  out: string;
  still: string;
  answers: string;
  args: (over?: Record<string, string>, extra?: string[]) => string[];
  written: () => string[];
}

/** A look folder, one PNG still and an answers file with yes on each line; the ack is of look-car, scene car. */
function makeCtx(): Ctx {
  const tmp = mkTmp();
  const out = path.join(tmp, "look");
  fs.mkdirSync(out);
  const still = path.join(tmp, "still.png");
  fs.writeFileSync(still, png());
  const answers = path.join(tmp, "answers.json");
  fs.writeFileSync(answers, JSON.stringify(YES_ALL));
  const base: Record<string, string> = { "--still": still, "--spec": PLAIN_SPEC, "--item": "look-car", "--scene": "car", "--answers": answers, "--by": "made-up-looker", "--out": out };
  const args = (over: Record<string, string> = {}, extra: string[] = []): string[] => {
    const full: string[] = ["ack"];
    for (const k of Object.keys(base)) full.push(k, k in over ? over[k] : base[k]);
    return [...full, ...extra];
  };
  const written = (): string[] => fs.readdirSync(out);
  return { tmp, out, still, answers, args, written };
}

/** Take one flag and its value out of an argument list (the flag given as absent). */
function without(argv: string[], flag: string): string[] {
  const i = argv.indexOf(flag);
  if (i < 0) throw new Error(`${flag} is not in the list`);
  return [...argv.slice(0, i), ...argv.slice(i + 2)];
}

async function run(argv: string[]): Promise<CliResult> {
  return sl.runStillLook(argv);
}

/** The ack argument list of one still as an item of a spec, answered by the file `answersFile`. */
function ackArgs(still: string, spec: string, item: string, scene: string, answersFile: string, out: string, extra: string[] = []): string[] {
  return ["ack", "--still", still, "--spec", spec, "--item", item, "--scene", scene, "--answers", answersFile, "--by", "made-up-looker", "--out", out, ...extra];
}

// ── (1) the ack writes a record ────────────────────────────────────────────────────────

describe("a69 still:look ack", () => {
  it("ack writes a record", async () => {
    const ctx = makeCtx();
    const r = await run(ctx.args());
    expect(r.code).toBe(0);
    expect(r.err).toBe("");
    expect(r.out).toContain(`still-sha256=${sha(png())}`);
    const files = ctx.written();
    expect(files).toEqual([`${sha(png())}.look.json`]);
    const text = fs.readFileSync(path.join(ctx.out, files[0]), "utf8");
    expect(text.endsWith("\n")).toBe(true);
    const record = JSON.parse(text) as Record<string, unknown>;
    expect(record).toEqual({
      schema: "still-look/2",
      film: "plain-film",
      item: "look-car",
      still_sha256: sha(png()),
      checklist_version: sl.LOOK_CHECKLIST_VERSION,
      scene: "car",
      place: "other",
      place_ref_sha256: null,
      people: [],
      cast_ref_sha256: {},
      answers: YES_ALL,
      waived: [],
      by: "made-up-looker",
      time: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/), // UTC ISO
    });
    expect(new Date(String(record.time)).toISOString()).toBe(record.time);
    // the script line of package.json runs this tool
    const pkg = JSON.parse(fs.readFileSync(path.join(REPO, "package.json"), "utf8")) as { scripts: Record<string, string> };
    expect(pkg.scripts["still:look"]).toBe("tsx tools/stillLook.ts");
  });

  it("a JPEG still gets its own record, keyed by its sha256", async () => {
    const ctx = makeCtx();
    const still = path.join(ctx.tmp, "still.jpg");
    fs.writeFileSync(still, jpg());
    const r = await run(ctx.args({ "--still": still }));
    expect(r.code).toBe(0);
    expect(ctx.written()).toEqual([`${sha(jpg())}.look.json`]);
  });

  it("no --by: absent or blank refuses usage and writes nothing", async () => {
    for (const label of ["absent", "empty", "blank"]) {
      const ctx = makeCtx();
      const argv = label === "absent" ? without(ctx.args(), "--by") : ctx.args({ "--by": label === "empty" ? "" : "   " });
      const r = await run(argv);
      expect([label, r.code]).toEqual([label, 2]);
      expect([label, r.err.trim().split(/\s+/)[0]]).toEqual([label, "usage"]);
      expect([label, r.err.trim().split("\n").length]).toEqual([label, 1]);
      expect([label, ctx.written()]).toEqual([label, []]);
    }
  });

  it("no --scene: absent, or outside car and no-car, refuses usage and writes nothing", async () => {
    for (const label of ["absent", "empty", "parked", "CAR", "no car"]) {
      const ctx = makeCtx();
      const value: Record<string, string> = { empty: "", parked: "parked", CAR: "CAR", "no car": "no car" };
      const argv = label === "absent" ? without(ctx.args(), "--scene") : ctx.args({ "--scene": value[label] });
      const r = await run(argv);
      expect([label, r.code]).toEqual([label, 2]);
      expect([label, r.err.trim().split(/\s+/)[0]]).toEqual([label, "usage"]);
      expect([label, ctx.written()]).toEqual([label, []]);
    }
  });

  it("ack without --spec, or without --item, refuses usage and writes nothing", async () => {
    const ctx = makeCtx();
    refused(await run(without(ctx.args(), "--spec")), "usage");
    refused(await run(without(ctx.args(), "--item")), "usage");
    expect(ctx.written()).toEqual([]);
  });

  it("--out inside the repo checkout refuses out-inside-repo and writes nothing", async () => {
    const ctx = makeCtx();
    const inside = path.join(REPO, "adapters", "made-up-look-out-a69");
    expect(fs.existsSync(inside)).toBe(false);
    const r = await run(ctx.args({ "--out": inside }));
    expect(r.code).toBe(2);
    expect(r.err.trim().split(/\s+/)[0]).toBe("out-inside-repo");
    expect(fs.existsSync(inside)).toBe(false);
    expect(ctx.written()).toEqual([]);
  });

  it("--out inside another repo (a .git entry above it, or a package.json named content-pipeline) refuses the same way", async () => {
    for (const mark of [".git", "package.json"]) {
      const repo = mkTmp();
      if (mark === ".git") fs.mkdirSync(path.join(repo, ".git"));
      else fs.writeFileSync(path.join(repo, "package.json"), JSON.stringify({ name: "content-pipeline" }));
      const out = path.join(repo, "looks");
      fs.mkdirSync(out);
      const ctx = makeCtx();
      const r = await run(ctx.args({ "--out": out }));
      expect([mark, r.code]).toEqual([mark, 2]);
      expect([mark, r.err.trim().split(/\s+/)[0]]).toEqual([mark, "out-inside-repo"]);
      expect([mark, fs.readdirSync(out)]).toEqual([mark, []]);
    }
  });

  it("a --out that is missing, a file or a symlink refuses and writes nothing", async () => {
    const ctx = makeCtx();
    const missing = path.join(ctx.tmp, "no-such-look-folder");
    const r1 = await run(ctx.args({ "--out": missing }));
    expect(r1.code).toBe(2);
    expect(fs.existsSync(missing)).toBe(false);
    const file = path.join(ctx.tmp, "a-file");
    fs.writeFileSync(file, "x");
    const r2 = await run(ctx.args({ "--out": file }));
    expect(r2.code).toBe(2);
    expect(r2.err.trim().split(/\s+/)[0]).toBe("out-bad");
    // win32 needs admin rights to make a symlink
    if (process.platform !== "win32") {
      const link = path.join(ctx.tmp, "look-link");
      fs.symlinkSync(ctx.out, link);
      const r3 = await run(ctx.args({ "--out": link }));
      expect(r3.code).toBe(2);
      expect(r3.err.trim().split(/\s+/)[0]).toBe("out-bad");
    }
    expect(ctx.written()).toEqual([]);
  });

  it("a text file as the still, and a still that is not readable, exit 2 and write nothing", async () => {
    const ctx = makeCtx();
    const text = path.join(ctx.tmp, "not-an-image.png");
    fs.writeFileSync(text, "just plain text, not an image");
    const r1 = await run(ctx.args({ "--still": text }));
    expect(r1.code).toBe(2);
    expect(r1.out).toBe("");
    expect(r1.err.trim().split("\n").length).toBe(1);
    const missing = path.join(ctx.tmp, "no-such-still.png");
    const r2 = await run(ctx.args({ "--still": missing }));
    expect(r2.code).toBe(2);
    expect(ctx.written()).toEqual([]);
  });

  it("no verb, an unknown verb and a missing flag refuse usage", async () => {
    const ctx = makeCtx();
    for (const argv of [[], ["approve", "--still", ctx.still], without(ctx.args(), "--answers"), [...ctx.args(), "--bogus", "x"]]) {
      const r = await run(argv);
      expect(r.code).toBe(2);
      expect(r.err.trim().split(/\s+/)[0]).toBe("usage");
    }
    expect(ctx.written()).toEqual([]);
  });

  it("an answers file that is not readable, or not JSON, exits 2 and writes nothing", async () => {
    const ctx = makeCtx();
    const r1 = await run(ctx.args({ "--answers": path.join(ctx.tmp, "no-such-answers.json") }));
    expect(r1.code).toBe(2);
    const bad = path.join(ctx.tmp, "bad.json");
    fs.writeFileSync(bad, "{S1: yes}");
    const r2 = await run(ctx.args({ "--answers": bad }));
    expect(r2.code).toBe(2);
    expect(r2.err.trim().split(/\s+/)[0]).toBe("look-not-passed");
    expect(ctx.written()).toEqual([]);
  });
});

// ── (2) the answer values ──────────────────────────────────────────────────────────────

describe("a69 answer values", () => {
  const NO_CAR = "look-no-car";
  const rows: { name: string; answers: Record<string, unknown>; scene: string; item?: string; extra?: string[]; line: string }[] = [
    { name: "a no", answers: { ...YES_ALL, S4: "no" }, scene: "car", line: "S4" },
    { name: "a blank", answers: { ...YES_ALL, S3: "   " }, scene: "car", line: "S3" },
    { name: "a missing line", answers: { S1: "yes", S2: "yes", S3: "yes", S4: "yes", S5: "yes", S6: "yes", S7: "yes", S8: "yes" }, scene: "car", line: "S9" },
    { name: "an unknown line id", answers: { ...YES_ALL, S10: "yes" }, scene: "car", line: "S10" },
    { name: "na on S4", answers: { ...YES_ALL, S4: "na" }, scene: "no-car", item: NO_CAR, line: "S4" },
    { name: "na on S6", answers: { ...YES_ALL, S6: "na" }, scene: "no-car", item: NO_CAR, line: "S6" },
    { name: "na on a car-only line with scene car", answers: { ...YES_ALL, S1: "na" }, scene: "car", line: "S1" },
    { name: "a waived answer with no --waive for that line", answers: { ...YES_ALL, S4: "waived" }, scene: "car", line: "S4" },
    { name: "a --waive with no --reason", answers: { ...YES_ALL, S4: "waived" }, scene: "car", extra: ["--waive", "S4"], line: "S4" },
    { name: "a --waive with a blank --reason", answers: { ...YES_ALL, S4: "waived" }, scene: "car", extra: ["--waive", "S4", "--reason", "  "], line: "S4" },
    { name: "a --waive for a line whose answer is yes", answers: YES_ALL, scene: "car", extra: ["--waive", "S4", "--reason", "made-up reason"], line: "S4" },
    { name: "a --waive for a line whose answer is no", answers: { ...YES_ALL, S2: "no" }, scene: "car", extra: ["--waive", "S2", "--reason", "made-up reason"], line: "S2" },
    { name: "a --waive for an unknown line id", answers: { ...YES_ALL, S10: "waived" }, scene: "car", extra: ["--waive", "S10", "--reason", "made-up reason"], line: "S10" },
  ];
  for (const row of rows) {
    it(`${row.name} refuses look-not-passed naming ${row.line}, and writes no record`, async () => {
      const ctx = makeCtx();
      const answers = path.join(ctx.tmp, "answers-fault.json");
      fs.writeFileSync(answers, JSON.stringify(row.answers));
      const over: Record<string, string> = { "--answers": answers, "--scene": row.scene };
      if (row.item !== undefined) over["--item"] = row.item;
      const r = await run(ctx.args(over, row.extra));
      expect([row.name, r.code]).toEqual([row.name, 2]);
      expect([row.name, r.out]).toEqual([row.name, ""]);
      const err = r.err.trim();
      expect([row.name, err.split("\n").length]).toEqual([row.name, 1]);
      expect([row.name, err.split(/\s+/)[0]]).toEqual([row.name, "look-not-passed"]);
      expect([row.name, new RegExp(`\\b${row.line}\\b`).test(err)]).toEqual([row.name, true]);
      expect([row.name, ctx.written()]).toEqual([row.name, []]);
    });
  }

  it("--scene no-car with na on S1, S2, S3 and S5 and yes on S4, S6 exits 0 and the record holds the scene", async () => {
    const ctx = makeCtx();
    const answers = path.join(ctx.tmp, "answers-no-car.json");
    fs.writeFileSync(answers, JSON.stringify({ S1: "na", S2: "na", S3: "na", S4: "yes", S5: "na", S6: "yes", S7: "na", S8: "na", S9: "na" }));
    const r = await run(ctx.args({ "--answers": answers, "--scene": "no-car", "--item": NO_CAR }));
    expect(r.err).toBe("");
    expect(r.code).toBe(0);
    const record = JSON.parse(fs.readFileSync(path.join(ctx.out, `${sha(png())}.look.json`), "utf8")) as Record<string, unknown>;
    expect(record.scene).toBe("no-car");
    expect(record.answers).toEqual({ S1: "na", S2: "na", S3: "na", S4: "yes", S5: "na", S6: "yes", S7: "na", S8: "na", S9: "na" });
    expect(record.waived).toEqual([]);
  });

  it("an ack whose --scene is not the scene the spec gives the item refuses usage and writes nothing", async () => {
    const ctx = makeCtx();
    const answers = path.join(ctx.tmp, "answers-no-car.json");
    fs.writeFileSync(answers, JSON.stringify({ ...YES_ALL, S1: "na" }));
    refused(await run(ctx.args({ "--answers": answers, "--scene": "no-car" })), "usage"); // look-car is scene car
    expect(ctx.written()).toEqual([]);
  });

  it("--waive S4 with a reason, waived on S4 and yes elsewhere, exits 0 and the record holds the line, the by name and the reason", async () => {
    const ctx = makeCtx();
    const answers = path.join(ctx.tmp, "answers-waived.json");
    fs.writeFileSync(answers, JSON.stringify({ ...YES_ALL, S4: "waived" }));
    const r = await run(ctx.args({ "--answers": answers }, ["--waive", "S4", "--reason", "the grille badge is kept by choice"]));
    expect(r.code).toBe(0);
    const record = JSON.parse(fs.readFileSync(path.join(ctx.out, `${sha(png())}.look.json`), "utf8")) as Record<string, unknown>;
    expect(record.answers).toEqual({ ...YES_ALL, S4: "waived" });
    expect(record.waived).toEqual([{ line: "S4", by: "made-up-looker", reason: "the grille badge is kept by choice" }]);
  });

  it("two waivers are kept in order, each with the by name", async () => {
    const ctx = makeCtx();
    const answers = path.join(ctx.tmp, "answers-two-waived.json");
    fs.writeFileSync(answers, JSON.stringify({ ...YES_ALL, S4: "waived", S6: "waived" }));
    const r = await run(
      ctx.args({ "--answers": answers }, ["--waive", "S6", "--reason", "made-up reason six", "--waive", "S4", "--reason", "made-up reason four"]),
    );
    expect(r.code).toBe(0);
    const record = JSON.parse(fs.readFileSync(path.join(ctx.out, `${sha(png())}.look.json`), "utf8")) as Record<string, unknown>;
    expect(record.waived).toEqual([
      { line: "S6", by: "made-up-looker", reason: "made-up reason six" },
      { line: "S4", by: "made-up-looker", reason: "made-up reason four" },
    ]);
  });

  it("a --waive given twice for one line, and a --reason with no --waive before it, exit 2", async () => {
    const ctx = makeCtx();
    const answers = path.join(ctx.tmp, "answers-waived.json");
    fs.writeFileSync(answers, JSON.stringify({ ...YES_ALL, S4: "waived" }));
    const r1 = await run(ctx.args({ "--answers": answers }, ["--waive", "S4", "--reason", "one", "--waive", "S4", "--reason", "two"]));
    expect(r1.code).toBe(2);
    expect(r1.err.trim().split(/\s+/)[0]).toBe("look-not-passed");
    expect(r1.err).toContain("S4");
    const r2 = await run(ctx.args({}, ["--reason", "no waive before this"]));
    expect(r2.code).toBe(2);
    expect(r2.err.trim().split(/\s+/)[0]).toBe("usage");
    expect(ctx.written()).toEqual([]);
  });
});

// ── (8) the checklist version ──────────────────────────────────────────────────────────

describe("a69 checklist version", () => {
  it("the exported version equals the sha256 the test computes itself from the exported lines", () => {
    expect(sl.LOOK_LINES.map((l) => l.id)).toEqual(["S1", "S2", "S3", "S4", "S5", "S6", "S7", "S8", "S9"]);
    const own = crypto.createHash("sha256").update(sl.LOOK_LINES.map((l) => l.text).join("\n"), "utf8").digest("hex").slice(0, 12);
    expect(sl.LOOK_CHECKLIST_VERSION).toBe(own);
    expect(sl.LOOK_CHECKLIST_VERSION).toMatch(/^[0-9a-f]{12}$/);
    expect(sl.checklistVersion()).toBe(own);
  });

  it("the checklist of other lines gives another version; a record of the old lines does not pass under them", async () => {
    const changed = sl.LOOK_LINES.map((l, i) => (i === 0 ? { ...l, text: l.text.replace("right", "left") } : l));
    const other = sl.checklistVersion(changed);
    expect(other).not.toBe(sl.LOOK_CHECKLIST_VERSION);
    expect(other).toMatch(/^[0-9a-f]{12}$/);
    // the line ids alone, or another order, give other versions too
    expect(sl.checklistVersion(sl.LOOK_LINES.map((l) => ({ ...l, text: l.id })))).not.toBe(sl.LOOK_CHECKLIST_VERSION);
    expect(sl.checklistVersion([...sl.LOOK_LINES].reverse())).not.toBe(sl.LOOK_CHECKLIST_VERSION);
    // a record passes under the lines it was made for, and reads as stale under the changed ones
    const dir = mkTmp();
    const still = path.join(dir, "still.png");
    fs.writeFileSync(still, png("made-up-a69-version"));
    const answers = path.join(dir, "yes.json");
    fs.writeFileSync(answers, JSON.stringify(YES_ALL));
    expect(sl.ackLook(sl.parseAckArgs(ackArgs(still, PLAIN_SPEC, "look-car", "car", answers, dir))).code).toBe(0);
    expect(sl.checkLook(dir, sha(png("made-up-a69-version")))).toEqual({ state: "ok", version: sl.LOOK_CHECKLIST_VERSION });
    expect(sl.checkLook(dir, sha(png("made-up-a69-version")), changed)).toEqual({ state: "stale", oldSchema: false, judged: other, recordVersion: sl.LOOK_CHECKLIST_VERSION });
    // the detail names the version judged, not the one the code holds
    expect(sl.lookRefusal("still", "ab".repeat(32), sl.checkLook(dir, sha(png("made-up-a69-version")), changed))?.message).toBe(
      `look-stale still sha256=${"ab".repeat(32)}: its look record holds checklist version ${sl.LOOK_CHECKLIST_VERSION}, this code holds ${other}; look at it again and ack it under the current lines`,
    );
  });
});

// ── (3) the gate reads the record by content ───────────────────────────────────────────

describe("a69 checkLook", () => {
  function looked(): { dir: string; sha: string } {
    const dir = mkTmp();
    const still = path.join(dir, "still.png");
    fs.writeFileSync(still, png("made-up-a69-gate"));
    const answers = path.join(dir, "yes.json");
    fs.writeFileSync(answers, JSON.stringify(YES_ALL));
    const r = sl.ackLook(sl.parseAckArgs(ackArgs(still, PLAIN_SPEC, "look-car", "car", answers, dir)));
    expect(r.code).toBe(0);
    return { dir, sha: sha(png("made-up-a69-gate")) };
  }
  const fileOf = (dir: string, sha: string): string => path.join(dir, `${sha}.look.json`);

  it("no look folder, a missing folder, a folder with no record and a record that is not JSON read as missing", () => {
    const { dir, sha } = looked();
    expect(sl.checkLook(undefined, sha)).toEqual({ state: "missing" });
    expect(sl.checkLook(path.join(dir, "no-such-look-folder"), sha)).toEqual({ state: "missing" });
    expect(sl.checkLook(mkTmp(), sha)).toEqual({ state: "missing" });
    fs.writeFileSync(fileOf(dir, sha), "not json");
    expect(sl.checkLook(dir, sha)).toEqual({ state: "missing" });
  });

  const answerOf = (r: Record<string, unknown>): Record<string, string> => r.answers as Record<string, string>;
  const handFaults: { name: string; mut: (r: Record<string, unknown>) => void }[] = [
    { name: "a no in the answers", mut: (r) => void (answerOf(r).S4 = "no") },
    { name: "a blank answer", mut: (r) => void (answerOf(r).S2 = "") },
    { name: "a missing line", mut: (r) => void delete answerOf(r).S6 },
    { name: "na on a car-only line with scene car", mut: (r) => void (answerOf(r).S1 = "na") },
    { name: "a bare waived", mut: (r) => void (answerOf(r).S4 = "waived") },
    { name: "a waived entry with no reason", mut: (r) => void Object.assign(r, { answers: { ...YES_ALL, S4: "waived" }, waived: [{ line: "S4", by: "made-up-looker" }] }) },
    { name: "a waived entry with no by name", mut: (r) => void Object.assign(r, { answers: { ...YES_ALL, S4: "waived" }, waived: [{ line: "S4", reason: "made-up reason" }] }) },
    { name: "a waived entry with no answer waived", mut: (r) => void (r.waived = [{ line: "S4", by: "made-up-looker", reason: "made-up reason" }]) },
    { name: "no by name", mut: (r) => void (r.by = "  ") },
    { name: "no time", mut: (r) => void delete r.time },
    { name: "another schema", mut: (r) => void (r.schema = "still-look/3") },
    { name: "another still", mut: (r) => void (r.still_sha256 = "0".repeat(64)) },
    // the reference fields of still-look/2
    { name: "no film", mut: (r) => void delete r.film },
    { name: "no item", mut: (r) => void delete r.item },
    { name: "a place outside the places", mut: (r) => void (r.place = "street") },
    { name: "a place reference in upper case", mut: (r) => void Object.assign(r, { place: "car-park", place_ref_sha256: "AB".repeat(32) }) },
    { name: "a place reference of 63 hex", mut: (r) => void Object.assign(r, { place: "car-park", place_ref_sha256: "a".repeat(63) }) },
    { name: "a duplicate id in people", mut: (r) => void (r.people = ["p1", "p1"]) },
    { name: "people that are not a list", mut: (r) => void (r.people = "p1") },
    { name: "place other with a place reference", mut: (r) => void (r.place_ref_sha256 = "ab".repeat(32)) },
    { name: "character references that differ from the people", mut: (r) => void Object.assign(r, { people: ["p1", "p2"], cast_ref_sha256: { p1: "ab".repeat(32) } }) },
  ];
  for (const f of handFaults) {
    it(`a hand record with ${f.name} reads as missing`, () => {
      const { dir, sha } = looked();
      const record = JSON.parse(fs.readFileSync(fileOf(dir, sha), "utf8")) as Record<string, unknown>;
      f.mut(record);
      fs.writeFileSync(fileOf(dir, sha), JSON.stringify(record));
      expect(sl.checkLook(dir, sha)).toEqual({ state: "missing" });
    });
  }

  /** The na cases of the reference marks on a hand record of scene no-car (so the car-only rule would let the na through). */
  const HOSTILE_NA: { name: string; over: Record<string, unknown>; line: string }[] = [
    { name: "na on S7 in the car park with a place reference", over: { place: "car-park", place_ref_sha256: "ab".repeat(32), answers: { ...YES_ALL, S7: "na" } }, line: "S7" },
    { name: "na on S9 in the car park with a place reference", over: { place: "car-park", place_ref_sha256: "ab".repeat(32), answers: { ...YES_ALL, S9: "na" } }, line: "S9" },
    { name: "na on S9 on the place reference still itself (a null place reference is not enough)", over: { place: "car-park", answers: { ...YES_ALL, S9: "na" } }, line: "S9" },
    { name: "na on S8 with a character reference", over: { people: ["p1"], cast_ref_sha256: { p1: "ab".repeat(32) }, answers: { ...YES_ALL, S8: "na" } }, line: "S8" },
  ];
  for (const c of HOSTILE_NA) {
    it(`a hand record with ${c.name} reads as missing`, () => {
      const dir = mkTmp();
      const bytes = png("made-up-hostile-na");
      fs.writeFileSync(
        path.join(dir, `${sha(bytes)}.look.json`),
        JSON.stringify({
          schema: "still-look/2",
          film: "plain-film",
          item: "look-no-car",
          still_sha256: sha(bytes),
          checklist_version: sl.LOOK_CHECKLIST_VERSION,
          scene: "no-car",
          place: "other",
          place_ref_sha256: null,
          people: [],
          cast_ref_sha256: {},
          answers: YES_ALL,
          waived: [],
          by: "made-up-looker",
          time: "2026-12-03T00:00:00.000Z",
          ...c.over,
        }),
      );
      expect(sl.checkLook(dir, sha(bytes))).toEqual({ state: "missing" });
      expect(sl.recordPasses(JSON.parse(fs.readFileSync(path.join(dir, `${sha(bytes)}.look.json`), "utf8")))).toMatch(new RegExp(`^line ${c.line}: na is taken`));
    });
  }

  it("a hand record of another checklist version reads as stale, with that version", () => {
    const { dir, sha } = looked();
    const record = JSON.parse(fs.readFileSync(fileOf(dir, sha), "utf8")) as Record<string, unknown>;
    record.checklist_version = "000000000000";
    fs.writeFileSync(fileOf(dir, sha), JSON.stringify(record));
    const v = sl.checkLook(dir, sha);
    expect(v).toEqual({ state: "stale", oldSchema: false, judged: sl.LOOK_CHECKLIST_VERSION, recordVersion: "000000000000" });
    expect(sl.lookRefusal("still", "ab".repeat(32), v)?.message).toBe(
      `look-stale still sha256=${"ab".repeat(32)}: its look record holds checklist version 000000000000, this code holds ${sl.LOOK_CHECKLIST_VERSION}; ` +
        "look at it again and ack it under the current lines",
    );
  });

  it("a record of the six lines (still-look/1, or the S1 to S6 version) reads as stale; one of the current lines passes", () => {
    const { dir, sha } = looked();
    const current = JSON.parse(fs.readFileSync(fileOf(dir, sha), "utf8")) as Record<string, unknown>;
    const six = sl.checklistVersion(OLD_LINES.map((text, i) => ({ id: `S${i + 1}`, text, na: "car-only" })));
    expect(six).toBe("36b0a4f49d9b");
    // the record of A69: its schema and its version are the six lines'
    const old = { ...current, schema: "still-look/1", checklist_version: six, answers: Object.fromEntries(Object.entries(YES_ALL).filter(([id]) => Number(id.slice(1)) <= 6)) };
    delete (old as Record<string, unknown>).film;
    fs.writeFileSync(fileOf(dir, sha), JSON.stringify(old));
    expect(sl.checkLook(dir, sha)).toEqual({ state: "stale", oldSchema: true, judged: sl.LOOK_CHECKLIST_VERSION, recordVersion: six });
    // the six-line version under the current schema is stale too
    fs.writeFileSync(fileOf(dir, sha), JSON.stringify({ ...current, checklist_version: six }));
    expect(sl.checkLook(dir, sha)).toEqual({ state: "stale", oldSchema: false, judged: sl.LOOK_CHECKLIST_VERSION, recordVersion: six });
    // a still-look/1 record with no version names its schema
    fs.writeFileSync(fileOf(dir, sha), JSON.stringify({ ...old, checklist_version: undefined }));
    expect(sl.checkLook(dir, sha)).toEqual({ state: "stale", oldSchema: true, judged: sl.LOOK_CHECKLIST_VERSION, recordVersion: "still-look/1" });
    fs.writeFileSync(fileOf(dir, sha), JSON.stringify(current));
    expect(sl.checkLook(dir, sha)).toEqual({ state: "ok", version: sl.LOOK_CHECKLIST_VERSION });
  });

  const OLD_SCHEMA_TEXT =
    `look-stale still sha256=${"ab".repeat(32)}: its look record is of the old schema still-look/1, this code reads still-look/2; ` +
    "look at it again and ack it under the current lines";
  /** The checklist_version of a still-look/1 record: the schema makes it stale whatever it holds. */
  const OLD_SCHEMA_VERSIONS: { name: string; version: () => unknown }[] = [
    { name: "the current checklist version", version: () => sl.LOOK_CHECKLIST_VERSION },
    { name: "no checklist version", version: () => undefined },
    { name: "an empty checklist version", version: () => "" },
    { name: "a blank checklist version", version: () => "   " },
    { name: "a number for its checklist version", version: () => 5 },
    { name: "the S1 to S6 checklist version", version: () => sl.checklistVersion(OLD_LINES.map((text, i) => ({ id: `S${i + 1}`, text, na: "car-only" }))) },
  ];
  for (const c of OLD_SCHEMA_VERSIONS) {
    it(`a still-look/1 record with ${c.name} refuses look-stale naming its schema and no checklist version`, () => {
      const held = c.version();
      const { dir, sha } = looked();
      const record = JSON.parse(fs.readFileSync(fileOf(dir, sha), "utf8")) as Record<string, unknown>;
      fs.writeFileSync(fileOf(dir, sha), JSON.stringify({ ...record, schema: "still-look/1", checklist_version: held }));
      const r = sl.lookRefusal("still", "ab".repeat(32), sl.checkLook(dir, sha));
      expect(r?.code).toBe("look-stale");
      expect(r?.message).toBe(OLD_SCHEMA_TEXT);
      expect(r?.message).not.toContain(sl.LOOK_CHECKLIST_VERSION);
      if (typeof held === "string" && held.trim() !== "") expect(r?.message).not.toContain(held);
    });
  }

  it("a still-look/2 record whose checklist version is the string still-look/1 gets the version text, not the old-schema text", () => {
    const { dir, sha } = looked();
    const record = JSON.parse(fs.readFileSync(fileOf(dir, sha), "utf8")) as Record<string, unknown>;
    record.checklist_version = "still-look/1";
    fs.writeFileSync(fileOf(dir, sha), JSON.stringify(record));
    const r = sl.lookRefusal("still", "ab".repeat(32), sl.checkLook(dir, sha));
    expect(r?.code).toBe("look-stale");
    expect(r?.message).toBe(
      `look-stale still sha256=${"ab".repeat(32)}: its look record holds checklist version still-look/1, this code holds ${sl.LOOK_CHECKLIST_VERSION}; ` +
        "look at it again and ack it under the current lines",
    );
  });

  it("a still-look/1 record of another still reads as missing: the still comes before the schema", () => {
    const { dir, sha } = looked();
    const record = JSON.parse(fs.readFileSync(fileOf(dir, sha), "utf8")) as Record<string, unknown>;
    fs.writeFileSync(fileOf(dir, sha), JSON.stringify({ ...record, schema: "still-look/1", still_sha256: "0".repeat(64) }));
    expect(sl.checkLook(dir, sha)).toEqual({ state: "missing" });
  });

  it("a still-look/2 record with no, a null or a number checklist version reads as stale with code look-stale", () => {
    const { dir, sha } = looked();
    const record = JSON.parse(fs.readFileSync(fileOf(dir, sha), "utf8")) as Record<string, unknown>;
    for (const version of [undefined, null, 5, "", "   "]) {
      fs.writeFileSync(fileOf(dir, sha), JSON.stringify({ ...record, checklist_version: version }));
      const v = sl.checkLook(dir, sha);
      expect(v.state).toBe("stale");
      expect(sl.lookRefusal("still", "ab".repeat(32), v)?.code).toBe("look-stale");
    }
  });

  /** The stale refusal of a still-look/2 record with no checklist version that can be read. */
  const noVersionText = (judged: string): string =>
    `look-stale still sha256=${"ab".repeat(32)}: its look record has no checklist version (field missing, blank or not a string), this code holds ${judged}; ` +
    "look at it again and ack it under the current lines";
  /** printed: what String() made of the value, which the detail must not print as a version. */
  const NO_VERSIONS: { name: string; held: unknown; printed?: string }[] = [
    { name: "no checklist version field", held: undefined },
    { name: "a null checklist version", held: null },
    { name: "a number for its checklist version", held: 5, printed: "version 5" },
    { name: "a boolean for its checklist version", held: true, printed: "version true" },
    { name: "a list for its checklist version", held: ["x"], printed: "version x" },
    { name: "an empty checklist version", held: "" },
    { name: "a blank checklist version", held: "   " },
    { name: "an object for its checklist version", held: {} },
  ];
  for (const c of NO_VERSIONS) {
    it(`a still-look/2 record with ${c.name} reads as stale and the detail says the record has no checklist version`, () => {
      const dir = mkTmp();
      const s = "ab".repeat(32);
      const file = path.join(dir, `${s}.look.json`);
      fs.writeFileSync(file, JSON.stringify({ schema: "still-look/2", still_sha256: s, checklist_version: c.held }));
      // an undefined value leaves the field out of the file
      expect(Object.prototype.hasOwnProperty.call(JSON.parse(fs.readFileSync(file, "utf8")), "checklist_version")).toBe(c.held !== undefined);
      const v = sl.checkLook(dir, s);
      expect(v).toEqual({ state: "stale", oldSchema: false, judged: sl.LOOK_CHECKLIST_VERSION, recordVersion: null });
      const r = sl.lookRefusal("still", s, v);
      expect(r?.code).toBe("look-stale");
      expect(r?.message).toBe(noVersionText(sl.LOOK_CHECKLIST_VERSION));
      for (const raw of ["undefined", "null", "[object Object]", "holds checklist version", " , ", ...(c.printed === undefined ? [] : [c.printed])]) {
        expect(r?.message).not.toContain(raw);
      }
    });
  }

  it("a still-look/2 record with no checklist version field, judged under a changed line, names the version of those lines", () => {
    const changed = sl.LOOK_LINES.map((l, i) => (i === 0 ? { ...l, text: l.text.replace("right", "left") } : l));
    const other = sl.checklistVersion(changed);
    expect(other).toBe("a486dd72f249");
    expect(other).not.toBe(sl.LOOK_CHECKLIST_VERSION);
    const dir = mkTmp();
    const s = "ab".repeat(32);
    fs.writeFileSync(path.join(dir, `${s}.look.json`), JSON.stringify({ schema: "still-look/2", still_sha256: s }));
    const v = sl.checkLook(dir, s, changed);
    expect(v).toEqual({ state: "stale", oldSchema: false, judged: other, recordVersion: null });
    expect(sl.lookRefusal("still", s, v)?.message).toBe(noVersionText(other));
  });

  /** Readable strings that look like what String() makes of a missing value: each is a version of its own. */
  for (const held of ["undefined", "null", "5"]) {
    it(`a still-look/2 record whose checklist version is the string "${held}" gets the version text, not the no-version text`, () => {
      const { dir, sha } = looked();
      const record = JSON.parse(fs.readFileSync(fileOf(dir, sha), "utf8")) as Record<string, unknown>;
      record.checklist_version = held;
      fs.writeFileSync(fileOf(dir, sha), JSON.stringify(record));
      const v = sl.checkLook(dir, sha);
      expect(v).toEqual({ state: "stale", oldSchema: false, judged: sl.LOOK_CHECKLIST_VERSION, recordVersion: held });
      const r = sl.lookRefusal("still", "ab".repeat(32), v);
      expect(r?.code).toBe("look-stale");
      expect(r?.message).toBe(
        `look-stale still sha256=${"ab".repeat(32)}: its look record holds checklist version ${held}, this code holds ${sl.LOOK_CHECKLIST_VERSION}; ` +
          "look at it again and ack it under the current lines",
      );
      expect(r?.message).not.toContain("has no checklist version");
    });
  }

  it("a hand record with yes on each line and a named person passes", () => {
    const dir = mkTmp();
    const base = {
      schema: "still-look/2",
      film: "made-up-film",
      item: "made-up-still",
      still_sha256: "",
      checklist_version: sl.LOOK_CHECKLIST_VERSION,
      scene: "car",
      place: "other",
      place_ref_sha256: null,
      people: [],
      cast_ref_sha256: {},
      answers: YES_ALL,
      waived: [],
      by: "made-up-looker",
      time: "2026-12-03T00:00:00.000Z",
    };
    const write = (over: Record<string, unknown>, tail: string): string => {
      const bytes = png(tail);
      fs.writeFileSync(path.join(dir, `${sha(bytes)}.look.json`), JSON.stringify({ ...base, still_sha256: sha(bytes), ...over }));
      return sha(bytes);
    };
    expect(sl.checkLook(dir, write({}, "made-up-a69-hand-pass"))).toEqual({ state: "ok", version: sl.LOOK_CHECKLIST_VERSION });
    // in the car park, beside its place and its person
    expect(sl.checkLook(dir, write({ scene: "no-car", place: "car-park", place_ref_sha256: "cd".repeat(32), people: ["p1"], cast_ref_sha256: { p1: "ef".repeat(32) }, answers: { ...YES_ALL, S1: "na", S2: "na", S3: "na", S5: "na" } }, "made-up-hand-park"))).toEqual({
      state: "ok",
      version: sl.LOOK_CHECKLIST_VERSION,
    });
    // a person's own reference still: one person, no character reference, na on S8
    expect(sl.checkLook(dir, write({ people: ["p1"], answers: { ...YES_ALL, S8: "na" } }, "made-up-hand-own-ref"))).toEqual({ state: "ok", version: sl.LOOK_CHECKLIST_VERSION });
    // in place other, na on S7, S8 and S9 passes
    expect(sl.checkLook(dir, write({ answers: { ...YES_ALL, S7: "na", S8: "na", S9: "na" } }, "made-up-hand-other"))).toEqual({ state: "ok", version: sl.LOOK_CHECKLIST_VERSION });
  });

  it("the still-not-looked text names --spec <film-spec> --item <still id>", () => {
    const r = sl.lookRefusal("still", "ab".repeat(32), { state: "missing" });
    expect(r?.code).toBe("still-not-looked");
    expect(r?.message).toContain("--spec <film-spec> --item <still id>");
  });
});

// ── (9) the doc and the code agree ─────────────────────────────────────────────────────

describe("a69 doc and code agree", () => {
  it("docs/getspace-still-look.md holds the look line texts, the na marks and the version of the code", () => {
    const doc = fs.readFileSync(DOC, "utf8").replace(/\r\n/g, "\n");
    expect(doc).toContain(`checklist version \`${sl.LOOK_CHECKLIST_VERSION}\``);
    for (const l of sl.LOOK_LINES) {
      expect(doc).toContain(`| ${l.id} | ${l.na} | ${l.text} |`);
    }
  });
});

// ── A70: the lines, the reference sheets and their tie ─────────────────────────────────

const LAYOUT = "the parking bays are in straight rows side by side";

/** A spec of a film in the car park with two made-up people: the place reference s1, the character references r1 and r2. */
function refSpec(): Record<string, any> {
  const still = (id: string, scene: string, place: string, people: string[], prompt: string): Record<string, unknown> => ({
    id,
    scene,
    place,
    cars: [],
    people,
    prompt,
    price_usd: 0.04,
  });
  const park = (words: string): string => `Photorealistic ${words} of an indoor car park, portrait format. The ${LAYOUT}. ${TAIL}.`;
  const person = (words: string): string => `Photorealistic ${words} against a plain wall, portrait format. ${TAIL}.`;
  return {
    schema: "film-spec/1",
    film: { slug: "made-up-film", width: 720, height: 1280, fps: 30, max_seconds: 20 },
    budget: { ledger: "made-up-spend.jsonl", cap_usd: 1, reserve_usd: 0 },
    beats: [{ n: 1, kind: "card", seconds: 2, line: "line-1" }],
    lines: [{ id: "line-1", words: "The car waits.", language: "en", voice: "made-up-voice" }],
    captions: [],
    cars: [],
    car_park: { layout: "straight-rows" },
    place_refs: { "car-park": { still: "s1" } },
    cast: [
      { id: "p1", role: "seeker", name: "Example Seeker", ref_still: "r1" },
      { id: "p2", role: "other", name: "Example Other", ref_still: "r2" },
    ],
    stills: [
      still("s1", "no-car", "car-park", [], park("empty walkway")),
      still("r1", "no-car", "other", ["p1"], person("a figure in a plain jacket")),
      still("r2", "no-car", "other", ["p2"], person("a second figure in a plain coat")),
      still("shot", "no-car", "car-park", ["p1"], park("wide view of the far row")),
      still("shot-two", "no-car", "car-park", ["p1", "p2"], park("wide view of the near row")),
      still("other-shot", "no-car", "other", [], person("an empty street")),
    ],
    clips: [
      {
        id: "clip-a",
        start_still: "s1",
        place: "other",
        cars: [],
        people: [],
        prompt: `One continuous shot of an empty street. No text on screen.`,
        seconds: 5,
        model: "made-up-model",
        price_usd: 0.25,
      },
    ],
    screens: [],
    facts: [],
  };
}

interface World {
  root: string;
  spec: string;
  /** The still look folder: the records of s1, r1 and r2 are acked here. */
  look: string;
  file: Record<string, string>;
}

/** The made-up film as a spec file under another film slug: a record acked under it is of another film. */
const OTHER_FILM = (w: World): string =>
  writeJson(path.join(w.root, "other-film.json"), { ...refSpec(), film: { slug: "other-film", width: 720, height: 1280, fps: 30, max_seconds: 20 } });

/** The made-up film as files: its spec, its seven stills as flat colours, and passing records of s1, r1 and r2. */
function world(): World {
  const root = mkTmp();
  const spec = writeJson(path.join(root, "film-spec.json"), refSpec());
  expect(checkFilmSpec(JSON.parse(fs.readFileSync(spec, "utf8")))).toEqual([]);
  const colours: Record<string, string> = { s1: "0x101010", r1: "0xE02020", r2: "0x2020E0", shot: "0xF0E010", "shot-two": "0x10E090", "other-shot": "0x808080" };
  const file: Record<string, string> = {};
  for (const id of Object.keys(colours)) file[id] = stillPng(root, `${id}.png`, colours[id]);
  const look = path.join(root, "look");
  fs.mkdirSync(look);
  const yes = path.join(root, "yes.json");
  fs.writeFileSync(yes, JSON.stringify(YES_ALL));
  for (const id of ["s1", "r1", "r2"]) {
    const r = sl.ackLook(sl.parseAckArgs(ackArgs(file[id], spec, id, "no-car", yes, look)));
    expect([id, r.code, r.err]).toEqual([id, 0, ""]);
  }
  return { root, spec, look, file };
}

function sheetArgs(w: World, item: string, out: string, extra: string[] = [], drop: string[] = []): string[] {
  const full = ["sheet", "--still", w.file[item], "--spec", w.spec, "--item", item, "--still-look", w.look, "--out", out];
  for (let i = 0; i < full.length; i++) {
    if (drop.includes(full[i])) full.splice(i, 2);
  }
  return [...full, ...extra];
}

const YES_FILE = (w: World): string => writeJson(path.join(w.root, "answers-yes.json"), YES_ALL);

/** The ack of `item` into `out` (a sheet of it is there when the item needs one), with `answers` written as a file; a refusal is a result, as on the command line. */
function ackOf(w: World, item: string, answers: Record<string, string>, out = w.look, extra: string[] = []): CliResult {
  const file = writeJson(path.join(mkTmp(), "answers.json"), answers);
  return sl.runStillLook(ackArgs(w.file[item], w.spec, item, "no-car", file, out, extra));
}

describe("A70 still look lines", () => {
  const S7 = "The place matches the place reference frame shown beside it: same floor, walls, light and bay layout.";
  const S8 = "Each person matches the character reference shown beside them: same face, hair, body shape and clothes.";
  const S9 = "Every parking bay in view is taken by a car (no empty bay), and the pillars match the place reference frame (same count and paint).";

  it("S7, S8 and S9 hold the texts of the record, with their na marks; S1 to S6 keep theirs", () => {
    const byId = Object.fromEntries(sl.LOOK_LINES.map((l) => [l.id, l]));
    expect(byId.S7.text).toBe(S7);
    expect(byId.S8.text).toBe(S8);
    expect(byId.S9.text).toBe(S9);
    expect(sl.PLACE_LINE_TEXT).toBe(S7);
    expect(sl.PEOPLE_LINE_TEXT).toBe(S8);
    expect(sl.BAYS_LINE_TEXT).toBe(S9);
    expect(sl.LOOK_LINES.map((l) => l.na)).toEqual(["car-only", "car-only", "car-only", "none", "car-only", "none", "place", "people", "bays"]);
  });

  it("docs/getspace-still-look.md holds each line with its na mark; docs/runway-tryout.md names that doc with no line count", () => {
    const doc = fs.readFileSync(DOC, "utf8").replace(/\r\n/g, "\n");
    for (const l of sl.LOOK_LINES) expect(doc).toContain(`| ${l.id} | ${l.na} | ${l.text} |`);
    const runway = fs.readFileSync(path.join(REPO, "docs", "runway-tryout.md"), "utf8").replace(/\r\n/g, "\n");
    expect(runway).toContain("docs/getspace-still-look.md");
    expect(runway).not.toContain("The six lines and the answers");
    expect(runway).not.toMatch(/six lines/);
  });

  it("the real person line is in both look docs, word for word", () => {
    const line = 'The "no real person" of C4 and of S6 means no likeness of a real person, living or dead; a made-up cast person is not a real person.';
    for (const file of [DOC, CLIP_DOC]) expect(fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n")).toContain(line);
  });
});

describe("A70 still ack beside the references", () => {
  ffTest("yes on S1 to S9 of a car-park still with a place reference and one person exits 0 and writes a still-look/2 record with the fields of the spec and the sheet", () => {
    const w = world();
    expect(sl.runStillLook(sheetArgs(w, "shot", w.look, ["--place-ref", w.file.s1, "--cast-ref", `p1=${w.file.r1}`])).code).toBe(0);
    const shaOf = shaOfFile(w.file.shot);
    const sheet = JSON.parse(fs.readFileSync(path.join(w.look, `${shaOf}.refsheet.json`), "utf8")) as Record<string, unknown>;
    const r = ackOf(w, "shot", YES_ALL);
    expect([r.code, r.err]).toEqual([0, ""]);
    const record = JSON.parse(fs.readFileSync(path.join(w.look, `${shaOf}.look.json`), "utf8")) as Record<string, unknown>;
    expect(Object.keys(record)).toEqual([
      "schema",
      "film",
      "item",
      "still_sha256",
      "checklist_version",
      "scene",
      "place",
      "place_ref_sha256",
      "people",
      "cast_ref_sha256",
      "answers",
      "waived",
      "by",
      "time",
    ]);
    expect(record).toMatchObject({
      schema: "still-look/2",
      film: "made-up-film",
      item: "shot",
      still_sha256: shaOf,
      checklist_version: sl.LOOK_CHECKLIST_VERSION,
      scene: "no-car",
      place: "car-park",
      place_ref_sha256: shaOfFile(w.file.s1),
      people: ["p1"],
      cast_ref_sha256: { p1: shaOfFile(w.file.r1) },
      answers: YES_ALL,
    });
    expect(record.place_ref_sha256).toBe(sheet.place_ref_sha256);
    expect(record.cast_ref_sha256).toEqual(sheet.cast_ref_sha256);
    expect(sl.checkLook(w.look, shaOf)).toEqual({ state: "ok", version: sl.LOOK_CHECKLIST_VERSION });
  });

  const NO_CAR_ITEM = "shot"; // scene no-car, so the car-only rule alone would let an na through
  const REFUSALS: { name: string; item: string; answers: Record<string, string>; text: string }[] = [
    { name: "na on S7 of a car-park item that is not the place reference", item: NO_CAR_ITEM, answers: { ...YES_ALL, S7: "na" }, text: "line S7: na is taken on a shot with a place reference" },
    { name: "na on S9 of that item", item: NO_CAR_ITEM, answers: { ...YES_ALL, S9: "na" }, text: "line S9: na is taken on a car-park shot" },
    { name: "na on S9 of the place reference still itself", item: "s1", answers: { ...YES_ALL, S9: "na" }, text: "line S9: na is taken on a car-park shot" },
    { name: "na on S8 of an item that shows a person and is not their reference", item: NO_CAR_ITEM, answers: { ...YES_ALL, S8: "na" }, text: "line S8: na is taken on a shot with a person to match" },
  ];
  for (const c of REFUSALS) {
    ffTest(`${c.name} refuses look-not-passed with the full text`, () => {
      const w = world();
      // the ack reads the sheet and the reference records from one folder: --out is the look folder
      const out = w.look;
      if (c.item !== "s1") {
        expect(sl.runStillLook(sheetArgs(w, c.item, out, ["--place-ref", w.file.s1, "--cast-ref", `p1=${w.file.r1}`])).code).toBe(0);
      }
      const r = ackOf(w, c.item, c.answers, out);
      expect([c.name, r.code, r.out]).toEqual([c.name, 2, ""]);
      expect(c.name + " | " + r.err).toContain(c.text);
    });
  }

  const PASSES: { name: string; item: string; answers: Record<string, string> }[] = [
    { name: "na on S7 and S9 for an item of place other", item: "other-shot", answers: { ...YES_ALL, S7: "na", S9: "na" } },
    { name: "na on S7, not S9, for the place reference still", item: "s1", answers: { ...YES_ALL, S7: "na" } },
    { name: "na on S8 for an item with people: []", item: "other-shot", answers: { ...YES_ALL, S8: "na" } },
    { name: "na on S8 for a character reference still", item: "r1", answers: { ...YES_ALL, S8: "na" } },
  ];
  for (const c of PASSES) {
    ffTest(`${c.name} passes`, () => {
      const w = world();
      const r = ackOf(w, c.item, c.answers, w.look);
      expect([c.name, r.code, r.err]).toEqual([c.name, 0, ""]);
    });
  }

  ffTest("an ack with a spec film:spec check refuses (spec-invalid), a missing spec file (input-missing), an --item that is a clips[] id or no id (usage): nothing written", async () => {
    const w = world();
    const out = mkTmp();
    const yes = path.join(w.root, "yes.json");
    const plain = ["ack", "--still", w.file["other-shot"], "--scene", "no-car", "--answers", yes, "--by", "made-up-looker", "--out", out];
    const badSpec = writeJson(path.join(w.root, "bad.json"), { ...refSpec(), lines: [] });
    expect(checkFilmSpec(JSON.parse(fs.readFileSync(badSpec, "utf8"))).length).toBeGreaterThan(0);
    refused(await run([...plain, "--spec", badSpec, "--item", "other-shot"]), "spec-invalid");
    refused(await run([...plain, "--spec", path.join(w.root, "no-such-spec.json"), "--item", "other-shot"]), "input-missing");
    refused(await run([...plain, "--spec", w.spec, "--item", "clip-a"]), "usage");
    refused(await run([...plain, "--spec", w.spec, "--item", "no-such-still"]), "usage");
    expect(fs.readdirSync(out)).toEqual([]);
  });

  ffTest("an ack of a still whose sha256 already has a record of another item, and of another film, refuses look-item-clash", () => {
    const w = world();
    const out = w.look; // the sheet and the ack share the look folder that holds the reference records
    expect(sl.runStillLook(sheetArgs(w, "shot", out, ["--place-ref", w.file.s1, "--cast-ref", `p1=${w.file.r1}`])).code).toBe(0);
    expect(ackOf(w, "shot", YES_ALL, out).code).toBe(0);
    const file = path.join(w.root, "yes.json");
    // the same bytes as another item of the same film
    const otherItem = sl.runStillLook(ackArgs(w.file.shot, w.spec, "shot-two", "no-car", file, out));
    expect(otherItem.code).toBe(2);
    expect(otherItem.err.startsWith("look-item-clash")).toBe(true);
    // the same bytes under another film
    const otherFilm = OTHER_FILM(w);
    const r = sl.runStillLook(ackArgs(w.file.shot, otherFilm, "shot", "no-car", file, out));
    expect(r.code).toBe(2);
    expect(r.err.startsWith("look-item-clash")).toBe(true);
    // the same still, film and item replaces the record
    expect(ackOf(w, "shot", YES_ALL, out).code).toBe(0);
  });
});

describe("A70 still sheet and the reference tie", () => {
  const DARK = near(0x101010, 16);
  const RED = near(0xe02020, 40);
  const LIGHT = near(0xf0e010, 40);

  ffTest("sheet of a car-park still showing p1 writes the place and cast pictures and the refsheet, and prints the cast row", () => {
    const w = world();
    const out = path.join(w.root, "sheet-out");
    fs.mkdirSync(out);
    const r = sl.runStillLook(sheetArgs(w, "shot", out, ["--place-ref", w.file.s1, "--cast-ref", `p1=${w.file.r1}`]));
    expect([r.code, r.err]).toEqual([0, ""]);
    expect(r.out.split("\n")).toEqual(["cast row 1: p1 Example Seeker", expect.stringMatching(/^still-look: wrote .*\.refsheet\.json still-sha256=[0-9a-f]{64}$/), ""]);
    const shaOf = shaOfFile(w.file.shot);
    expect(fs.readdirSync(out).sort()).toEqual([`${shaOf}.cast.png`, `${shaOf}.place.png`, `${shaOf}.refsheet.json`].sort());
    // the place picture: the reference left, the still right; each part holds the colour of its picture
    const placeLeft = pixel(path.join(out, `${shaOf}.place.png`), 0.25, 0.5);
    const placeRight = pixel(path.join(out, `${shaOf}.place.png`), 0.75, 0.5);
    expect(DARK(placeLeft)).toBe(true);
    expect(LIGHT(placeRight)).toBe(true);
    const castLeft = pixel(path.join(out, `${shaOf}.cast.png`), 0.25, 0.5);
    const castRight = pixel(path.join(out, `${shaOf}.cast.png`), 0.75, 0.5);
    expect(RED(castLeft)).toBe(true);
    expect(LIGHT(castRight)).toBe(true);
    const sheet = JSON.parse(fs.readFileSync(path.join(out, `${shaOf}.refsheet.json`), "utf8")) as Record<string, unknown>;
    expect(sheet).toEqual({
      schema: "still-refsheet/1",
      film: "made-up-film",
      item: "shot",
      still_sha256: shaOf,
      place: "car-park",
      place_ref_sha256: shaOfFile(w.file.s1),
      people: ["p1"],
      cast_ref_sha256: { p1: shaOfFile(w.file.r1) },
      cast_rows: [{ id: "p1", name: "Example Seeker" }],
    });
  });

  ffTest("a sheet with two people writes one cast row per person, each with the colour of its reference", () => {
    const w = world();
    const out = path.join(w.root, "sheet-out");
    fs.mkdirSync(out);
    const r = sl.runStillLook(sheetArgs(w, "shot-two", out, ["--place-ref", w.file.s1, "--cast-ref", `p1=${w.file.r1}`, "--cast-ref", `p2=${w.file.r2}`]));
    expect([r.code, r.err]).toEqual([0, ""]);
    expect(r.out.split("\n").filter((l) => l.startsWith("cast row"))).toEqual(["cast row 1: p1 Example Seeker", "cast row 2: p2 Example Other"]);
    const shaOf = shaOfFile(w.file["shot-two"]);
    const castFile = path.join(out, `${shaOf}.cast.png`);
    expect(RED(pixel(castFile, 0.25, 0.25))).toBe(true);
    expect(near(0x2020e0, 40)(pixel(castFile, 0.25, 0.75))).toBe(true);
    expect(near(0x10e090, 40)(pixel(castFile, 0.75, 0.25))).toBe(true);
    expect(near(0x10e090, 40)(pixel(castFile, 0.75, 0.75))).toBe(true);
  });

  /** The reference flags of the item shot: the place reference s1 and the reference of p1. */
  const SHOT_REFS = (w: World): string[] => ["--place-ref", w.file.s1, "--cast-ref", `p1=${w.file.r1}`];

  /** A look folder for one case alone: the records of the world, with `mutate` applied. */
  function ownLook(w: World, mutate?: (records: Record<string, { name: string; record: Record<string, any> }>, look: string) => void): string {
    const look = mkTmp();
    const records: Record<string, { name: string; record: Record<string, any> }> = {};
    for (const n of fs.readdirSync(w.look)) {
      fs.copyFileSync(path.join(w.look, n), path.join(look, n));
      if (n.endsWith(".look.json")) {
        const record = JSON.parse(fs.readFileSync(path.join(look, n), "utf8")) as Record<string, any>;
        records[record.item] = { name: n, record };
      }
    }
    if (mutate) {
      mutate(records, look);
      for (const { name, record } of Object.values(records)) fs.writeFileSync(path.join(look, name), JSON.stringify(record));
    }
    return look;
  }

  /** A flat still of another colour, acked as `item` of `spec` into `look`. */
  function ackAnother(w: World, colour: string, item: string, look: string, spec = w.spec): string {
    const file = stillPng(mkTmp(), `another-${item}.png`, colour);
    expect(sl.ackLook(sl.parseAckArgs(ackArgs(file, spec, item, "no-car", path.join(w.root, "yes.json"), look))).code).toBe(0);
    return file;
  }

  interface RefusalCase {
    name: string;
    code: string;
    run: (w: World, out: string) => CliResult;
  }

  /** Each case is refused with its code, exit 2, and writes nothing into the out folder. */
  const runCases = (cases: RefusalCase[]): void => {
    for (const c of cases) {
      ffTest(`${c.name}: ${c.code}, and nothing written`, () => {
        const w = world();
        const out = path.join(w.root, "case-out");
        fs.mkdirSync(out);
        refused(c.run(w, out), c.code.replace(/ [a-z0-9]+$/, ""));
        expect(fs.readdirSync(out)).toEqual([]);
      });
    }
  };

  runCases([
    { name: "no --place-ref when the item needs one", code: "place-ref-flag-missing", run: (w, out) => sl.runStillLook(sheetArgs(w, "shot", out, ["--cast-ref", `p1=${w.file.r1}`])) },
    { name: "a place file of other bytes", code: "place-ref-not-looked", run: (w, out) => sl.runStillLook(sheetArgs(w, "shot", out, ["--place-ref", w.file.r1, "--cast-ref", `p1=${w.file.r1}`])) },
    {
      name: "no record for s1 in --still-look",
      code: "place-ref-not-looked",
      run: (w, out) => sl.runStillLook(["sheet", "--still", w.file.shot, "--spec", w.spec, "--item", "shot", "--still-look", mkTmp(), "--out", out, ...SHOT_REFS(w)]),
    },
    {
      name: "a passing record for item s1 of another film",
      code: "place-ref-not-looked",
      run: (w, out) => {
        const look = mkTmp();
        expect(sl.ackLook(sl.parseAckArgs(ackArgs(w.file.s1, OTHER_FILM(w), "s1", "no-car", path.join(w.root, "yes.json"), look))).code).toBe(0);
        return sl.runStillLook(["sheet", "--still", w.file.shot, "--spec", w.spec, "--item", "shot", "--still-look", look, "--out", out, ...SHOT_REFS(w)]);
      },
    },
    {
      name: "a stale record of s1",
      code: "place-ref-not-looked",
      run: (w, out) => sl.runStillLook(["sheet", "--still", w.file.shot, "--spec", w.spec, "--item", "shot", "--still-look", ownLook(w, (r) => void (r.s1.record.checklist_version = "000000000000")), "--out", out, ...SHOT_REFS(w)]),
    },
    {
      name: "a record of s1 whose people is not []",
      code: "place-ref-not-looked",
      run: (w, out) => sl.runStillLook(["sheet", "--still", w.file.shot, "--spec", w.spec, "--item", "shot", "--still-look", ownLook(w, (r) => void (r.s1.record.people = ["p1"])), "--out", out, ...SHOT_REFS(w)]),
    },
    {
      name: "two passing records for s1",
      code: "place-ref-ambiguous",
      run: (w, out) => {
        const look = ownLook(w);
        ackAnother(w, "0x303030", "s1", look);
        return sl.runStillLook(["sheet", "--still", w.file.shot, "--spec", w.spec, "--item", "shot", "--still-look", look, "--out", out, ...SHOT_REFS(w)]);
      },
    },
  ]);

  runCases([
    { name: "no --cast-ref for p1", code: "cast-ref-flag-missing p1", run: (w, out) => sl.runStillLook(sheetArgs(w, "shot", out, ["--place-ref", w.file.s1])) },
    { name: "a --cast-ref for a person the item does not show", code: "usage", run: (w, out) => sl.runStillLook(sheetArgs(w, "shot", out, ["--place-ref", w.file.s1, "--cast-ref", `p2=${w.file.r2}`])) },
    {
      name: "the same person twice in --cast-ref",
      code: "usage",
      run: (w, out) => sl.runStillLook(sheetArgs(w, "shot", out, ["--place-ref", w.file.s1, "--cast-ref", `p1=${w.file.r1}`, "--cast-ref", `p1=${w.file.r1}`])),
    },
    { name: "a --cast-ref value with no =", code: "usage", run: (w, out) => sl.runStillLook(sheetArgs(w, "shot", out, ["--place-ref", w.file.s1, "--cast-ref", w.file.r1])) },
    { name: "r2's reference file given as p1", code: "cast-ref-not-looked p1", run: (w, out) => sl.runStillLook(sheetArgs(w, "shot", out, ["--place-ref", w.file.s1, "--cast-ref", `p1=${w.file.r2}`])) },
    {
      name: "a record of r1 whose people is not [p1]",
      code: "cast-ref-not-looked p1",
      run: (w, out) => sl.runStillLook(["sheet", "--still", w.file.shot, "--spec", w.spec, "--item", "shot", "--still-look", ownLook(w, (r) => void (r.r1.record.people = [])), "--out", out, ...SHOT_REFS(w)]),
    },
    {
      name: "two passing records for r1",
      code: "cast-ref-ambiguous p1",
      run: (w, out) => {
        const look = ownLook(w);
        ackAnother(w, "0x505050", "r1", look);
        return sl.runStillLook(["sheet", "--still", w.file.shot, "--spec", w.spec, "--item", "shot", "--still-look", look, "--out", out, ...SHOT_REFS(w)]);
      },
    },
    {
      name: "a sheet for an item that needs no reference",
      code: "usage",
      run: (w, out) => sl.runStillLook(sheetArgs(w, "other-shot", out)),
    },
    {
      name: "--out inside a repo",
      code: "out-inside-repo",
      run: (w) => {
        const work = mkTmp();
        fs.mkdirSync(path.join(work, ".git"));
        const out = path.join(work, "look");
        fs.mkdirSync(out);
        const r = sl.runStillLook(sheetArgs(w, "shot", out, SHOT_REFS(w)));
        expect(fs.readdirSync(out)).toEqual([]);
        return r;
      },
    },
    { name: "an --item that is not a stills[] id", code: "usage", run: (w, out) => sl.runStillLook(sheetArgs(w, "clip-a", out, SHOT_REFS(w))) },
    {
      name: "a spec film:spec check refuses",
      code: "spec-invalid",
      run: (w, out) => {
        const bad = writeJson(path.join(w.root, "bad.json"), { ...refSpec(), captions: [{ id: "cap-1", text: "Door (opens)" }] });
        expect(checkFilmSpec(JSON.parse(fs.readFileSync(bad, "utf8"))).length).toBeGreaterThan(0);
        return sl.runStillLook(["sheet", "--still", w.file.shot, "--spec", bad, "--item", "shot", "--still-look", w.look, "--out", out, ...SHOT_REFS(w)]);
      },
    },
    {
      name: "a --still-look folder that is missing",
      code: "out-bad",
      run: (w, out) => sl.runStillLook(["sheet", "--still", w.file.shot, "--spec", w.spec, "--item", "shot", "--still-look", path.join(w.root, "no-such-look"), "--out", out, ...SHOT_REFS(w)]),
    },
    {
      name: "a --still-look folder inside a repo",
      code: "out-inside-repo",
      run: (w, out) => {
        const work = mkTmp();
        fs.mkdirSync(path.join(work, ".git"));
        const look = path.join(work, "look");
        fs.mkdirSync(look);
        return sl.runStillLook(["sheet", "--still", w.file.shot, "--spec", w.spec, "--item", "shot", "--still-look", look, "--out", out, ...SHOT_REFS(w)]);
      },
    },
  ]);

  ffTest("a second sheet into the same --out: sheet-exists, and the folder as it was", () => {
    const w = world();
    const out = path.join(w.root, "case-out");
    fs.mkdirSync(out);
    expect(sl.runStillLook(sheetArgs(w, "shot", out, SHOT_REFS(w))).code).toBe(0);
    const before = fs.readdirSync(out).sort();
    expect(before.length).toBe(3);
    refused(sl.runStillLook(sheetArgs(w, "shot", out, SHOT_REFS(w))), "sheet-exists");
    expect(fs.readdirSync(out).sort()).toEqual(before);
  });

  ffTest("a --still-look folder that is a symlink: out-bad, and nothing written", () => {
    const w = world();
    const out = path.join(w.root, "case-out");
    fs.mkdirSync(out);
    const link = path.join(w.root, "look-link");
    fs.symlinkSync(w.look, link);
    refused(sl.runStillLook(["sheet", "--still", w.file.shot, "--spec", w.spec, "--item", "shot", "--still-look", link, "--out", out, ...SHOT_REFS(w)]), "out-bad");
    expect(fs.readdirSync(out)).toEqual([]);
  });

  ffTest("a --still, a --place-ref or a --cast-ref that is a symlink: usage, and nothing written", () => {
    const w = world();
    const link = (target: string, name: string): string => {
      const p = path.join(w.root, name);
      fs.symlinkSync(target, p);
      return p;
    };
    const run = (still: string, extra: string[]): CliResult => sl.runStillLook(["sheet", "--still", still, "--spec", w.spec, "--item", "shot", "--still-look", w.look, "--out", out, ...extra]);
    const out = path.join(w.root, "case-out");
    fs.mkdirSync(out);
    refused(run(link(w.file.shot, "still-link.png"), SHOT_REFS(w)), "usage");
    refused(run(w.file.shot, ["--place-ref", link(w.file.s1, "s1-link.png"), "--cast-ref", `p1=${w.file.r1}`]), "usage");
    refused(run(w.file.shot, ["--place-ref", w.file.s1, "--cast-ref", `p1=${link(w.file.r1, "r1-link.png")}`]), "usage");
    expect(fs.readdirSync(out)).toEqual([]);
  });

  it("no system ffmpeg: ffmpeg-missing, and nothing written", () => {
    const before = contactSheet.hasSystemFfmpeg();
    const mock = jest.spyOn(contactSheet, "hasSystemFfmpeg").mockReturnValue(false);
    try {
      const root = mkTmp();
      const spec = writeJson(path.join(root, "film-spec.json"), refSpec());
      const file: Record<string, string> = {};
      for (const id of ["s1", "r1", "shot"]) {
        file[id] = path.join(root, `${id}.png`);
        fs.writeFileSync(file[id], png(`no-ff-${id}`));
      }
      const look = path.join(root, "look");
      fs.mkdirSync(look);
      const yes = writeJson(path.join(root, "yes.json"), YES_ALL);
      for (const id of ["s1", "r1"]) {
        expect(sl.ackLook(sl.parseAckArgs(ackArgs(file[id], spec, id, "no-car", yes, look))).code).toBe(0);
      }
      const w: World = { root, spec, look, file };
      // the tool of the main module registry: it holds the same contact sheet module as the spy
      const tool = require("../stillLook") as SL;
      const out = path.join(w.root, "case-out");
      fs.mkdirSync(out);
      refused(tool.runStillLook(sheetArgs(w, "shot", out, SHOT_REFS(w))), "ffmpeg-missing");
      expect(fs.readdirSync(out)).toEqual([]);
    } finally {
      mock.mockRestore();
    }
    expect(contactSheet.hasSystemFfmpeg()).toBe(before);
  });

  /** The look folder of `w` with the sheet of the item shot made into it (the ack reads the sheet and the reference records there); `edit` changes the refsheet. */
  function withSheet(w: World, edit?: (sheet: Record<string, any>) => void): string {
    const out = w.look;
    expect(sl.runStillLook(sheetArgs(w, "shot", out, SHOT_REFS(w))).code).toBe(0);
    if (edit) {
      const file = path.join(out, `${shaOfFile(w.file.shot)}.refsheet.json`);
      const sheet = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, any>;
      edit(sheet);
      fs.writeFileSync(file, JSON.stringify(sheet));
    }
    return out;
  }

  const MISSING: RefusalCase[] = [
    { name: "an ack with no refsheet.json in --out", code: "sheet-missing", run: (w) => ackOf(w, "shot", YES_ALL, w.look) },
    {
      name: "an ack with a refsheet of another item",
      code: "sheet-missing",
      run: (w) => {
        const out = withSheet(w, (s) => void (s.item = "shot-two"));
        return ackOf(w, "shot", YES_ALL, out);
      },
    },
    {
      name: "an ack with a refsheet of another film",
      code: "sheet-missing",
      run: (w) => {
        const out = withSheet(w, (s) => void (s.film = "other-film"));
        return ackOf(w, "shot", YES_ALL, out);
      },
    },
    {
      name: "an ack with a refsheet whose people differ from the spec's",
      code: "sheet-missing",
      run: (w) => {
        const out = withSheet(w, (s) => void (s.people = []));
        return ackOf(w, "shot", YES_ALL, out);
      },
    },
    {
      name: "an ack whose p1 sha256 is not that of the current passing record of r1 (a second still looked as r1 after the sheet, the first moved away)",
      code: "sheet-missing",
      run: (w) => {
        const out = withSheet(w);
        ackAnother(w, "0x606060", "r1", w.look); // two passing records of r1 now
        const twice = ackOf(w, "shot", YES_ALL, out);
        expect(twice.err.startsWith("sheet-missing")).toBe(true);
        fs.rmSync(path.join(w.look, `${shaOfFile(w.file.r1)}.look.json`)); // the first record moved away
        const again = ackOf(w, "shot", YES_ALL, out);
        expect(again.err).toContain("the character reference of p1");
        return again;
      },
    },
    {
      name: "an ack whose place sha256 is not that of the current passing record of s1",
      code: "sheet-missing",
      run: (w) => {
        const out = withSheet(w);
        fs.rmSync(path.join(w.look, `${shaOfFile(w.file.s1)}.look.json`));
        ackAnother(w, "0x707070", "s1", w.look);
        const r = ackOf(w, "shot", YES_ALL, out);
        expect(r.err).toContain("the place reference of the sheet");
        return r;
      },
    },
  ];
  for (const c of MISSING) {
    ffTest(`${c.name}: sheet-missing, and no record written`, () => {
      const w = world();
      const r = c.run(w, path.join(w.root, "ack-out"));
      refused(r, c.code);
      // no record of the shot in the look folder or in any folder under the root
      for (const dir of [w.look, ...fs.readdirSync(w.root).filter((n) => fs.statSync(path.join(w.root, n)).isDirectory()).map((n) => path.join(w.root, n))]) {
        expect(fs.existsSync(path.join(dir, `${shaOfFile(w.file.shot)}.look.json`))).toBe(false);
      }
    });
  }
});

// ── A70: the three replays of video 1 ───────────────────────────────────────────────────

/** A spec of a film in the car park with its place reference s1, an ending still, the still of the shot moving to the giver, and a clip of that shot. */
function replaySpec(): Record<string, any> {
  const still = (id: string, prompt: string): Record<string, unknown> => ({ id, scene: "no-car", place: "car-park", cars: [], people: [], prompt, price_usd: 0.04 });
  const park = (words: string): string => `Photorealistic ${words} of an indoor car park, portrait format. The ${LAYOUT}. ${TAIL}.`;
  return {
    ...plainSpec(),
    film: { slug: "replay-film", width: 720, height: 1280, fps: 30, max_seconds: 20 },
    car_park: { layout: "straight-rows" },
    place_refs: { "car-park": { still: "s1" } },
    stills: [still("s1", park("empty walkway")), still("ending", park("a bright entrance hall")), still("giver", park("the row where the giver waits"))],
    clips: [
      {
        id: "clip-giver",
        start_still: "s1",
        place: "car-park",
        cars: [],
        people: [],
        prompt: `One continuous shot along the row toward the giver. The ${LAYOUT}. No text on screen.`,
        seconds: 5,
        model: "made-up-model",
        price_usd: 0.25,
      },
    ],
  };
}

/** The replay film as files: the spec, the stills s1 (dark) and `second` (light), and the passing record of s1 in a look folder. */
function replay(secondId: string, colour: string): { spec: string; look: string; s1: string; second: string } {
  const root = mkTmp();
  const spec = writeJson(path.join(root, "film-spec.json"), replaySpec());
  expect(checkFilmSpec(JSON.parse(fs.readFileSync(spec, "utf8")))).toEqual([]);
  const s1 = stillPng(root, "s1.png", "0x101010");
  const second = stillPng(root, `${secondId}.png`, colour);
  const look = path.join(root, "look");
  fs.mkdirSync(look);
  expect(sl.ackLook(sl.parseAckArgs(ackArgs(s1, spec, "s1", "no-car", yesFile(root), look))).code).toBe(0);
  return { spec, look, s1, second };
}

/** A spec of a film with one made-up person p1: their reference still r1 and a later still that shows them, both of place other. */
function plainSpecChar(): Record<string, any> {
  const person = (words: string): string => `Photorealistic ${words} against a plain wall, portrait format. ${TAIL}.`;
  const still = (id: string, people: string[], prompt: string): Record<string, unknown> => ({ id, scene: "no-car", place: "other", cars: [], people, prompt, price_usd: 0.04 });
  return {
    ...plainSpec(),
    cast: [{ id: "p1", role: "seeker", name: "Example Seeker", ref_still: "r1" }],
    stills: [still("r1", ["p1"], person("a figure in a plain jacket")), still("later", ["p1"], person("the same figure by the lifts"))],
  };
}

/** The answers file of yes on each line, in `root`. */
function yesFile(root: string): string {
  return writeJson(path.join(root, "yes.json"), YES_ALL);
}

describe("a71 replay", () => {
  const DARK = near(0x101010, 16);
  const LIGHT = near(0xf0e010, 40);

  /** The sheet of `item` (the still `still`) beside the place reference s1, made into the look folder. */
  function placeSheet(f: { spec: string; look: string; s1: string }, item: string, still: string): string {
    const r = sl.runStillLook(["sheet", "--still", still, "--spec", f.spec, "--item", item, "--still-look", f.look, "--out", f.look, "--place-ref", f.s1]);
    expect([r.code, r.err]).toEqual([0, ""]);
    return path.join(f.look, `${shaOfFile(still)}.place.png`);
  }

  ffTest("a71 replay: the ending place differs from the opening", () => {
    const f = replay("ending", "0xF0E010"); // the ending hall: light floor, silver cars, white pillars
    const placePng = placeSheet(f, "ending", f.second);
    expect(DARK(pixel(placePng, 0.25, 0.5))).toBe(true); // the opening aisle, dark stained concrete
    expect(LIGHT(pixel(placePng, 0.75, 0.5))).toBe(true);
    const answers = (s7: string): string => writeJson(path.join(mkTmp(), "answers.json"), { ...YES_ALL, S7: s7 });
    const argv = (file: string): string[] => ackArgs(f.second, f.spec, "ending", "no-car", file, f.look);
    const na = sl.runStillLook(argv(answers("na")));
    expect([na.code, na.out]).toEqual([2, ""]);
    expect(na.err).toContain("line S7: na is taken on a shot with a place reference");
    const yes = sl.runStillLook(argv(answers("yes")));
    expect([yes.code, yes.err]).toEqual([0, ""]);
  });

  ffTest("a71 replay: a person who changes between shots shows beside their reference", () => {
    const root = mkTmp();
    const spec = writeJson(
      path.join(root, "film-spec.json"),
      plainSpecChar(),
    );
    expect(checkFilmSpec(JSON.parse(fs.readFileSync(spec, "utf8")))).toEqual([]);
    const r1 = stillPng(root, "r1.png", "0xE02020"); // the first picture of the person
    const later = stillPng(root, "later.png", "0x30C0C0"); // the later shot: another made-up face
    const look = path.join(root, "look");
    fs.mkdirSync(look);
    expect(sl.ackLook(sl.parseAckArgs(ackArgs(r1, spec, "r1", "no-car", yesFile(root), look))).code).toBe(0);
    const r = sl.runStillLook(["sheet", "--still", later, "--spec", spec, "--item", "later", "--still-look", look, "--out", look, "--cast-ref", `p1=${r1}`]);
    expect([r.code, r.err]).toEqual([0, ""]);
    expect(r.out).toContain("cast row 1: p1 Example Seeker");
    const castPng = path.join(look, `${shaOfFile(later)}.cast.png`);
    expect(near(0xe02020, 40)(pixel(castPng, 0.25, 0.5))).toBe(true);
    expect(near(0x30c0c0, 40)(pixel(castPng, 0.75, 0.5))).toBe(true);
    const answers = (s8: string): string => writeJson(path.join(root, `answers-${s8}.json`), { ...YES_ALL, S8: s8 });
    const argv = (file: string): string[] => ackArgs(later, spec, "later", "no-car", file, look);
    const na = sl.runStillLook(argv(answers("na")));
    expect([na.code, na.out]).toEqual([2, ""]);
    expect(na.err).toContain("line S8: na is taken on a shot with a person to match");
    expect(sl.runStillLook(argv(answers("yes"))).code).toBe(0);
    // the spec leaves the person out of the later still's people: it passes (the S8 answer is the guard); an unknown id refuses
    const leftOut = JSON.parse(fs.readFileSync(spec, "utf8")) as Record<string, any>;
    leftOut.stills.find((s: { id: string }) => s.id === "later").people = [];
    expect(checkFilmSpec(leftOut)).toEqual([]);
    leftOut.stills.find((s: { id: string }) => s.id === "later").people = ["p9"];
    expect(checkFilmSpec(leftOut)).toEqual(["cast-missing later p9"]);
  });

  ffTest("a71 replay: the shot moving to the giver shows an empty bay", () => {
    const f = replay("giver", "0x40A0A0"); // an empty bay and other pillars
    const placePng = placeSheet(f, "giver", f.second);
    expect(DARK(pixel(placePng, 0.25, 0.5))).toBe(true);
    expect(near(0x40a0a0, 40)(pixel(placePng, 0.75, 0.5))).toBe(true);
    const answers = (s9: string): string => writeJson(path.join(mkTmp(), `answers-${s9}.json`), { ...YES_ALL, S9: s9 });
    const later = sl.runStillLook(ackArgs(f.second, f.spec, "giver", "no-car", answers("na"), f.look));
    expect([later.code, later.out]).toEqual([2, ""]);
    expect(later.err).toContain("line S9: na is taken on a car-park shot");
    // the place reference still itself answers S9 too: yes, not na
    const reference = sl.runStillLook(ackArgs(f.s1, f.spec, "s1", "no-car", answers("na"), f.look));
    expect([reference.code, reference.out]).toEqual([2, ""]);
    expect(reference.err).toContain("line S9: na is taken on a car-park shot");
    expect(sl.runStillLook(ackArgs(f.second, f.spec, "giver", "no-car", answers("yes"), f.look)).code).toBe(0);
    // a no on S9 refuses too (kept as a plain case)
    const no = sl.runStillLook(ackArgs(f.second, f.spec, "giver", "no-car", writeJson(path.join(mkTmp(), "answers-no.json"), { ...YES_ALL, S9: "no" }), f.look));
    expect(no.code).toBe(2);
    // the same for a clip of that place with cars: []
    const clip = path.join(mkTmp(), "giver.mp4");
    ff(["-f", "lavfi", "-i", "color=c=0x40A0A0:s=240x400:r=10:d=3", "-c:v", "libx264", "-pix_fmt", "yuv420p", clip]);
    const sheet = runClipLook(["sheet", "--clip", clip, "--spec", f.spec, "--item", "clip-giver", "--still-look", f.look, "--out", f.look, "--place-ref", f.s1]);
    expect([sheet.code, sheet.err]).toEqual([0, ""]);
    const clipAnswers = (c7: string): string => writeJson(path.join(mkTmp(), `clip-answers-${c7}.json`), { C1: "yes", C2: "yes", C3: "yes", C4: "yes", C5: "yes", C6: "yes", C7: c7 });
    const clipArgv = (file: string): string[] => ["ack", "--clip", clip, "--spec", f.spec, "--item", "clip-giver", "--answers", file, "--by", "made-up-looker", "--out", f.look, "--still-look", f.look];
    const clipNa = runClipLook(clipArgv(clipAnswers("na")));
    expect([clipNa.code, clipNa.out]).toEqual([2, ""]);
    expect(clipNa.err).toContain("line C7: na is taken on a car-park shot");
    expect(runClipLook(clipArgv(clipAnswers("yes"))).code).toBe(0);
  });
});
