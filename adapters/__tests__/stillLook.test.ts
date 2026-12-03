/**
 * Row A69 — unit tests for still:look (the ack verb) and the look lines. Made-up values: the
 * test stills are a PNG or JPEG signature plus a few bytes, drawn here; look folders live
 * under the OS temp folder. Nothing here reads a key or sends a call.
 */

import * as crypto from "crypto";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import type { CliResult } from "../stillLook";

type SL = typeof import("../stillLook");

let sl: SL;

beforeAll(() => {
  jest.isolateModules(() => {
    sl = require("../stillLook");
  });
});

// ── made-up values and helpers ─────────────────────────────────────────────────────────

const REPO = path.resolve(__dirname, "..", "..");
const DOC = path.join(REPO, "docs", "getspace-still-look.md");

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPG_SIG = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
const png = (tail = "made-up-a69-png"): Buffer => Buffer.concat([PNG_SIG, Buffer.from(tail)]);
const jpg = (tail = "made-up-a69-jpeg"): Buffer => Buffer.concat([JPG_SIG, Buffer.from(tail)]);
const sha = (b: Buffer): string => crypto.createHash("sha256").update(b).digest("hex");

const YES_ALL: Record<string, string> = { S1: "yes", S2: "yes", S3: "yes", S4: "yes", S5: "yes", S6: "yes" };

function mkTmp(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "a69-look-test-"));
}

interface Ctx {
  tmp: string;
  out: string;
  still: string;
  answers: string;
  args: (over?: Record<string, string>, extra?: string[]) => string[];
  written: () => string[];
}

