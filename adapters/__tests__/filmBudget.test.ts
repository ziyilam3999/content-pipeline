/**
 * Row A69 — unit tests for the spec check of adapters/filmBudget.ts and the verb film:budget
 * room. Made-up values only: each spec is a copy of fixtures/film-spec/good.json written in a
 * temp folder, and the spend lines are made up. NO REAL CALL and no paid step: globalThis.fetch
 * is replaced (before the modules under test load) with a counter that throws, and an afterAll
 * asserts the count stayed 0. The dry runs of the four paid tools send nothing and read no key.
 */

import * as crypto from "crypto";
import { execFileSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import { hasSystemFfmpeg, resolveSystemFfmpeg } from "../../video/contactSheet";
import type { CliResult } from "../filmBudget";
import { PAID_SPEND_CAP_USD } from "../videogen";

type FB = typeof import("../filmBudget");
type VG = typeof import("../videogen");
type SE = typeof import("../stillEdit");
type RW = typeof import("../runway");
type RA = typeof import("../runwayAudio");

// ── no-network fence, installed before the modules under test are loaded ──────────────────

let fetchCount = 0;
const realFetch = globalThis.fetch;
(globalThis as { fetch: typeof fetch }).fetch = (() => {
  fetchCount++;
  throw new Error("network is disabled in film-budget tests");
}) as typeof fetch;

let fb: FB;
let vg: VG;
let se: SE;
let rw: RW;
let ra: RA;

beforeAll(() => {
  jest.isolateModules(() => {
    vg = require("../videogen");
    fb = require("../filmBudget");
    se = require("../stillEdit");
    rw = require("../runway");
    ra = require("../runwayAudio");
  });
});
afterAll(() => {
  expect(fetchCount).toBe(0);
  (globalThis as { fetch: typeof fetch }).fetch = realFetch;
});

// ── made-up values and helpers ─────────────────────────────────────────────────────────

type Any = Record<string, any>;

const REPO = path.resolve(__dirname, "..", "..");
const GOOD = path.join(REPO, "fixtures", "film-spec", "good.json");
const STILL_PLAN = path.join(REPO, "tools", "still-edit-plan.json");
const TRYOUT_PLAN = path.join(REPO, "tools", "runway-tryout-plan.json");
/** A plain number: the shape the four argument parsers accept for --ceiling-usd. */
const CEILING_RE = /^(?:\d+(?:\.\d+)?|\.\d+)$/;

const sha = (b: Buffer): string => crypto.createHash("sha256").update(b).digest("hex");

// Folders made by mkTmp; the afterAll below removes them, also after a failed test.
const MADE_TMP: string[] = [];
function mkTmp(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "a69-fb-test-"));
  MADE_TMP.push(d);
  return d;
}
afterAll(() => {
  for (const d of MADE_TMP) fs.rmSync(d, { recursive: true, force: true });
});

const real = (p: string): string => fs.realpathSync(p);

/** A copy of the good spec with one mutation, as film-spec.json in a temp folder of its own. */
function specDir(mut: (s: Any) => void = () => {}): { dir: string; spec: string } {
  const dir = mkTmp();
  const s = JSON.parse(fs.readFileSync(GOOD, "utf8")) as Any;
  mut(s);
  const spec = path.join(dir, "film-spec.json");
  fs.writeFileSync(spec, JSON.stringify(s));
  return { dir, spec };
}

const spendLine = (service: string, cost: number): Record<string, unknown> => ({ kind: "attempt", service, cost_usd: cost });

function writeSpend(file: string, lines: Record<string, unknown>[]): void {
  fs.writeFileSync(file, `${lines.map((l) => JSON.stringify(l)).join("\n")}\n`);
}

/** The spend file of a spec folder under the name the good spec gives (example-spend.jsonl). */
function spendOf(dir: string, lines: Record<string, unknown>[] = [spendLine("runway", 0.1)]): string {
  const file = path.join(dir, "example-spend.jsonl");
  writeSpend(file, lines);
  return file;
}

/** room through the CLI function the tool calls. */
const room = (spec: string, ...rest: string[]): CliResult => fb.runFilmBudget(["room", "--spec", spec, ...rest]);

/** Exit 2, one stderr line that starts with the code, nothing on stdout; returns the line. */
function refusal(r: CliResult, code: string): string {
  expect([code, r.code]).toEqual([code, 2]);
  expect([code, r.out]).toEqual([code, ""]);
  const line = r.err.trim();
  expect([code, line.split("\n").length]).toEqual([code, 1]);
  expect([code, line.split(/\s+/)[0]]).toEqual([code, code]);
  return line;
}

