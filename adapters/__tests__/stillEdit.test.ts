/**
 * Row A52c — unit tests for the still:edit tool. Made-up values only; the fake caller
 * records each URL/header it is handed and returns made-up bytes. NO REAL CALL and no paid
 * step: globalThis.fetch is replaced (before the module under test loads) with a counter
 * that throws, and an afterAll asserts the count stayed 0. The key reader is injected (and
 * the Keychain lookup of the default reader is faked at the module level, so a dry run that
 * reads a key turns the dry-run test red). No test holds a copy of a plan prompt: prompt
 * text is read from the committed plan file at run time.
 */

import * as crypto from "crypto";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import type { CliResult, NetCall, StillCaller, StillEditDeps } from "../stillEdit";

type SE = typeof import("../stillEdit");
type RW = typeof import("../runway");
type VG = typeof import("../videogen");

// ── no-network fence, installed before the module under test is loaded ──────────────────

let fetchCount = 0;
const realFetch = globalThis.fetch;
(globalThis as { fetch: typeof fetch }).fetch = (() => {
  fetchCount++;
  throw new Error("network is disabled in still:edit tests");
}) as typeof fetch;

let se: SE;
let rw: RW;
let vg: VG;

// the Keychain lookup is faked at the module level: the builtin's execFileSync
// property is non-configurable, so jest.mock replaces the module the adapter sees
// (the dry-run test asserts NO execFileSync call, so a key read in the dry run is red)
const mockExecCalls: { file: string; args: string[] }[] = [];
jest.mock("child_process", () => {
  const actual = jest.requireActual("child_process") as Record<string, unknown>;
  return {
    ...actual,
    execFileSync: (file: string, args: readonly string[]): string => {
      mockExecCalls.push({ file, args: [...args] });
      return "made-up-keychain-key-not-real\n";
    },
  };
});

beforeAll(() => {
  jest.isolateModules(() => {
    se = require("../stillEdit");
    rw = require("../runway");
    vg = require("../videogen");
  });
});
afterAll(() => {
  expect(fetchCount).toBe(0);
  (globalThis as { fetch: typeof fetch }).fetch = realFetch;
});

// ── made-up values and helpers ─────────────────────────────────────────────────────────

const KEY = "se-planted-key-not-real";
const PNG_BYTES = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

/** A made-up reply image: a PNG header (IHDR) naming 777x1344 plus some body bytes. */
const FAKE_PNG = (() => {
  const b = Buffer.alloc(40);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0); // PNG signature
  b.write("IHDR", 12, "ascii");
  b.writeUInt32BE(777, 16);
  b.writeUInt32BE(1344, 20);
  b.write("made-up-png-body", 24, "ascii");
  return b;
})();

const REPO = path.resolve(__dirname, "..", "..");
const PLAN_FILE = path.join(REPO, "tools", "still-edit-plan.json");
const RUNWAY_PLAN = path.join(REPO, "tools", "runway-tryout-plan.json");

interface PlanItem {
  id: string;
  shot: string;
  needs_input: boolean;
  aspect_ratio?: string;
  prompt: string;
}
interface PlanJson {
  plan_id: string;
  model: string;
  price_usd_per_call: number;
  price_read: string;
  items: PlanItem[];
}
const PLAN = JSON.parse(fs.readFileSync(PLAN_FILE, "utf8")) as PlanJson;

/** The committed plan's item (prompt text is read at run time, never copied into a test). */
const planItem = (id: string): PlanItem => PLAN.items.find((i) => i.id === id) as PlanItem;

const sha = (b: Buffer): string => crypto.createHash("sha256").update(b).digest("hex");

// Folders made by mkTmp; the afterAll below removes them, also after a failed test.
const MADE_TMP: string[] = [];
function mkTmp(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "a52c-se-test-"));
  MADE_TMP.push(d);
  return d;
}
afterAll(() => {
  for (const d of MADE_TMP) fs.rmSync(d, { recursive: true, force: true });
});

interface ArgsOpts {
  plan?: string;
  item?: string;
  out?: string;
  ledger?: string;
  ceiling?: string;
  in?: string;
  timeout?: string;
  extra?: string[];
  drop?: string[];
  dropIn?: boolean;
  /** A69: a spec file sends that one; false sends none; unset adds the spec of a --live run (specFlags). */
  spec?: string | false;
}

interface Ctx {
  tmp: string;
  out: string;
  ledger: string;
  args: (o?: ArgsOpts) => string[];
}

function makeCtx(planFile = PLAN_FILE): Ctx {
  const tmp = mkTmp();
  const out = path.join(tmp, "out");
  fs.mkdirSync(out);
  const ledger = path.join(tmp, "ledger.jsonl");
  const args = (o: ArgsOpts = {}): string[] => {
    const full = [
      "--plan", o.plan ?? planFile,
      "--item", o.item ?? "ai-4-no-pillars",
      "--out", o.out ?? out,
      "--ledger", o.ledger ?? ledger,
      "--ceiling-usd", o.ceiling ?? "1",
    ];
    if (o.in !== undefined) full.push("--in", o.in);
    if (o.timeout) full.push("--timeout-seconds", o.timeout);
    if (o.spec) full.push("--spec", o.spec);
    full.push(...(o.extra ?? []));
    const drop = new Set([...(o.drop ?? []), ...(o.dropIn ? ["--in"] : [])]);
    const res: string[] = [];
    for (let i = 0; i < full.length; i++) {
      if (drop.has(full[i])) {
        i++;
        continue;
      }
      res.push(full[i]);
    }
    // A69: a --live run needs its film spec; a dry run without one prints what it printed before
    if (o.spec === undefined && res.includes("--live") && !res.includes("--spec")) {
      res.push(...specFlags(tmp, o.ledger ?? ledger, o.ceiling ?? "1"));
    }
    return res;
  };
  return { tmp, out, ledger, args };
}

// ── A69: the film spec of a --live run ──────────────────────────────────────────────────

const GOOD_SPEC = path.join(REPO, "fixtures", "film-spec", "good.json");