/** A look folder, one PNG still and an answers file with yes on S1 to S6. */
function makeCtx(): Ctx {
  const tmp = mkTmp();
  const out = path.join(tmp, "look");
  fs.mkdirSync(out);
  const still = path.join(tmp, "still.png");
  fs.writeFileSync(still, png());
  const answers = path.join(tmp, "answers.json");
  fs.writeFileSync(answers, JSON.stringify(YES_ALL));
  const base: Record<string, string> = { "--still": still, "--scene": "car", "--answers": answers, "--by": "made-up-looker", "--out": out };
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
      schema: "still-look/1",
      still_sha256: sha(png()),
      checklist_version: sl.LOOK_CHECKLIST_VERSION,
      scene: "car",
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
  const rows: { name: string; answers: Record<string, unknown>; scene: string; extra?: string[]; line: string }[] = [
    { name: "a no", answers: { ...YES_ALL, S4: "no" }, scene: "car", line: "S4" },
    { name: "a blank", answers: { ...YES_ALL, S3: "   " }, scene: "car", line: "S3" },
    { name: "a missing line", answers: { S1: "yes", S2: "yes", S3: "yes", S4: "yes", S5: "yes" }, scene: "car", line: "S6" },
    { name: "an unknown line id", answers: { ...YES_ALL, S9: "yes" }, scene: "car", line: "S9" },
    { name: "na on S4", answers: { ...YES_ALL, S4: "na" }, scene: "no-car", line: "S4" },
    { name: "na on S6", answers: { ...YES_ALL, S6: "na" }, scene: "no-car", line: "S6" },
    { name: "na on a car-only line with scene car", answers: { ...YES_ALL, S1: "na" }, scene: "car", line: "S1" },
    { name: "a waived answer with no --waive for that line", answers: { ...YES_ALL, S4: "waived" }, scene: "car", line: "S4" },
    { name: "a --waive with no --reason", answers: { ...YES_ALL, S4: "waived" }, scene: "car", extra: ["--waive", "S4"], line: "S4" },
    { name: "a --waive with a blank --reason", answers: { ...YES_ALL, S4: "waived" }, scene: "car", extra: ["--waive", "S4", "--reason", "  "], line: "S4" },
    { name: "a --waive for a line whose answer is yes", answers: YES_ALL, scene: "car", extra: ["--waive", "S4", "--reason", "made-up reason"], line: "S4" },
    { name: "a --waive for a line whose answer is no", answers: { ...YES_ALL, S2: "no" }, scene: "car", extra: ["--waive", "S2", "--reason", "made-up reason"], line: "S2" },
    { name: "a --waive for an unknown line id", answers: { ...YES_ALL, S9: "waived" }, scene: "car", extra: ["--waive", "S9", "--reason", "made-up reason"], line: "S9" },
  ];
  for (const row of rows) {
    it(`${row.name} refuses look-not-passed naming ${row.line}, and writes no record`, async () => {
      const ctx = makeCtx();
      const answers = path.join(ctx.tmp, "answers-fault.json");
      fs.writeFileSync(answers, JSON.stringify(row.answers));
      const r = await run(ctx.args({ "--answers": answers, "--scene": row.scene }, row.extra));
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
    fs.writeFileSync(answers, JSON.stringify({ S1: "na", S2: "na", S3: "na", S4: "yes", S5: "na", S6: "yes" }));
    const r = await run(ctx.args({ "--answers": answers, "--scene": "no-car" }));
    expect(r.code).toBe(0);
    const record = JSON.parse(fs.readFileSync(path.join(ctx.out, `${sha(png())}.look.json`), "utf8")) as Record<string, unknown>;
    expect(record.scene).toBe("no-car");
    expect(record.answers).toEqual({ S1: "na", S2: "na", S3: "na", S4: "yes", S5: "na", S6: "yes" });
    expect(record.waived).toEqual([]);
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
    expect(sl.LOOK_LINES.map((l) => l.id)).toEqual(["S1", "S2", "S3", "S4", "S5", "S6"]);
    const own = crypto.createHash("sha256").update(sl.LOOK_LINES.map((l) => l.text).join("\n"), "utf8").digest("hex").slice(0, 12);
    expect(sl.LOOK_CHECKLIST_VERSION).toBe(own);
    expect(sl.LOOK_CHECKLIST_VERSION).toMatch(/^[0-9a-f]{12}$/);
    expect(sl.checklistVersion()).toBe(own);
  });

  it("the checklist of other lines gives another version; a record of the old lines does not pass under them", () => {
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
    expect(sl.ackLook(sl.parseAckArgs(["ack", "--still", still, "--scene", "car", "--answers", answers, "--by", "made-up-looker", "--out", dir])).code).toBe(0);
    expect(sl.checkLook(dir, sha(png("made-up-a69-version")))).toEqual({ state: "ok", version: sl.LOOK_CHECKLIST_VERSION });
    expect(sl.checkLook(dir, sha(png("made-up-a69-version")), changed)).toEqual({ state: "stale", recordVersion: sl.LOOK_CHECKLIST_VERSION });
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
    const r = sl.ackLook(sl.parseAckArgs(["ack", "--still", still, "--scene", "car", "--answers", answers, "--by", "made-up-looker", "--out", dir]));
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
    { name: "another schema", mut: (r) => void (r.schema = "still-look/2") },
    { name: "another still", mut: (r) => void (r.still_sha256 = "0".repeat(64)) },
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

  it("a hand record of another checklist version reads as stale, with that version", () => {
    const { dir, sha } = looked();
    const record = JSON.parse(fs.readFileSync(fileOf(dir, sha), "utf8")) as Record<string, unknown>;
    record.checklist_version = "000000000000";
    fs.writeFileSync(fileOf(dir, sha), JSON.stringify(record));
    expect(sl.checkLook(dir, sha)).toEqual({ state: "stale", recordVersion: "000000000000" });
  });

  it("a hand record with yes on each line and a named person passes", () => {
    const dir = mkTmp();
    const bytes = png("made-up-a69-hand-pass");
    fs.writeFileSync(
      path.join(dir, `${sha(bytes)}.look.json`),
      JSON.stringify({ schema: "still-look/1", still_sha256: sha(bytes), checklist_version: sl.LOOK_CHECKLIST_VERSION, scene: "car", answers: YES_ALL, waived: [], by: "made-up-looker", time: "2026-12-03T00:00:00.000Z" }),
    );
    expect(sl.checkLook(dir, sha(bytes))).toEqual({ state: "ok", version: sl.LOOK_CHECKLIST_VERSION });
  });
});

// ── (9) the doc and the code agree ─────────────────────────────────────────────────────

describe("a69 doc and code agree", () => {
  it("docs/getspace-still-look.md holds the six line texts, the car-only marks and the version of the code", () => {
    const doc = fs.readFileSync(DOC, "utf8").replace(/\r\n/g, "\n");
    expect(doc).toContain(`checklist version \`${sl.LOOK_CHECKLIST_VERSION}\``);
    for (const l of sl.LOOK_LINES) {
      expect(doc).toContain(`| ${l.id} | ${l.carOnly ? "yes" : "no"} | ${l.text} |`);
    }
  });
});