/** The refusal a call of the shared check throws: its code and its message. */
function thrown(by: () => unknown): { code: string; message: string } {
  try {
    by();
  } catch (e) {
    const err = e as { code?: unknown; message?: unknown };
    return { code: String(err.code), message: String(err.message) };
  }
  throw new Error("the shared check did not refuse");
}

/** The names, sizes and sha256 of the entries of a folder. */
function listing(dir: string): { name: string; size: number; sha256: string }[] {
  return fs
    .readdirSync(dir)
    .sort()
    .map((name) => {
      const p = path.join(dir, name);
      const st = fs.lstatSync(p);
      return { name, size: st.size, sha256: st.isFile() ? sha(fs.readFileSync(p)) : `folder:${fs.readdirSync(p).sort().join(",")}` };
    });
}

// a test that needs the system ffmpeg (skipped on win32 and without ffmpeg)
const ON_WIN32 = process.platform === "win32";
const FFMPEG = !ON_WIN32 && hasSystemFfmpeg() ? resolveSystemFfmpeg() : null;
const toolIt = ON_WIN32 || FFMPEG === null ? it.skip : it;

/** The three values of a paid-flags line. */
function paidFlags(out: string): { spec: string; ledger: string; ceiling: string } {
  const line = out.split("\n").find((l) => l.startsWith("paid-flags "));
  expect(line).toBeDefined();
  const m = /^paid-flags --spec (\S+) --ledger (\S+) --ceiling-usd (\S+)$/.exec(line as string);
  expect(m).not.toBeNull();
  return { spec: m![1], ledger: m![2], ceiling: m![3] };
}

/** The value of spent usd= on the line of a tool's dry run. */
function spentOf(out: string): string {
  const m = /(?:^|\n)[a-z-]+: (?:spend group=all |film-budget ledger=\w+ )spent usd=(\S+)/.exec(out);
  expect(m).not.toBeNull();
  return m![1];
}

// ── (1) the pass case of the verb ───────────────────────────────────────────────────────

describe("1 pass", () => {
  it("room on the good spec with a spend file of three made-up lines (sum 0.30) prints the three lines of the output rule, exit 0", () => {
    const { dir, spec } = specDir();
    const spend = spendOf(dir, [spendLine("gemini-image", 0.1), spendLine("runway", 0.1), spendLine("runway", 0.1)]);
    const r = room(spec, "--item", "clip-a");
    expect([r.code, r.err]).toEqual([0, ""]);
    expect(r.out).toBe(
      "film-budget ledger=present spent usd=0.300 price usd=0.250 cap usd=1 room-after usd=0.450 reserve usd=0.100 item=clip-a\n" +
        `paid-flags --spec ${real(spec)} --ledger ${real(spend)} --ceiling-usd 1\n` +
        "PASS film-budget\n",
    );
    // the paths of the paid-flags line are absolute real paths
    const flags = paidFlags(r.out);
    expect([flags.spec, flags.ledger]).toEqual([real(spec), real(spend)]);
    expect([path.isAbsolute(flags.spec), path.isAbsolute(flags.ledger)]).toEqual([true, true]);
  });

  it("package.json: scripts['film:budget'] is tsx tools/filmBudget.ts", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(REPO, "package.json"), "utf8")) as { scripts: Record<string, string> };
    expect(pkg.scripts["film:budget"]).toBe("tsx tools/filmBudget.ts");
  });
});

// ── (2) the cap ─────────────────────────────────────────────────────────────────────────