/** Is this real folder inside this repo's tree? */
function inRepo(realDir: string): boolean {
  const rel = path.relative(fs.realpathSync(REPO), realDir);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/** The fixture spec with another ledger name and cap. */
function specJson(ledger: string, cap: number): Record<string, unknown> {
  const spec = JSON.parse(fs.readFileSync(GOOD_SPEC, "utf8")) as { budget: { ledger: string; cap_usd: number } };
  spec.budget.ledger = ledger;
  spec.budget.cap_usd = cap;
  return spec;
}

/**
 * The --spec flags of a --live run. The spec is written beside the case's spend file, or in
 * the case's temp folder when the folder of that file does not exist; its budget.ledger
 * names that file and its cap is at least the case's ceiling. A spend file that would sit in
 * this repo outside out/ gets the fixture itself (each of the two refuses out-bad).
 */
function specFlags(tmp: string, ledger: string, ceiling: string): string[] {
  let cap = Number(ceiling);
  if (!(cap > 0)) cap = 1;
  cap = Math.min(Math.ceil(cap), vg.PAID_SPEND_CAP_USD);
  const dir = path.dirname(ledger);
  if (fs.existsSync(dir) && fs.statSync(dir).isDirectory()) {
    const realDir = fs.realpathSync(dir);
    if (inRepo(realDir)) return ["--spec", GOOD_SPEC];
    const file = path.join(realDir, "film-spec.json");
    fs.writeFileSync(file, JSON.stringify(specJson(path.basename(ledger), cap)));
    return ["--spec", file];
  }
  const file = path.join(tmp, "film-spec.json");
  fs.writeFileSync(file, JSON.stringify(specJson(path.relative(tmp, ledger), cap)));
  return ["--spec", file];
}

function writeStill(dir: string, name = "still.png", bytes = PNG_BYTES): string {
  const p = path.join(dir, name);
  fs.writeFileSync(p, bytes);
  return p;
}

function readBytes(p: string): Buffer | null {
  try {
    return fs.readFileSync(p);
  } catch {
    return null;
  }
}

function ledgerLines(p: string): Record<string, unknown>[] {
  const raw = readBytes(p);
  expect(raw).not.toBeNull();
  return raw!
    .toString("utf8")
    .split("\n")
    .filter((l) => l.trim() !== "")
    .map((l) => JSON.parse(l) as Record<string, unknown>);
}

function writeLedger(p: string, lines: Record<string, unknown>[]): void {
  fs.writeFileSync(p, `${lines.map((l) => JSON.stringify(l)).join("\n")}\n`);
}

/** A temp copy of the committed plan with one mutation applied. */
function tempPlan(mut: (p: PlanJson) => void): string {
  const p = JSON.parse(fs.readFileSync(PLAN_FILE, "utf8")) as PlanJson;
  mut(p);
  const f = path.join(mkTmp(), "plan.json");
  fs.writeFileSync(f, JSON.stringify(p));
  return f;
}

function goodReply(): unknown {
  return {
    candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/png", data: FAKE_PNG.toString("base64") } }] } }],
    usageMetadata: { promptTokenCount: 321, candidatesTokenCount: 1290 },
  };
}

class FakeCaller implements StillCaller {
  calls: NetCall[] = [];
  count = 0;
  impl: () => Promise<unknown> = async () => goodReply();
  async generate(call: NetCall): Promise<unknown> {
    this.calls.push(call);
    this.count++;
    return this.impl();
  }
}

/** Run with injected fakes; if the module itself throws, its text must hold no key.
 *  A --live run gets () => KEY injected (the default reader must not run in tests); a dry
 *  run gets NO reader, so a key read in the dry run hits the faked Keychain and is red. */
async function run(argv: string[], fake: FakeCaller, keyReader?: () => string): Promise<CliResult> {
  const deps: StillEditDeps = { caller: fake, keyReader: keyReader ?? (argv.includes("--live") ? () => KEY : undefined) };
  try {
    return await se.runStillEdit(argv, deps);
  } catch (e) {
    expect(e instanceof Error ? e.message : String(e)).not.toContain(KEY);
    throw e;
  }
}

/** A refusal: exit 2, one line, the code first, no call, the record byte-equal, no lock file,
 *  and the out folder (makeCtx puts it beside the record as out/) still empty. */
async function expectRefusal(r: CliResult, code: string, fake: FakeCaller, ledgerPath: string, before?: Buffer | null): Promise<void> {
  expect(r.code).toBe(2);
  const line = r.err.trim();
  expect(line.split("\n").length).toBe(1); // one line
  expect(line.split(/\s+/)[0]).toBe(code); // code first
  expect(fake.calls.length).toBe(0); // no network step
  const now = readBytes(ledgerPath);
  if (before === undefined) expect(now).toBeNull(); // nothing was written
  else expect(now).toEqual(before ?? null); // byte-equal before and after
  expect(fs.readdirSync(path.dirname(ledgerPath)).filter((f) => f.endsWith(".lock")).length).toBe(0);
  const outDir = path.join(path.dirname(ledgerPath), "out");
  if (fs.existsSync(outDir)) expect(fs.readdirSync(outDir)).toEqual([]); // no file written to out/
}

// ── (1) the dry run ────────────────────────────────────────────────────────────────────

describe("t1 dry run", () => {
  let savedEnv: string | undefined;
  let envWasSet: boolean;
  beforeEach(() => {
    savedEnv = process.env.GEMINI_API_KEY;
    envWasSet = Object.prototype.hasOwnProperty.call(process.env, "GEMINI_API_KEY");
    delete process.env.GEMINI_API_KEY; // no env key: a key read would hit the (faked) Keychain
    mockExecCalls.length = 0;
  });
  afterEach(() => {
    if (envWasSet) process.env.GEMINI_API_KEY = savedEnv;
    else delete process.env.GEMINI_API_KEY;
    mockExecCalls.length = 0;
  });

  it("edit mode: no key read (no execFileSync), no call, nothing written; the three output lines", async () => {
    const ctx = makeCtx();
    const still = writeStill(ctx.tmp);
    const fake = new FakeCaller();
    const r = await run(ctx.args({ in: still }), fake); // no injected key reader: the default one must not run
    expect(r.code).toBe(0);
    expect(r.err).toBe("");
    const lines = r.out.split("\n");
    expect(lines[0]).toBe("still: dry-run (no request sent, no key read, nothing written)");
    expect(lines[1]).toMatch(
      new RegExp(`^still: item id=ai-4-no-pillars mode=edit model=gemini-2\\.5-flash-image prompt-sha256=[0-9a-f]{64} in-sha256=${sha(PNG_BYTES)} estimate-usd=0\\.040$`),
    );
    expect(lines[2].startsWith("still: spend group=all spent usd=")).toBe(true);
    expect(lines[2]).toBe("still: spend group=all spent usd=0.000 ceiling=1 room usd=1.000 room-after usd=0.960");
    expect(mockExecCalls.length).toBe(0); // the default key reader (env, Keychain) never ran
    expect(fake.calls.length).toBe(0);
    expect(readBytes(ctx.ledger)).toBeNull(); // writes nothing
    expect(fs.readdirSync(ctx.out).length).toBe(0);
    expect(fs.existsSync(`${ctx.ledger}.lock`)).toBe(false);
    expect(fetchCount).toBe(0);
  });

  it("text mode: mode=text, no in-sha256, its own prompt-sha256", async () => {
    const ctx = makeCtx();
    const fake = new FakeCaller();
    const r = await run(ctx.args({ item: "ai-4-outdoor-start", dropIn: true }), fake);
    expect(r.code).toBe(0);
    const itemLine = r.out.split("\n")[1];
    expect(itemLine).toMatch(/^still: item id=ai-4-outdoor-start mode=text model=gemini-2\.5-flash-image prompt-sha256=[0-9a-f]{64} estimate-usd=0\.040$/);
    expect(itemLine).not.toContain("in-sha256");
    expect(fake.calls.length).toBe(0);
  });

  it("a spend line from the record: spent 0.040 gives room 0.960 room-after 0.920; the record is byte-equal", async () => {
    const ctx = makeCtx();
    writeLedger(ctx.ledger, [{ kind: "attempt", service: "gemini-image", cost_usd: 0.04 }]);
    const before = readBytes(ctx.ledger);
    const still = writeStill(ctx.tmp);
    const fake = new FakeCaller();
    const r = await run(ctx.args({ in: still }), fake);
    expect(r.code).toBe(0);
    expect(r.out).toContain("still: spend group=all spent usd=0.040 ceiling=1 room usd=0.960 room-after usd=0.920");
    expect(readBytes(ctx.ledger)).toEqual(before); // byte-equal before and after
  });
});

// ── (2) the request body ───────────────────────────────────────────────────────────────

describe("t2 request body", () => {
  it("edit mode: one POST to the model URL with the key header; image part (base64 + mime) then the plan prompt", async () => {
    const ctx = makeCtx();
    const still = writeStill(ctx.tmp);
    const fake = new FakeCaller();
    const r = await run(ctx.args({ in: still, extra: ["--live"] }), fake);
    expect(r.code).toBe(0);
    expect(fake.count).toBe(1);
    const call = fake.calls[0];
    expect(call.method).toBe("POST");
    expect(call.url).toBe("https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-image:generateContent");
    expect(call.headers["x-goog-api-key"]).toBe(KEY);
    expect(call.headers["content-type"]).toBe("application/json");
    const body = JSON.parse(call.body as string) as Record<string, unknown>;
    const parts = ((body.contents as Record<string, unknown>[])[0].parts as Record<string, unknown>[]);
    expect(parts.length).toBe(2); // exactly one image part, then one text part
    expect(parts[0]).toEqual({ inlineData: { mimeType: "image/png", data: PNG_BYTES.toString("base64") } });
    expect(parts[1]).toEqual({ text: planItem("ai-4-no-pillars").prompt }); // the plan prompt, byte for byte
    expect(body.generationConfig).toEqual({ responseModalities: ["TEXT", "IMAGE"] }); // no imageConfig on an edit
  });

  it("text mode: no inlineData anywhere, the text part only, imageConfig.aspectRatio from the plan item", async () => {
    const ctx = makeCtx();
    const fake = new FakeCaller();
    const r = await run(ctx.args({ item: "ai-4-outdoor-start", dropIn: true, extra: ["--live"] }), fake);
    expect(r.code).toBe(0);
    const body = JSON.parse(fake.calls[0].body as string) as Record<string, unknown>;
    expect(call_hasNoInlineData(body)).toBe(true);
    const parts = ((body.contents as Record<string, unknown>[])[0].parts as Record<string, unknown>[]);
    expect(parts).toEqual([{ text: planItem("ai-4-outdoor-start").prompt }]);
    const gc = body.generationConfig as Record<string, unknown>;
    expect(gc.responseModalities).toEqual(["TEXT", "IMAGE"]);
    expect((gc.imageConfig as Record<string, unknown>).aspectRatio).toBe(planItem("ai-4-outdoor-start").aspect_ratio);
  });

  it("a 503 reply: outcome failed, exit 1, and the caller is called ONCE (no retry inside a run)", async () => {
    const ctx = makeCtx();
    const still = writeStill(ctx.tmp);
    const fake = new FakeCaller();
    fake.impl = async () => {
      throw new vg.HttpError(503);
    };
    const r = await run(ctx.args({ in: still, extra: ["--live"] }), fake);
    expect(r.code).toBe(1);
    expect(fake.count).toBe(1);
    expect(ledgerLines(ctx.ledger)[1].status).toBe("failed");
  });
});

function call_hasNoInlineData(body: Record<string, unknown>): boolean {
  return !JSON.stringify(body).includes("inlineData") && !JSON.stringify(body).includes("inline_data");
}

// ── (3) the spend lines ────────────────────────────────────────────────────────────────

describe("t3 spend lines", () => {
  it("one attempt line BEFORE the call — kept when the call throws — and one outcome line after", async () => {
    const ctx = makeCtx();
    const still = writeStill(ctx.tmp);
    const fake = new FakeCaller();
    let seenAtCall: string | null = null;
    fake.impl = async () => {
      seenAtCall = readBytes(ctx.ledger)?.toString("utf8") ?? null; // read at call time
      throw new Error("made-up generate failure");
    };
    const r = await run(ctx.args({ in: still, extra: ["--live"] }), fake);
    expect(r.code).toBe(1);
    expect(seenAtCall).not.toBeNull();
    expect(String(seenAtCall).endsWith("\n")).toBe(true);
    const atCall = JSON.parse(String(seenAtCall).trim()) as Record<string, unknown>;
    expect(atCall.kind).toBe("attempt");
    expect(atCall.cost_usd).toBe(0.04);

    const lines = ledgerLines(ctx.ledger);
    expect(lines.length).toBe(2);
    const att = lines[0];
    expect(att.kind).toBe("attempt");
    expect(att.service).toBe("gemini-image");
    expect(typeof att.attempt_id).toBe("string");
    expect(new Date(String(att.time)).toString()).not.toBe("Invalid Date");
    expect(att.sent).toEqual({
      plan_id: PLAN.plan_id,
      item_id: "ai-4-no-pillars",
      shot: planItem("ai-4-no-pillars").shot,
      model: PLAN.model,
      mode: "edit",
      prompt_sha256: sha(Buffer.from(planItem("ai-4-no-pillars").prompt, "utf8")),
      image_sha256: sha(PNG_BYTES),
    });
    expect(att.cost_usd).toBe(0.04);
    expect(att.cost_how).toMatchObject({ price_read: PLAN.price_read, output_usd_per_image: 0.039, input_usd_guess: 0.001 });
    expect(att.status).toBe("attempted");
    const out = lines[1];
    expect(out.kind).toBe("outcome");
    expect(out.attempt_id).toBe(att.attempt_id);
    expect(out.service).toBe("gemini-image");
    expect(out.cost_usd).toBe(0);
    expect(out.status).toBe("failed");
    expect(String(out.failure)).toContain("made-up generate failure");
    expect(fs.existsSync(`${ctx.ledger}.lock`)).toBe(false); // the lock is released before the call
  });

  it("a good edit run: 2 lines, the file on disk, file_sha256 of the fake bytes, PNG width and height, usage tokens", async () => {
    const ctx = makeCtx();
    const still = writeStill(ctx.tmp);
    const fake = new FakeCaller();
    const r = await run(ctx.args({ in: still, extra: ["--live"] }), fake);
    expect(r.code).toBe(0);
    const saved = fs.readdirSync(ctx.out);
    expect(saved.length).toBe(1);
    expect(saved[0]).toMatch(/^still-ai-4-no-pillars-[0-9a-f]{8}\.png$/);
    expect(fs.readFileSync(path.join(ctx.out, saved[0]))).toEqual(FAKE_PNG); // the bytes as returned
    const lines = ledgerLines(ctx.ledger);
    expect(lines.length).toBe(2);
    expect(lines[0].cost_usd).toBe(0.04);
    const out = lines[1];
    expect(out.status).toBe("ok");
    expect(out.file).toBe(saved[0]);
    expect(out.file_sha256).toBe(sha(FAKE_PNG));
    expect(out.mime).toBe("image/png");
    expect(out.width).toBe(777);
    expect(out.height).toBe(1344);
    expect(out.prompt_tokens).toBe(321);
    expect(out.output_tokens).toBe(1290);
    expect(out.failure).toBeNull();
  });

  it("a good text run: image_sha256 null in the attempt line, its own file name", async () => {
    const ctx = makeCtx();
    const fake = new FakeCaller();
    const r = await run(ctx.args({ item: "ai-4-outdoor-start", dropIn: true, extra: ["--live"] }), fake);
    expect(r.code).toBe(0);
    const lines = ledgerLines(ctx.ledger);
    expect((lines[0].sent as Record<string, unknown>).mode).toBe("text");
    expect((lines[0].sent as Record<string, unknown>).image_sha256).toBeNull();
    expect(lines[1].status).toBe("ok");
    expect(String(lines[1].file)).toMatch(/^still-ai-4-outdoor-start-[0-9a-f]{8}\.png$/);
  });

  it("a reply with text only gives outcome no-image, exit 1, no file", async () => {
    const ctx = makeCtx();
    const still = writeStill(ctx.tmp);
    const fake = new FakeCaller();
    fake.impl = async () => ({ candidates: [{ content: { parts: [{ text: "made-up words, no image" }] } }] });
    const r = await run(ctx.args({ in: still, extra: ["--live"] }), fake);
    expect(r.code).toBe(1);
    expect(fs.readdirSync(ctx.out).length).toBe(0);
    const out = ledgerLines(ctx.ledger)[1];
    expect(out.status).toBe("no-image");
    expect(out.file).toBeNull();
    expect(String(out.failure)).toContain("no image part");
  });

  it("a reply image of mime image/webp gives outcome no-image, exit 1, no file written", async () => {
    const ctx = makeCtx();
    const still = writeStill(ctx.tmp);
    const fake = new FakeCaller();
    fake.impl = async () => ({
      candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/webp", data: FAKE_PNG.toString("base64") } }] } }],
    });
    const r = await run(ctx.args({ in: still, extra: ["--live"] }), fake);
    expect(r.code).toBe(1);
    expect(fs.readdirSync(ctx.out).length).toBe(0);
    const out = ledgerLines(ctx.ledger)[1];
    expect(out.status).toBe("no-image");
    expect(String(out.failure)).toContain("image/webp");
  });

  it("a reply image with empty data gives outcome no-image, exit 1, no file written", async () => {
    const ctx = makeCtx();
    const still = writeStill(ctx.tmp);
    const fake = new FakeCaller();
    fake.impl = async () => ({
      candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/png", data: "" } }] } }],
    });
    const r = await run(ctx.args({ in: still, extra: ["--live"] }), fake);
    expect(r.code).toBe(1);
    expect(fs.readdirSync(ctx.out).length).toBe(0);
    const out = ledgerLines(ctx.ledger)[1];
    expect(out.status).toBe("no-image");
    expect(String(out.failure)).toContain("data is empty");
  });

  it("an HTTP 429 reply: outcome failed, exit 1, the caller called once, the attempt line keeps cost_usd 0.04", async () => {
    const ctx = makeCtx();
    const still = writeStill(ctx.tmp);
    const fake = new FakeCaller();
    fake.impl = async () => {
      throw new vg.HttpError(429);
    };
    const r = await run(ctx.args({ in: still, extra: ["--live"] }), fake);
    expect(r.code).toBe(1);
    expect(fake.count).toBe(1);
    const lines = ledgerLines(ctx.ledger);
    expect(lines[0].cost_usd).toBe(0.04);
    expect(lines[1].status).toBe("failed");
    expect(String(lines[1].failure)).toContain("429");
  });

  it("an HTTP 400 reply: outcome failed, exit 1, the caller called once, the attempt line keeps cost_usd 0.04", async () => {
    const ctx = makeCtx();
    const still = writeStill(ctx.tmp);
    const fake = new FakeCaller();
    fake.impl = async () => {
      throw new vg.HttpError(400);
    };
    const r = await run(ctx.args({ in: still, extra: ["--live"] }), fake);
    expect(r.code).toBe(1);
    expect(fake.count).toBe(1);
    const lines = ledgerLines(ctx.ledger);
    expect(lines[0].cost_usd).toBe(0.04);
    expect(lines[1].status).toBe("failed");
    expect(String(lines[1].failure)).toContain("400");
  });

  it("a failure text that echoes the key is scrubbed from the record and stderr", async () => {
    const ctx = makeCtx();
    const still = writeStill(ctx.tmp);
    const fake = new FakeCaller();
    fake.impl = async () => {
      throw new Error(`made-up failure echoing ${KEY} in full`);
    };
    const r = await run(ctx.args({ in: still, extra: ["--live"] }), fake);
    expect(r.code).toBe(1);
    expect(r.err).not.toContain(KEY);
    expect(r.err).toContain("[redacted]");
    const text = readBytes(ctx.ledger)?.toString("utf8") ?? "";
    expect(text).not.toContain(KEY);
    expect(text).toContain("[redacted]");
  });
});

// ── (4) one cap over the whole record ──────────────────────────────────────────────────

describe("t4 one spend total", () => {
  it("a gemini-image attempt line of 0.04 counts in the one total with the video and elevenlabs lines", () => {
    const ctx = makeCtx();
    writeLedger(ctx.ledger, [
      { kind: "attempt", service: "gemini-image", cost_usd: 0.04 },
      { kind: "attempt", service: "gemini-omni", cost_usd: 6.16 },
      { kind: "attempt", service: "runway", cost_usd: 12.71 },
      { service: "elevenlabs", cost_usd: 5 },
    ]);
    expect(vg.readLedgerTotal(ctx.ledger)).toBe(23_910_000); // 0.04 + 6.16 + 12.71 + 5
  });

  it("a record holding a gemini-image line does not refuse in the video:tryout dry run (no ledger-unreadable)", async () => {
    const ctx = makeCtx();
    writeLedger(ctx.ledger, [{ kind: "attempt", service: "gemini-image", cost_usd: 0.04 }]);
    const out = path.join(ctx.tmp, "rw-out");
    fs.mkdirSync(out);
    const r = await rw.runRunwayTryout(
      ["--plan", RUNWAY_PLAN, "--out", out, "--ledger", ctx.ledger, "--ceiling-usd", "25"],
    );
    expect(r.code).toBe(0);
    expect(r.err).toBe("");
  });

  it("spent 0.97 plus 0.04 against ceiling 1 refuses over-ceiling (the text names the record total); 0.96 passes at exactly 1", async () => {
    const over = makeCtx();
    writeLedger(over.ledger, [{ kind: "attempt", service: "gemini-image", cost_usd: 0.97 }]);
    const before = readBytes(over.ledger);
    const still = writeStill(over.tmp);
    const fake = new FakeCaller();
    const r = await run(over.args({ in: still }), fake);
    expect(r.code).toBe(2);
    expect(r.err.trim().split(/\s+/)[0]).toBe("over-ceiling");
    expect(r.err).toContain("spend record total");
    expect(r.err).not.toMatch(GROUP_WORDS);
    expect(fake.calls.length).toBe(0);
    expect(readBytes(over.ledger)).toEqual(before);

    const exact = makeCtx();
    writeLedger(exact.ledger, [{ kind: "attempt", service: "gemini-image", cost_usd: 0.96 }]);
    const still2 = writeStill(exact.tmp);
    const r2 = await run(exact.args({ in: still2 }), new FakeCaller());
    expect(r2.code).toBe(0);
    expect(r2.out).toContain("room-after usd=0.000");
  });

  it("the reverse: USD 18.87 of video lines and no gemini-image line refuses the dry run at ceiling 1 with over-ceiling", async () => {
    const ctx = makeCtx();
    writeLedger(ctx.ledger, [
      { kind: "attempt", service: "gemini-omni", cost_usd: 6.16 },
      { kind: "attempt", service: "runway", cost_usd: 12.71 },
    ]);
    const before = readBytes(ctx.ledger);
    const still = writeStill(ctx.tmp);
    const fake = new FakeCaller();
    const r = await run(ctx.args({ in: still }), fake);
    await expectRefusal(r, "over-ceiling", fake, ctx.ledger, before);
    expect(r.err).toContain("spend record total 18.870 plus estimate 0.040 is above ceiling 1");
    expect(r.err).not.toMatch(GROUP_WORDS);
  });
});

// ── (4b) the one spend cap: the ceiling, the refusals ──────────────────────────────────

/** The words of the old split: no printed line and no refusal text holds one. */
const GROUP_WORDS = /ai-video|ai-image|paid-media|all paid/;

const spendLine = (service: string, cost: number): Record<string, unknown> => ({ kind: "attempt", service, cost_usd: cost });

describe("t4b one spend cap", () => {
  it("ceiling limit", async () => {
    const ctx = makeCtx();
    writeLedger(ctx.ledger, [spendLine("gemini-image", 0.04)]);
    const before = readBytes(ctx.ledger);
    const still = writeStill(ctx.tmp);
    const ok = await run(ctx.args({ in: still, ceiling: "50" }), new FakeCaller());
    expect(ok.code).toBe(0);
    expect(ok.out).toContain("ceiling=50 ");
    for (const ceiling of ["50.01", "51"]) {
      for (const extra of [[], ["--live"]] as string[][]) {
        const fake = new FakeCaller();
        const keyReader = jest.fn(() => KEY);
        const r = await run(ctx.args({ in: still, ceiling, extra }), fake, keyReader);
        expect([ceiling, r.code]).toEqual([ceiling, 2]);
        expect(r.err).toBe("usage --ceiling-usd must be above 0 and at most 50\n");
        expect(keyReader).not.toHaveBeenCalled();
        expect(fake.calls.length).toBe(0);
        expect(readBytes(ctx.ledger)).toEqual(before);
      }
    }
  });

  it("other tools' lines count", async () => {
    const over = makeCtx();
    // 49.97 is just under the cap; the 0.040 estimate crosses it
    writeLedger(over.ledger, [spendLine("gemini-omni", 20), spendLine("runway", 20), spendLine("elevenlabs", 9.97)]);
    const before = readBytes(over.ledger);
    const still = writeStill(over.tmp);
    for (const extra of [[], ["--live"]] as string[][]) {
      const fake = new FakeCaller();
      const keyReader = jest.fn(() => KEY);
      const r = await run(over.args({ in: still, ceiling: "50", extra }), fake, keyReader);
      await expectRefusal(r, "over-ceiling", fake, over.ledger, before);
      expect(r.err).toContain("spend record total 49.970 plus estimate 0.040 is above ceiling 50");
      expect(r.err).not.toMatch(GROUP_WORDS);
      expect(keyReader).not.toHaveBeenCalled();
    }

    const exact = makeCtx();
    writeLedger(exact.ledger, [spendLine("gemini-omni", 20), spendLine("runway", 20), spendLine("elevenlabs", 9.96)]);
    const still2 = writeStill(exact.tmp);
    const r = await run(exact.args({ in: still2, ceiling: "50" }), new FakeCaller());
    expect(r.code).toBe(0);
    const spend = r.out.split("\n").find((l) => l.startsWith("still: spend group=all spent usd="));
    expect(spend).toBe("still: spend group=all spent usd=49.960 ceiling=50 room usd=0.040 room-after usd=0.000");
    expect(r.out).not.toMatch(GROUP_WORDS);
  });

  it("other tool's line under the lock", async () => {
    const ctx = makeCtx();
    const still = writeStill(ctx.tmp);
    const fake = new FakeCaller();
    let after: Buffer | null = null;
    // the first check passes (no record yet); the key reader plays the other tool's run
    const keyReader = jest.fn(() => {
      fs.appendFileSync(ctx.ledger, `${JSON.stringify(spendLine("runway", 50))}\n`);
      after = readBytes(ctx.ledger);
      return KEY;
    });
    const r = await run(ctx.args({ in: still, ceiling: "50", extra: ["--live"] }), fake, keyReader);
    expect(keyReader).toHaveBeenCalledTimes(1);
    expect(r.code).toBe(2);
    expect(r.err.trim().split(/\s+/)[0]).toBe("over-ceiling");
    expect(r.err).toContain("spend record total 50.000 plus estimate 0.040 is above ceiling 50");
    expect(r.err).not.toMatch(GROUP_WORDS);
    expect(fake.calls.length).toBe(0);
    expect(after).not.toBeNull();
    expect(readBytes(ctx.ledger)).toEqual(after); // no attempt line of this run
    expect(fs.existsSync(`${ctx.ledger}.lock`)).toBe(false);
  });

  it("ceiling under the spent total", async () => {
    const ctx = makeCtx();
    writeLedger(ctx.ledger, [
      spendLine("gemini-omni", 6.16),
      spendLine("runway", 12.71),
      spendLine("gemini-image", 0.44),
      spendLine("elevenlabs", 5),
    ]);
    const before = readBytes(ctx.ledger);
    const still = writeStill(ctx.tmp);
    for (const extra of [[], ["--live"]] as string[][]) {
      const fake = new FakeCaller();
      const keyReader = jest.fn(() => KEY);
      const r = await run(ctx.args({ in: still, ceiling: "24", extra }), fake, keyReader);
      await expectRefusal(r, "over-ceiling", fake, ctx.ledger, before);
      expect(r.err).toContain("spend record total 24.310 ");
      expect(r.err).not.toMatch(GROUP_WORDS);
      expect(keyReader).not.toHaveBeenCalled();
    }
  });

  it("unknown service names are refused by still:edit, dry run and live", async () => {
    const lines: [string, string][] = [
      ["a made-up name", '{"cost_usd":0.1,"service":"made-up-service"}\n'],
      ["another letter case", '{"cost_usd":0.1,"service":"Runway"}\n'],
      ["constructor", '{"cost_usd":0.1,"service":"constructor"}\n'],
      ["__proto__", '{"cost_usd":0.1,"service":"__proto__"}\n'],
      ["an empty text", '{"cost_usd":0.1,"service":""}\n'],
      ["a service that is not a text", '{"cost_usd":0.1,"service":["runway"]}\n'],
      ["no service field", '{"cost_usd":0.1}\n'],
    ];
    for (const [label, text] of lines) {
      const ctx = makeCtx();
      fs.writeFileSync(ctx.ledger, text);
      const before = readBytes(ctx.ledger);
      const still = writeStill(ctx.tmp);
      for (const extra of [[], ["--live"]] as string[][]) {
        const fake = new FakeCaller();
        const r = await run(ctx.args({ in: still, ceiling: "50", extra }), fake);
        expect([label, r.code]).toEqual([label, 2]);
        expect([label, r.err.trim().split(/\s+/)[0]]).toEqual([label, "ledger-unreadable"]);
        expect([label, fake.calls.length]).toEqual([label, 0]);
        expect(readBytes(ctx.ledger)).toEqual(before);
      }
    }
  });
});

// ── (5) the plan check (shape only; no test holds a copy of a plan prompt) ──────────────

describe("t5 plan", () => {
  it("the committed plan: 2 items with the two ids, each prompt a non-empty string, needs_input a boolean, the price a number", () => {
    expect(PLAN.plan_id).toBe("a52c-still-edit-2026-11-22");
    expect(PLAN.model).toBe("gemini-2.5-flash-image");
    expect(PLAN.price_usd_per_call).toBe(0.04);
    expect(PLAN.price_read).toBe("2026-11-22");
    expect(PLAN.items.length).toBe(2);
    expect(PLAN.items.map((i) => i.id)).toEqual(["ai-4-no-pillars", "ai-4-outdoor-start"]);
    for (const i of PLAN.items) {
      expect([i.id, typeof i.prompt]).toEqual([i.id, "string"]);
      expect([i.id, i.prompt.length > 0]).toEqual([i.id, true]);
      expect([i.id, typeof i.needs_input]).toEqual([i.id, "boolean"]);
    }
    expect(planItem("ai-4-no-pillars").needs_input).toBe(true);
    expect(planItem("ai-4-outdoor-start").needs_input).toBe(false);
  });

  it("the dry run of each item prints the pinned prompt-sha256 of the ticket text (one changed character turns it red)", async () => {
    const pinned: Record<string, string> = {
      "ai-4-no-pillars": "4d38bfdedb55c13715660af5d0613574808fd86f81cf8a288e644bd10e313c91",
      "ai-4-outdoor-start": "da9c2224321383c7a0129639105f6e07ed09288c6347da43c3342d9f4309443c",
    };
    for (const id of ["ai-4-no-pillars", "ai-4-outdoor-start"]) {
      const ctx = makeCtx();
      const o: ArgsOpts = { item: id, dropIn: id === "ai-4-outdoor-start" };
      if (id === "ai-4-no-pillars") o.in = writeStill(ctx.tmp);
      const r = await run(ctx.args(o), new FakeCaller());
      expect([id, r.code]).toEqual([id, 0]);
      expect([id, r.out.split("\n")[1]]).toEqual([id, expect.stringContaining(`prompt-sha256=${pinned[id]} `)]);
    }
  });

  it("the dry run of each item prints a prompt-sha256 (both quoted in the PR body)", async () => {
    for (const id of ["ai-4-no-pillars", "ai-4-outdoor-start"]) {
      const ctx = makeCtx();
      const o: ArgsOpts = { item: id, dropIn: id === "ai-4-outdoor-start" };
      if (id === "ai-4-no-pillars") o.in = writeStill(ctx.tmp);
      const r = await run(ctx.args(o), new FakeCaller());
      expect([id, r.code]).toEqual([id, 0]);
      const line = r.out.split("\n")[1];
      expect([id, line]).toEqual([id, expect.stringMatching(/prompt-sha256=[0-9a-f]{64}/)]);
    }
  });
});

// ── (6) refusals: usage (the six required cases plus extra cases, each asserting its detail text) ──

describe("t6 refusals: usage", () => {
  it("usage: a missing required option (--ledger dropped) refuses with its own text", async () => {
    const ctx = makeCtx();
    const still = writeStill(ctx.tmp);
    const fake = new FakeCaller();
    const r = await run(ctx.args({ in: still, drop: ["--ledger"] }), fake);
    await expectRefusal(r, "usage", fake, ctx.ledger);
    expect(r.err).toContain("missing required argument --ledger");
  });

  it("usage: an unknown option refuses with its own text", async () => {
    const ctx = makeCtx();
    const still = writeStill(ctx.tmp);
    const fake = new FakeCaller();
    const r = await run(ctx.args({ in: still, extra: ["--bogus", "x"] }), fake);
    await expectRefusal(r, "usage", fake, ctx.ledger);
    expect(r.err).toContain("bad or incomplete argument --bogus");
  });

  it("usage: --ceiling-usd not a plain number refuses with its own text", async () => {
    const ctx = makeCtx();
    const still = writeStill(ctx.tmp);
    const fake = new FakeCaller();
    const r = await run(ctx.args({ in: still, ceiling: "1.0.0" }), fake);
    await expectRefusal(r, "usage", fake, ctx.ledger);
    expect(r.err).toContain("--ceiling-usd must be a plain number");
  });

  it("usage: --ceiling-usd above the cap (50.01) refuses with its own text", async () => {
    const ctx = makeCtx();
    const still = writeStill(ctx.tmp);
    const fake = new FakeCaller();
    const r = await run(ctx.args({ in: still, ceiling: "50.01" }), fake);
    await expectRefusal(r, "usage", fake, ctx.ledger);
    expect(r.err).toBe("usage --ceiling-usd must be above 0 and at most 50\n");
  });

  it("usage: an option given with no value (--item as the last argument) refuses with its own text", async () => {
    const ctx = makeCtx();
    const still = writeStill(ctx.tmp);
    const fake = new FakeCaller();
    const r = await run(ctx.args({ in: still, extra: ["--item"] }), fake);
    await expectRefusal(r, "usage", fake, ctx.ledger);
    expect(r.err).toContain("bad or incomplete argument --item");
  });

  it("usage: --ceiling-usd 0 refuses with its own text", async () => {
    const ctx = makeCtx();
    const still = writeStill(ctx.tmp);
    const fake = new FakeCaller();
    const r = await run(ctx.args({ in: still, ceiling: "0" }), fake);
    await expectRefusal(r, "usage", fake, ctx.ledger);
    expect(r.err).toContain("--ceiling-usd must be above 0 and at most");
  });

  it("usage: --ceiling-usd 51 (above the cap) refuses with its own text", async () => {
    const ctx = makeCtx();
    const still = writeStill(ctx.tmp);
    const fake = new FakeCaller();
    const r = await run(ctx.args({ in: still, ceiling: "51" }), fake);
    await expectRefusal(r, "usage", fake, ctx.ledger);
    expect(r.err).toBe("usage --ceiling-usd must be above 0 and at most 50\n");
  });

  it("usage: a bad --timeout-seconds (0, then abc) refuses with its own text", async () => {
    for (const bad of ["0", "abc"]) {
      const ctx = makeCtx();
      const still = writeStill(ctx.tmp);
      const fake = new FakeCaller();
      const r = await run(ctx.args({ in: still, timeout: bad }), fake);
      await expectRefusal(r, "usage", fake, ctx.ledger);
      expect(r.err).toContain("--timeout-seconds must be a whole number above 0");
    }
  });

  it("usage: an item with needs_input true and no --in refuses with its own text", async () => {
    const ctx = makeCtx();
    const fake = new FakeCaller();
    const r = await run(ctx.args({ dropIn: true }), fake); // default item ai-4-no-pillars needs an input
    await expectRefusal(r, "usage", fake, ctx.ledger);
    expect(r.err).toContain("needs an input image: give --in");
  });

  it("usage: an item with needs_input false and an --in refuses with its own text", async () => {
    const ctx = makeCtx();
    const still = writeStill(ctx.tmp);
    const fake = new FakeCaller();
    const r = await run(ctx.args({ item: "ai-4-outdoor-start", in: still }), fake);
    await expectRefusal(r, "usage", fake, ctx.ledger);
    expect(r.err).toContain("takes no --in");
  });
});

// ── (7) refusals: plan-invalid (five sub-cases, each its own detail text) ───────────────

describe("t7 refusals: plan-invalid", () => {
  it("plan-invalid: a plan file that is not readable JSON refuses with its own text", async () => {
    const ctx = makeCtx();
    const bad = path.join(ctx.tmp, "not-json.json");
    fs.writeFileSync(bad, "this is not JSON at all");
    const still = writeStill(ctx.tmp);
    const fake = new FakeCaller();
    const r = await run(ctx.args({ plan: bad, in: still }), fake);
    await expectRefusal(r, "plan-invalid", fake, ctx.ledger);
    expect(r.err).toContain("is not readable JSON");
  });

  it("plan-invalid: no item with that id refuses with its own text", async () => {
    const ctx = makeCtx();
    const still = writeStill(ctx.tmp);
    const fake = new FakeCaller();
    const r = await run(ctx.args({ item: "made-up-item", in: still }), fake);
    await expectRefusal(r, "plan-invalid", fake, ctx.ledger);
    expect(r.err).toContain("the plan holds no item made-up-item");
  });

  it("plan-invalid: a prompt that is not a non-empty string refuses with its own text", async () => {
    const plan = tempPlan((p) => {
      planItemMut(p, "ai-4-no-pillars").prompt = "";
    });
    const ctx = makeCtx(plan);
    const still = writeStill(ctx.tmp);
    const fake = new FakeCaller();
    const r = await run(ctx.args({ plan, in: still }), fake);
    await expectRefusal(r, "plan-invalid", fake, ctx.ledger);
    expect(r.err).toContain("the prompt is not a non-empty string");
  });

  it("plan-invalid: needs_input not a boolean refuses with its own text", async () => {
    const plan = tempPlan((p) => {
      (planItemMut(p, "ai-4-no-pillars") as unknown as { needs_input: string }).needs_input = "yes";
    });
    const ctx = makeCtx(plan);
    const still = writeStill(ctx.tmp);
    const fake = new FakeCaller();
    const r = await run(ctx.args({ plan, in: still }), fake);
    await expectRefusal(r, "plan-invalid", fake, ctx.ledger);
    expect(r.err).toContain("needs_input must be true or false");
  });

  it("plan-invalid: a missing price, or one that is not a number, refuses with its own text", async () => {
    const mutations: ((p: PlanJson) => void)[] = [
      (p) => {
        (p as unknown as { price_usd_per_call?: number }).price_usd_per_call = undefined; // JSON.stringify drops it: missing
      },
      (p) => {
        (p as unknown as { price_usd_per_call: string }).price_usd_per_call = "0.04";
      },
    ];
    for (const mutate of mutations) {
      const plan = tempPlan(mutate);
      const ctx = makeCtx(plan);
      const still = writeStill(ctx.tmp);
      const fake = new FakeCaller();
      const r = await run(ctx.args({ plan, in: still }), fake);
      await expectRefusal(r, "plan-invalid", fake, ctx.ledger);
      expect(r.err).toContain("price_usd_per_call is missing or not a positive number");
    }
  });
});

/** Mutate one item of a plan copy being built by tempPlan. */
function planItemMut(p: PlanJson, id: string): PlanItem {
  return p.items.find((i) => i.id === id) as PlanItem;
}

// ── (8) refusals: the input image, the folders, the ledger ─────────────────────────────

describe("t8 refusals: input, out-bad, ledger", () => {
  it("input-missing: an --in that is not readable refuses with its own text", async () => {
    const ctx = makeCtx();
    const fake = new FakeCaller();
    const r = await run(ctx.args({ in: path.join(ctx.tmp, "no-such-still.png") }), fake);
    await expectRefusal(r, "input-missing", fake, ctx.ledger);
    expect(r.err).toContain("is not readable");
  });

  it("input-not-image: an --in that is neither PNG nor JPEG by its first bytes refuses with its own text", async () => {
    const ctx = makeCtx();
    const notImage = path.join(ctx.tmp, "not-image.png");
    fs.writeFileSync(notImage, "just plain text, not an image");
    const fake = new FakeCaller();
    const r = await run(ctx.args({ in: notImage }), fake);
    await expectRefusal(r, "input-not-image", fake, ctx.ledger);
    expect(r.err).toContain("is neither PNG nor JPEG");
  });

  it("input-too-big: an --in above the 8 MB limit of videogen.ts refuses with its own text", async () => {
    const ctx = makeCtx();
    const big = Buffer.concat([PNG_BYTES, Buffer.alloc(vg.MAX_IMAGE_BYTES)]); // over MAX_IMAGE_BYTES
    expect(big.length).toBeGreaterThan(vg.MAX_IMAGE_BYTES);
    const still = writeStill(ctx.tmp, "big.png", big);
    const fake = new FakeCaller();
    const r = await run(ctx.args({ in: still }), fake);
    await expectRefusal(r, "input-too-big", fake, ctx.ledger);
    expect(r.err).toContain("byte limit");
  });

  it("input-symlink: an --in that is a symbolic link refuses with the detail text 'is a symlink'", async () => {
    const ctx = makeCtx();
    const still = writeStill(ctx.tmp);
    const link = path.join(ctx.tmp, "still-link.png");
    fs.symlinkSync(still, link);
    const fake = new FakeCaller();
    const r = await run(ctx.args({ in: link }), fake);
    await expectRefusal(r, "input-symlink", fake, ctx.ledger);
    expect(r.err).toContain("is a symlink");
  });

  it("out-bad: an --out inside the repo tree but outside its out/ folder refuses", async () => {
    const ctx = makeCtx();
    const still = writeStill(ctx.tmp);
    const fake = new FakeCaller();
    const r = await run(ctx.args({ out: path.join(REPO, "adapters"), in: still }), fake);
    expect(r.code).toBe(2);
    expect(r.err.trim().split(/\s+/)[0]).toBe("out-bad");
    expect(r.err).toContain(`out folder ${path.join(REPO, "adapters")} is inside the repo tree but outside its out/ folder`);
    expect(fake.calls.length).toBe(0);
  });

  it("out-bad: a --ledger folder inside the repo tree but outside its out/ refuses and creates nothing there", async () => {
    const ctx = makeCtx();
    const still = writeStill(ctx.tmp);
    const ledgerInside = path.join(REPO, "adapters", "made-up-ledger-a52c.jsonl");
    const fake = new FakeCaller();
    const r = await run(ctx.args({ ledger: ledgerInside, in: still }), fake);
    expect(r.code).toBe(2);
    expect(r.err.trim().split(/\s+/)[0]).toBe("out-bad");
    expect(r.err).toContain(`ledger folder ${path.join(REPO, "adapters")} is inside the repo tree but outside its out/ folder`);
    expect(fs.existsSync(ledgerInside)).toBe(false);
    expect(fs.existsSync(`${ledgerInside}.lock`)).toBe(false);
  });

  it("ledger-unreadable: a line with an unknown service refuses with its own text (from readLedgerTotal)", async () => {
    const ctx = makeCtx();
    const still = writeStill(ctx.tmp);
    fs.writeFileSync(ctx.ledger, '{"cost_usd":0.1,"service":"not-a-known-service"}\n');
    const before = readBytes(ctx.ledger);
    const fake = new FakeCaller();
    const r = await run(ctx.args({ in: still }), fake);
    await expectRefusal(r, "ledger-unreadable", fake, ctx.ledger, before);
    expect(r.err).toContain(`${path.join(fs.realpathSync(ctx.tmp), "ledger.jsonl")}: a line has no known service`);
  });
});

// ── (9) key-missing (live only; the dry run never reads a key) ──────────────────────────

describe("t9 key-missing", () => {
  const readers: [string, () => string, string][] = [
    ["a throwing reader", () => {
      throw new Error("no key found");
    }, "the key reader threw"],
    ["an empty key", () => "", "the key reader returned no key"],
    ["a blank key", () => "  ", "the key reader returned no key"],
  ];
  for (const [label, reader, detail] of readers) {
    it(`refuses with key-missing for ${label}: no attempt line, nothing written, caller not called`, async () => {
      const ctx = makeCtx();
      const still = writeStill(ctx.tmp);
      const fake = new FakeCaller();
      const r = await run(ctx.args({ in: still, extra: ["--live"] }), fake, reader);
      expect(r.code).toBe(2);
      expect(r.err.trim().split(/\s+/)[0]).toBe("key-missing");
      expect(r.err).toContain(detail);
      expect(fake.calls.length).toBe(0);
      expect(readBytes(ctx.ledger)).toBeNull();
      expect(fs.readdirSync(ctx.out).length).toBe(0);
      expect(fs.existsSync(`${ctx.ledger}.lock`)).toBe(false);
    });
  }
});

// ── (10) the double checks: the cap and the lock, before the key read and again under it ─

describe("t10 double checks", () => {
  /** A key reader that first appends one line to the record plays the other run that wrote
   *  between the first checks in buildStillRun and the lock taken in liveRun. */
  function racingKeyReader(ledger: string, line: Record<string, unknown>): { reader: () => string; after: () => Buffer | null } {
    let after: Buffer | null = null;
    return {
      reader: () => {
        fs.appendFileSync(ledger, `${JSON.stringify(line)}\n`);
        after = readBytes(ledger);
        return KEY;
      },
      after: () => after,
    };
  }

  it("t-cap-1: a dry run over the ceiling refuses over-ceiling (the first cap check)", async () => {
    const ctx = makeCtx();
    writeLedger(ctx.ledger, [{ kind: "attempt", service: "gemini-image", cost_usd: 0.99 }]);
    const before = readBytes(ctx.ledger);
    const still = writeStill(ctx.tmp);
    const fake = new FakeCaller();
    const r = await run(ctx.args({ in: still }), fake);
    expect(r.code).toBe(2);
    expect(r.err.trim().split(/\s+/)[0]).toBe("over-ceiling");
    expect(r.err).toContain("spend record total");
    expect(r.err).not.toMatch(GROUP_WORDS);
    expect(fake.calls.length).toBe(0);
    expect(readBytes(ctx.ledger)).toEqual(before);
  });

  it("t-cap-2: live, a spend landing during the key read refuses over-ceiling, no attempt line, no call", async () => {
    const ctx = makeCtx();
    const still = writeStill(ctx.tmp);
    const race = racingKeyReader(ctx.ledger, { kind: "attempt", service: "gemini-image", cost_usd: 0.97 });
    const fake = new FakeCaller();
    const r = await run(ctx.args({ in: still, extra: ["--live"] }), fake, race.reader);
    expect(r.code).toBe(2);
    expect(r.err.trim().split(/\s+/)[0]).toBe("over-ceiling");
    expect(r.err).toContain("0.970"); // the re-read total saw the racing 0.97
    expect(fake.calls.length).toBe(0);
    expect(race.after()).not.toBeNull();
    expect(readBytes(ctx.ledger)).toEqual(race.after()); // no attempt line on top of the racing append
    expect(fs.existsSync(`${ctx.ledger}.lock`)).toBe(false); // the lock is released, not left behind
  });

  it("t-lock-1: a dry run with an existing <record>.lock refuses ledger-busy; the lock is neither stolen nor removed", async () => {
    const ctx = makeCtx();
    fs.writeFileSync(`${ctx.ledger}.lock`, ""); // another run holds the lock
    const still = writeStill(ctx.tmp);
    const fake = new FakeCaller();
    const r = await run(ctx.args({ in: still }), fake);
    expect(r.code).toBe(2);
    expect(r.err.trim().split(/\s+/)[0]).toBe("ledger-busy");
    expect(r.err).toContain("lock file");
    expect(fake.calls.length).toBe(0);
    expect(readBytes(ctx.ledger)).toBeNull();
    expect(readBytes(`${ctx.ledger}.lock`)).toEqual(Buffer.alloc(0)); // still there, untouched
  });

  it("t-lock-2: live, the lock file appearing during the key read refuses ledger-busy; the lock is neither stolen nor removed", async () => {
    const ctx = makeCtx();
    const still = writeStill(ctx.tmp);
    const fake = new FakeCaller();
    const reader = (): string => {
      fs.writeFileSync(`${ctx.ledger}.lock`, ""); // the other run takes the lock first
      return KEY;
    };
    const r = await run(ctx.args({ in: still, extra: ["--live"] }), fake, reader);
    expect(r.code).toBe(2);
    expect(r.err.trim().split(/\s+/)[0]).toBe("ledger-busy");
    expect(r.err).toContain(`lock file ${path.join(fs.realpathSync(ctx.tmp), "ledger.jsonl")}.lock exists`); // the run names the real path
    expect(fake.calls.length).toBe(0);
    expect(readBytes(ctx.ledger)).toBeNull(); // no attempt line
    expect(readBytes(`${ctx.ledger}.lock`)).toEqual(Buffer.alloc(0)); // neither stolen nor removed
  });
});

// ── (A69) the film spec check: --spec, the spend file of the spec, the ceiling against its cap ──

describe("a69 film spec", () => {
  /** A temp folder with a spec (the fixture with the given cap) whose budget.ledger is spend.jsonl. */
  function specFolder(cap = 1): { spec: string; spend: string } {
    const dir = mkTmp();
    const spec = path.join(dir, "film-spec.json");
    fs.writeFileSync(spec, JSON.stringify(specJson("spend.jsonl", cap)));
    return { spec, spend: path.join(dir, "spend.jsonl") };
  }
  const LINE = { kind: "attempt", service: "gemini-image", cost_usd: 0.04 };
  const locks = (dir: string): string[] => fs.readdirSync(dir).filter((f) => f.endsWith(".lock"));

  /** A refusal of the spec check: exit 2, one stderr line starting with the code; no call, no
   *  key read, no lock file. Returns the line. */
  async function expectSpecRefusal(r: CliResult, code: string, fake: FakeCaller, keyReader: jest.Mock, dir: string): Promise<string> {
    expect([code, r.code]).toEqual([code, 2]);
    expect([code, r.out]).toEqual([code, ""]);
    const line = r.err.trim();
    expect([code, line.split("\n").length]).toEqual([code, 1]);
    expect([code, line.split(/\s+/)[0]]).toEqual([code, code]);
    expect([code, fake.calls.length]).toEqual([code, 0]);
    expect(keyReader).not.toHaveBeenCalled();
    expect([code, locks(dir)]).toEqual([code, []]);
    expect(fetchCount).toBe(0);
    return line;
  }

  /** A live or dry run on the spec's folder: the given ledger and ceiling, the edit of a made-up still. */
  function specArgs(s: { spec: string; spend: string }, o: { ledger?: string; ceiling?: string; live?: boolean; plan?: string }): { argv: string[]; ctx: Ctx; fake: FakeCaller; keyReader: jest.Mock } {
    const ctx = makeCtx();
    const argv = ctx.args({ in: writeStill(ctx.tmp), ledger: o.ledger ?? s.spend, ceiling: o.ceiling ?? "1", spec: s.spec, plan: o.plan, extra: o.live ? ["--live"] : [] });
    return { argv, ctx, fake: new FakeCaller(), keyReader: jest.fn(() => KEY) };
  }

  it("6 another spend file: --live with a --ledger of another name in the spec's folder refuses wrong-ledger, and nothing is spent", async () => {
    const s = specFolder();
    writeLedger(s.spend, [LINE]);
    const before = readBytes(s.spend);
    const other = path.join(path.dirname(s.spec), "other.jsonl");
    const h = specArgs(s, { ledger: other, live: true });
    const line = await expectSpecRefusal(await run(h.argv, h.fake, h.keyReader), "wrong-ledger", h.fake, h.keyReader, path.dirname(s.spec));
    expect(line).toContain(fs.realpathSync(s.spend)); // it names both paths
    expect(line).toContain(path.join(fs.realpathSync(path.dirname(s.spec)), "other.jsonl"));
    expect([sha(readBytes(s.spend) as Buffer), readBytes(other)]).toEqual([sha(before as Buffer), null]); // byte-equal, and the other file stays absent
    expect(fs.readdirSync(h.ctx.out)).toEqual([]); // no file written to out/
  });

  it("6 the same argv as a dry run refuses with the same wrong-ledger line and spends nothing", async () => {
    const s = specFolder();
    const other = path.join(path.dirname(s.spec), "other.jsonl");
    const live = specArgs(s, { ledger: other, live: true });
    const liveLine = await expectSpecRefusal(await run(live.argv, live.fake, live.keyReader), "wrong-ledger", live.fake, live.keyReader, path.dirname(s.spec));
    const dry = specArgs(s, { ledger: other });
    const fake = new FakeCaller();
    const r = await run(dry.argv, fake); // no injected key reader: a key read would hit the (faked) Keychain
    const dryLine = await expectSpecRefusal(r, "wrong-ledger", fake, jest.fn(), path.dirname(s.spec));
    expect(dryLine).toBe(liveLine);
    expect(mockExecCalls.length).toBe(0);
    expect(readBytes(other)).toBeNull();
  });

  it("6 order: the spec check runs before the build step, so a plan file that names no file gives wrong-ledger, not plan-invalid", async () => {
    const s = specFolder();
    const other = path.join(path.dirname(s.spec), "other.jsonl");
    const h = specArgs(s, { ledger: other, live: true, plan: path.join(mkTmp(), "no-such-plan.json") });
    await expectSpecRefusal(await run(h.argv, h.fake, h.keyReader), "wrong-ledger", h.fake, h.keyReader, path.dirname(s.spec));
    expect(readBytes(s.spend)).toBeNull(); // no spend file was written
  });

  it("7 a ceiling above the spec cap: --spec (cap 1), --live, the spec's spend file and --ceiling-usd 1.01 refuse over-spec-cap; nothing is spent", async () => {
    const s = specFolder();
    writeLedger(s.spend, [LINE]);
    const before = readBytes(s.spend);
    const h = specArgs(s, { ceiling: "1.01", live: true });
    const line = await expectSpecRefusal(await run(h.argv, h.fake, h.keyReader), "over-spec-cap", h.fake, h.keyReader, path.dirname(s.spec));
    expect(line).toContain("1.01");
    expect(line).toContain("budget.cap_usd 1");
    expect(line).toContain(fs.realpathSync(s.spec));
    expect(readBytes(s.spend)).toEqual(before); // no attempt line
    expect(fs.readdirSync(h.ctx.out)).toEqual([]);
  });

  it("7 the same argv as a dry run refuses with the same over-spec-cap line and spends nothing", async () => {
    const s = specFolder();
    const live = specArgs(s, { ceiling: "1.01", live: true });
    const liveLine = await expectSpecRefusal(await run(live.argv, live.fake, live.keyReader), "over-spec-cap", live.fake, live.keyReader, path.dirname(s.spec));
    const dry = specArgs(s, { ceiling: "1.01" });
    const fake = new FakeCaller();
    const dryLine = await expectSpecRefusal(await run(dry.argv, fake), "over-spec-cap", fake, jest.fn(), path.dirname(s.spec));
    expect(dryLine).toBe(liveLine);
    expect(readBytes(s.spend)).toBeNull();
  });

  it("8 a --live run with no --spec refuses spec-missing; nothing is spent", async () => {
    const ctx = makeCtx();
    const fake = new FakeCaller();
    const keyReader = jest.fn(() => KEY);
    const argv = ctx.args({ in: writeStill(ctx.tmp), spec: false, extra: ["--live"] });
    expect(argv).not.toContain("--spec");
    await expectSpecRefusal(await run(argv, fake, keyReader), "spec-missing", fake, keyReader, ctx.tmp);
    expect(readBytes(ctx.ledger)).toBeNull(); // no attempt line
    expect(fs.readdirSync(ctx.out)).toEqual([]);
  });

  it("8 the same argv as a dry run (no --live, no --spec) exits 0 with the dry-run output as it was", async () => {
    const ctx = makeCtx();
    const fake = new FakeCaller();
    const r = await run(ctx.args({ in: writeStill(ctx.tmp), spec: false }), fake);
    expect(r.code).toBe(0);
    expect(r.err).toBe("");
    expect(r.out).toBe(
      "still: dry-run (no request sent, no key read, nothing written)\n" +
        `still: item id=ai-4-no-pillars mode=edit model=gemini-2.5-flash-image prompt-sha256=4d38bfdedb55c13715660af5d0613574808fd86f81cf8a288e644bd10e313c91 in-sha256=${sha(PNG_BYTES)} estimate-usd=0.040\n` +
        "still: spend group=all spent usd=0.000 ceiling=1 room usd=1.000 room-after usd=0.960\n",
    );
    expect(fake.calls.length).toBe(0);
    expect(readBytes(ctx.ledger)).toBeNull();
  });

  it("9 the engine cap still holds: a ceiling of PAID_SPEND_CAP_USD plus 0.01 refuses usage before the spec check", async () => {
    const s = specFolder(vg.PAID_SPEND_CAP_USD);
    const over = vg.PAID_SPEND_CAP_USD + 0.01;
    const h = specArgs(s, { ceiling: String(over), live: true });
    const r = await run(h.argv, h.fake, h.keyReader);
    expect([over, r.code]).toEqual([over, 2]);
    expect(r.err).toBe(`usage --ceiling-usd must be above 0 and at most ${vg.PAID_SPEND_CAP_USD}\n`);
    expect(h.keyReader).not.toHaveBeenCalled();
    expect(h.fake.calls.length).toBe(0);
    expect(readBytes(s.spend)).toBeNull();
  });

  it("9 a good run still runs: --spec, the spec's spend file and a ceiling equal to the cap write the lines into that file", async () => {
    const s = specFolder(1);
    writeLedger(s.spend, [LINE]);
    const h = specArgs(s, { ceiling: "1", live: true });
    const r = await run(h.argv, h.fake, h.keyReader);
    expect(r.code).toBe(0);
    expect(h.fake.count).toBe(1);
    const lines = ledgerLines(s.spend);
    expect(lines.length).toBe(3); // the line that was there, one attempt, one outcome
    expect([lines[1].kind, lines[2].status]).toEqual(["attempt", "ok"]);
    expect(locks(path.dirname(s.spec))).toEqual([]);
  });

  it("10 a dry run with --spec ends with the film-spec line: the real path of the spec, its cap and the resolved spend file", async () => {
    const s = specFolder(1);
    writeLedger(s.spend, [LINE]);
    const h = specArgs(s, { ceiling: "0.5" }); // a ceiling below the cap is allowed
    const r = await run(h.argv, h.fake, h.keyReader);
    expect(r.code).toBe(0);
    expect(h.keyReader).not.toHaveBeenCalled();
    const lines = r.out.split("\n");
    expect(lines.length).toBe(5); // three lines, the film-spec line, the final newline
    expect(lines[3]).toBe(`still: film-spec file=${fs.realpathSync(s.spec)} cap usd=1 ledger=${fs.realpathSync(s.spend)}`);
    expect(lines[2]).toBe("still: spend group=all spent usd=0.040 ceiling=0.5 room usd=0.460 room-after usd=0.420");
    expect(readBytes(s.spend)?.toString("utf8").trim()).toBe(JSON.stringify(LINE)); // writes nothing
  });
});
