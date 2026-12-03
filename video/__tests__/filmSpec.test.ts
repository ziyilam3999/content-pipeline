/**
 * Row A69 — the film:spec check (video/filmSpec.ts) on the made-up specs of fixtures/film-spec.
 *
 * A spec built in the test goes through checkFilmSpec with the two plan files of the fixture
 * folder loaded; the file-based cases go through runFilmSpec. Each refusal line starts with
 * its code word, so a case looks for the line that starts with its code and names its id.
 *
 * A70 (the car, the bays): those cases change the prompt of a shot, so most of them read the
 * faults of the spec on its own (no plan tie); the prompts and the app text are made up.
 */
import * as crypto from "crypto";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import { loadPlan as loadStillPlan, StillPlan } from "../../adapters/stillEdit";
import { loadPlan as loadTryoutPlan, RunwayPlan } from "../../adapters/runway";
import { PAID_SPEND_CAP_USD, usdToMicro } from "../../adapters/videogen";
import {
  CAR_CLAUSES,
  CAR_ROLES,
  CAR_WORDS,
  checkFilmSpec,
  CLIP_WORDS,
  CliResult,
  COLOUR_WORDS,
  colourPhrases,
  LAYOUTS,
  LAYOUT_CLAUSES,
  LAYOUT_CLASH_WORDS,
  layoutClashes,
  LOOK_CLAUSES,
  LOOK_FIELDS,
  PASS_LINE,
  runFilmSpec,
  SPEC_SCHEMA,
  STILL_TAIL_CLAUSE,
  TOP_KEYS,
  carClause,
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
  "car-invalid", "car-twice", "car-list-missing", "car-colour-clause-missing", "car-colour-clash",
  "screen-colour", "layout-missing", "place-missing", "layout-clause-missing", "layout-clash",
  "place-ref-missing", "place-ref-place", "place-ref-people", "cast-invalid", "cast-twice",
  "cast-ref-missing", "cast-ref-people", "people-missing", "cast-missing",
];
/** The ten code words of A70. */
const A70_CODES = [
  "car-invalid", "car-twice", "car-list-missing", "car-colour-clause-missing", "car-colour-clash",
  "screen-colour", "layout-missing", "place-missing", "layout-clause-missing", "layout-clash",
];

/** The clause of the only layout, and the two car clauses of the good spec. */
const LAYOUT = LAYOUT_CLAUSES["straight-rows"];
const GIVER_CLAUSE = carClause("giver", "white", "hatchback");
const SEEKER_CLAUSE = carClause("seeker", "red", "hatchback");