describe("2 the cap", () => {
  it("spent plus price above budget.cap_usd exits 2 with over-cap naming spent, price and cap", () => {
    const { dir, spec } = specDir();
    spendOf(dir, [spendLine("gemini-image", 0.2), spendLine("runway", 0.5)]);
    const line = refusal(room(spec, "--price", "0.5"), "over-cap");
    expect(line).toContain("spent usd 0.700");
    expect(line).toContain("price usd 0.500");
    expect(line).toContain("cap usd 1");
    expect(line).not.toContain("paid-flags");
  });

  it("equal to the cap exits 0 with room-after 0.000 and item=price-flag", () => {
    const { dir, spec } = specDir();
    spendOf(dir, [spendLine("gemini-image", 0.2), spendLine("runway", 0.5)]);
    const r = room(spec, "--price", "0.3");
    expect([r.code, r.err]).toEqual([0, ""]);
    expect(r.out.split("\n")[0]).toBe(
      "film-budget ledger=present spent usd=0.700 price usd=0.300 cap usd=1 room-after usd=0.000 reserve usd=0.100 item=price-flag",
    );
  });

  it("one micro-USD above the cap refuses over-cap", () => {
    const { dir, spec } = specDir();
    spendOf(dir, [spendLine("gemini-image", 0.1), spendLine("runway", 0.2)]);
    const line = refusal(room(spec, "--price", "0.700001"), "over-cap");
    expect(line).toContain("price usd 0.701"); // the price prints with three decimals, rounded up
  });

  it("float dust: spend lines 0.1 and 0.2 with --price 0.7 under cap 1 exit 0, and with --price 0.65 under cap 0.95 (a raw float sum reads 0.9500000000000001)", () => {
    const first = specDir();
    spendOf(first.dir, [spendLine("gemini-image", 0.1), spendLine("runway", 0.2)]);
    const r = room(first.spec, "--price", "0.7");
    expect([r.code, r.err]).toEqual([0, ""]);
    expect(r.out.split("\n")[0]).toContain("spent usd=0.300 price usd=0.700 cap usd=1 room-after usd=0.000 ");
    // the same two lines against a cap the micro-USD sum equals: the float sum is above it
    expect(0.1 + 0.2 + 0.65).toBeGreaterThan(0.95);
    const next = specDir((s) => void (s.budget.cap_usd = 0.95));
    spendOf(next.dir, [spendLine("gemini-image", 0.1), spendLine("runway", 0.2)]);
    const r2 = room(next.spec, "--price", "0.65");
    expect([r2.code, r2.err]).toEqual([0, ""]);
    expect(r2.out.split("\n")[0]).toBe("film-budget ledger=present spent usd=0.300 price usd=0.650 cap usd=0.95 room-after usd=0.000 reserve usd=0.100 item=price-flag");
  });
});

// ── (3) the spec passes first ───────────────────────────────────────────────────────────

describe("3 the spec passes first", () => {
  const ENGINE_CAP = PAID_SPEND_CAP_USD; // the imported constant: the isolateModules copy is loaded in beforeAll
  /** Each case: the mutation of the good spec and the first fault line of checkFilmSpec. */
  const FAULTS: { name: string; mutate: (s: Any) => void; first: string }[] = [
    { name: "budget.cap_usd 0", mutate: (s) => void (s.budget.cap_usd = 0), first: "budget-missing budget.cap_usd 0 is not a number above 0" },
    { name: "budget.cap_usd PAID_SPEND_CAP_USD plus 0.01", mutate: (s) => void (s.budget.cap_usd = ENGINE_CAP + 0.01), first: `cap-above-engine budget.cap_usd ${ENGINE_CAP + 0.01} is above ${ENGINE_CAP}` },
    { name: "cars deleted", mutate: (s) => void delete s.cars, first: "car-invalid cars is not a list" },
    {
      name: "a still whose prompt names a second car colour",
      mutate: (s) => void (s.stills[0].prompt = s.stills[0].prompt.replace("The parking bays", "A blue car is far away. The parking bays")),
      first: 'car-colour-clash car-a "blue car"',
    },
    {
      name: "a car-park clip whose prompt says corner bay",
      mutate: (s) => void (s.clips[0].prompt = s.clips[0].prompt.replace("The parking bays", "A corner bay sits empty. The parking bays")),
      first: 'layout-clash clip-a "corner bay"',
    },
  ];
  for (const f of FAULTS) {
    it(`3 ${f.name}: spec-not-passed names the spec file, the fault count and the first fault, through film:budget and through the shared check`, () => {
      const { dir, spec } = specDir(f.mutate);
      const spend = spendOf(dir);
      const before = fs.readFileSync(spend);
      const line = refusal(room(spec, "--item", "clip-a"), "spec-not-passed");
      expect(line.startsWith(`spec-not-passed ${spec}: `)).toBe(true);
      expect(line).toMatch(/^spec-not-passed \S+: [1-9]\d* faults?; first: /);
      expect(line).toContain(f.first);
      expect(line).not.toContain("ledger-unreadable");
      const t = thrown(() => fb.checkSpecBudget(spec, spend, 1));
      expect([t.code, t.message]).toEqual(["spec-not-passed", line]);
      expect(fs.readFileSync(spend)).toEqual(before);
    });
  }

  it("3 a failing spec beside a spend file with a non-JSON line gives spec-not-passed and no ledger-unreadable; the passing spec on that file gives ledger-unreadable", () => {
    const bad = specDir((s) => void (s.budget.cap_usd = 0));
    const file = path.join(bad.dir, "example-spend.jsonl");
    fs.writeFileSync(file, "this line is not JSON\n");
    const line = refusal(room(bad.spec, "--item", "clip-a"), "spec-not-passed");
    expect(line).not.toContain("ledger-unreadable");
    expect([thrown(() => fb.checkSpecBudget(bad.spec, file, 1)).code]).toEqual(["spec-not-passed"]);
    const ok = specDir();
    const goodFile = spendOf(ok.dir);
    fs.writeFileSync(goodFile, "this line is not JSON\n");
    expect([refusal(room(ok.spec, "--item", "clip-a"), "ledger-unreadable")]).toEqual([expect.stringContaining("not JSON")]);
  });

  it("3 a --spec path that does not exist refuses spec-invalid naming the file", () => {
    const dir = mkTmp();
    const missing = path.join(dir, "no-such-spec.json");
    const line = refusal(room(missing, "--item", "clip-a"), "spec-invalid");
    expect(line).toBe(`spec-invalid spec ${missing} is not readable JSON`);
    const t = thrown(() => fb.checkSpecBudget(missing, path.join(dir, "example-spend.jsonl"), 1));
    expect(t.message).toBe(line);
  });

  it("3 a --spec file that is not JSON refuses spec-invalid naming the file", () => {
    const dir = mkTmp();
    const notJson = path.join(dir, "film-spec.json");
    fs.writeFileSync(notJson, "this is not a film spec");
    const line = refusal(room(notJson, "--item", "clip-a"), "spec-invalid");
    expect(line).toBe(`spec-invalid spec ${notJson} is not readable JSON`);
  });
});

