/**
 * Row A69 — the film:spec check (video/filmSpec.ts) on the made-up specs of fixtures/film-spec.
 *
 * A spec built in the test goes through checkFilmSpec with the two plan files of the fixture
 * folder loaded; the file-based cases go through runFilmSpec. Each refusal line starts with
 * its code word, so a case looks for the line that starts with its code and names its id.
 */
import * as crypto from "crypto";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import { loadPlan as loadStillPlan, StillPlan } from "../../adapters/stillEdit";
import { loadPlan as loadTryoutPlan, RunwayPlan } from "../../adapters/runway";
import { PAID_SPEND_CAP_USD, usdToMicro } from "../../adapters/videogen";
import {
  checkFilmSpec,
  CLIP_WORDS,
  CliResult,
  LOOK_CLAUSES,
  LOOK_FIELDS,
  PASS_LINE,
  runFilmSpec,
  SPEC_SCHEMA,
  STILL_TAIL_CLAUSE,
  TOP_KEYS,
} from "../filmSpec";
import { HOME_RE, NUMBER_WORDS } from "../getspaceStoryboard";

const ROOT = path.resolve(__dirname, "..", "..");
const FX = path.join(ROOT, "fixtures", "film-spec");
const DOC = path.join(ROOT, "docs", "film-spec.md");
const GOOD = path.join(FX, "good.json");
const THREE_FAULTS = path.join(FX, "three-faults.json");
const STILL_PLAN = path.join(FX, "still-plan.json");
const TRYOUT_PLAN = path.join(FX, "tryout-plan.json");

/** The code words a refusal line starts with. */
const CODES = [
  "spec-invalid", "too-long", "scene-missing", "look-field-missing", "driver-side", "door-room",
  "look-clause-missing", "tail-clause-missing", "clip-prompt", "line-digit", "caption-note",
  "ui-over-footage", "budget-missing", "ledger-path", "cap-above-engine", "over-budget",
  "plan-drift", "plan-missing", "price-low", "ref-missing",
];

type Any = Record<string, any>;

function readText(file: string): string {
  return fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");
}
function readJson(file: string): Any {
  return JSON.parse(readText(file));
}
/** A fresh copy of the good spec. */
function good(): Any {
  return JSON.parse(JSON.stringify(readJson(GOOD))) as Any;
}
/** The two plan files of the fixture folder, loaded by the loaders of the paid tools. */
function plans(): { still: StillPlan; tryout: RunwayPlan } {
  return { still: loadStillPlan(STILL_PLAN), tryout: loadTryoutPlan(TRYOUT_PLAN) };
}
/** The refusal lines of a spec built in the test, with the tie to the two plan files; [] is a pass. */
function faults(spec: unknown): string[] {
  const p = plans();
  return checkFilmSpec(spec, { still: p.still, tryout: p.tryout });
}
/** The one refusal line that starts with the code word, or undefined. */
function line(lines: string[], code: string): string | undefined {
  return lines.find((l) => l === code || l.startsWith(`${code} `));
}
/** Refuse with one line of the code word that holds the named id or field. */
function refuse(lines: string[], code: string, named: string): void {
  const l = line(lines, code);
  expect(l).toBeDefined();
  expect(String(l)).toContain(named);
}
function run(extra: string[]): CliResult {
  return runFilmSpec(["check", ...extra]);
}
/** A folder for spec files a case builds; it is removed after the last case. */
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "film-spec-test-"));
afterAll(() => {
  fs.rmSync(TMP, { recursive: true, force: true });
});
/** Write a spec built in the test as a file the command line can read. */
function writeSpec(spec: unknown): string {
  const file = path.join(TMP, `${crypto.randomUUID()}.json`);
  fs.writeFileSync(file, JSON.stringify(spec));
  return file;
}
function lastLine(text: string): string {
  return text.replace(/\r\n/g, "\n").trimEnd().split("\n").pop() as string;
}
function errLines(r: CliResult): string[] {
  return r.err === "" ? [] : r.err.replace(/\r\n/g, "\n").split("\n").filter((l) => l !== "");
}
/** The good spec with its clip beats removed: the prices then are the still prices only. */
function noClips(spec: Any): Any {
  spec.beats = spec.beats.filter((b: Any) => b.kind === "card");
  spec.clips = [];
  return spec;
}
function withPrices(spec: Any, cap: number, reserve: number, stillPrices: number[]): Any {
  noClips(spec);
  spec.stills = spec.stills.slice(0, stillPrices.length);
  spec.stills.forEach((s: Any, i: number) => {
    s.price_usd = stillPrices[i];
  });
  spec.budget.cap_usd = cap;
  spec.budget.reserve_usd = reserve;
  return spec;
}
/** The car still's prompt with one look clause replaced by other words. */
function withoutClause(prompt: string, field: string, value: string): string {
  const clause = LOOK_CLAUSES[field][value];
  expect(prompt.toLowerCase()).toContain(clause);
  return prompt.replace(new RegExp(clause, "i"), "the street outside is quiet");
}