/** The lines that start with the code word. */
function ofCode(lines: string[], code: string): string[] {
  return lines.filter((l) => l === code || l.startsWith(`${code} `));
}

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
/** The refusal lines of a spec built in the test, on its own: no plan tie, so a changed prompt adds no plan line. */
function own(spec: unknown): string[] {
  return checkFilmSpec(spec);
}
/** The good spec with its car still showing the seeker's car: the seeker clause in place of the giver clause. */
function seekerStill(spec: Any, clause: string = SEEKER_CLAUSE): Any {
  spec.stills[0].cars = ["seeker-car"];
  expect(spec.stills[0].prompt).toContain(GIVER_CLAUSE);
  spec.stills[0].prompt = spec.stills[0].prompt.replace(GIVER_CLAUSE, clause);
  return spec;
}
/** The good spec with no still or clip in the car park. */
function noCarPark(spec: Any): Any {
  for (const shot of [...spec.stills, ...spec.clips]) shot.place = "other";
  return spec;
}
/** The good spec with a second made-up person, Example Other, whose reference is the new no-car still still-b. */
function withSecondPerson(spec: Any): Any {
  spec.stills.push({ ...spec.stills[1], id: "still-b", people: ["example-other"] });
  spec.cast.push({ id: "example-other", role: "other", name: "Example Other", ref_still: "still-b" });
  return spec;
}
/** A still prompt with a sentence put in before its tail clause. */
function addBeforeTail(prompt: string, sentence: string): string {
  expect(prompt.toLowerCase()).toContain(STILL_TAIL_CLAUSE);
  return prompt.replace(new RegExp(STILL_TAIL_CLAUSE, "i"), `${sentence} ${STILL_TAIL_CLAUSE}`);
}
/** A prompt with the layout clause taken out. */
function withoutLayout(prompt: string): string {
  expect(prompt.toLowerCase()).toContain(LAYOUT);
  return prompt.replace(new RegExp(LAYOUT, "i"), "The bays stretch ahead");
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
      s.stills[1].prompt = `A plain grey wall in soft daylight. ${LAYOUT}.`;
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
    it("refuses a cap above PAID_SPEND_CAP_USD (50.01), and passes one equal to it (50)", () => {
      expect(PAID_SPEND_CAP_USD).toBe(50);
      const s = good();
      s.budget.cap_usd = PAID_SPEND_CAP_USD + 0.01;
      expect(s.budget.cap_usd).toBe(50.01);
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
      s.stills[1].prompt = s.stills[1].prompt.replace(new RegExp(STILL_TAIL_CLAUSE, "i"), `A plain grey wall. ${LAYOUT}.`);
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

  describe("cars and bays of the film (A70)", () => {
    it("the good spec declares a giver car, a seeker car, one layout and a no-car still in the car park", () => {
      const s = good();
      expect(s.cars.map((c: Any) => c.role)).toEqual(["giver", "seeker"]);
      expect(s.car_park).toEqual({ layout: "straight-rows" });
      expect(s.stills[1]).toMatchObject({ scene: "no-car", place: "car-park", cars: [] });
      for (const shot of [...s.stills, ...s.clips]) expect(shot.prompt.toLowerCase()).toContain(LAYOUT);
    });

    it("the word form is lower case and splits at each character that is not a letter", () => {
      const s = good();
      s.stills[1].prompt = addBeforeTail(s.stills[1].prompt, "A grey car-park and a whitewashed car; a red car parked by an end-bay.");
      expect(own(s)).toEqual(['car-colour-clash no-car-a "red car"', 'layout-clash no-car-a "end bay"']);
    });

    it("refuses a car whose role is Giver", () => {
      const s = good();
      s.cars[0].role = "Giver";
      expect(own(s)).toEqual(['car-invalid giver-car role "Giver" is not one of giver, seeker, other']);
    });

    it("refuses a car whose colour is sparkly", () => {
      const s = good();
      s.cars[0].colour = "sparkly";
      const l = own(s);
      expect(ofCode(l, "car-invalid")).toEqual([
        'car-invalid giver-car colour "sparkly" is not one or two words of lower-case letters whose last word is a colour word',
      ]);
      // a car of a colour that is not a colour word owns no colour: its white clause clashes too
      expect(ofCode(l, "car-colour-clash")).toHaveLength(3);
    });

    it("refuses a car whose colour holds two spaces", () => {
      const s = good();
      s.cars[0].colour = "dark  grey";
      const l = own(s);
      expect(ofCode(l, "car-invalid")).toEqual([
        'car-invalid giver-car colour "dark  grey" is not one or two words of lower-case letters whose last word is a colour word',
      ]);
    });

    it("refuses a car with no body", () => {
      const s = good();
      delete s.cars[1].body;
      expect(own(s)).toEqual(['car-invalid seeker-car body missing is not one word of lower-case letters that is not a colour word']);
    });

    it("refuses a car whose body is a colour word", () => {
      const s = good();
      s.cars[1].body = "red";
      expect(ofCode(own(s), "car-invalid")).toEqual([
        'car-invalid seeker-car body "red" is not one word of lower-case letters that is not a colour word',
      ]);
    });

    it("refuses a car whose id is not a slug, naming cars[i]", () => {
      const s = good();
      s.cars[0].id = "Seeker Car";
      const l = own(s);
      expect(l[0]).toBe('car-invalid cars[0] id "Seeker Car" is not lower-case letters, digits and dash');
      expect(ofCode(l, "ref-missing")).toEqual(["ref-missing giver-car", "ref-missing giver-car", "ref-missing giver-car"]);
    });

    it("refuses a car id twice, also when the two cars differ in colour", () => {
      const s = good();
      s.cars.push({ ...s.cars[1], colour: "blue" });
      expect(own(s)).toEqual(["car-twice seeker-car"]);
    });

    it("refuses two seekers, naming both ids", () => {
      const s = good();
      s.cars[0].role = "seeker";
      const l = own(s);
      refuse(l, "car-twice", "seeker-car");
      expect(ofCode(l, "car-twice")).toEqual(["car-twice seeker-car role seeker, which giver-car already holds"]);
    });

    it("passes two cars of role other", () => {
      const s = good();
      s.cars.push(
        { id: "other-a", role: "other", colour: "blue", body: "van" },
        { id: "other-b", role: "other", colour: "green", body: "sedan" },
      );
      expect(own(s)).toEqual([]);
    });

    it("refuses a spec with no cars", () => {
      const s = good();
      delete s.cars;
      expect(line(own(s), "car-invalid")).toBe("car-invalid cars is not a list");
    });

    it("refuses a spec whose cars is not a list", () => {
      const s = good();
      s.cars = "giver-car";
      expect(line(own(s), "car-invalid")).toBe("car-invalid cars is not a list");
    });
  });

  describe("the cars a shot shows (A70)", () => {
    it("refuses a still with no cars field", () => {
      const s = good();
      delete s.stills[0].cars;
      refuse(own(s), "car-list-missing", "car-a");
    });

    it("refuses a clip whose cars is not a list", () => {
      const s = good();
      s.clips[0].cars = "giver-car";
      refuse(own(s), "car-list-missing", "clip-a");
    });

    it("refuses a car still with an empty cars list", () => {
      const s = good();
      s.stills[0].cars = [];
      expect(ofCode(own(s), "car-list-missing")).toEqual(["car-list-missing car-a"]);
    });

    it("refuses a no-car still with a car in its cars list", () => {
      const s = good();
      s.stills[1].cars = ["giver-car"];
      refuse(own(s), "car-list-missing", "no-car-a");
    });

    it("refuses the same car id twice in one clip, with one line", () => {
      const s = good();
      s.clips[0].cars = ["giver-car", "giver-car"];
      expect(own(s)).toEqual(["car-list-missing clip-a"]);
    });

    it("refuses a cars id that cars[] does not hold", () => {
      const s = good();
      s.stills[0].cars = ["giver-car", "other-car"];
      expect(own(s)).toEqual(["ref-missing other-car"]);
    });
  });

  describe("the colour clause in the prompt (A70)", () => {
    it("refuses a car still whose prompt lost the clause of the seeker's car", () => {
      const s = seekerStill(good());
      s.stills[0].prompt = s.stills[0].prompt.replace(SEEKER_CLAUSE, "the seeker waits by the door");
      expect(ofCode(own(s), "car-colour-clause-missing")).toEqual(["car-colour-clause-missing car-a seeker-car"]);
    });

    it("refuses a clip whose prompt lost the clause of the giver's car", () => {
      const s = good();
      s.clips[0].prompt = s.clips[0].prompt.replace(GIVER_CLAUSE, "the door opens");
      expect(ofCode(own(s), "car-colour-clause-missing")).toEqual(["car-colour-clause-missing clip-a giver-car"]);
    });

    it("refuses a red seeker whose still clause names a white hatchback: the clause is missing and the colour clashes", () => {
      const s = seekerStill(good(), carClause("seeker", "white", "hatchback"));
      expect(own(s)).toEqual(["car-colour-clause-missing car-a seeker-car", 'car-colour-clash car-a "white hatchback"']);
    });

    it("passes an orange seeker with an, and refuses a orange", () => {
      const s = good();
      s.cars[1].colour = "orange";
      s.screens[0].car_text[0].text = "Orange";
      seekerStill(s, carClause("seeker", "orange", "hatchback"));
      expect(own(s)).toEqual([]);
      s.stills[0].prompt = s.stills[0].prompt.replace("an orange hatchback", "a orange hatchback");
      expect(own(s)).toEqual(["car-colour-clause-missing car-a seeker-car"]);
    });

    it("passes a clause written with U+2019 in place of the apostrophe", () => {
      const s = seekerStill(good());
      s.stills[0].prompt = s.stills[0].prompt.replace("the seeker's car", "the seeker’s car");
      expect(s.stills[0].prompt).toContain("’");
      expect(own(s)).toEqual([]);
    });

    it("docs/film-spec.md holds the three car clause templates of the code", () => {
      const doc = readText(DOC);
      for (const role of CAR_ROLES) expect(doc).toContain(CAR_CLAUSES[role]);
    });
  });

  describe("no second colour in the prompt (A70)", () => {
    it("refuses a seeker-only still whose prompt also says a white hatchback", () => {
      const s = seekerStill(good());
      s.stills[0].prompt = addBeforeTail(s.stills[0].prompt, "A white hatchback stands in the next bay.");
      expect(own(s)).toEqual(['car-colour-clash car-a "white hatchback"']);
    });

    it("refuses two white hatchbacks in a seeker-only still", () => {
      const s = seekerStill(good());
      s.stills[0].prompt = addBeforeTail(s.stills[0].prompt, "Two white hatchbacks stand in the next bay.");
      expect(own(s)).toEqual(['car-colour-clash car-a "white hatchbacks"']);
    });

    it("refuses a clip with no car whose prompt says a red car", () => {
      const s = good();
      s.clips[0].cars = [];
      s.clips[0].prompt = s.clips[0].prompt.replace(GIVER_CLAUSE, "A red car passes");
      expect(own(s)).toEqual(['car-colour-clash clip-a "red car"']);
    });

    it("refuses a clip with no car whose prompt says a red vehicle", () => {
      const s = good();
      s.clips[0].cars = [];
      s.clips[0].prompt = s.clips[0].prompt.replace(GIVER_CLAUSE, "A red vehicle passes");
      expect(own(s)).toEqual(['car-colour-clash clip-a "red vehicle"']);
    });

    it("passes grey car in a prompt for a car of colour gray", () => {
      const s = good();
      s.cars[0].colour = "gray";
      const gray = carClause("giver", "gray", "hatchback");
      for (const shot of [s.stills[0], s.clips[0], s.clips[1]]) shot.prompt = shot.prompt.replace(GIVER_CLAUSE, gray);
      s.stills[0].prompt = addBeforeTail(s.stills[0].prompt, "A grey car waits beyond.");
      expect(own(s)).toEqual([]);
    });

    it("passes soft grey daylight and a white arrow: not colour phrases", () => {
      const s = good();
      s.stills[1].prompt = addBeforeTail(s.stills[1].prompt, "A white arrow points ahead.");
      expect(s.stills[1].prompt).toContain("soft grey daylight");
      expect(own(s)).toEqual([]);
    });

    it("passes a dim grey car park with no grey car", () => {
      const s = good();
      s.stills[1].prompt = addBeforeTail(s.stills[1].prompt, "A dim grey car park stretches ahead.");
      expect(own(s)).toEqual([]);
    });

    it("passes a bored car park attendant", () => {
      const s = good();
      s.stills[1].prompt = addBeforeTail(s.stills[1].prompt, "A bored car park attendant leans on the rail.");
      expect(own(s)).toEqual([]);
    });

    it("refuses blue roadster: a colour phrase of a body word that is not in the fixed list", () => {
      expect(CAR_WORDS).not.toContain("roadster");
      const s = good();
      s.cars[0].body = "roadster";
      const roadster = carClause("giver", "white", "roadster");
      for (const shot of [s.stills[0], s.clips[0], s.clips[1]]) shot.prompt = shot.prompt.replace(GIVER_CLAUSE, roadster);
      s.stills[1].prompt = addBeforeTail(s.stills[1].prompt, "A blue roadster stands in the next bay.");
      expect(own(s)).toEqual(['car-colour-clash no-car-a "blue roadster"']);
    });
  });

  describe("the car colour on an app screen (A70)", () => {
    it("refuses screen text Grey for a red seeker: the video 1 fault", () => {
      const s = good();
      s.screens[0].car_text = [{ car: "seeker-car", text: "Grey" }];
      expect(own(s)).toEqual(["screen-colour screen-a seeker-car"]);
    });

    it("passes screen text RED for a red seeker", () => {
      const s = good();
      s.screens[0].car_text = [{ car: "seeker-car", text: "RED" }];
      expect(own(s)).toEqual([]);
    });

    it("passes screen text Dark Grey for a car of colour dark grey", () => {
      const s = good();
      s.cars.push({ id: "other-car", role: "other", colour: "dark grey", body: "sedan" });
      s.screens[0].car_text = [{ car: "seeker-car", text: "Red" }, { car: "other-car", text: "Dark Grey" }];
      expect(own(s)).toEqual([]);
    });

    it("passes screen text gray for a car of colour grey", () => {
      const s = good();
      s.cars.push({ id: "other-car", role: "other", colour: "grey", body: "sedan" });
      s.screens[0].car_text = [{ car: "other-car", text: "gray" }];
      expect(own(s)).toEqual([]);
    });

    it("refuses empty screen text", () => {
      const s = good();
      s.screens[0].car_text = [{ car: "seeker-car", text: "" }];
      expect(own(s)).toEqual(["screen-colour screen-a seeker-car"]);
    });

    it("refuses screen text of three words", () => {
      const s = good();
      s.cars.push({ id: "other-car", role: "other", colour: "dark grey", body: "sedan" });
      s.screens[0].car_text = [{ car: "other-car", text: "Dark Metal Grey" }];
      expect(own(s)).toEqual(["screen-colour screen-a other-car"]);
    });

    it("refuses screen text for a car the spec does not hold", () => {
      const s = good();
      s.screens[0].car_text = [{ car: "car-x", text: "Red" }];
      expect(own(s)).toEqual(["ref-missing car-x"]);
    });

    it("refuses a car_text that is not a list of { car, text }, naming the screen", () => {
      const s = good();
      s.screens[0].car_text = "Grey";
      expect(own(s)).toEqual(["spec-invalid screens.screen-a.car_text is not a list of { car, text }"]);
      const t = good();
      t.screens[0].car_text = [{ car: "seeker-car", text: "Red" }, { text: "Red" }];
      expect(own(t)).toEqual(["spec-invalid screens.screen-a.car_text is not a list of { car, text }"]);
    });

    it("passes a screen with no car_text", () => {
      const s = good();
      delete s.screens[0].car_text;
      expect(own(s)).toEqual([]);
    });
  });

  describe("the bay layout (A70)", () => {
    it("refuses a car-park still when car_park is absent", () => {
      const s = good();
      delete s.car_park;
      expect(ofCode(own(s), "layout-missing")).toEqual(["layout-missing car_park: a still or clip has place car-park"]);
    });

    it("refuses a car-park clip with no car-park still when car_park is absent", () => {
      const s = noCarPark(good());
      s.clips[0].place = "car-park";
      delete s.car_park;
      expect(s.stills.some((st: Any) => st.place === "car-park")).toBe(false);
      // the entry of the car park now names a street still
      expect(own(s)).toEqual(["layout-missing car_park: a still or clip has place car-park", "place-ref-place car-park no-car-a"]);
    });

    it("refuses layout u-shape", () => {
      const s = good();
      s.car_park.layout = "u-shape";
      expect(ofCode(own(s), "layout-missing")).toEqual(['layout-missing car_park.layout "u-shape" is not one of straight-rows']);
    });

    it("refuses an absent layout when car_park is present", () => {
      const s = good();
      delete s.car_park.layout;
      expect(ofCode(own(s), "layout-missing")).toEqual(["layout-missing car_park.layout missing is not one of straight-rows"]);
    });

    it("refuses an extra key inside car_park", () => {
      const s = good();
      s.car_park.extra = 1;
      expect(own(s)).toEqual(["spec-invalid car_park unknown key extra"]);
    });

    it("refuses layout u-shape in a spec with no car-park shot", () => {
      const s = noCarPark(good());
      s.car_park.layout = "u-shape";
      expect(ofCode(own(s), "layout-missing")).toEqual(['layout-missing car_park.layout "u-shape" is not one of straight-rows']);
    });

    it("passes a spec with no car-park shot and no car_park", () => {
      const s = noCarPark(good());
      delete s.car_park;
      expect(own(s)).toEqual([]);
    });
  });

  describe("the place of a shot (A70)", () => {
    it("refuses a still with no place", () => {
      const s = good();
      delete s.stills[0].place;
      expect(own(s)).toEqual(["place-missing car-a"]);
    });

    it("refuses a clip whose place is unknown", () => {
      const s = good();
      s.clips[0].place = "street";
      expect(own(s)).toEqual(['place-missing clip-a place "street"']);
    });
  });

  describe("the layout clause in the prompt (A70)", () => {
    it("refuses a car-park still without the layout clause", () => {
      const s = good();
      s.stills[1].prompt = withoutLayout(s.stills[1].prompt);
      expect(ofCode(own(s), "layout-clause-missing")).toEqual(["layout-clause-missing no-car-a"]);
    });

    it("refuses a car-park clip without the layout clause", () => {
      const s = good();
      s.clips[0].prompt = withoutLayout(s.clips[0].prompt);
      expect(ofCode(own(s), "layout-clause-missing")).toEqual(["layout-clause-missing clip-a"]);
    });

    it("passes a still of place other without the layout clause", () => {
      const s = good();
      s.stills[0].place = "other";
      s.stills[0].prompt = withoutLayout(s.stills[0].prompt);
      expect(own(s)).toEqual([]);
    });

    it("docs/film-spec.md holds the clause of each layout and each clash word entry of the code", () => {
      const doc = readText(DOC);
      for (const layout of LAYOUTS) {
        expect(doc).toContain(LAYOUT_CLAUSES[layout]);
        expect(LAYOUT_CLASH_WORDS[layout].length).toBeGreaterThan(5);
        for (const entry of LAYOUT_CLASH_WORDS[layout]) expect(doc).toContain(`\`${entry}\``);
      }
    });
  });

  describe("no other bay layout in the prompt (A70)", () => {
    it.each([
      ["corner bay", "corner bay"],
      ["U-shaped", "u shaped"],
      ["end bays", "end bays"],
      ["angled rows", "angled rows"],
    ])("refuses %s in a car-park prompt", (word, printed) => {
      const s = good();
      s.stills[1].prompt = addBeforeTail(s.stills[1].prompt, `The walkway ends at a ${word} today.`);
      expect(own(s)).toEqual([`layout-clash no-car-a "${printed}"`]);
    });

    it.each([["cornering"], ["a low angled view"], ["the corner of the frame"]])("passes %s: no clash word", (text) => {
      const s = good();
      s.stills[1].prompt = addBeforeTail(s.stills[1].prompt, `The shot shows ${text}.`);
      expect(own(s)).toEqual([]);
    });

    it("refuses a clash word in a clip and in a prompt of place other: the clash words run on each prompt", () => {
      const s = good();
      s.clips[0].prompt = s.clips[0].prompt.replace("No text on screen.", "An end bay sits at the far wall. No text on screen.");
      expect(ofCode(own(s), "layout-clash")).toEqual(['layout-clash clip-a "end bay"']);
      const t = noCarPark(good());
      t.stills[0].prompt = addBeforeTail(t.stills[0].prompt, "A herringbone ramp rises behind.");
      expect(ofCode(own(t), "layout-clash")).toEqual(['layout-clash car-a "herringbone"']);
    });

    it("prints each clash word of a prompt, and each colour phrase, once", () => {
      const s = seekerStill(good());
      s.stills[0].prompt = addBeforeTail(
        s.stills[0].prompt,
        "A white hatchback and another white hatchback wait in an end bay, an end bay with a blue van.",
      );
      expect(ofCode(own(s), "car-colour-clash")).toEqual(['car-colour-clash car-a "white hatchback"', 'car-colour-clash car-a "blue van"']);
      expect(ofCode(own(s), "layout-clash")).toEqual(['layout-clash car-a "end bay"']);
    });
  });

  describe("place references in the spec (A71)", () => {
    const GIVER = "example-giver";
    const own = (s: Any): string[] => checkFilmSpec(s);

    it("the good spec names the place reference of the car park and one made-up person whose reference is the car still", () => {
      const s = good();
      expect(s.place_refs).toEqual({ "car-park": { still: "no-car-a" } });
      expect(s.cast).toEqual([{ id: GIVER, role: "giver", name: "Example Giver", ref_still: "car-a" }]);
      expect(s.stills.map((st: Any) => st.people)).toEqual([[GIVER], []]);
      expect(s.clips.map((c: Any) => c.people)).toEqual([[GIVER], [GIVER]]);
      expect(own(s)).toEqual([]);
    });

    it("refuses a car-park still with no entry for the car park: place-ref-missing car-park, once", () => {
      const s = good();
      delete s.place_refs;
      expect(ofCode(own(s), "place-ref-missing")).toEqual(["place-ref-missing car-park"]);
    });

    it("refuses the same with place_refs: {}", () => {
      const s = good();
      s.place_refs = {};
      expect(ofCode(own(s), "place-ref-missing")).toEqual(["place-ref-missing car-park"]);
    });

    it("refuses an entry whose still is not a stills[] id: ref-missing naming it", () => {
      const s = good();
      s.place_refs["car-park"].still = "still-x";
      expect(own(s)).toEqual(["ref-missing still-x"]);
    });

    it("refuses an entry whose still is of another place: place-ref-place", () => {
      const s = good();
      s.stills[0].place = "other";
      s.place_refs["car-park"].still = "car-a";
      expect(ofCode(own(s), "place-ref-place")).toEqual(["place-ref-place car-park car-a"]);
    });

    it("refuses an entry whose still is a clip, as ref-missing", () => {
      const s = good();
      s.place_refs["car-park"].still = "clip-a";
      expect(ofCode(own(s), "ref-missing")).toEqual(["ref-missing clip-a"]);
    });

    it("refuses a place reference still that shows a person: place-ref-people", () => {
      const s = good();
      s.place_refs["car-park"].still = "car-a"; // the car still shows the giver
      expect(ofCode(own(s), "place-ref-people")).toEqual(["place-ref-people car-park car-a"]);
    });

    it("refuses the key other, and a key outside the places, as spec-invalid naming the key", () => {
      const s = good();
      s.place_refs.other = { still: "no-car-a" };
      expect(ofCode(own(s), "spec-invalid")).toEqual(['spec-invalid place_refs key "other" is not a place that takes a reference']);
      const t = good();
      t.place_refs.street = { still: "no-car-a" };
      expect(ofCode(own(t), "spec-invalid")).toEqual(['spec-invalid place_refs key "street" is not a place that takes a reference']);
    });

    it("refuses a value that is not an object with the one key still, as spec-invalid naming the key", () => {
      for (const value of ["no-car-a", { still: "no-car-a", note: "made up" }, {}, { still: 5 }]) {
        const s = good();
        s.place_refs["car-park"] = value;
        expect(ofCode(own(s), "spec-invalid")).toEqual([`spec-invalid place_refs car-park is not an object with the one key still`]);
      }
    });

    it("refuses place_refs that is a list: spec-invalid place_refs", () => {
      const s = good();
      s.place_refs = [];
      expect(ofCode(own(s), "spec-invalid")).toEqual(["spec-invalid place_refs is not an object"]);
    });

    it("a spec whose shots are all of place other needs no place_refs, and place_refs: {} passes there", () => {
      const noRefs = noCarPark(good());
      delete noRefs.place_refs;
      expect(own(noRefs)).toEqual([]);
      const s = noCarPark(good());
      s.place_refs = {};
      expect(own(s)).toEqual([]);
    });

    it("a key for a place no shot uses passes", () => {
      const s = noCarPark(good());
      expect(s.place_refs).toEqual({ "car-park": { still: "no-car-a" } });
      expect(own(s)).toEqual([]);
    });

    it("docs/film-spec.md names the keys and each code word of the place reference rule", () => {
      const doc = readText(DOC);
      for (const word of ["`place_refs`", "`place-ref-missing`", "`place-ref-place`", "`place-ref-people`", "`spec-invalid place_refs is not an object`"]) {
        expect(doc).toContain(word);
      }
    });
  });

  describe("character references in the spec (A71)", () => {
    const own = (s: Any): string[] => checkFilmSpec(s);

    it("refuses a person whose role is Seeker", () => {
      const s = good();
      s.cast[0].role = "Seeker";
      expect(ofCode(own(s), "cast-invalid")).toEqual(['cast-invalid example-giver role "Seeker" is not one of giver, seeker, other']);
    });

    it("refuses a person whose name is J0hn", () => {
      const s = good();
      s.cast[0].name = "J0hn";
      expect(ofCode(own(s), "cast-invalid")).toEqual(['cast-invalid example-giver name "J0hn" is not one or two words of letters with one space between']);
    });

    it("refuses a cast item with a fifth key", () => {
      const s = good();
      s.cast[0].age = 30;
      expect(ofCode(own(s), "cast-invalid")).toEqual(["cast-invalid example-giver unknown key age"]);
    });

    it("refuses cast that is not a list", () => {
      const s = good();
      s.cast = { id: "example-giver" };
      expect(ofCode(own(s), "cast-invalid")).toEqual(["cast-invalid cast is not a list"]);
    });

    it("refuses a person id that is not a slug, naming cast[i]", () => {
      const s = good();
      s.cast[0].id = "Example Giver";
      expect(line(own(s), "cast-invalid")).toBe('cast-invalid cast[0] id "Example Giver" is not lower-case letters, digits and dash');
    });

    it("refuses a person id twice", () => {
      const s = good();
      s.cast.push({ ...s.cast[0], name: "Example Twin" });
      expect(ofCode(own(s), "cast-twice")).toEqual(["cast-twice example-giver"]);
    });

    it("refuses two seekers, naming the second", () => {
      const s = withSecondPerson(good());
      expect(own(s)).toEqual([]);
      s.cast[0].role = "seeker";
      s.cast[1].role = "seeker";
      expect(ofCode(own(s), "cast-twice")).toEqual(["cast-twice example-other role seeker, which example-giver already holds"]);
    });

    it("refuses a person whose ref_still is absent, and one whose ref_still is unknown", () => {
      const s = good();
      delete s.cast[0].ref_still;
      expect(ofCode(own(s), "cast-ref-missing")).toEqual(["cast-ref-missing example-giver"]);
      const t = good();
      t.cast[0].ref_still = "still-x";
      expect(ofCode(own(t), "cast-ref-missing")).toEqual(["cast-ref-missing example-giver"]);
    });

    it("refuses a ref_still that is not a string, as cast-invalid", () => {
      const s = good();
      s.cast[0].ref_still = 5;
      expect(ofCode(own(s), "cast-invalid")).toEqual(['cast-invalid example-giver ref_still 5 is not a stills[] id']);
    });

    it("refuses a reference still whose people is []", () => {
      const s = good();
      s.stills[0].people = [];
      expect(ofCode(own(s), "cast-ref-people")).toEqual(["cast-ref-people example-giver car-a"]);
    });

    it("refuses a reference still whose people holds a second person", () => {
      const s = withSecondPerson(good());
      s.stills[0].people.push("example-other");
      expect(ofCode(own(s), "cast-ref-people")).toEqual(["cast-ref-people example-giver car-a"]);
    });

    it("refuses two people naming one reference still, for the second", () => {
      const s = good();
      s.cast.push({ id: "example-twin", role: "other", name: "Example Twin", ref_still: "car-a" });
      expect(ofCode(own(s), "cast-ref-people")).toEqual(["cast-ref-people example-twin car-a"]);
    });

    it("refuses a still with no people", () => {
      const s = good();
      delete s.stills[0].people;
      expect(ofCode(own(s), "people-missing")).toEqual(["people-missing car-a"]);
    });

    it("refuses a clip whose people is not a list", () => {
      const s = good();
      s.clips[0].people = "example-giver";
      expect(ofCode(own(s), "people-missing")).toEqual(["people-missing clip-a"]);
    });

    it("refuses a people entry that is a number", () => {
      const s = good();
      s.clips[0].people = [5];
      expect(ofCode(own(s), "people-missing")).toEqual(["people-missing clip-a"]);
    });

    it("refuses an id twice in one people, each printed once", () => {
      const s = good();
      s.clips[0].people = ["example-giver", "example-giver"];
      expect(ofCode(own(s), "people-missing")).toEqual(["people-missing clip-a"]);
      expect(ofCode(own(s), "cast-missing")).toEqual([]);
    });

    it("refuses a shot that names p9, not in cast: cast-missing <item id> p9", () => {
      const s = good();
      s.stills[0].people.push("p9");
      expect(ofCode(own(s), "cast-missing")).toEqual(["cast-missing car-a p9"]);
    });

    it("refuses a shot with people when there is no cast key", () => {
      const s = good();
      delete s.cast;
      expect(ofCode(own(s), "cast-missing")).toEqual(["cast-missing car-a example-giver", "cast-missing clip-a example-giver", "cast-missing clip-b example-giver"]);
    });

    it("a spec whose shots all have people: [] and no cast passes", () => {
      const s = good();
      for (const shot of [...s.stills, ...s.clips]) shot.people = [];
      delete s.cast;
      expect(own(s)).toEqual([]);
    });

    it("docs/film-spec.md names the keys and each code word of the character reference rule", () => {
      const doc = readText(DOC);
      for (const word of ["`cast`", "`people`", "`cast-invalid`", "`cast-twice`", "`cast-ref-missing`", "`cast-ref-people`", "`people-missing`", "`cast-missing`", "`ref_still`", "`name`"]) {
        expect(doc).toContain(word);
      }
    });
  });

  describe("the video 1 replay (A70)", () => {
    /** A spec of made-up prompts with the faults of video 1: a red car that turns white in the ending, bays that turn, a screen that says Grey. */
    function replay(): Any {
      const s = good();
      s.stills = [1, 2, 3].map((n) => ({
        id: `still-${n}`,
        scene: "car",
        place: "car-park",
        cars: ["seeker-car"],
        people: [],
        driver_side: "right",
        pillar_side: "left",
        door_room: "yes",
        prompt:
          `Photorealistic view from the passenger footwell of a parked hatchback in an indoor car park, soft grey daylight, ` +
          `portrait format. The driver sits on the right side of the car and the pillar is on the left side of the car; ` +
          `the car door has room to open, and ${SEEKER_CLAUSE}. ${LAYOUT}. ${STILL_TAIL_CLAUSE}.`,
        price_usd: 0.04,
      }));
      s.place_refs = { "car-park": { still: "still-1" } }; // the stills of the good spec are gone, with its cast
      delete s.cast;
      s.clips = [
        {
          id: "clip-end",
          start_still: "still-3",
          place: "car-park",
          cars: ["seeker-car"],
          people: [],
          prompt: `One continuous shot: ${carClause("seeker", "white", "hatchback")}, an end bay at the corner with angled rows. No text on screen.`,
          seconds: 10,
          model: "example-model",
          price_usd: 0.25,
        },
      ];
      s.beats = [
        { n: 1, kind: "card", seconds: 10, line: "line-1" },
        { n: 2, kind: "clip", source: "clip-end", seconds: 10, caption: "cap-1" },
      ];
      s.screens[0].car_text = [{ car: "seeker-car", text: "Grey" }];
      return s;
    }

    it("a70 replay: the video 1 faults refuse", () => {
      const r = run(["--spec", writeSpec(replay())]);
      expect(r.code).toBe(2);
      expect(r.out).not.toContain(PASS_LINE);
      const l = errLines(r);
      const named = l.filter((x) => x.includes("clip-end") || x.includes("screen-a"));
      // the ending clip holds three faults: no red clause, a white hatchback, another layout and no layout clause
      expect(named).toEqual([
        "car-colour-clause-missing clip-end seeker-car",
        'car-colour-clash clip-end "white hatchback"',
        "layout-clause-missing clip-end",
        'layout-clash clip-end "end bay"',
        'layout-clash clip-end "angled rows"',
        "screen-colour screen-a seeker-car",
      ]);
      expect(l).toEqual(named);

      // the same spec with its colour, layout and screen faults fixed passes
      const s = replay();
      s.clips[0].prompt = `One continuous shot: ${SEEKER_CLAUSE}, ${LAYOUT}. No text on screen.`;
      s.screens[0].car_text = [{ car: "seeker-car", text: "Red" }];
      expect(checkFilmSpec(s)).toEqual([]);
      const ok = run(["--spec", writeSpec(s)]);
      expect(ok.code).toBe(0);
      expect(lastLine(ok.out)).toBe(PASS_LINE);
    });
  });

  describe("the doc and the self-check (A70)", () => {
    it("docs/film-spec.md holds each code word of A70 and reads car_text", () => {
      const doc = readText(DOC);
      for (const code of A70_CODES) expect(doc).toContain(`\`${code}\``);
      expect(CODES.filter((c) => A70_CODES.includes(c))).toEqual(A70_CODES);
      for (const word of ["`cars`", "`car_park`", "`car_text`", "`place`"]) expect(doc).toContain(word);
    });

    it("self-check: no fixed text holds a clash word, and the tail clause and the layout clause hold no colour phrase", () => {
      const fixed = [STILL_TAIL_CLAUSE, CLIP_WORDS, ...Object.values(LOOK_CLAUSES).flatMap((c) => Object.values(c))];
      for (const layout of LAYOUTS) {
        fixed.push(LAYOUT_CLAUSES[layout]);
        for (const colour of COLOUR_WORDS) {
          for (const role of CAR_ROLES) fixed.push(carClause(role, colour, "hatchback"));
        }
      }
      expect(fixed.length).toBeGreaterThan(COLOUR_WORDS.length);
      for (const layout of LAYOUTS) {
        for (const text of fixed) expect(layoutClashes(text, layout)).toEqual([]);
      }
      for (const text of [STILL_TAIL_CLAUSE, ...LAYOUTS.map((l) => LAYOUT_CLAUSES[l])]) {
        expect(colourPhrases(text, CAR_WORDS)).toEqual([]);
      }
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