// ── (4) the spend file base ─────────────────────────────────────────────────────────────

describe("4 the spend file base", () => {
  const NAME = "example-spend.jsonl";

  it("a file of another name in the spec's folder refuses wrong-ledger naming both paths", () => {
    const { dir, spec } = specDir();
    const other = path.join(dir, "other.jsonl");
    const t = thrown(() => fb.checkSpecBudget(spec, other, 1));
    expect(t.code).toBe("wrong-ledger");
    expect(t.message).toContain(`--ledger resolves to ${real(dir)}${path.sep}other.jsonl`);
    expect(t.message).toContain(`the spec names ${real(dir)}${path.sep}${NAME}`);
  });

  it("a file of the same name in another temp folder refuses wrong-ledger", () => {
    const { spec } = specDir();
    const other = path.join(mkTmp(), NAME);
    const t = thrown(() => fb.checkSpecBudget(spec, other, 1));
    expect(t.code).toBe("wrong-ledger"); // the compare is on the folder and the name, not the name alone
  });

  it("the spec's file written as <folder>/./<name> passes: budget.ledger with a ./ part, and a --ledger with a ./ part", () => {
    const dotSpec = specDir((s) => void (s.budget.ledger = `./${NAME}`));
    const spend = spendOf(dotSpec.dir);
    expect(fb.checkSpecBudget(dotSpec.spec, spend, 1).ledgerReal).toBe(real(spend));
    const { dir, spec } = specDir();
    spendOf(dir);
    expect(fb.checkSpecBudget(spec, `${dir}${path.sep}.${path.sep}${NAME}`, 1).ledgerReal).toBe(real(path.join(dir, NAME)));
  });

  it("a relative --ledger equal to budget.ledger, run with the current folder set to another temp folder, refuses wrong-ledger; from the spec's folder it passes", () => {
    const { dir, spec } = specDir();
    spendOf(dir);
    const cwd = process.cwd();
    try {
      process.chdir(mkTmp());
      const t = thrown(() => fb.checkSpecBudget(spec, NAME, 1));
      expect(t.code).toBe("wrong-ledger"); // --ledger is read against the current folder, not the spec's
      process.chdir(dir);
      const s = fb.checkSpecBudget(spec, NAME, 1);
      expect([s.ledgerReal, path.isAbsolute(s.ledgerReal)]).toEqual([real(path.join(dir, NAME)), true]);
    } finally {
      process.chdir(cwd);
    }
  });

  it("budget.ledger sub/spend.jsonl with no sub folder refuses out-bad", () => {
    const { dir, spec } = specDir((s) => void (s.budget.ledger = "sub/spend.jsonl"));
    const t = thrown(() => fb.checkSpecBudget(spec, path.join(dir, "spend.jsonl"), 1));
    expect([t.code, t.message]).toEqual(["out-bad", expect.stringContaining(path.join(real(dir), "sub"))]);
    expect(fs.readdirSync(dir).sort()).toEqual(["film-spec.json"]); // the sub folder is not made
  });

  it("a spec inside the repo tree outside out/ (the fixture itself) refuses out-bad and creates nothing", () => {
    const ledgerInside = path.join(REPO, "fixtures", "film-spec", "made-up-spend-a69.jsonl");
    const t = thrown(() => fb.checkSpecBudget(GOOD, ledgerInside, 1));
    expect(t.code).toBe("out-bad");
    expect(refusal(room(GOOD, "--item", "clip-a"), "out-bad")).toContain("inside the repo tree");
    expect(fs.existsSync(ledgerInside)).toBe(false);
    expect(fs.existsSync(`${ledgerInside}.lock`)).toBe(false);
  });
});

// ── (5) the ceiling against the spec cap ────────────────────────────────────────────────