describe("film:spec check", () => {
  describe("the run line and the script", () => {
    it("good spec passes, and package.json holds the script line", () => {
      const r = run(["--spec", GOOD]);
      expect(r.code).toBe(0);
      expect(r.err).toBe("");
      expect(lastLine(r.out)).toBe(PASS_LINE);
      expect(r.out).toContain("plan-tie still=not-checked tryout=not-checked\n");
      const pkg = JSON.parse(readText(path.join(ROOT, "package.json")));
      expect(pkg.scripts["film:spec"]).toBe("tsx tools/filmSpec.ts");
      expect(fs.existsSync(path.join(ROOT, "tools", "filmSpec.ts"))).toBe(true);
    });

    it("the good spec holds no refusal, and its beats sum equals film.max_seconds", () => {
      const s = good();
      const sum = s.beats.reduce((n: number, b: Any) => n + b.seconds, 0);
      expect(sum).toBe(s.film.max_seconds);
      expect(faults(s)).toEqual([]);
    });

    it("the fixtures, the doc and the two loaders hold what the tests lean on", () => {
      expect(readJson(GOOD).schema).toBe(SPEC_SCHEMA);
      const p = plans();
      expect(p.still.items.length).toBe(readJson(GOOD).stills.length);
      expect(p.tryout.clips.length).toBe(readJson(GOOD).clips.length);
      expect(Object.keys(readJson(GOOD)).sort()).toEqual([...TOP_KEYS].sort());
    });
  });

  describe("length", () => {
    it("is too long above film.max_seconds", () => {
      const s = good();
      s.beats[0].seconds = 3;
      const l = faults(s);
      refuse(l, "too-long", "21");
      expect(l).toHaveLength(1);
      expect(errLines(run(["--spec", writeSpec(s)]))).toEqual(l);
    });

    it("passes with a sum equal to film.max_seconds", () => {
      expect(faults(good())).toEqual([]);
      expect(lastLine(run(["--spec", GOOD]).out)).toBe(PASS_LINE);
    });

    it.each([
      ["missing", undefined],
      ["a string", "20"],
      ["zero", 0],
      ["negative", -5],
    ])("refuses with film.max_seconds %s", (_label, value) => {
      const s = good();
      if (value === undefined) delete s.film.max_seconds;
      else s.film.max_seconds = value;
      const l = faults(s);
      expect(l).toHaveLength(1);
      refuse(l, "spec-invalid", "film.max_seconds");
    });

    it("refuses a beat whose seconds is 0, naming the beat", () => {
      const s = good();
      s.beats[1].seconds = 0;
      const l = faults(s);
      expect(l).toHaveLength(1);
      refuse(l, "spec-invalid", "beat 2");
      expect(l[0]).toContain("seconds");
    });
  });

  describe("still look fields", () => {
    it.each([
      ["absent", undefined],
      ["unknown (van)", "van"],
    ])("refuses a car still whose scene is %s", (_label, value) => {
      const s = good();
      if (value === undefined) delete s.stills[0].scene;
      else s.stills[0].scene = value;
      const l = faults(s);
      expect(l).toHaveLength(1);
      refuse(l, "scene-missing", "car-a");
    });

    it.each(LOOK_FIELDS)("refuses a car still with no %s", (field) => {
      const s = good();
      delete s.stills[0][field];
      const l = faults(s);
      expect(l).toHaveLength(1);
      expect(l[0]).toBe(`look-field-missing car-a ${field}`);
    });

    it.each(LOOK_FIELDS)("refuses a still with no scene and no %s: the look rule runs without a scene", (field) => {
      const s = good();
      delete s.stills[0].scene;
      delete s.stills[0][field];
      expect(faults(s)).toEqual([`scene-missing car-a`, `look-field-missing car-a ${field}`]);
    });

    it("refuses driver_side left on a still whose scene is unknown", () => {
      const s = good();
      s.stills[0].scene = "van";
      s.stills[0].driver_side = "left";
      expect(faults(s)).toEqual([`scene-missing car-a scene "van"`, `driver-side car-a driver_side "left"`]);
    });

    it("refuses driver_side left", () => {
      const s = good();
      s.stills[0].driver_side = "left";
      const l = faults(s);
      refuse(l, "driver-side", "car-a");
      expect(l).toHaveLength(1);
    });

    it("refuses door_room no", () => {
      const s = good();
      s.stills[0].door_room = "no";
      const l = faults(s);
      refuse(l, "door-room", "car-a");
      expect(l).toHaveLength(1);
    });

    it("refuses pillar_side middle as spec-invalid naming the still", () => {
      const s = good();
      s.stills[0].pillar_side = "middle";
      const l = faults(s);
      expect(l).toHaveLength(1);
      expect(l[0].startsWith("spec-invalid ")).toBe(true);
      expect(l[0]).toContain("car-a");
      expect(l[0]).toContain("pillar_side");
    });

    it("asks a no-car still for no look field", () => {
      const s = good();
      s.stills[1].driver_side = "left";
      expect(faults(s)).toEqual([]);
    });
  });

  describe("look clause in the prompt", () => {
    const CASES: [string, string][] = [
      ["driver_side", "right"],
      ["pillar_side", "left"],
      ["pillar_side", "right"],
      ["door_room", "yes"],
    ];
    it.each(CASES)("refuses a car still whose prompt lacks the clause for %s %s", (field, value) => {
      const s = good();
      s.stills[0][field] = value;
      const clause = LOOK_CLAUSES[field][value];
      if (value === "right" && field === "pillar_side") {
        s.stills[0].prompt = s.stills[0].prompt.replace(LOOK_CLAUSES.pillar_side.left, clause);
      }
      s.stills[0].prompt = withoutClause(s.stills[0].prompt, field, value);
      const l = faults(s);
      const look = l.filter((x) => x.startsWith("look-clause-missing"));
      expect(look).toEqual([`look-clause-missing car-a ${field}`]);
    });

    it.each(CASES)("passes when the prompt holds the clause for %s %s in another letter case", (field, value) => {
      const s = good();
      s.stills[0][field] = value;
      const clause = LOOK_CLAUSES[field][value];
      if (field === "pillar_side") {
        s.stills[0].prompt = s.stills[0].prompt.replace(LOOK_CLAUSES.pillar_side.left, clause.toUpperCase());
      }
      const p = plans();
      const own = checkFilmSpec(s, { still: p.still, tryout: p.tryout });
      expect(own.filter((x) => x.startsWith("look-clause-missing"))).toEqual([]);
    });

    it("docs/film-spec.md holds each clause constant of the code", () => {
      const doc = readText(DOC);
      for (const field of LOOK_FIELDS) {
        for (const clause of Object.values(LOOK_CLAUSES[field])) expect(doc).toContain(clause);
      }
      expect(doc).toContain(STILL_TAIL_CLAUSE);
      expect(doc).toContain(CLIP_WORDS);
    });
  });

  describe("exact prompt words", () => {
    it("refuses a still prompt that lacks the tail clause", () => {
      const s = good();
      s.stills[1].prompt = "A plain grey wall in soft daylight.";
      const l = faults(s);
      const tail = l.filter((x) => x.startsWith("tail-clause-missing"));
      expect(tail).toEqual(["tail-clause-missing no-car-a"]);
    });

    it("refuses a still prompt with the clause in the middle and words after it", () => {
      const s = good();
      s.stills[1].prompt = `A plain grey wall. ${STILL_TAIL_CLAUSE} Then a red door opens.`;
      refuse(faults(s), "tail-clause-missing", "no-car-a");
    });

    it("passes a still prompt with white space and one full stop after the clause", () => {
      const s = good();
      s.stills[1].prompt = `${s.stills[1].prompt} \n`;
      expect(checkFilmSpec(s)).toEqual([]);
    });

    it("refuses a clip prompt without the clip words", () => {
      const s = good();
      s.clips[0].prompt = "The door opens slowly. No text on screen.";
      const l = faults(s);
      refuse(l, "clip-prompt", "clip-a");
    });
    it("refuses a clip prompt with other words in place of the clip words", () => {
      const s = good();
      s.clips[0].prompt = s.clips[0].prompt.replace(new RegExp(CLIP_WORDS, "i"), "A cut between two shots");
      expect(s.clips[0].prompt).not.toMatch(/continuous/i);
      refuse(faults(s), "clip-prompt", "clip-a");
    });
  });

  describe("lines and captions", () => {
    it("refuses a line with a digit", () => {
      const s = good();
      s.lines[0].words = "Take 3 steps back from the car.";
      refuse(faults(s), "line-digit", "line-1");
    });
    it("refuses a line with a number word", () => {
      const s = good();
      s.lines[0].words = "Wait three minutes by the door.";
      const l = faults(s);
      expect(l.filter((x) => x.startsWith("line-digit"))).toEqual(["line-digit line-1"]);
      expect(NUMBER_WORDS.has("three")).toBe(true);
    });
    it("refuses a caption with round brackets", () => {
      const s = good();
      s.captions[0].text = "Door opens (said in Malay)";
      expect(faults(s)).toEqual(["caption-note cap-1"]);
    });
    it("refuses a caption with square brackets", () => {
      const s = good();
      s.captions[0].text = "[Malay] Door opens";
      expect(faults(s)).toEqual(["caption-note cap-1"]);
    });
    it("refuses a caption with full-width brackets", () => {
      const s = good();
      s.captions[0].text = "（Malay） Door opens";
      expect(faults(s)).toEqual(["caption-note cap-1"]);
    });
  });

  describe("no app UI over footage", () => {
    it("refuses inset_screen on a beat of kind clip", () => {
      const s = good();
      s.beats[1].inset_screen = "screen-a";
      expect(faults(s)).toEqual(["ui-over-footage 2"]);
    });
    it("refuses inset_screen on a beat of kind card", () => {
      const s = good();
      s.beats[0].inset_screen = "screen-a";
      expect(faults(s)).toEqual(["ui-over-footage 1"]);
    });
    it("passes a clip-inset beat with a clip source and an inset_screen", () => {
      const s = good();
      expect(s.beats[3]).toMatchObject({ kind: "clip-inset", source: "clip-b", inset_screen: "screen-a" });
      expect(faults(s)).toEqual([]);
    });
    it.each([
      ["a number", 5, "ref-missing beat 4 inset_screen 5"],
      ["null", null, "ref-missing beat 4 inset_screen null"],
      ["no value", undefined, "ref-missing beat 4 inset_screen is missing"],
    ])("refuses a clip-inset beat with inset_screen %s, naming the beat and the field", (_label, value, want) => {
      const s = good();
      if (value === undefined) delete s.beats[3].inset_screen;
      else s.beats[3].inset_screen = value;
      expect(faults(s)).toEqual([want]);
      const r = run(["--spec", writeSpec(s)]);
      expect(r.code).toBe(2);
      expect(errLines(r)).toEqual([want]);
      expect(r.out).not.toContain(PASS_LINE);
    });
    it("keeps ui-over-footage for a clip beat and a card beat with a non-string inset_screen", () => {
      const s = good();
      s.beats[1].inset_screen = null;
      expect(faults(s)).toEqual(["ui-over-footage 2"]);
      const t = good();
      t.beats[0].inset_screen = 5;
      expect(faults(t)).toEqual(["ui-over-footage 1"]);
    });
  });

  describe("budget", () => {
    it("refuses an absent ledger", () => {
      const s = good();
      delete s.budget.ledger;
      refuse(faults(s), "budget-missing", "budget.ledger");
    });
    it("refuses an empty ledger", () => {
      const s = good();
      s.budget.ledger = "";
      refuse(faults(s), "budget-missing", "budget.ledger");
    });
    it("refuses an absolute ledger, a .. part and a leading tilde", () => {
      const absolute = path.resolve(FX, "..", "made-up-spend.jsonl");
      expect(path.isAbsolute(absolute)).toBe(true);
      for (const ledger of [absolute, "../made-up-spend.jsonl", "~/made-up-spend.jsonl", "~ledger.jsonl"]) {
        const s = good();
        s.budget.ledger = ledger;
        const l = faults(s);
        expect(l).toHaveLength(1);
        expect(l[0].startsWith("ledger-path ")).toBe(true);
      }
    });
    it.each([
      ["absent", undefined],
      ["zero", 0],
      ["a string", "1"],
      ["not finite", NaN],
    ])("refuses a cap that is %s", (_label, value) => {
      const s = good();
      if (value === undefined) delete s.budget.cap_usd;
      else s.budget.cap_usd = value;
      const l = faults(s);
      expect(l).toHaveLength(1);
      refuse(l, "budget-missing", "budget.cap_usd");
    });
    it("refuses a cap above PAID_SPEND_CAP_USD, and passes one equal to it", () => {
      const s = good();
      s.budget.cap_usd = 46.01;
      expect(46.01 > PAID_SPEND_CAP_USD).toBe(true);
      const l = faults(s);
      expect(l).toHaveLength(1);
      expect(l[0].startsWith("cap-above-engine ")).toBe(true);
      s.budget.cap_usd = PAID_SPEND_CAP_USD;
      expect(faults(s)).toEqual([]);
    });
    it("refuses a negative price and an absent price, naming the field", () => {
      const s = good();
      s.stills[0].price_usd = -0.04;
      refuse(faults(s), "spec-invalid", "stills.car-a.price_usd");
      const t = good();
      delete t.clips[1].price_usd;
      refuse(faults(t), "spec-invalid", "clips.clip-b.price_usd");
    });
    it("refuses an absent reserve, naming the field", () => {
      const s = good();
      delete s.budget.reserve_usd;
      refuse(faults(s), "spec-invalid", "budget.reserve_usd");
    });
    it("passes a total equal to the cap when a float sum gets it wrong", () => {
      expect(0.1 + 0.2 > 0.3).toBe(true);
      const s = withPrices(good(), 0.3, 0, [0.1, 0.2]);
      expect(usdToMicro(0.1) + usdToMicro(0.2)).toBe(usdToMicro(0.3));
      expect(faults(s)).toEqual([]);
    });
    it("refuses a total one cent above the cap", () => {
      const s = withPrices(good(), 0.29, 0, [0.1, 0.2]);
      expect(faults(s).map((x) => x.split(" ")[0])).toEqual(["over-budget"]);
    });
    it("counts the reserve: prices at the cap plus a reserve refuse", () => {
      const s = withPrices(good(), 0.3, 0.01, [0.1, 0.2]);
      expect(faults(s).map((x) => x.split(" ")[0])).toEqual(["over-budget"]);
    });
  });

  describe("guard: no write, no call", () => {
    type Entry = { name: string; size: number; sha: string };
    function listing(dir: string): Entry[] {
      return fs
        .readdirSync(dir)
        .sort()
        .map((name) => {
          const bytes = fs.readFileSync(path.join(dir, name));
          return { name, size: bytes.length, sha: crypto.createHash("sha256").update(bytes).digest("hex") };
        });
    }
    it("writes no file of the fixture folder and makes no fetch call", () => {
      const g = globalThis as { fetch?: unknown };
      const before = g.fetch;
      let calls = 0;
      g.fetch = () => {
        calls += 1;
        throw new Error("fetch was called");
      };
      try {
        const listed = listing(FX);
        expect(listed.length).toBeGreaterThan(1);
        const ok = run(["--spec", GOOD, "--still-plan", STILL_PLAN, "--tryout-plan", TRYOUT_PLAN]);
        expect(ok.code).toBe(0);
        const bad = run(["--spec", THREE_FAULTS, "--still-plan", STILL_PLAN, "--tryout-plan", TRYOUT_PLAN]);
        expect(bad.code).toBe(2);
        expect(calls).toBe(0);
        expect(listing(FX)).toEqual(listed);
      } finally {
        g.fetch = before;
      }
    });
  });

  describe("tie to the paid plan files", () => {
    const both = ["--spec", GOOD, "--still-plan", STILL_PLAN, "--tryout-plan", TRYOUT_PLAN];

    it("passes with both plans matching, and says so", () => {
      const r = run(both);
      expect(r.code).toBe(0);
      expect(r.err).toBe("");
      expect(r.out).toBe(`plan-tie still=checked tryout=checked\n${PASS_LINE}\n`);
    });
    it("says not-checked when no plan flag is given", () => {
      const r = run(["--spec", GOOD]);
      expect(r.code).toBe(0);
      expect(r.out).toBe(`plan-tie still=not-checked tryout=not-checked\n${PASS_LINE}\n`);
    });
    it("says checked for the one plan flag that is given", () => {
      const r = run(["--spec", GOOD, "--still-plan", STILL_PLAN]);
      expect(r.out).toBe(`plan-tie still=checked tryout=not-checked\n${PASS_LINE}\n`);
    });
    it("refuses a still prompt that differs from the plan by its tail clause", () => {
      const s = good();
      s.stills[1].prompt = s.stills[1].prompt.replace(new RegExp(STILL_TAIL_CLAUSE, "i"), "A plain grey wall.");
      expect(s.stills[1].prompt).not.toMatch(/licence/i);
      const l = faults(s);
      expect(l).toEqual(["tail-clause-missing no-car-a", "plan-drift no-car-a prompt"]);
      // the command line ties a spec that passes its own checks: the tail clause in another letter case
      const t = good();
      t.stills[1].prompt = t.stills[1].prompt.replace(new RegExp(STILL_TAIL_CLAUSE, "i"), STILL_TAIL_CLAUSE.toUpperCase());
      expect(t.stills[1].prompt).toContain(STILL_TAIL_CLAUSE.toUpperCase());
      const r = run(["--spec", writeSpec(t), "--still-plan", STILL_PLAN, "--tryout-plan", TRYOUT_PLAN]);
      expect(r.code).toBe(2);
      expect(errLines(r)).toEqual(["plan-drift no-car-a prompt"]);
      expect(r.out).not.toContain(PASS_LINE);
    });
    it("refuses a clip with other seconds than the plan", () => {
      const s = good();
      s.clips[0].seconds = 4;
      const l = faults(s);
      refuse(l, "plan-drift", "clip-a");
      expect(l[0]).toContain("seconds");
    });
    it("refuses a clip with another model than the plan", () => {
      const s = good();
      s.clips[1].model = "other-model";
      refuse(faults(s), "plan-drift", "clip-b");
    });
    it("refuses a clip prompt that differs from the plan", () => {
      const s = good();
      s.clips[0].prompt = `${s.clips[0].prompt} Cut away.`;
      refuse(faults(s), "plan-drift", "clip-a");
    });
    it("refuses a clip id the plan does not hold, and a still id the plan does not hold", () => {
      const s = good();
      s.clips[0].id = "clip-new";
      s.beats[1].source = "clip-new";
      refuse(faults(s), "plan-missing", "clip-new");
      const t = good();
      t.stills[1].id = "still-new";
      refuse(faults(t), "plan-missing", "still-new");
    });
    it("refuses a still price below the plan price, and a clip price below the plan estimate", () => {
      const s = good();
      s.stills[0].price_usd = 0.03;
      const l = faults(s);
      refuse(l, "price-low", "car-a");
      expect(l.filter((x) => x.startsWith("price-low")).length).toBe(1);
      const t = good();
      t.clips[0].price_usd = 0.2;
      refuse(faults(t), "price-low", "clip-a");
      const u = good();
      u.clips[0].price_usd = 0.25;
      expect(faults(u)).toEqual([]);
    });
    it("refuses, exit 2, when a plan file that is given does not exist", () => {
      const r = run(["--spec", GOOD, "--still-plan", path.join(FX, "no-such-plan.json")]);
      expect(r.code).toBe(2);
      expect(errLines(r)).toHaveLength(1);
      expect(errLines(r)[0].startsWith("plan-invalid ")).toBe(true);
      expect(r.out).not.toContain(PASS_LINE);
      const t = run(["--spec", GOOD, "--tryout-plan", path.join(FX, "no-such-plan.json")]);
      expect(t.code).toBe(2);
      expect(errLines(t)[0].startsWith("plan-invalid ")).toBe(true);
    });
    it("refuses a plan file that does not load", () => {
      const r = run(["--spec", GOOD, "--still-plan", GOOD]);
      expect(r.code).toBe(2);
      expect(errLines(r)[0].startsWith("plan-invalid ")).toBe(true);
    });
    it("a spec with its own fault prints that fault and no plan line", () => {
      const s = good();
      s.clips[0].seconds = 4; // drifts from the plan
      s.captions[0].text = "(note)";
      const r = run(["--spec", writeSpec(s), "--still-plan", STILL_PLAN, "--tryout-plan", TRYOUT_PLAN]);
      expect(r.code).toBe(2);
      expect(errLines(r)).toEqual(["caption-note cap-1"]);
      expect(r.out).toBe("");
    });
    it("a spec with a plan fault only still prints the plan-tie line on exit 2: the tie ran", () => {
      const s = good();
      s.clips[0].model = "other-model"; // clean on its own; the plan holds another model
      expect(checkFilmSpec(s)).toEqual([]);
      const r = run(["--spec", writeSpec(s), "--still-plan", STILL_PLAN, "--tryout-plan", TRYOUT_PLAN]);
      expect(r.code).toBe(2);
      expect(r.out).toBe("plan-tie still=checked tryout=checked\n");
      expect(errLines(r)).toEqual(["plan-drift clip-a model"]);
    });
    it("docs/film-spec.md says that a spec with a fault of its own prints no plan-tie line", () => {
      const doc = readText(DOC);
      expect(doc).toContain("A spec with a fault of its own prints no `plan-tie` line");
      expect(doc).not.toContain("on a fault of the spec, the line before holds the tie");
    });
  });

  describe("ids and shape", () => {
    it("refuses another schema", () => {
      const s = good();
      s.schema = "film-spec/2";
      expect(faults(s)).toEqual(['spec-invalid schema "film-spec/2" is not film-spec/1']);
    });
    it("refuses an unknown top-level key", () => {
      const s = good();
      s.extra = 1;
      expect(faults(s)).toEqual(["spec-invalid unknown top-level key extra"]);
    });
    it.each(["stills", "clips", "lines", "captions", "screens"])("refuses a duplicate id in %s", (key) => {
      const s = good();
      s[key].push(JSON.parse(JSON.stringify(s[key][0])));
      const l = faults(s);
      expect(l).toHaveLength(1);
      expect(l[0].startsWith("spec-invalid ")).toBe(true);
      expect(l[0]).toContain(s[key][0].id);
    });
    it("refuses an item with no id", () => {
      const s = good();
      delete s.captions[1].id;
      expect(faults(s)).toEqual(["spec-invalid captions[1] has no id", "ref-missing cap-2"]);
    });
    it("refuses an unknown beat kind", () => {
      const s = good();
      s.beats[1].kind = "freeze";
      const l = faults(s);
      expect(l[0].startsWith("spec-invalid ")).toBe(true);
      expect(l[0]).toContain("freeze");
    });
    it("refuses a clip whose start_still is not in stills", () => {
      const s = good();
      s.clips[0].start_still = "still-x";
      expect(faults(s)).toEqual(["ref-missing still-x"]);
    });
    it("refuses a clip with no start_still (the hand-made still gap)", () => {
      const s = good();
      delete s.clips[0].start_still;
      expect(faults(s)).toEqual(["ref-missing clip clip-a start_still is missing"]);
    });
    it("refuses a beat whose line id is not in the spec", () => {
      const s = good();
      s.beats[0].line = "line-x";
      expect(faults(s)).toEqual(["ref-missing line-x"]);
    });
    it("refuses a beat whose caption id is not in the spec", () => {
      const s = good();
      s.beats[0].caption = "cap-x";
      expect(faults(s)).toEqual(["ref-missing cap-x"]);
    });
    it("refuses kind clip whose source is a screen id", () => {
      const s = good();
      s.beats[1].source = "screen-a";
      expect(faults(s)).toEqual(["ref-missing screen-a"]);
    });
    it("refuses kind screen whose source is a clip id", () => {
      const s = good();
      s.beats[2].source = "clip-a";
      expect(faults(s)).toEqual(["ref-missing clip-a"]);
    });
    it("refuses kind card with a source", () => {
      const s = good();
      s.beats[0].source = "clip-a";
      expect(faults(s)).toEqual(["ref-missing clip-a beat beat 1 is a card and takes no source"]);
    });
    it("refuses a clip or screen beat with no source", () => {
      const s = good();
      delete s.beats[1].source;
      expect(faults(s)).toEqual(["ref-missing beat 2 source is missing"]);
      const t = good();
      delete t.beats[2].source;
      expect(faults(t)).toEqual(["ref-missing beat 3 source is missing"]);
    });
    it("refuses an inset_screen that is not a screen id", () => {
      const s = good();
      s.beats[3].inset_screen = "clip-a";
      expect(faults(s)).toEqual(["ref-missing clip-a"]);
    });
  });

  describe("output rule", () => {
    it("prints each fault of a spec with three faults, and no PASS line", () => {
      const r = run(["--spec", THREE_FAULTS]);
      const l = errLines(r);
      expect(r.code).toBe(2);
      expect(l).toHaveLength(3);
      expect(l.map((x) => x.split(" ")[0]).sort()).toEqual(["caption-note", "tail-clause-missing", "too-long"]);
      expect(r.out).not.toContain(PASS_LINE);
    });
    it("prints alone a spec that is not readable JSON, and a wrong schema", () => {
      const s = readJson(THREE_FAULTS);
      s.schema = "film-spec/2";
      s.captions[0].text = "Door opens";
      const r = run(["--spec", writeSpec(s)]);
      expect(r.code).toBe(2);
      expect(errLines(r)).toEqual(['spec-invalid schema "film-spec/2" is not film-spec/1']);
      expect(r.out).not.toContain(PASS_LINE);
      const t = run(["--spec", DOC]);
      expect(t.code).toBe(2);
      expect(errLines(t)).toHaveLength(1);
      expect(errLines(t)[0].startsWith("spec-invalid spec ")).toBe(true);
      expect(t.out).toBe("");
    });
    it("refuses a spec file that does not exist", () => {
      const r = run(["--spec", path.join(FX, "no-such-spec.json")]);
      expect(r.code).toBe(2);
      expect(errLines(r)).toEqual([`spec-invalid spec ${path.join(FX, "no-such-spec.json")} is not readable JSON`]);
    });
    it("refuses a bad command line", () => {
      const bad = [[], ["--spec", GOOD], ["check"], ["check", "--spec"], ["check", "--spec", GOOD, "--other", "x"]];
      for (const argv of bad) {
        const r = runFilmSpec(argv);
        expect({ argv, code: r.code, err: r.err, out: r.out }).toEqual({ argv, code: 2, err: expect.stringMatching(/^usage .*\n$/), out: "" });
      }
    });
    it("every refusal line of the built specs starts with a code word", () => {
      const built: Any[] = [];
      const base = good();
      for (const k of TOP_KEYS) {
        const s = good();
        delete s[k];
        built.push(s);
      }
      built.push({ ...base, film: "x", budget: [], beats: {}, stills: "x", facts: 1 });
      built.push({ ...base, film: { ...base.film, slug: "Bad Slug", width: 0 } });
      built.push({ ...base, beats: [{ n: 1, kind: "clip", seconds: 1 }, { seconds: 2, kind: "card" }, { ...base.beats[0] }] });
      built.push({ ...base, lines: [{ id: "l", words: 3 }, { id: "m", words: "ok" }], captions: [{ id: "c" }] });
      built.push({ ...base, clips: [{ id: "c" }, { ...base.clips[0], seconds: 0, model: 3 }] });
      built.push({ ...base, screens: {}, stills: [{ id: "s", scene: "car", driver_side: 4, door_room: null, pillar_side: 2 }] });
      const all: string[] = [];
      for (const s of built) all.push(...faults(s));
      expect(all.length).toBeGreaterThan(20);
      for (const l of all) {
        expect(l).not.toContain("\n");
        expect(CODES.some((c) => l === c || l.startsWith(`${c} `))).toBe(true);
      }
    });
  });

  describe("public repo", () => {
    it("no fixture file and no line of the doc holds a home path, and no fixture ledger is absolute", () => {
      const files = fs.readdirSync(FX).sort();
      expect(files).toEqual(["good.json", "still-plan.json", "three-faults.json", "tryout-plan.json"]);
      for (const name of files) {
        expect(HOME_RE.test(readText(path.join(FX, name)))).toBe(false);
        const spec = readJson(path.join(FX, name));
        if (spec.schema === SPEC_SCHEMA) {
          expect(typeof spec.budget.ledger).toBe("string");
          expect(path.isAbsolute(spec.budget.ledger)).toBe(false);
        }
      }
      expect(HOME_RE.test(readText(DOC))).toBe(false);
    });
    it("refuses a ledger under a home path", () => {
      // two made-up home paths, built from parts so that no home path sits in this file
      const macHome = path.join(path.parse(GOOD).root, "Users", "example-made-up", "spend.jsonl");
      const linuxHome = path.join(path.parse(GOOD).root, "home", "example-made-up", "spend.jsonl");
      expect(macHome.startsWith(path.parse(GOOD).root)).toBe(true);
      for (const ledger of [path.join(os.homedir(), "made-up-spend.jsonl"), macHome, linuxHome]) {
        expect(path.isAbsolute(ledger)).toBe(true);
        const s = good();
        s.budget.ledger = ledger;
        const l = faults(s);
        expect(l).toHaveLength(1);
        expect(l[0].startsWith("ledger-path ")).toBe(true);
      }
    });
  });
});