describe("5 the ceiling against the spec cap", () => {
  /** A spec with the given cap; prices and reserve 0, so the sum stays under a small cap. */
  function capped(cap: number): { spec: string; spend: string } {
    const { dir, spec } = specDir((s) => {
      s.budget.cap_usd = cap;
      s.budget.reserve_usd = 0;
      for (const item of [...s.stills, ...s.clips]) item.price_usd = 0;
    });
    return { spec, spend: spendOf(dir) };
  }

  it("--ceiling-usd equal to budget.cap_usd passes", () => {
    const { spec, spend } = capped(1);
    expect(fb.checkSpecBudget(spec, spend, 1).capMicro).toBe(1_000_000);
  });

  it("one micro-USD above the cap refuses over-spec-cap naming both numbers and the spec", () => {
    const { spec, spend } = capped(1);
    const t = thrown(() => fb.checkSpecBudget(spec, spend, 1.000001));
    expect(t.code).toBe("over-spec-cap");
    expect(t.message).toBe(`over-spec-cap --ceiling-usd 1.000001 is above budget.cap_usd 1 of spec ${real(spec)}`);
  });

  it("a ceiling below the cap passes", () => {
    const { spec, spend } = capped(1);
    expect(fb.checkSpecBudget(spec, spend, 0.25).capMicro).toBe(1_000_000);
  });

  it("a cap of 1.23456789: the ceiling 1.234568 passes and 1.234569 refuses (whole micro-USD, not raw floats)", () => {
    const { spec, spend } = capped(1.23456789);
    expect(fb.checkSpecBudget(spec, spend, 1.234568).capMicro).toBe(1_234_568);
    expect(thrown(() => fb.checkSpecBudget(spec, spend, 1.234569)).code).toBe("over-spec-cap");
  });
});

// ── (10) the printed paid-flags work in each paid tool ──────────────────────────────────

describe("10 the printed paid-flags", () => {
  const LINES = [spendLine("gemini-image", 0.04), spendLine("runway", 0.54), spendLine("gemini-omni", 0.42)]; // spent 1.000

  /** A spec of cap 50 beside a spend file of made-up lines, and what room prints for it. */
  function capFifty(): { spec: string; dir: string; out: string; spent: string } {
    const { dir, spec } = specDir((s) => void (s.budget.cap_usd = 50));
    spendOf(dir, LINES);
    const r = room(spec, "--item", "clip-a");
    expect([r.code, r.err]).toEqual([0, ""]);
    const spent = /spent usd=(\S+)/.exec(r.out.split("\n")[0])![1];
    return { spec, dir, out: r.out, spent };
  }

  /** A dry run with the three flags of a paid-flags line appended; asserts it passed. */
  async function dryWithFlags(r: Promise<CliResult>, flags: { spec: string; ledger: string; ceiling: string }, prefix: string, spent: string): Promise<void> {
    const out = await r;
    expect(out.code).toBe(0);
    expect(out.err).toBe("");
    expect(out.out).not.toMatch(/usage|wrong-ledger|over-spec-cap|over-ceiling/);
    expect(spentOf(out.out)).toBe(spent);
    const lines = out.out.split("\n");
    expect(lines[lines.length - 1]).toBe(""); // the final newline
    expect(lines[lines.length - 2]).toBe(`${prefix}: film-spec file=${flags.spec} cap usd=50 ledger=${flags.ledger}`);
  }

  it("the flags room prints for a cap of 50 pass still:edit, video:tryout and video:gen; each dry run ends with its film-spec line and shows the same spent", async () => {
    const { spec, dir, out, spent } = capFifty();
    const flags = paidFlags(out);
    expect([flags.spec, flags.ceiling]).toEqual([real(spec), "50"]);
    expect(flags.ledger).toBe(real(path.join(dir, "example-spend.jsonl")));
    const outDir = path.join(dir, "out");
    fs.mkdirSync(outDir);
    const prompt = path.join(dir, "prompt.txt");
    fs.writeFileSync(prompt, "a made-up plain prompt for a test video");
    // the argv of each tool's test helper, with --ceiling-usd and --ledger from the flags
    const still = se.runStillEdit(["--plan", STILL_PLAN, "--item", "ai-4-outdoor-start", "--out", outDir, "--ledger", flags.ledger, "--ceiling-usd", flags.ceiling, "--spec", flags.spec]);
    const tryout = rw.runRunwayTryout(["--plan", TRYOUT_PLAN, "--out", outDir, "--ledger", flags.ledger, "--ceiling-usd", flags.ceiling, "--spec", flags.spec]);
    const gen = vg.runVideoGen([
      "--prompt", prompt, "--model", "gemini-omni-1.2-flash", "--seconds", "6", "--resolution", "720p", "--aspect", "9:16",
      "--out", outDir, "--ledger", flags.ledger, "--ceiling-usd", flags.ceiling, "--spec", flags.spec,
    ]);
    await dryWithFlags(still, flags, "still", spent);
    await dryWithFlags(tryout, flags, "runway", spent);
    await dryWithFlags(gen, flags, "video-gen", spent);
    expect(spent).toBe("1.000");
    expect(fs.readdirSync(outDir)).toEqual([]); // the dry runs wrote nothing
  });

  toolIt("the same flags pass runway:audio: its dry run ends with its film-spec line and shows the same spent", async () => {
    const { spec, dir, out, spent } = capFifty();
    const flags = paidFlags(out);
    const outDir = path.join(dir, "out");
    fs.mkdirSync(outDir);
    const donor = path.join(dir, "donor.wav");
    execFileSync(FFMPEG as string, ["-hide_banner", "-loglevel", "error", "-nostdin", "-f", "lavfi", "-i", "anullsrc=r=44100:cl=mono:d=6", "-c:a", "pcm_s16le", donor]);
    const swap = ra.runRunwayAudio(
      ["swap", "--in", donor, "--voice", "Bernard", "--remove-noise", "true", "--plan-id", "a69-made-up-swap", "--out", outDir, "--ledger", flags.ledger, "--ceiling-usd", flags.ceiling, "--spec", flags.spec],
      { keyReader: () => "made-up-key-not-real", pollIntervalMs: 1 },
    );
    await dryWithFlags(swap, flags, "runway-audio", spent);
    expect(fs.readdirSync(outDir)).toEqual([]);
  });

  /** A spec with the given hostile cap (prices and reserve 0): what room prints as --ceiling-usd. */
  function hostileCeiling(cap: number): { spec: string; ledger: string; ceiling: string } {
    const { dir, spec } = specDir((s) => {
      s.budget.cap_usd = cap;
      s.budget.reserve_usd = 0;
      for (const item of [...s.stills, ...s.clips]) item.price_usd = 0;
    });
    const spend = spendOf(dir, []);
    const r = room(spec, "--price", "0");
    expect([cap, r.code, r.err]).toEqual([cap, 0, ""]);
    const flags = paidFlags(r.out);
    expect(r.out.split("\n")[0]).toContain(`cap usd=${flags.ceiling} `);
    return { spec: flags.spec, ledger: flags.ledger, ceiling: flags.ceiling };
  }

  it("a hostile cap of 1e-7 prints --ceiling-usd 0.000001: a plain number, accepted by the four parsers and by the shared check", () => {
    const h = hostileCeiling(1e-7);
    expect(h.ceiling).toBe("0.000001"); // String(1e-7) would print an exponent, which CEILING_RE refuses
    expect(CEILING_RE.test(h.ceiling)).toBe(true);
    expect(ceilingOf(h)).toEqual([1, 1, 1, 1]); // each parser turns the printed text into 1 micro-USD, not below the cap
    expect(() => fb.checkSpecBudget(h.spec, h.ledger, Number(h.ceiling))).not.toThrow();
  });

  it("a hostile cap of 1.23456789 prints --ceiling-usd 1.234568: accepted by the four parsers and by the shared check", () => {
    const h = hostileCeiling(1.23456789);
    expect(h.ceiling).toBe("1.234568");
    expect(CEILING_RE.test(h.ceiling)).toBe(true);
    expect(ceilingOf(h)).toEqual([1_234_568, 1_234_568, 1_234_568, 1_234_568]);
    expect(() => fb.checkSpecBudget(h.spec, h.ledger, Number(h.ceiling))).not.toThrow();
    // one step above the printed ceiling refuses: the printed value is the cap in whole micro-USD
    expect(thrown(() => fb.checkSpecBudget(h.spec, h.ledger, 1.234569)).code).toBe("over-spec-cap");
  });

  /** The ceiling of the printed flags as each of the four argument parsers reads it, in whole micro-USD. */
  function ceilingOf(h: { spec: string; ledger: string; ceiling: string }): number[] {
    const base = ["--out", "made-up-out", "--ledger", h.ledger, "--ceiling-usd", h.ceiling, "--spec", h.spec];
    const parsed = [
      se.parseStillArgs(["--plan", "made-up-plan.json", "--item", "made-up-item", ...base]).ceilingUsd,
      rw.parseRunwayArgs(["--plan", "made-up-plan.json", ...base]).ceilingUsd,
      ra.parseRunwayAudioArgs(["swap", "--in", "made-up.wav", "--voice", "Bernard", "--remove-noise", "true", "--plan-id", "made-up", ...base]).ceilingUsd,
      vg.parseArgs(["--prompt", "made-up.txt", "--model", "gemini-omni-1.2-flash", "--seconds", "6", "--resolution", "720p", ...base]).ceilingUsd,
    ];
    return parsed.map((n) => vg.usdToMicro(n));
  }
});

// ── (11) item and price ─────────────────────────────────────────────────────────────────

describe("11 item and price", () => {
  it("an id found in both stills[] and clips[] refuses item-ambiguous", () => {
    // clip-b as a still too: a copy of the no-car still under the id of the clip (the lists are checked one by one)
    const { spec } = specDir((s) => void s.stills.push({ ...s.stills[1], id: "clip-b" }));
    expect(refusal(room(spec, "--item", "clip-b"), "item-ambiguous")).toBe("item-ambiguous clip-b is in stills[] and in clips[]");
  });

  it("--item naming no stills[] or clips[] id refuses item-missing", () => {
    const { spec } = specDir();
    expect(refusal(room(spec, "--item", "made-up-item"), "item-missing")).toBe("item-missing made-up-item is in no stills[] or clips[] item");
  });

  it("--item and --price together exit 2 with one usage line", () => {
    const { spec } = specDir();
    const r = room(spec, "--item", "clip-a", "--price", "0.3");
    expect(refusal(r, "usage")).toContain("one of --item <id> and --price <usd>");
  });

  it("neither --item nor --price exits 2 with one usage line", () => {
    const { spec } = specDir();
    expect(refusal(room(spec), "usage")).toContain("one of --item <id> and --price <usd>");
  });

  it("--price that is not a plain number (a sign, an exponent or a separator) exits 2 with a usage line", () => {
    const { spec } = specDir();
    for (const bad of ["-0.5", "1e-7", "0,5", "0.5 ", " 0.5", "0.5.1", ""]) {
      const r = room(spec, "--price", bad);
      expect([JSON.stringify(bad), refusal(r, "usage")]).toEqual([JSON.stringify(bad), "usage --price must be a plain number"]);
    }
  });

  it("--price 0.79 passes with item=price-flag (a paid step the spec does not list)", () => {
    const { dir, spec } = specDir();
    spendOf(dir, [spendLine("runway", 0.1)]);
    const r = room(spec, "--price", "0.79");
    expect([r.code, r.err]).toEqual([0, ""]);
    expect(r.out.split("\n")[0]).toBe("film-budget ledger=present spent usd=0.100 price usd=0.790 cap usd=1 room-after usd=0.110 reserve usd=0.100 item=price-flag");
  });

  it("an unknown flag exits 2 with a usage line", () => {
    const { spec } = specDir();
    const r = room(spec, "--item", "clip-a", "--bogus", "x");
    expect(refusal(r, "usage")).toBe('usage unknown option "--bogus"');
  });
});

// ── (12) hostile spend files ────────────────────────────────────────────────────────────

describe("12 hostile spend files", () => {
  it("a .lock file beside the spend file exits 2 with ledger-busy; the lock stays", () => {
    const { dir, spec } = specDir();
    spendOf(dir);
    fs.writeFileSync(path.join(dir, "example-spend.jsonl.lock"), "made-up lock holder");
    const line = refusal(room(spec, "--item", "clip-a"), "ledger-busy");
    expect(line).toContain(path.join(real(dir), "example-spend.jsonl.lock"));
    expect(fs.readFileSync(path.join(dir, "example-spend.jsonl.lock"), "utf8")).toBe("made-up lock holder");
  });

  it("a spend path that is a folder exits 2 with ledger-unreadable", () => {
    const { dir, spec } = specDir();
    fs.mkdirSync(path.join(dir, "example-spend.jsonl"));
    expect(refusal(room(spec, "--item", "clip-a"), "ledger-unreadable")).toContain(real(path.join(dir, "example-spend.jsonl")));
  });

  /** A spend file of the given raw text: room refuses with ledger-unreadable and the text names the fault. */
  function unreadable(text: string, detail: string): void {
    const { dir, spec } = specDir();
    fs.writeFileSync(path.join(dir, "example-spend.jsonl"), text);
    const line = refusal(room(spec, "--item", "clip-a"), "ledger-unreadable");
    expect(line).toContain(real(path.join(dir, "example-spend.jsonl")));
    expect(line).toContain(detail); // the wording of readLedgerTotal: one reader, no second looser one
  }

  it("a spend line with service made-up-service exits 2 with ledger-unreadable", () => {
    unreadable('{"kind":"attempt","service":"made-up-service","cost_usd":0.1}\n', "a line has no known service");
  });

  it("a line that is not JSON exits 2 with ledger-unreadable", () => {
    unreadable('{"kind":"attempt","service":"runway","cost_usd":0.1}\nnot json at all\n', "a line is not JSON");
  });

  it("a last line with no final newline exits 2 with ledger-unreadable", () => {
    unreadable('{"kind":"attempt","service":"runway","cost_usd":0.1}\n{"kind":"attempt","service":"runway","cost_usd":0.1}', "last line has no final newline");
  });

  it("a spend file that does not exist exits 0 with ledger=absent spent usd=0.000", () => {
    const { dir, spec } = specDir();
    const r = room(spec, "--item", "clip-a");
    expect([r.code, r.err]).toEqual([0, ""]);
    expect(r.out.split("\n")[0]).toBe("film-budget ledger=absent spent usd=0.000 price usd=0.250 cap usd=1 room-after usd=0.750 reserve usd=0.100 item=clip-a");
    expect(fs.readdirSync(dir)).toEqual(["film-spec.json"]); // the file is not made
  });
});

// ── (13) no write, no call ──────────────────────────────────────────────────────────────

describe("13 no write, no call", () => {
  /** Run room with global fetch replaced by a function that throws; the folder listing must be equal before and after. */
  function runQuietly(spec: string, ...rest: string[]): CliResult {
    const dir = path.dirname(spec);
    const before = listing(dir);
    const fence = globalThis.fetch;
    let asked = 0;
    (globalThis as { fetch: typeof fetch }).fetch = (() => {
      asked++;
      throw new Error("film:budget room must make no call");
    }) as typeof fetch;
    let r: CliResult;
    try {
      r = room(spec, ...rest);
    } finally {
      (globalThis as { fetch: typeof fetch }).fetch = fence;
    }
    expect(asked).toBe(0);
    expect(listing(dir)).toEqual(before);
    expect(fs.readdirSync(dir).filter((f) => f.endsWith(".lock"))).toEqual([]);
    return r as CliResult;
  }

  it("the pass case: the temp folder is equal before and after, no .lock file, no fetch call", () => {
    const { spec } = specDir((s) => void (s.budget.cap_usd = 5));
    spendOf(path.dirname(spec), [spendLine("gemini-image", 0.1), spendLine("runway", 0.2)]);
    const r = runQuietly(spec, "--price", "0.7");
    expect([r.code, r.out.split("\n")[2]]).toEqual([0, "PASS film-budget"]);
  });

  it("the over-cap case: the temp folder is equal before and after, no .lock file, no fetch call", () => {
    const { spec } = specDir();
    spendOf(path.dirname(spec), [spendLine("gemini-image", 0.1), spendLine("runway", 0.2)]);
    const r = runQuietly(spec, "--price", "0.71");
    expect([r.code, r.err.trim().split(/\s+/)[0]]).toEqual([2, "over-cap"]);
  });
});

// ── (14) the docs ───────────────────────────────────────────────────────────────────────

describe("14 docs", () => {
  const doc = (name: string): string => fs.readFileSync(path.join(REPO, "docs", name), "utf8").replace(/\r\n/g, "\n");
  const USAGE = "npm run film:budget -- room --spec <file> (--item <id> | --price <usd>)";
  const CODES = ["spec-invalid", "spec-not-passed", "wrong-ledger", "over-spec-cap", "spec-missing", "over-cap", "item-missing", "item-ambiguous"];

  it("docs/film-budget.md holds the usage line and each of the eight code words", () => {
    const text = doc("film-budget.md");
    expect(text).toContain(USAGE);
    for (const code of CODES) expect([code, new RegExp(`(?:^|[^a-z-])${code}([^a-z-]|$)`, "m").test(text)]).toEqual([code, true]);
    expect(text).toContain("PASS film-budget");
    expect(text).toContain("paid-flags --spec");
  });

  it("the three paid docs hold a --spec line each", () => {
    for (const name of ["still-edit.md", "runway-tryout.md", "runway-audio.md"]) {
      expect([name, doc(name).split("\n").some((l) => l.includes("--spec"))]).toEqual([name, true]);
    }
  });

  it("the two look docs no longer say that video:tryout holds no film spec, and keep that the references are not compared", () => {
    for (const name of ["getspace-still-look.md", "getspace-clip-look.md"]) {
      const text = doc(name);
      const held = text.split("\n").filter((l) => l.includes("video:tryout") && l.includes("hold no film spec"));
      expect([name, held]).toEqual([name, []]);
      expect([name, /video:tryout` and `video:gen` take the film spec[\s\S]{0,200}place_ref_sha256[\s\S]{0,40}cast_ref_sha256/.test(text)]).toEqual([name, true]);
    }
  });

  it("docs/film-spec.md names the spec check and docs/film-budget.md in the budget.ledger bullet", () => {
    const text = doc("film-spec.md");
    expect(text).toContain("docs/film-budget.md");
    expect(text).not.toContain("by a later ticket");
  });
});
