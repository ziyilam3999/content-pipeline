/**
 * Row A48 — unit tests for the video:gen tool. Made-up values only; the fake caller
 * records each URL/header it is handed and returns made-up bytes. NO REAL CALL:
 * globalThis.fetch is replaced (before the module under test loads) with a counter
 * that throws, and an afterAll asserts the count stayed 0.
 */

import * as crypto from "crypto";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import type { CliResult, NetCall, VideoCaller, VideoGenDeps } from "../videogen";

type VG = typeof import("../videogen");
type SL = typeof import("../stillLook");

// ── no-network fence, installed before the module under test is loaded ──────────────────

let fetchCount = 0;
const realFetch = globalThis.fetch;
(globalThis as { fetch: typeof fetch }).fetch = (() => {
  fetchCount++;
  throw new Error("network is disabled in videogen tests");
}) as typeof fetch;

let vg: VG;
let sl: SL;

// the Keychain lookup is faked at the module level: the builtin's execFileSync
// property is non-configurable, so jest.mock replaces the module the adapter sees
const mockExecCalls: { file: string; args: string[] }[] = [];
jest.mock("child_process", () => {
  const actual = jest.requireActual("child_process") as Record<string, unknown>;
  return {
    ...actual,
    execFileSync: (file: string, args: readonly string[]): string => {
      mockExecCalls.push({ file, args: [...args] });
      return "chain-key-not-real\n";
    },
  };
});

// test-only seam for the lock race: fs.existsSync tells a hook what it answered (the hook
// can make the lock file appear after the plan-stage check); null means a plain pass-through
const mockFsHooks: { exists: ((p: string, answer: boolean) => void) | null } = { exists: null };
jest.mock("fs", () => {
  const actual = jest.requireActual("fs") as typeof import("fs");
  return {
    ...actual,
    existsSync: (p: import("fs").PathLike): boolean => {
      const answer = actual.existsSync(p);
      mockFsHooks.exists?.(String(p), answer);
      return answer;
    },
  };
});
beforeAll(() => {
  jest.isolateModules(() => {
    vg = require("../videogen");
    sl = require("../stillLook");
  });
});
afterAll(() => {
  expect(fetchCount).toBe(0);
  (globalThis as { fetch: typeof fetch }).fetch = realFetch;
});

// ── made-up values and helpers ─────────────────────────────────────────────────────────

const KEY = "test-key-not-real";
const PNG_BYTES = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
const PROMPT_A_TEXT =
  "Static overhead security-camera view looking straight down at one row of an indoor concrete " +
  "parking garage, single continuous shot, no camera movement, no scene cuts. Fluorescent ceiling " +
  "light, slightly worn grey concrete floor with plain white bay lines, plain unmarked round " +
  "concrete pillars. Every bay is filled with ordinary everyday cars. A small red hatchback drives " +
  "slowly along the lane from the bottom of the frame to the top, brake lights glowing briefly as " +
  "it pauses. Realistic, filmed on a real camera, natural motion blur, subtle sensor noise. " +
  "Surfaces are plain with no writing, signs or numbers.";
const SAFE_PROMPT = "a made-up plain prompt for a test video";

const sha = (b: Buffer): string => crypto.createHash("sha256").update(b).digest("hex");

// Folders made by mkTmp; the afterAll below removes them, also after a failed test.
const MADE_TMP: string[] = [];
function mkTmp(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "a48-vg-test-"));
  MADE_TMP.push(d);
  return d;
}
afterAll(() => {
  for (const d of MADE_TMP) fs.rmSync(d, { recursive: true, force: true });
});

// ── A69: the look record ────────────────────────────────────────────────────────────────

// One look folder for this file. writePng writes an image AND acks its passing look record
// there, so a live image case has the record the gate asks for; makeCtx passes it as --look
// (o.look set to "" sends no --look, set to a folder sends that one).
const A69_TMP = mkTmp();
const LOOK_DIR = path.join(A69_TMP, "look");
fs.mkdirSync(LOOK_DIR);
const YES_ANSWERS = path.join(A69_TMP, "yes-answers.json");
fs.writeFileSync(YES_ANSWERS, JSON.stringify({ S1: "yes", S2: "yes", S3: "yes", S4: "yes", S5: "yes", S6: "yes", S7: "yes", S8: "yes", S9: "yes" }));

// A70: an ack names the still as an item of a film spec. The fixture spec with one still more,
// look-other (scene car, place other, no person): its ack needs no reference sheet.
const A70_SPEC = (() => {
  const spec = JSON.parse(fs.readFileSync(path.resolve(__dirname, "..", "..", "fixtures", "film-spec", "good.json"), "utf8")) as Record<string, unknown>;
  (spec.stills as unknown[]).push({
    id: "look-other",
    scene: "car",
    place: "other",
    cars: ["giver-car"],
    people: [],
    driver_side: "right",
    pillar_side: "left",
    door_room: "yes",
    prompt:
      "Photorealistic view from the passenger footwell of a parked hatchback in a street, portrait format. The driver sits on the right side of the car " +
      "and the pillar is on the left side of the car; the car door has room to open, and the giver's car is a white hatchback. " +
      "no licence plate is visible on any car; no brand logos, badges or readable text anywhere.",
    price_usd: 0.04,
  });
  const file = path.join(mkTmp(), "film-spec.json");
  fs.writeFileSync(file, JSON.stringify(spec));
  return file;
})();

interface ArgsOpts {
  prompt?: string;
  firstFrame?: string;
  refs?: string[];
  look?: string;
  model?: string;
  seconds?: string;
  resolution?: string;
  aspect?: string;
  out?: string;
  ledger?: string;
  ceiling?: string;
  timeout?: string;
  extra?: string[];
  drop?: string[];
  /** A69: a spec file sends that one; false sends none; unset adds the spec of a --live run (specFlags). */
  spec?: string | false;
}

interface Ctx {
  tmp: string;
  promptFile: string;
  out: string;
  ledger: string;
  args: (o?: ArgsOpts) => string[];
}

function makeCtx(promptText = SAFE_PROMPT): Ctx {
  const tmp = mkTmp();
  const promptFile = path.join(tmp, "prompt.txt");
  fs.writeFileSync(promptFile, promptText);
  const out = path.join(tmp, "out");
  fs.mkdirSync(out);
  const ledger = path.join(tmp, "ledger.jsonl");
  const args = (o: ArgsOpts = {}): string[] => {
    const full = [
      "--prompt", o.prompt ?? promptFile,
      "--model", o.model ?? "gemini-omni-1.2-flash",
      "--seconds", o.seconds ?? "6",
      "--resolution", o.resolution ?? "720p",
      "--aspect", o.aspect ?? "9:16",
      "--out", o.out ?? out,
      "--ledger", o.ledger ?? ledger,
      "--ceiling-usd", o.ceiling ?? "1",
    ];
    if (o.look !== "") full.push("--look", o.look ?? LOOK_DIR);
    if (o.timeout) full.push("--timeout-seconds", o.timeout);
    if (o.firstFrame) full.push("--first-frame", o.firstFrame);
    for (const r of o.refs ?? []) full.push("--ref", r);
    if (o.spec) full.push("--spec", o.spec);
    full.push(...(o.extra ?? []));
    const drop = new Set(o.drop ?? []);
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
  return { tmp, promptFile, out, ledger, args };
}

// ── A69: the film spec of a --live run ──────────────────────────────────────────────────

const REPO_ROOT = path.resolve(__dirname, "..", "..");
const GOOD_SPEC = path.join(REPO_ROOT, "fixtures", "film-spec", "good.json");

/** Is this real folder inside this repo's tree? */
function inRepo(realDir: string): boolean {
  const rel = path.relative(fs.realpathSync(REPO_ROOT), realDir);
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

/** Write an image; its passing look record lands in LOOK_DIR too. */
function writePng(dir: string, name = "frame.png", bytes = PNG_BYTES): string {
  const p = path.join(dir, name);
  fs.writeFileSync(p, bytes);
  const ack = sl.parseAckArgs(["ack", "--still", p, "--spec", A70_SPEC, "--item", "look-other", "--scene", "car", "--answers", YES_ANSWERS, "--by", "made-up-looker-a69", "--out", LOOK_DIR]);
  expect(sl.ackLook(ack).code).toBe(0);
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

// reply shapes as the docs show them (steps[model_output].content[video], id, status, model)
const REPLY_MODEL = "gemini-omni-1.2-flash-reply";
function reply(items: unknown[], over: Record<string, unknown> = {}): unknown {
  return {
    steps: [
      { type: "user_input", content: [{ type: "text", text: "made-up" }] },
      { type: "thought", content: [{ type: "thought", text: "made-up" }] },
      { type: "model_output", content: items },
    ],
    id: "made-up-interaction-1",
    status: "completed",
    model: REPLY_MODEL,
    object: "interaction",
    ...over,
  };
}
const inlineVideo = (bytes: Buffer): unknown => ({ type: "video", mime_type: "video/mp4", data: bytes.toString("base64") });
const uriVideo = (uri: string): unknown => ({ type: "video", mime_type: "video/mp4", uri });
const okReply = (bytes = Buffer.from("made-up-bytes")): unknown => reply([inlineVideo(bytes)]);
const FILE_URI = "https://generativelanguage.googleapis.com/v1beta/files/made-up-file-1:download?alt=media";

class FakeCaller implements VideoCaller {
  calls: NetCall[] = [];
  generateCount = 0;
  statusCount = 0;
  downloadCount = 0;
  gen: () => Promise<unknown> = async () => reply([]);
  states: unknown[] = []; // file-status replies, default ACTIVE
  stuck = false; // file-status replies stay PROCESSING
  dl = Buffer.from("made-up-download-bytes");

  async generate(call: NetCall): Promise<unknown> {
    this.calls.push(call);
    this.generateCount++;
    return this.gen();
  }
  async fileStatus(call: NetCall): Promise<unknown> {
    this.calls.push(call);
    this.statusCount++;
    if (this.stuck) return { state: "PROCESSING" };
    return this.states.length > 0 ? this.states.shift() : { state: "ACTIVE" };
  }
  async download(call: NetCall): Promise<Buffer> {
    this.calls.push(call);
    this.downloadCount++;
    return this.dl;
  }
}

// key-leak canaries for test 19, filled by tests 2 to 5 and 17
const captures: { label: string; text: string }[] = [];
function capture(label: string, r: CliResult, fake: FakeCaller, ledgerPath: string): void {
  captures.push({
    label,
    text: [r.out, r.err, readBytes(ledgerPath)?.toString("utf8") ?? "", fake.calls.map((c) => `${c.method} ${c.url}`).join("\n")].join("\n"),
  });
}

/** Run with injected fakes; if the module itself throws, its text and cause must hold no key. */
async function run(argv: string[], fake: FakeCaller, keyReader: () => string = () => KEY): Promise<CliResult> {
  const deps: VideoGenDeps = { caller: fake, keyReader, pollIntervalMs: 1 };
  try {
    return await vg.runVideoGen(argv, deps);
  } catch (e) {
    expect(e instanceof Error ? e.message : String(e)).not.toContain(KEY);
    const cause = (e as { cause?: unknown }).cause;
    if (cause !== undefined && cause !== null) {
      expect(cause instanceof Error ? cause.message : String(cause)).not.toContain(KEY);
    }
    throw e;
  }
}

async function expectRefusal(r: CliResult, code: string, fake: FakeCaller, ledgerPath: string): Promise<void> {
  expect(r.code).toBe(2);
  const line = r.err.trim();
  expect(line.split("\n").length).toBe(1); // one line
  expect(line.split(/\s+/)[0]).toBe(code); // code first
  expect(fake.calls.length).toBe(0); // no network step
  expect(readBytes(ledgerPath)).toEqual(null); // ledger untouched
}

function live(ctx: Ctx, o: ArgsOpts = {}): string[] {
  return ctx.args({ ...o, extra: [...(o.extra ?? []), "--live"] });
}

// ── (1) dry run ────────────────────────────────────────────────────────────────────────

describe("1 dry run", () => {
  it("estimates 0.420 for 6 s 720p, calls and reads nothing, writes nothing", async () => {
    const ctx = makeCtx();
    const fake = new FakeCaller();
    const keyReader = jest.fn(() => KEY);
    const r = await vg.runVideoGen(ctx.args({ seconds: "6", resolution: "720p" }), { caller: fake, keyReader });
    expect(r.code).toBe(0);
    expect(r.out).toContain("usd=0.420");
    expect(r.out).toContain("model=gemini-omni-1.2-flash seconds=6 resolution=720p");
    expect(r.out).toContain("price-read=2026-11-21");
    expect(fake.calls.length).toBe(0);
    expect(keyReader).not.toHaveBeenCalled();
    expect(fs.readdirSync(ctx.out).length).toBe(0);
    expect(readBytes(ctx.ledger)).toBeNull();
  });

  it("estimates 0.161 for 7 s 360p", async () => {
    const ctx = makeCtx();
    const fake = new FakeCaller();
    const r = await vg.runVideoGen(ctx.args({ seconds: "7", resolution: "360p" }), { caller: fake, keyReader: () => KEY });
    expect(r.code).toBe(0);
    expect(r.out).toContain("usd=0.161");
    expect(fake.calls.length).toBe(0);
  });

  it("prints the prompt text, image names, sizes and sha256", async () => {
    const ctx = makeCtx();
    const ff = writePng(ctx.tmp);
    const jpgBytes = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.from("made-up-jpg-bytes")]);
    const ref = writePng(ctx.tmp, "ref-1.jpg", jpgBytes);
    const r = await vg.runVideoGen(ctx.args({ firstFrame: ff, refs: [ref] }));
    expect(r.code).toBe(0);
    expect(r.out).toContain(SAFE_PROMPT);
    expect(r.out).toContain(`file=frame.png bytes=${PNG_BYTES.length} sha256=${sha(PNG_BYTES)}`);
    expect(r.out).toContain(`file=ref-1.jpg bytes=${jpgBytes.length} sha256=${sha(jpgBytes)}`);
  });
});

// ── (2) live runs ──────────────────────────────────────────────────────────────────────

describe("2a live, inline reply", () => {
  it("saves the returned bytes byte for byte and writes attempt + outcome lines", async () => {
    const ctx = makeCtx();
    const ff = writePng(ctx.tmp);
    const bytes = Buffer.from("made-up-mp4-bytes-inline");
    const fake = new FakeCaller();
    fake.gen = async () => okReply(bytes);
    const keyReader = jest.fn(() => KEY);
    const r = await run(live(ctx, { firstFrame: ff }), fake, () => keyReader());
    expect(keyReader).toHaveBeenCalledTimes(1);
    expect(r.code).toBe(0);

    // the docs' endpoint and body; key in a header only
    expect(fake.calls.length).toBe(1);
    expect(fake.calls[0].method).toBe("POST");
    expect(fake.calls[0].url).toBe("https://generativelanguage.googleapis.com/v1beta/interactions");
    expect(fake.calls[0].headers["x-goog-api-key"]).toBe(KEY);
    const body = JSON.parse(fake.calls[0].body as string) as Record<string, unknown>;
    expect(body).toEqual({
      model: "gemini-omni-1.2-flash",
      input: [
        { type: "image", data: PNG_BYTES.toString("base64"), mime_type: "image/png" },
        { type: "text", text: SAFE_PROMPT },
      ],
      response_format: { type: "video", duration: "6s", resolution: "720p", aspect_ratio: "9:16", delivery: "uri" },
    });
    expect(body).not.toHaveProperty("generationConfig");
    expect(body).not.toHaveProperty("generation_config");

    // saved file = returned bytes, byte for byte
    const saved = fs.readdirSync(ctx.out);
    expect(saved.length).toBe(1);
    const savedPath = path.join(ctx.out, saved[0]);
    expect(saved[0]).toMatch(/^clip-[0-9a-f-]+\.mp4$/);
    expect(sha(fs.readFileSync(savedPath))).toBe(sha(bytes));

    const lines = ledgerLines(ctx.ledger);
    expect(lines.length).toBe(2);
    const attempt = lines[0];
    expect(attempt.kind).toBe("attempt");
    expect(typeof attempt.attempt_id).toBe("string");
    expect(new Date(String(attempt.time)).toString()).not.toBe("Invalid Date");
    expect(attempt.service).toBe("gemini-omni");
    expect(attempt.sent).toEqual({
      model: "gemini-omni-1.2-flash",
      seconds: 6,
      resolution: "720p",
      aspect: "9:16",
      prompt_sha256: sha(Buffer.from(SAFE_PROMPT, "utf8")),
      image_sha256: [sha(PNG_BYTES)],
    });
    expect(attempt.cost_usd).toBe(0.42);
    expect(attempt.cost_how).toEqual({ rate_usd_per_s: 0.07, price_read: "2026-11-21", basis: "list price x seconds, output video only" });
    expect(attempt.status).toBe("attempted");
    expect(attempt.interaction_id).toBeNull();
    const outcome = lines[1];
    expect(outcome.kind).toBe("outcome");
    expect(outcome.attempt_id).toBe(attempt.attempt_id);
    expect(outcome.service).toBe("gemini-omni");
    expect(outcome.cost_usd).toBe(0);
    expect(outcome.status).toBe("ok");
    expect(outcome.interaction_id).toBe("made-up-interaction-1");
    expect(outcome.model).toBe(REPLY_MODEL);
    expect(outcome.reply_status).toBe("completed");
    expect(outcome.file).toBe(saved[0]);
    capture("2a", r, fake, ctx.ledger);
  });

  it("sends a plain text item when there is no image", async () => {
    const ctx = makeCtx();
    const fake = new FakeCaller();
    fake.gen = async () => okReply();
    await run(live(ctx), fake);
    const body = JSON.parse(fake.calls[0].body as string) as { input: unknown[] };
    expect(body.input).toEqual([{ type: "text", text: SAFE_PROMPT }]);
  });
});

describe("2b live, uri reply", () => {
  it("polls files/<id> until ACTIVE, downloads and saves the download bytes", async () => {
    const ctx = makeCtx();
    const fake = new FakeCaller();
    fake.gen = async () => reply([uriVideo(FILE_URI)], { id: "made-up-interaction-2" });
    fake.states = [{ state: "PROCESSING" }, { state: "ACTIVE" }];
    fake.dl = Buffer.from("made-up-download-bytes-xyz");
    const r = await run(live(ctx), fake);
    expect(r.code).toBe(0);
    expect(fake.statusCount).toBe(2); // a not-ready then a ready status
    expect(fake.downloadCount).toBe(1);
    const base = "https://generativelanguage.googleapis.com/v1beta/files/made-up-file-1";
    expect(fake.calls.slice(1).map((c) => [c.method, c.url])).toEqual([
      ["GET", base],
      ["GET", base],
      ["GET", `${base}:download?alt=media`], // one alt=media
    ]);
    for (const c of fake.calls) expect(c.headers["x-goog-api-key"]).toBe(KEY); // header on each step
    const saved = fs.readdirSync(ctx.out);
    expect(saved.length).toBe(1);
    expect(sha(fs.readFileSync(path.join(ctx.out, saved[0])))).toBe(sha(fake.dl));
    const lines = ledgerLines(ctx.ledger);
    expect(lines.length).toBe(2);
    expect(lines[0].kind).toBe("attempt");
    expect(lines[1].status).toBe("ok");
    expect(lines[1].interaction_id).toBe("made-up-interaction-2");
    expect(lines[1].model).toBe(REPLY_MODEL);
    expect(lines[1].file).toBe(saved[0]);
    capture("2b", r, fake, ctx.ledger);
  });

  it("accepts a bare files/<id> uri", async () => {
    const ctx = makeCtx();
    const fake = new FakeCaller();
    fake.gen = async () => reply([uriVideo("files/made-up-file-2")]);
    const r = await run(live(ctx), fake);
    expect(r.code).toBe(0);
    expect(fake.calls[1].url).toBe("https://generativelanguage.googleapis.com/v1beta/files/made-up-file-2");
  });

  it("a FAILED file state is a failed attempt, nothing is downloaded", async () => {
    const ctx = makeCtx();
    const fake = new FakeCaller();
    fake.gen = async () => reply([uriVideo(FILE_URI)]);
    fake.states = [{ state: "FAILED" }];
    const r = await run(live(ctx), fake);
    expect(r.code).toBe(1);
    expect(fake.downloadCount).toBe(0);
    const lines = ledgerLines(ctx.ledger);
    expect(lines.length).toBe(2);
    expect(lines[0].kind).toBe("attempt");
    expect(lines[1].status).toBe("error");
    expect(String(lines[1].detail)).toContain("FAILED");
    capture("2b-failed", r, fake, ctx.ledger);
  });

  it("other file states keep polling until the limit, then time out", async () => {
    const ctx = makeCtx();
    const fake = new FakeCaller();
    fake.gen = async () => reply([uriVideo(FILE_URI)]);
    fake.stuck = true;
    const r = await run(live(ctx, { timeout: "1" }), fake); // 1 s limit, 1 ms interval
    expect(r.code).toBe(1);
    expect(fake.downloadCount).toBe(0);
    expect(ledgerLines(ctx.ledger)[1].status).toBe("timeout");
  });
});

// ── (3) the attempt line counts even when the call fails ───────────────────────────────

describe("3 attempt line kept on failure", () => {
  const cases: { label: string; status: string; make: () => Promise<unknown> }[] = [
    { label: "throws", status: "error", make: async () => { throw Object.assign(new Error("made-up generate failure"), { cause: new Error("made-up cause detail") }); } },
    { label: "times out", status: "timeout", make: async () => { throw new vg.CallTimeout("generate"); } },
    { label: "returns 500", status: "http-500", make: async () => { throw new vg.HttpError(500); } },
  ];
  for (const c of cases) {
    it(`keeps the attempt line when the call ${c.label}`, async () => {
      const ctx = makeCtx();
      const fake = new FakeCaller();
      fake.gen = c.make;
      const r = await run(live(ctx), fake);
      expect(r.code).toBe(1);
      const lines = ledgerLines(ctx.ledger);
      expect(lines.length).toBe(2);
      expect(lines[0].kind).toBe("attempt");
      expect(lines[0].cost_usd).toBe(0.42);
      expect(lines[1].kind).toBe("outcome");
      expect(lines[1].status).toBe(c.status);
      capture(`3-${c.label}`, r, fake, ctx.ledger);
    });
  }

  it("the attempt line is already in the ledger when the call is sent", async () => {
    const ctx = makeCtx();
    const fake = new FakeCaller();
    let seenAtCall: string | null = null;
    fake.gen = async () => {
      seenAtCall = readBytes(ctx.ledger)?.toString("utf8") ?? null; // read at call time
      return okReply();
    };
    const r = await run(live(ctx), fake);
    expect(r.code).toBe(0);
    expect(seenAtCall).not.toBeNull();
    const seen = String(seenAtCall).split("\n").filter((l) => l !== "");
    expect(seen.length).toBe(1);
    expect(String(seenAtCall).endsWith("\n")).toBe(true);
    const line = JSON.parse(seen[0]) as Record<string, unknown>;
    expect(line.kind).toBe("attempt");
    expect(line.cost_usd).toBe(0.42);
    expect(fs.existsSync(`${ctx.ledger}.lock`)).toBe(false); // lock released before the call
  });
});

// ── (4) no automatic retry ────────────────────────────────────────────────────────────

describe("4 no retry", () => {
  it("a 503 is called exactly once, exit 1, outcome http-503", async () => {
    const ctx = makeCtx();
    const fake = new FakeCaller();
    fake.gen = async () => {
      throw new vg.HttpError(503);
    };
    const r = await run(live(ctx), fake);
    expect(fake.generateCount).toBe(1);
    expect(fake.calls.length).toBe(1);
    expect(r.code).toBe(1);
    const lines = ledgerLines(ctx.ledger);
    expect(lines.length).toBe(2);
    expect(lines[1].status).toBe("http-503");
    capture("4", r, fake, ctx.ledger);
  });
});

// ── (5) no-video and blocked replies ──────────────────────────────────────────────────

describe("5 no-video and failed replies", () => {
  it("a completed reply with no video item: exit 1, attempt kept, outcome no-video", async () => {
    const ctx = makeCtx();
    const fake = new FakeCaller();
    fake.gen = async () => reply([{ type: "text", text: "made-up words only" }], { id: "made-up-interaction-3" });
    const r = await run(live(ctx), fake);
    expect(r.code).toBe(1);
    const lines = ledgerLines(ctx.ledger);
    expect(lines.length).toBe(2);
    expect(lines[0].kind).toBe("attempt");
    expect(lines[1].status).toBe("no-video");
    expect(lines[1].interaction_id).toBe("made-up-interaction-3");
    capture("5-no-video", r, fake, ctx.ledger);
  });

  it("a reply with no model_output step is no-video", async () => {
    const ctx = makeCtx();
    const fake = new FakeCaller();
    fake.gen = async () => ({ steps: [], id: "made-up-interaction-4", status: "completed", model: REPLY_MODEL });
    const r = await run(live(ctx), fake);
    expect(r.code).toBe(1);
    expect(ledgerLines(ctx.ledger)[1].status).toBe("no-video");
  });

  it("a status other than completed is a failed attempt, the raw status is recorded", async () => {
    const ctx = makeCtx();
    const fake = new FakeCaller();
    fake.gen = async () => reply([inlineVideo(Buffer.from("made-up-bytes"))], { status: "failed" });
    const r = await run(live(ctx), fake);
    expect(r.code).toBe(1);
    expect(fs.readdirSync(ctx.out).length).toBe(0);
    const lines = ledgerLines(ctx.ledger);
    expect(lines.length).toBe(2);
    expect(lines[0].kind).toBe("attempt");
    expect(lines[1].status).toBe("error");
    expect(lines[1].reply_status).toBe("failed");
    expect(lines[1].interaction_id).toBe("made-up-interaction-1");
    expect(lines[1].model).toBe(REPLY_MODEL);
    capture("5-status-failed", r, fake, ctx.ledger);
  });

  it("an errors item is a failed attempt, its code and message are recorded", async () => {
    const ctx = makeCtx();
    const fake = new FakeCaller();
    fake.gen = async () => reply([], { errors: [{ code: "made-up-error-code", message: "made-up error message" }] });
    const r = await run(live(ctx), fake);
    expect(r.code).toBe(1);
    const lines = ledgerLines(ctx.ledger);
    expect(lines.length).toBe(2);
    expect(lines[1].status).toBe("error");
    expect(lines[1].errors).toEqual([{ code: "made-up-error-code", message: "made-up error message" }]);
    expect(r.err).toContain("made-up-error-code");
    capture("5-errors-item", r, fake, ctx.ledger);
  });

  it("the key is cut out of a reply error text before it is recorded", async () => {
    const ctx = makeCtx();
    const fake = new FakeCaller();
    fake.gen = async () => reply([], { status: "failed", errors: [{ code: "made-up", message: `echo ${KEY} back` }] });
    const r = await run(live(ctx), fake);
    expect(r.code).toBe(1);
    expect(r.err).not.toContain(KEY);
    expect(readBytes(ctx.ledger)?.toString("utf8")).not.toContain(KEY);
  });
});

// ── (6) usage refusals ────────────────────────────────────────────────────────────────

describe("6 usage", () => {
  it("refuses each bad-argument case with the ledger byte for byte unchanged", async () => {
    const ctx = makeCtx();
    fs.writeFileSync(ctx.ledger, '{"cost_usd":0.01}\n');
    const before = readBytes(ctx.ledger);
    const fake = new FakeCaller();
    const refs = [writePng(ctx.tmp, "r1.png"), writePng(ctx.tmp, "r2.png"), writePng(ctx.tmp, "r3.png"),
      writePng(ctx.tmp, "r4.png"), writePng(ctx.tmp, "r5.png"), writePng(ctx.tmp, "r6.png"), writePng(ctx.tmp, "r7.png")];
    const cases: { label: string; args: string[] }[] = [
      { label: "missing --prompt", args: ctx.args({ drop: ["--prompt"] }) },
      { label: "missing --model", args: ctx.args({ drop: ["--model"] }) },
      { label: "unknown flag", args: ctx.args({ extra: ["--bogus", "x"] }) },
      { label: "flag without value", args: [...ctx.args(), "--seconds"] },
      { label: "seconds 2", args: ctx.args({ seconds: "2" }) },
      { label: "seconds 16", args: ctx.args({ seconds: "16" }) },
      { label: "seconds 2.5", args: ctx.args({ seconds: "2.5" }) },
      { label: "seconds not a number", args: ctx.args({ seconds: "six" }) },
      { label: "aspect 16:9", args: ctx.args({ aspect: "16:9" }) },
      { label: "7 refs", args: ctx.args({ refs }) },
      { label: "ceiling 0", args: ctx.args({ ceiling: "0" }) },
      { label: "ceiling -1", args: ctx.args({ ceiling: "-1" }) },
      { label: "ceiling NaN", args: ctx.args({ ceiling: "NaN" }) },
      { label: "ceiling Infinity", args: ctx.args({ ceiling: "Infinity" }) },
      { label: "ceiling 1e9", args: ctx.args({ ceiling: "1e9" }) },
      { label: "ceiling $1", args: ctx.args({ ceiling: "$1" }) },
      { label: "ceiling 1,00", args: ctx.args({ ceiling: "1,00" }) },
      { label: "ceiling 50.01 above the 50 cap", args: ctx.args({ ceiling: "50.01" }) },
    ];
    for (const c of cases) {
      const r = await run(c.args, fake);
      expect([c.label, r.code]).toEqual([c.label, 2]);
      expect([c.label, r.err.trim().split(/\s+/)[0]]).toEqual([c.label, "usage"]);
      expect([c.label, readBytes(ctx.ledger)]).toEqual([c.label, before]);
    }
    expect(fake.calls.length).toBe(0);
  });
});

// ── (7) out-bad ───────────────────────────────────────────────────────────────────────

describe("7 out-bad", () => {
  const repoRoot = path.resolve(__dirname, "..", "..");
  const maybeIt = process.platform === "win32" ? it.skip : it;

  it("refuses a missing out folder", async () => {
    const ctx = makeCtx();
    const fake = new FakeCaller();
    const r = await run(ctx.args({ out: path.join(ctx.tmp, "no-such-dir") }), fake);
    await expectRefusal(r, "out-bad", fake, ctx.ledger);
  });

  it("refuses an out path that is a file", async () => {
    const ctx = makeCtx();
    const file = path.join(ctx.tmp, "a-file.txt");
    fs.writeFileSync(file, "x");
    const fake = new FakeCaller();
    const r = await run(ctx.args({ out: file }), fake);
    await expectRefusal(r, "out-bad", fake, ctx.ledger);
  });

  maybeIt("refuses an out folder that is a symlink (win32 needs admin rights to make one)", async () => {
    const ctx = makeCtx();
    const target = mkTmp();
    const link = path.join(mkTmp(), "out-link");
    fs.symlinkSync(target, link);
    const fake = new FakeCaller();
    const r = await run(ctx.args({ out: link }), fake);
    await expectRefusal(r, "out-bad", fake, ctx.ledger);
  });

  it("refuses an out folder inside the repo outside out/", async () => {
    const ctx = makeCtx();
    const fake = new FakeCaller();
    const r = await run(ctx.args({ out: path.join(repoRoot, "adapters") }), fake);
    await expectRefusal(r, "out-bad", fake, ctx.ledger);
  });

  it("refuses a ledger inside the repo outside out/", async () => {
    const ctx = makeCtx();
    const fake = new FakeCaller();
    const r = await run(ctx.args({ ledger: path.join(repoRoot, "adapters", "made-up-ledger.jsonl") }), fake);
    await expectRefusal(r, "out-bad", fake, ctx.ledger);
  });
});

// ── (8) input refusals ────────────────────────────────────────────────────────────────

describe("8 input checks", () => {
  it("refuses an unreadable prompt file", async () => {
    const ctx = makeCtx();
    const fake = new FakeCaller();
    const r = await run(ctx.args({ prompt: path.join(ctx.tmp, "no-prompt.txt") }), fake);
    await expectRefusal(r, "input-missing", fake, ctx.ledger);
  });

  it("refuses a missing first frame and a missing ref image", async () => {
    const ctx = makeCtx();
    const fake = new FakeCaller();
    const r1 = await run(ctx.args({ firstFrame: path.join(ctx.tmp, "no-frame.png") }), fake);
    await expectRefusal(r1, "input-missing", fake, ctx.ledger);
    const r2 = await run(ctx.args({ refs: [path.join(ctx.tmp, "no-ref.png")] }), fake);
    await expectRefusal(r2, "input-missing", fake, ctx.ledger);
  });

  it("refuses an image whose first bytes are not PNG or JPEG", async () => {
    const ctx = makeCtx();
    const notImage = path.join(ctx.tmp, "not-image.png");
    fs.writeFileSync(notImage, "just plain text, not an image");
    const fake = new FakeCaller();
    const r = await run(ctx.args({ firstFrame: notImage }), fake);
    await expectRefusal(r, "input-not-image", fake, ctx.ledger);
  });

  it("refuses an image above the size limit (the limit is a guess)", async () => {
    const ctx = makeCtx();
    const big = Buffer.concat([PNG_BYTES, Buffer.alloc(9 * 1024 * 1024)]);
    const bigPath = writePng(ctx.tmp, "big.png", big);
    const fake = new FakeCaller();
    const r = await run(ctx.args({ firstFrame: bigPath }), fake);
    await expectRefusal(r, "input-too-big", fake, ctx.ledger);
  });
});

// ── (9) prompt-home-path, one case per pattern ────────────────────────────────────────

describe("9 prompt-home-path", () => {
  // the path fixtures are joined from parts so the diff itself holds no home path
  const macHome = "render " + ["", "Users", "madeupname", "file.txt"].join("/") + " as a sign";
  const linuxHome = "render " + ["", "home", "madeupname", "file.txt"].join("/") + " as a sign";
  const tildeHome = "render " + "~" + "/madeup/notes as a sign";
  const winHome = "render " + ["C:", "Users", "madeup", "file.txt"].join("\\") + " as a sign";
  const cases: [string, string][] = [
    ["mac home path", macHome],
    ["linux home path", linuxHome],
    ["tilde home path", tildeHome],
    ["windows home path", winHome],
  ];
  for (const [label, text] of cases) {
    it(`refuses a prompt with a ${label} path`, async () => {
      const ctx = makeCtx(text);
      const fake = new FakeCaller();
      const r = await run(ctx.args(), fake);
      await expectRefusal(r, "prompt-home-path", fake, ctx.ledger);
    });
  }
});

// ── (10) prompt-email ─────────────────────────────────────────────────────────────────

describe("10 prompt-email", () => {
  it("refuses a prompt with an e-mail address", async () => {
    // joined at run time so the source holds no e-mail-shaped token
    const address = ["someone", "example-com.test"].join("@");
    const ctx = makeCtx(`contact ${address} for details`);
    const fake = new FakeCaller();
    const r = await run(ctx.args(), fake);
    await expectRefusal(r, "prompt-email", fake, ctx.ledger);
  });
});

// ── (11) prompt-plate ─────────────────────────────────────────────────────────────────

describe("11 prompt-plate", () => {
  it("refuses a made-up plate ab-1234", async () => {
    const ctx = makeCtx("a car with plate ab-1234 parked");
    const fake = new FakeCaller();
    const r = await run(ctx.args(), fake);
    await expectRefusal(r, "prompt-plate", fake, ctx.ledger);
  });

  it("refuses a made-up plate XYZ 123 A", async () => {
    const ctx = makeCtx("a car with plate XYZ 123 A parked");
    const fake = new FakeCaller();
    const r = await run(ctx.args(), fake);
    await expectRefusal(r, "prompt-plate", fake, ctx.ledger);
  });

  it("refuses a money-like text such as USD 1260 (noted in the PR)", async () => {
    const ctx = makeCtx("a budget of USD 1260 in total");
    const fake = new FakeCaller();
    const r = await run(ctx.args(), fake);
    await expectRefusal(r, "prompt-plate", fake, ctx.ledger);
  });

  it("does not refuse the longer word XSBA1234AB", async () => {
    const ctx = makeCtx("the code word XSBA1234AB is not a plate");
    const fake = new FakeCaller();
    const r = await run(ctx.args(), fake);
    expect(r.code).toBe(0);
    expect(fake.calls.length).toBe(0);
  });
});

// ── (12) the plan's prompt A is not refused ───────────────────────────────────────────

describe("12 prompt A", () => {
  it("accepts the plan's prompt A text", async () => {
    const ctx = makeCtx(PROMPT_A_TEXT);
    const fake = new FakeCaller();
    const r = await run(ctx.args(), fake);
    expect(r.code).toBe(0);
    expect(r.out).toContain("usd=0.420");
    expect(fake.calls.length).toBe(0);
  });
});

// ── (13) price-unknown ────────────────────────────────────────────────────────────────

describe("13 price-unknown", () => {
  it("refuses an unknown model", async () => {
    const ctx = makeCtx();
    const fake = new FakeCaller();
    const r = await run(ctx.args({ model: "made-up-model" }), fake);
    await expectRefusal(r, "price-unknown", fake, ctx.ledger);
  });

  it("refuses an unknown resolution", async () => {
    const ctx = makeCtx();
    const fake = new FakeCaller();
    const r = await run(ctx.args({ resolution: "1440p" }), fake);
    await expectRefusal(r, "price-unknown", fake, ctx.ledger);
  });
});

// ── (14) ledger-unreadable ────────────────────────────────────────────────────────────

describe("14 ledger-unreadable", () => {
  const cases: [string, string][] = [
    ["a non-JSON line", "not-json\n"],
    ["a line without cost_usd", '{"x":1}\n'],
    ["a last line with no final newline", '{"cost_usd":0.1}'],
  ];
  for (const [label, text] of cases) {
    it(`refuses ${label}`, async () => {
      const ctx = makeCtx();
      fs.writeFileSync(ctx.ledger, text);
      const before = readBytes(ctx.ledger);
      const fake = new FakeCaller();
      const r = await run(ctx.args(), fake);
      expect(r.code).toBe(2);
      expect(r.err.trim().split(/\s+/)[0]).toBe("ledger-unreadable");
      expect(fake.calls.length).toBe(0);
      expect(readBytes(ctx.ledger)).toEqual(before);
    });
  }

  // only a missing file (ENOENT) counts as zero spent; other read errors refuse
  const maybeIt = process.platform === "win32" ? it.skip : it;

  maybeIt("refuses a ledger file that cannot be read (mode 0o200), zero calls (win32 has no modes)", async () => {
    const ctx = makeCtx();
    fs.writeFileSync(ctx.ledger, '{"cost_usd":19.9}\n');
    fs.chmodSync(ctx.ledger, 0o200);
    let readable = true;
    try {
      fs.readFileSync(ctx.ledger);
    } catch {
      readable = false;
    }
    if (readable) return; // the process can still read it (e.g. root): nothing to prove
    try {
      for (const extra of [[], ["--live"]]) {
        const fake = new FakeCaller();
        const r = await run(ctx.args({ ceiling: "1", extra }), fake);
        expect(r.code).toBe(2);
        expect(r.err.trim().split(/\s+/)[0]).toBe("ledger-unreadable");
        expect(fake.calls.length).toBe(0);
      }
    } finally {
      fs.chmodSync(ctx.ledger, 0o600);
    }
    expect(readBytes(ctx.ledger)?.toString("utf8")).toBe('{"cost_usd":19.9}\n');
  });

  it("refuses a folder given as --ledger, zero calls, dry run and live", async () => {
    const ctx = makeCtx();
    fs.mkdirSync(ctx.ledger);
    for (const extra of [[], ["--live"]]) {
      const fake = new FakeCaller();
      const r = await run(ctx.args({ extra }), fake);
      expect(r.code).toBe(2);
      expect(r.err.trim().split(/\s+/)[0]).toBe("ledger-unreadable");
      expect(fake.calls.length).toBe(0);
    }
    expect(fs.readdirSync(ctx.ledger).length).toBe(0);
    expect(fs.existsSync(`${ctx.ledger}.lock`)).toBe(false);
  });

  it("live: the re-read under the lock refuses the same way and sends no call", async () => {
    const ctx = makeCtx();
    fs.writeFileSync(ctx.ledger, '{"cost_usd":0.1,"service":"gemini-omni"}\n');
    const fake = new FakeCaller();
    fake.gen = async () => okReply();
    // the plan-stage reads pass; right after its lock check the ledger turns into a folder
    let swapped = false;
    mockFsHooks.exists = (p, answer) => {
      if (!swapped && p.endsWith(".lock") && !answer) {
        swapped = true;
        fs.unlinkSync(ctx.ledger);
        fs.mkdirSync(ctx.ledger);
      }
    };
    let r: CliResult;
    try {
      r = await run(live(ctx), fake);
    } finally {
      mockFsHooks.exists = null;
    }
    expect(swapped).toBe(true);
    expect(r.code).toBe(2);
    expect(r.err.trim().split(/\s+/)[0]).toBe("ledger-unreadable");
    expect(fake.calls.length).toBe(0);
    expect(fs.statSync(ctx.ledger).isDirectory()).toBe(true);
    expect(fs.existsSync(`${ctx.ledger}.lock`)).toBe(false); // lock released
    expect(fs.readdirSync(ctx.out).length).toBe(0);
  });
});

// ── (15) ledger-busy and the lock ─────────────────────────────────────────────────────

describe("15 ledger lock", () => {
  it("refuses with ledger-busy, naming the lock file, when it exists", async () => {
    const ctx = makeCtx();
    fs.writeFileSync(`${ctx.ledger}.lock`, "");
    const fake = new FakeCaller();
    const r = await run(ctx.args(), fake);
    expect(r.code).toBe(2);
    expect(r.err.trim().split(/\s+/)[0]).toBe("ledger-busy");
    expect(r.err).toContain(`${ctx.ledger}.lock`);
    expect(fake.calls.length).toBe(0);
    expect(readBytes(ctx.ledger)).toBeNull();
  });

  it("the lock file is gone after a normal run", async () => {
    const ctx = makeCtx();
    const fake = new FakeCaller();
    fake.gen = async () => okReply();
    const r = await run(live(ctx), fake);
    expect(r.code).toBe(0);
    expect(fs.existsSync(`${ctx.ledger}.lock`)).toBe(false);
    expect(ledgerLines(ctx.ledger).length).toBe(2);
  });

  it("refuses when the lock appears after the plan-stage check, before the exclusive create", async () => {
    const ctx = makeCtx();
    const lock = `${ctx.ledger}.lock`;
    const fake = new FakeCaller();
    fake.gen = async () => okReply();
    // the plan-stage check sees no lock; the lock file is made right after it answers
    mockFsHooks.exists = (p, answer) => {
      // the tool checks the real path of the folder, so match on the lock file's name
      if (p.endsWith(path.basename(lock)) && !answer) fs.writeFileSync(lock, "");
    };
    let r: CliResult;
    try {
      r = await run(live(ctx), fake);
    } finally {
      mockFsHooks.exists = null;
    }
    expect(fs.existsSync(lock)).toBe(true); // the test's own lock, left in place
    expect(r.code).toBe(2);
    expect(r.err.trim().split(/\s+/)[0]).toBe("ledger-busy");
    expect(r.err).toContain(lock);
    expect(fake.calls.length).toBe(0);
    expect(readBytes(ctx.ledger)).toBeNull();
  });
});

// ── (16) over-ceiling, equal is allowed ───────────────────────────────────────────────

describe("16 over-ceiling", () => {
  it("refuses 0.58 spent plus 0.42 against 0.99", async () => {
    const ctx = makeCtx();
    fs.writeFileSync(ctx.ledger, '{"cost_usd":0.58,"service":"gemini-omni"}\n');
    const fake = new FakeCaller();
    const r = await run(ctx.args({ ceiling: "0.99" }), fake);
    expect(r.code).toBe(2);
    expect(r.err.trim().split(/\s+/)[0]).toBe("over-ceiling");
    expect(fake.calls.length).toBe(0);
    expect(ledgerLines(ctx.ledger).length).toBe(1);
  });

  it("allows 0.58 spent plus 0.42 against 1.00 (equal passes)", async () => {
    const ctx = makeCtx();
    fs.writeFileSync(ctx.ledger, '{"cost_usd":0.58,"service":"gemini-omni"}\n');
    const fake = new FakeCaller();
    const r = await run(ctx.args({ ceiling: "1.00" }), fake);
    expect(r.code).toBe(0);
    expect(ledgerLines(ctx.ledger).length).toBe(1); // dry run adds no line
  });
});

// ── (17) key-missing (live only) ──────────────────────────────────────────────────────

describe("17 key-missing", () => {
  const readers: [string, () => string][] = [
    ["a throwing reader", () => { throw new Error("no key found"); }],
    ["an empty key", () => ""],
    ["a blank key", () => "  "],
  ];
  for (const [label, reader] of readers) {
    it(`refuses with key-missing for ${label}, ledger untouched`, async () => {
      const ctx = makeCtx();
      const fake = new FakeCaller();
      const r = await run(live(ctx), fake, reader);
      expect(r.code).toBe(2);
      expect(r.err.trim().split(/\s+/)[0]).toBe("key-missing");
      expect(fake.calls.length).toBe(0);
      expect(readBytes(ctx.ledger)).toBeNull();
      capture(`17-${label}`, r, fake, ctx.ledger);
    });
  }
});

// ── (18) the default key reader: env, then Keychain (mocked) ──────────────────────────

describe("18 default key reader", () => {
  it("reads the key from $GEMINI_API_KEY", async () => {
    const old = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = "env-key-not-real";
    try {
      const ctx = makeCtx();
      const fake = new FakeCaller();
      fake.gen = async () => okReply();
      const r = await vg.runVideoGen(live(ctx), { caller: fake, pollIntervalMs: 1 }); // default key reader
      expect(r.code).toBe(0);
      expect(fake.calls[0].headers["x-goog-api-key"]).toBe("env-key-not-real");
    } finally {
      if (old === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = old;
    }
  });

  it("reads the key from the macOS Keychain path (execFileSync mocked, no real read)", async () => {
    const oldKey = process.env.GEMINI_API_KEY;
    const oldSvc = process.env.GEMINI_KEYCHAIN_SERVICE;
    delete process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_KEYCHAIN_SERVICE;
    mockExecCalls.length = 0;
    try {
      const ctx = makeCtx();
      const fake = new FakeCaller();
      fake.gen = async () => okReply();
      const r = await vg.runVideoGen(live(ctx), { caller: fake, pollIntervalMs: 1 });
      expect(r.code).toBe(0);
      expect(fake.calls[0].headers["x-goog-api-key"]).toBe("chain-key-not-real");
      expect(mockExecCalls.length).toBe(1);
      expect(mockExecCalls[0].file).toBe("security");
      expect(mockExecCalls[0].args).toContain("find-generic-password");
    } finally {
      mockExecCalls.length = 0;
      if (oldKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = oldKey;
      if (oldSvc === undefined) delete process.env.GEMINI_KEYCHAIN_SERVICE;
      else process.env.GEMINI_KEYCHAIN_SERVICE = oldSvc;
    }
  });
});

// ── (21) the default caller: fetch is looked up at run time; redirects hold the key back ──

interface SeenFetch {
  url: string;
  headers: Record<string, string>;
  redirect?: string;
}

function fakeRes(status: number, o: { json?: unknown; bytes?: Buffer; location?: string } = {}): Response {
  const b = o.bytes ?? Buffer.alloc(0);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (n: string) => (n.toLowerCase() === "location" ? o.location ?? null : null) },
    json: async () => o.json,
    arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength),
  } as unknown as Response;
}

/** Swap globalThis.fetch for one test; the no-network fence comes back afterwards. */
async function withFetch(impl: (u: string, h: Record<string, string>) => Response, seen: SeenFetch[], fn: () => Promise<void>): Promise<void> {
  const fence = globalThis.fetch;
  (globalThis as { fetch: typeof fetch }).fetch = (async (url: string, init?: RequestInit) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    seen.push({ url: String(url), headers, redirect: init?.redirect });
    return impl(String(url), headers);
  }) as unknown as typeof fetch;
  try {
    await fn();
  } finally {
    (globalThis as { fetch: typeof fetch }).fetch = fence;
  }
}

describe("21 default caller", () => {
  const API = "https://generativelanguage.googleapis.com/v1beta";
  const hasKeyHeader = (h: Record<string, string>): boolean => Object.keys(h).some((k) => k.toLowerCase() === "x-goog-api-key");

  it("sends through a fetch swapped in after import (looked up at run time)", async () => {
    const ctx = makeCtx();
    const dlBytes = Buffer.from("made-up-bytes-from-swapped-fetch");
    const seen: SeenFetch[] = [];
    let r: CliResult | undefined;
    await withFetch(
      (u) => {
        if (u === `${API}/interactions`) return fakeRes(200, { json: reply([uriVideo(FILE_URI)]) });
        if (u.includes(":download")) return fakeRes(200, { bytes: dlBytes });
        return fakeRes(200, { json: { state: "ACTIVE" } });
      },
      seen,
      async () => {
        r = await vg.runVideoGen(live(ctx), { keyReader: () => KEY, pollIntervalMs: 1 }); // default caller
      },
    );
    expect(r?.code).toBe(0);
    expect(seen.map((s) => s.url)).toEqual([`${API}/interactions`, `${API}/files/made-up-file-1`, `${API}/files/made-up-file-1:download?alt=media`]);
    for (const s of seen) {
      expect(s.headers["x-goog-api-key"]).toBe(KEY);
      expect(s.url).not.toContain(KEY);
      expect(s.redirect).toBe("manual");
    }
    const saved = fs.readdirSync(ctx.out);
    expect(saved.length).toBe(1);
    expect(sha(fs.readFileSync(path.join(ctx.out, saved[0])))).toBe(sha(dlBytes));
    expect(fetchCount).toBe(0); // the fence itself was not hit
    captures.push({ label: "21-default", text: [r?.out, r?.err, readBytes(ctx.ledger)?.toString("utf8"), seen.map((s) => s.url).join("\n")].join("\n") });
  });

  it("a redirect to another host is followed without the key header", async () => {
    const ctx = makeCtx();
    const dlBytes = Buffer.from("made-up-bytes-after-redirect");
    const other = "https://storage.made-up-host.test/blob?token=made-up";
    const seen: SeenFetch[] = [];
    let r: CliResult | undefined;
    await withFetch(
      (u) => {
        if (u === `${API}/interactions`) return fakeRes(200, { json: reply([uriVideo(FILE_URI)]) });
        if (u === `${API}/files/made-up-file-1:download?alt=media`) return fakeRes(302, { location: other });
        if (u === other) return fakeRes(200, { bytes: dlBytes });
        return fakeRes(200, { json: { state: "ACTIVE" } });
      },
      seen,
      async () => {
        r = await vg.runVideoGen(live(ctx), { keyReader: () => KEY, pollIntervalMs: 1 });
      },
    );
    expect(r?.code).toBe(0);
    expect(seen.length).toBe(4);
    expect(hasKeyHeader(seen[2].headers)).toBe(true); // API host, key held
    expect(seen[3].url).toBe(other);
    expect(hasKeyHeader(seen[3].headers)).toBe(false); // other host, no key header
    expect(JSON.stringify(seen[3])).not.toContain(KEY);
    const saved = fs.readdirSync(ctx.out);
    expect(sha(fs.readFileSync(path.join(ctx.out, saved[0])))).toBe(sha(dlBytes));
  });

  it("a redirect that stays on the API host keeps the key header", async () => {
    const ctx = makeCtx();
    const seen: SeenFetch[] = [];
    let r: CliResult | undefined;
    await withFetch(
      (u) => {
        if (u === `${API}/interactions`) return fakeRes(200, { json: reply([uriVideo(FILE_URI)]) });
        if (u === `${API}/files/made-up-file-1:download?alt=media`) return fakeRes(302, { location: "/v1beta/blob/made-up" });
        if (u === `${API}/blob/made-up`) return fakeRes(200, { bytes: Buffer.from("made-up") });
        return fakeRes(200, { json: { state: "ACTIVE" } });
      },
      seen,
      async () => {
        r = await vg.runVideoGen(live(ctx), { keyReader: () => KEY, pollIntervalMs: 1 });
      },
    );
    expect(r?.code).toBe(0);
    expect(seen[3].url).toBe(`${API}/blob/made-up`);
    expect(seen[3].headers["x-goog-api-key"]).toBe(KEY);
  });

  it("a GET redirect to http on the same host is not followed, the key header is not sent there", async () => {
    const ctx = makeCtx();
    const seen: SeenFetch[] = [];
    let r: CliResult | undefined;
    const plainHttp = "http://generativelanguage.googleapis.com/v1beta/blob/made-up";
    await withFetch(
      (u) => {
        if (u === `${API}/interactions`) return fakeRes(200, { json: reply([uriVideo(FILE_URI)]) });
        if (u === `${API}/files/made-up-file-1:download?alt=media`) return fakeRes(302, { location: plainHttp });
        return fakeRes(200, { json: { state: "ACTIVE" } });
      },
      seen,
      async () => {
        r = await vg.runVideoGen(live(ctx), { keyReader: () => KEY, pollIntervalMs: 1 });
      },
    );
    expect(r?.code).toBe(1);
    expect(seen.length).toBe(3); // generate, one status, the download that got the 302
    expect(seen.some((s) => s.url.startsWith("http:"))).toBe(false);
    expect(JSON.stringify(seen)).not.toContain(plainHttp);
    expect(ledgerLines(ctx.ledger)[1].status).toBe("http-302");
    expect(fs.readdirSync(ctx.out).length).toBe(0);
  });

  it("a non-2xx reply through the default caller is an http-<code> outcome, called once", async () => {
    const ctx = makeCtx();
    const seen: SeenFetch[] = [];
    let r: CliResult | undefined;
    await withFetch(() => fakeRes(503), seen, async () => {
      r = await vg.runVideoGen(live(ctx), { keyReader: () => KEY, pollIntervalMs: 1 });
    });
    expect(r?.code).toBe(1);
    expect(seen.length).toBe(1);
    expect(ledgerLines(ctx.ledger)[1].status).toBe("http-503");
  });
});

// ── (19) the key reaches no URL, output, ledger or error text ─────────────────────────

describe("19 key containment", () => {
  it("the made-up key appears in no captured URL, stdout, stderr, ledger or error text", () => {
    expect(captures.length).toBeGreaterThan(5);
    for (const c of captures) {
      expect([c.label, c.text.includes(KEY)]).toEqual([c.label, false]);
    }
  });
});

// ── (20) default path: dry run reads no key, runs no Keychain lookup ──────────────────

describe("20 default dry run reads no key", () => {
  it("makes 0 execFileSync calls and reads no key env var", async () => {
    // a getter on process.env is refused by Node, so process.env is swapped for a
    // counting proxy over the same values; a read of either name is counted
    const realEnv = process.env;
    const watched = new Set(["GEMINI_API_KEY", "GEMINI_KEYCHAIN_SERVICE"]);
    const reads: string[] = [];
    const note = (k: string | symbol): void => {
      if (typeof k === "string" && watched.has(k)) reads.push(k);
    };
    const counting = new Proxy(realEnv, {
      get(t, k, rcv) {
        note(k);
        return Reflect.get(t, k, rcv);
      },
      has(t, k) {
        note(k);
        return Reflect.has(t, k);
      },
      getOwnPropertyDescriptor(t, k) {
        note(k);
        return Reflect.getOwnPropertyDescriptor(t, k);
      },
    });
    const oldKey = realEnv.GEMINI_API_KEY;
    const oldSvc = realEnv.GEMINI_KEYCHAIN_SERVICE;
    delete realEnv.GEMINI_API_KEY;
    delete realEnv.GEMINI_KEYCHAIN_SERVICE;
    mockExecCalls.length = 0;
    process.env = counting;
    try {
      const ctx = makeCtx(PROMPT_A_TEXT); // the hand dry run's prompt text
      // no deps: the CLI entry's default caller and default key reader
      const r = await vg.runVideoGen(ctx.args());
      expect(r.code).toBe(0);
      expect(r.out).toContain("usd=0.420");
      expect(r.out).toContain("price-read=2026-11-21");
      expect(r.out + r.err).not.toContain("GEMINI");
      expect(r.err).toBe("");
      expect(mockExecCalls.length).toBe(0); // no Keychain lookup in a dry run
      expect(reads).toEqual([]); // neither key env var was read
      expect(readBytes(ctx.ledger)).toBeNull(); // no ledger file created
    } finally {
      process.env = realEnv;
      mockExecCalls.length = 0;
      if (oldKey === undefined) delete realEnv.GEMINI_API_KEY;
      else realEnv.GEMINI_API_KEY = oldKey;
      if (oldSvc === undefined) delete realEnv.GEMINI_KEYCHAIN_SERVICE;
      else realEnv.GEMINI_KEYCHAIN_SERVICE = oldSvc;
    }
  });

  it("the counting proxy sees a read of the key env var (so a read on the dry-run path turns the test red)", () => {
    const realEnv = process.env;
    const reads: string[] = [];
    process.env = new Proxy(realEnv, {
      get(t, k, rcv) {
        if (k === "GEMINI_API_KEY") reads.push(String(k));
        return Reflect.get(t, k, rcv);
      },
    });
    try {
      void process.env.GEMINI_API_KEY;
    } finally {
      process.env = realEnv;
    }
    expect(reads).toEqual(["GEMINI_API_KEY"]);
  });
});

// ── spend-record fixtures (made-up records; the tool's line format unchanged) ───────────

const aiAtt = (cost: number): Record<string, unknown> => ({ kind: "attempt", service: "gemini-omni", cost_usd: cost });
const aiOut = (cost: number): Record<string, unknown> => ({ kind: "outcome", service: "gemini-omni", cost_usd: cost });
// three 720p test-clip pairs: 1.26 spent
const THREE_PAIRS = [aiAtt(0.42), aiOut(0), aiAtt(0.42), aiOut(0), aiAtt(0.42), aiOut(0)];

function writeLedger(p: string, lines: Record<string, unknown>[]): void {
  fs.writeFileSync(p, `${lines.map((l) => JSON.stringify(l)).join("\n")}\n`);
}

// ── (22) the AI video cap ──────────────────────────────────────────────────────────────

describe("22 AI video cap", () => {
  it("dry run with --ceiling-usd 25 exits 0", async () => {
    const ctx = makeCtx();
    const fake = new FakeCaller();
    const r = await run(ctx.args({ ceiling: "25" }), fake);
    expect(r.code).toBe(0);
    expect(r.out).toContain("ceiling=25 ");
    expect(fake.calls.length).toBe(0);
    expect(readBytes(ctx.ledger)).toBeNull();
  });

  it("50.01 and 51 refuse usage", async () => {
    const ctx = makeCtx();
    const fake = new FakeCaller();
    for (const c of ["50.01", "51"]) {
      const r = await run(ctx.args({ ceiling: c }), fake);
      expect([c, r.code]).toEqual([c, 2]);
      expect([c, r.err.trim().split(/\s+/)[0]]).toEqual([c, "usage"]);
      expect([c, r.err]).toEqual([c, "usage --ceiling-usd must be above 0 and at most 50\n"]);
    }
    expect(fake.calls.length).toBe(0);
  });

  it("a missing --ceiling-usd refuses usage", async () => {
    const ctx = makeCtx();
    const fake = new FakeCaller();
    const r = await run(ctx.args({ drop: ["--ceiling-usd"] }), fake);
    expect(r.code).toBe(2);
    expect(r.err.trim().split(/\s+/)[0]).toBe("usage");
    expect(fake.calls.length).toBe(0);
  });
});

// ── (23) the dry-run spend line ────────────────────────────────────────────────────────

describe("23 dry-run spend line", () => {
  it("counts the three test-clip pairs: spent 1.260, room 23.740, room-after 23.320; record unchanged, no lock", async () => {
    const ctx = makeCtx();
    writeLedger(ctx.ledger, THREE_PAIRS);
    const before = readBytes(ctx.ledger);
    const fake = new FakeCaller();
    const r = await run(ctx.args({ ceiling: "25" }), fake);
    expect(r.code).toBe(0);
    expect(r.out).toContain("video-gen: spend group=all spent usd=1.260 ceiling=25 room usd=23.740 room-after usd=23.320");
    expect(r.out.split("\n").some((l) => l.startsWith("video-gen: spend group=all spent usd="))).toBe(true);
    expect(readBytes(ctx.ledger)).toEqual(before); // byte for byte unchanged
    expect(fs.existsSync(`${ctx.ledger}.lock`)).toBe(false); // no lock left
    expect(fake.calls.length).toBe(0);
  });

  it("an elevenlabs line is in both room figures: the whole spend line", async () => {
    const ctx = makeCtx();
    writeLedger(ctx.ledger, [...THREE_PAIRS, { service: "elevenlabs", cost_usd: 5 }]);
    const before = readBytes(ctx.ledger);
    const fake = new FakeCaller();
    const r = await run(ctx.args({ ceiling: "25" }), fake);
    expect(r.code).toBe(0);
    expect(r.out).toContain("video-gen: spend group=all spent usd=6.260 ceiling=25 room usd=18.740 room-after usd=18.320");
    expect(readBytes(ctx.ledger)).toEqual(before);
    expect(fake.calls.length).toBe(0);
  });

  it("rounds spent up and the rooms down: 1.2601 spent of 25", async () => {
    const ctx = makeCtx();
    writeLedger(ctx.ledger, [aiAtt(1.2601)]);
    const fake = new FakeCaller();
    const r = await run(ctx.args({ ceiling: "25" }), fake);
    expect(r.code).toBe(0);
    expect(r.out).toContain("spent usd=1.261 ceiling=25 room usd=23.739 room-after usd=23.319");
  });

  it("a lone attempt with no outcome counts too: spent 1.680", async () => {
    const ctx = makeCtx();
    writeLedger(ctx.ledger, [...THREE_PAIRS, aiAtt(0.42)]);
    const fake = new FakeCaller();
    const r = await run(ctx.args({ ceiling: "25" }), fake);
    expect(r.code).toBe(0);
    expect(r.out).toContain("spent usd=1.680 ");
  });

  it("counts by line, not by kind: an outcome line at 0.1 raises spent to 1.360", async () => {
    const ctx = makeCtx();
    writeLedger(ctx.ledger, [...THREE_PAIRS, aiOut(0.1)]);
    const fake = new FakeCaller();
    const r = await run(ctx.args({ ceiling: "25" }), fake);
    expect(r.code).toBe(0);
    expect(r.out).toContain("spent usd=1.360 ");
  });

  it("a line with no kind field counts the same: spent 1.360", async () => {
    const ctx = makeCtx();
    writeLedger(ctx.ledger, [...THREE_PAIRS, { service: "gemini-omni", cost_usd: 0.1 }]);
    const fake = new FakeCaller();
    const r = await run(ctx.args({ ceiling: "25" }), fake);
    expect(r.code).toBe(0);
    expect(r.out).toContain("spent usd=1.360 ");
  });

  it("an empty record (0 bytes) reads spent 0.000, room 25.000", async () => {
    const ctx = makeCtx();
    fs.writeFileSync(ctx.ledger, "");
    const fake = new FakeCaller();
    const r = await run(ctx.args({ ceiling: "25" }), fake);
    expect(r.code).toBe(0);
    expect(r.out).toContain("spent usd=0.000 ceiling=25 room usd=25.000 room-after usd=24.580");
  });

  it("a missing record reads spent 0.000, room 25.000", async () => {
    const ctx = makeCtx();
    const fake = new FakeCaller();
    const r = await run(ctx.args({ ceiling: "25" }), fake);
    expect(r.code).toBe(0);
    expect(r.out).toContain("spent usd=0.000 ceiling=25 room usd=25.000 room-after usd=24.580");
    expect(readBytes(ctx.ledger)).toBeNull();
  });
});

// ── (24) the edge at the cap ───────────────────────────────────────────────────────────

describe("24 edge at 25", () => {
  it("live 0.42 at spent 24.58 passes (equal), one generation call", async () => {
    const ctx = makeCtx();
    writeLedger(ctx.ledger, [...THREE_PAIRS, aiAtt(23.32)]);
    const fake = new FakeCaller();
    fake.gen = async () => okReply();
    const r = await run(live(ctx, { ceiling: "25" }), fake);
    expect(r.code).toBe(0);
    expect(fake.generateCount).toBe(1);
  });

  it("live 0.42 at spent 24.59 refuses over-ceiling with 0 calls and no attempt line", async () => {
    const ctx = makeCtx();
    writeLedger(ctx.ledger, [...THREE_PAIRS, aiAtt(23.33)]);
    const before = readBytes(ctx.ledger);
    const fake = new FakeCaller();
    fake.gen = async () => okReply();
    const r = await run(live(ctx, { ceiling: "25" }), fake);
    expect(r.code).toBe(2);
    expect(r.err.trim().split(/\s+/)[0]).toBe("over-ceiling");
    expect(r.err).toContain("spend record total"); // the refusal names the one total
    expect(r.err).not.toMatch(GROUP_WORDS);
    expect(fake.calls.length).toBe(0);
    expect(readBytes(ctx.ledger)).toEqual(before);
    expect(fs.existsSync(`${ctx.ledger}.lock`)).toBe(false);
  });

  it("the same 24.59 record refuses over-ceiling in a dry run (the plan-stage check)", async () => {
    const ctx = makeCtx();
    writeLedger(ctx.ledger, [...THREE_PAIRS, aiAtt(23.33)]);
    const fake = new FakeCaller();
    const r = await run(ctx.args({ ceiling: "25" }), fake);
    expect(r.code).toBe(2);
    expect(r.err.trim().split(/\s+/)[0]).toBe("over-ceiling");
    expect(fake.calls.length).toBe(0);
  });
});

// ── (25) one cap over every line ───────────────────────────────────────────────────────

describe("25 one cap over every line", () => {
  const recordD = (): Record<string, unknown>[] => [...THREE_PAIRS, aiAtt(23.32), { service: "elevenlabs", cost_usd: 5 }];

  it("an elevenlabs line in the same record counts: live 0.42 at 25 refuses over-ceiling", async () => {
    const ctx = makeCtx();
    writeLedger(ctx.ledger, recordD());
    const before = readBytes(ctx.ledger);
    const fake = new FakeCaller();
    fake.gen = async () => okReply();
    const r = await run(live(ctx, { ceiling: "25" }), fake);
    expect(r.code).toBe(2);
    expect(r.err.trim().split(/\s+/)[0]).toBe("over-ceiling");
    expect(fake.generateCount).toBe(0);
    expect(readBytes(ctx.ledger)).toEqual(before);
  });

  it("the dry-run spent line reads 29.580", async () => {
    const ctx = makeCtx();
    writeLedger(ctx.ledger, recordD());
    const fake = new FakeCaller();
    const r = await run(ctx.args({ ceiling: "50" }), fake);
    expect(r.code).toBe(0);
    expect(r.out).toContain("spent usd=29.580 ");
  });

  it("the exported reader returns the one total, 29580000 micro-USD", () => {
    const ctx = makeCtx();
    writeLedger(ctx.ledger, recordD());
    expect(vg.readLedgerTotal(ctx.ledger)).toBe(29_580_000);
  });
});

// ── (26) an odd line refuses the whole read ────────────────────────────────────────────

describe("26 unknown odd lines refuse", () => {
  const cases: [string, string][] = [
    ["no service field", '{"cost_usd":0.1}\n'],
    ["an empty-string service", '{"cost_usd":0.1,"service":""}\n'],
    ["a number as service", '{"cost_usd":0.1,"service":7}\n'],
    ["a service not in the table", '{"cost_usd":0.1,"service":"not-a-known-service"}\n'],
    ["a case-only difference", '{"cost_usd":0.1,"service":"Gemini-Omni"}\n'],
    ["a trailing space in the service", '{"cost_usd":0.1,"service":"gemini-omni "}\n'],
    ["a prototype name: constructor", '{"cost_usd":0.1,"service":"constructor"}\n'],
    ["a prototype name: __proto__", '{"cost_usd":0.1,"service":"__proto__"}\n'],
    ["a negative cost_usd", '{"cost_usd":-0.01,"service":"gemini-omni"}\n'],
    ["a string cost_usd", '{"cost_usd":"0.42","service":"gemini-omni"}\n'],
  ];
  for (const [label, text] of cases) {
    it(`refuses ${label}, dry run and live, record unchanged, 0 calls`, async () => {
      const ctx = makeCtx();
      fs.writeFileSync(ctx.ledger, text);
      const before = readBytes(ctx.ledger);
      for (const extra of [[], ["--live"]] as string[][]) {
        const fake = new FakeCaller();
        const r = await run(ctx.args({ ceiling: "25", extra }), fake);
        expect([label, r.code]).toEqual([label, 2]);
        expect([label, r.err.trim().split(/\s+/)[0]]).toEqual([label, "ledger-unreadable"]);
        expect([label, fake.calls.length]).toEqual([label, 0]);
      }
      expect(readBytes(ctx.ledger)).toEqual(before);
      expect(fs.existsSync(`${ctx.ledger}.lock`)).toBe(false);
    });
  }

  it("the exported reader refuses the same odd lines (shared rule: no service field)", () => {
    const ctx = makeCtx();
    fs.writeFileSync(ctx.ledger, '{"cost_usd":0.1}\n');
    let code = "none thrown";
    try {
      vg.readLedgerTotal(ctx.ledger);
    } catch (e) {
      code = e instanceof vg.Refusal ? e.code : `other: ${String(e)}`;
    }
    expect(code).toBe("ledger-unreadable");
  });
});

// ── (27) the one spend cap: the shared total, the ceiling, the refusals ────────────────

/** The words of the old split: no printed line and no refusal text holds one. */
const GROUP_WORDS = /ai-video|ai-image|paid-media|all paid/;

const line = (service: string, cost: number): Record<string, unknown> => ({ kind: "attempt", service, cost_usd: cost });

/** 24.31 over the four known services. */
const SHARED_TOTAL = [line("gemini-omni", 6.16), line("runway", 12.71), line("gemini-image", 0.44), line("elevenlabs", 5)];

/** One record line per way a service name is not known. */
const UNKNOWN_SERVICE_LINES: [string, string][] = [
  ["a made-up name", '{"cost_usd":0.1,"service":"made-up-service"}\n'],
  ["another letter case", '{"cost_usd":0.1,"service":"Runway"}\n'],
  ["constructor", '{"cost_usd":0.1,"service":"constructor"}\n'],
  ["__proto__", '{"cost_usd":0.1,"service":"__proto__"}\n'],
  ["an empty text", '{"cost_usd":0.1,"service":""}\n'],
  ["a service that is not a text", '{"cost_usd":0.1,"service":["runway"]}\n'],
  ["no service field", '{"cost_usd":0.1}\n'],
];

describe("27 one spend cap", () => {
  it("shared total", () => {
    const ctx = makeCtx();
    writeLedger(ctx.ledger, SHARED_TOTAL);
    expect(vg.readLedgerTotal(ctx.ledger)).toBe(24_310_000);
  });

  it("shared total, both kinds", () => {
    const ctx = makeCtx();
    writeLedger(ctx.ledger, [
      line("runway", 0.54),
      { kind: "outcome", service: "runway", cost_usd: 0.06 },
      line("gemini-image", 0.04),
    ]);
    expect(vg.readLedgerTotal(ctx.ledger)).toBe(640_000);
  });

  it("table pinned", () => {
    expect(vg.SERVICE_CAP_GROUPS).toEqual({
      "gemini-omni": "ai-video",
      runway: "ai-video",
      "gemini-image": "ai-image",
      elevenlabs: "paid-media",
    });
  });

  it("ceiling limit", async () => {
    expect(vg.PAID_SPEND_CAP_USD).toBe(50);
    const ctx = makeCtx();
    writeLedger(ctx.ledger, THREE_PAIRS);
    const before = readBytes(ctx.ledger);
    const ok = await run(ctx.args({ ceiling: "50" }), new FakeCaller());
    expect(ok.code).toBe(0);
    expect(ok.out).toContain("ceiling=50 ");
    for (const ceiling of ["50.01", "51"]) {
      for (const extra of [[], ["--live"]] as string[][]) {
        const fake = new FakeCaller();
        const keyReader = jest.fn(() => KEY);
        const r = await run(ctx.args({ ceiling, extra }), fake, keyReader);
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
    // 49.59 is just under the cap; the 0.42 estimate crosses it
    writeLedger(over.ledger, [line("gemini-image", 20), line("elevenlabs", 29.59)]);
    const before = readBytes(over.ledger);
    for (const extra of [[], ["--live"]] as string[][]) {
      const fake = new FakeCaller();
      const keyReader = jest.fn(() => KEY);
      const r = await run(over.args({ ceiling: "50", extra }), fake, keyReader);
      expect(r.code).toBe(2);
      expect(r.err.trim().split(/\s+/)[0]).toBe("over-ceiling");
      expect(r.err).toContain("spend record total 49.590 plus estimate 0.420 is above ceiling 50");
      expect(r.err).not.toMatch(GROUP_WORDS);
      expect(keyReader).not.toHaveBeenCalled();
      expect(fake.calls.length).toBe(0);
      expect(readBytes(over.ledger)).toEqual(before);
    }

    const exact = makeCtx();
    writeLedger(exact.ledger, [line("gemini-image", 20), line("elevenlabs", 29.58)]);
    const r = await run(exact.args({ ceiling: "50" }), new FakeCaller());
    expect(r.code).toBe(0);
    const spend = r.out.split("\n").find((l) => l.startsWith("video-gen: spend group=all spent usd="));
    expect(spend).toBe("video-gen: spend group=all spent usd=49.580 ceiling=50 room usd=0.420 room-after usd=0.000");
    expect(r.out).not.toMatch(GROUP_WORDS);
  });

  it("other tool's line under the lock", async () => {
    const ctx = makeCtx();
    const fake = new FakeCaller();
    fake.gen = async () => okReply();
    let after: Buffer | null = null;
    // the first check passes (no record yet); the key reader plays the other tool's run
    const keyReader = jest.fn(() => {
      fs.appendFileSync(ctx.ledger, `${JSON.stringify(line("gemini-image", 50))}\n`);
      after = readBytes(ctx.ledger);
      return KEY;
    });
    const r = await run(live(ctx, { ceiling: "50" }), fake, keyReader);
    expect(keyReader).toHaveBeenCalledTimes(1);
    expect(r.code).toBe(2);
    expect(r.err.trim().split(/\s+/)[0]).toBe("over-ceiling");
    expect(r.err).toContain("spend record total 50.000 plus estimate 0.420 is above ceiling 50");
    expect(r.err).not.toMatch(GROUP_WORDS);
    expect(fake.calls.length).toBe(0);
    expect(after).not.toBeNull();
    expect(readBytes(ctx.ledger)).toEqual(after); // no attempt line of this run
    expect(fs.existsSync(`${ctx.ledger}.lock`)).toBe(false);
  });

  it("ceiling under the spent total", async () => {
    const ctx = makeCtx();
    writeLedger(ctx.ledger, SHARED_TOTAL);
    const before = readBytes(ctx.ledger);
    for (const extra of [[], ["--live"]] as string[][]) {
      const fake = new FakeCaller();
      const keyReader = jest.fn(() => KEY);
      const r = await run(ctx.args({ ceiling: "24", extra }), fake, keyReader);
      expect(r.code).toBe(2);
      expect(r.err.trim().split(/\s+/)[0]).toBe("over-ceiling");
      expect(r.err).toContain("spend record total 24.310 ");
      expect(r.err).not.toMatch(GROUP_WORDS);
      expect(keyReader).not.toHaveBeenCalled();
      expect(fake.calls.length).toBe(0);
      expect(readBytes(ctx.ledger)).toEqual(before);
    }
  });

  it("unknown service names are refused by the reader", () => {
    for (const [label, text] of UNKNOWN_SERVICE_LINES) {
      const ctx = makeCtx();
      fs.writeFileSync(ctx.ledger, text);
      let code = "none thrown";
      try {
        vg.readLedgerTotal(ctx.ledger);
      } catch (e) {
        code = e instanceof vg.Refusal ? e.code : `other: ${String(e)}`;
      }
      expect([label, code]).toEqual([label, "ledger-unreadable"]);
    }
  });

  it("unknown service names are refused by video:gen, dry run and live", async () => {
    for (const [label, text] of UNKNOWN_SERVICE_LINES) {
      const ctx = makeCtx();
      fs.writeFileSync(ctx.ledger, text);
      const before = readBytes(ctx.ledger);
      for (const extra of [[], ["--live"]] as string[][]) {
        const fake = new FakeCaller();
        fake.gen = async () => okReply();
        const r = await run(ctx.args({ ceiling: "50", extra }), fake);
        expect([label, r.code]).toEqual([label, 2]);
        expect([label, r.err.trim().split(/\s+/)[0]]).toEqual([label, "ledger-unreadable"]);
        expect([label, fake.calls.length]).toEqual([label, 0]);
        expect(readBytes(ctx.ledger)).toEqual(before);
      }
    }
  });
});

// ── (A69) the look gate: a paid clip from an image needs the image's passing look record ──

describe("a69 look gate", () => {
  const FRAME = Buffer.concat([PNG_BYTES, Buffer.from("a69-first-frame")]);
  const REF_A = Buffer.concat([PNG_BYTES, Buffer.from("a69-ref-a")]);
  const REF_B = Buffer.concat([PNG_BYTES, Buffer.from("a69-ref-b")]);
  const REF_UNLOOKED = Buffer.concat([PNG_BYTES, Buffer.from("a69-ref-never-acked")]); // no case acks this one
  const NONE = ""; // no --look flag

  /** An image with NO look record (written plain, not through writePng). */
  function plainImage(dir: string, name: string, bytes: Buffer): string {
    const p = path.join(dir, name);
    fs.writeFileSync(p, bytes);
    return p;
  }

  /** A look record written by hand (still-look/2, of look-other: place other, no person), with the given keys in place of the passing ones. */
  function handRecord(dir: string, s: string, over: Record<string, unknown>): void {
    fs.writeFileSync(
      path.join(dir, `${s}.look.json`),
      JSON.stringify({
        schema: "still-look/2",
        film: "example-film",
        item: "look-other",
        still_sha256: s,
        checklist_version: sl.LOOK_CHECKLIST_VERSION,
        scene: "car",
        place: "other",
        place_ref_sha256: null,
        people: [],
        cast_ref_sha256: {},
        answers: { S1: "yes", S2: "yes", S3: "yes", S4: "yes", S5: "yes", S6: "yes", S7: "yes", S8: "yes", S9: "yes" },
        waived: [],
        by: "made-up-looker",
        time: "2026-12-03T00:00:00.000Z",
        ...over,
      }),
    );
  }

  interface Live {
    ctx: Ctx;
    before: Buffer;
    fake: FakeCaller;
    keyReader: jest.Mock<string, []>;
    r: CliResult;
  }

  /** A --live run on a spend record that already holds one line. */
  async function liveRun(o: ArgsOpts, look: string): Promise<Live> {
    const ctx = makeCtx();
    fs.writeFileSync(ctx.ledger, '{"cost_usd":0.01,"service":"gemini-omni"}\n');
    const before = readBytes(ctx.ledger) as Buffer; // the line just written
    const fake = new FakeCaller();
    fake.gen = async () => okReply();
    const keyReader = jest.fn(() => KEY);
    const r = await run(live(ctx, { ...o, look }), fake, keyReader);
    return { ctx, before, fake, keyReader, r };
  }

  /** The refusal of the gate: exit 2, one stderr line starting with the code and naming the
   *  sha; no key read, no lock, no call, the spend record as it was, nothing in --out. */
  async function expectLookRefusal(h: Live, code: string, shaOf: string): Promise<void> {
    expect(h.r.code).toBe(2);
    expect(h.r.out).toBe("");
    expect(h.r.err.startsWith(`${code} `)).toBe(true);
    expect(h.r.err.trim().split("\n").length).toBe(1);
    expect(h.r.err).toContain(shaOf);
    expect(h.keyReader).toHaveBeenCalledTimes(0);
    expect(h.fake.calls.length).toBe(0);
    expect(readBytes(h.ctx.ledger)).toEqual(h.before);
    expect(fs.existsSync(`${h.ctx.ledger}.lock`)).toBe(false);
    expect(fs.readdirSync(h.ctx.out).length).toBe(0);
  }

  it("7 first-frame unlooked: no --look refuses still-not-looked naming the image's sha256; 0 key reads, no lock, the spend record as it was, 0 calls", async () => {
    const ff = plainImage(mkTmp(), "frame.png", FRAME);
    await expectLookRefusal(await liveRun({ firstFrame: ff }, NONE), "still-not-looked", sha(FRAME));
  });

  it("7 first-frame with an empty look folder refuses the same way", async () => {
    const ff = plainImage(mkTmp(), "frame.png", FRAME);
    await expectLookRefusal(await liveRun({ firstFrame: ff }, mkTmp()), "still-not-looked", sha(FRAME));
  });

  it("7 a hand record with a no in its answers does not pass; one of another checklist version refuses look-stale", async () => {
    const ff = plainImage(mkTmp(), "frame.png", FRAME);
    const no = mkTmp();
    handRecord(no, sha(FRAME), { answers: { S1: "yes", S2: "yes", S3: "yes", S4: "no", S5: "yes", S6: "yes" } });
    await expectLookRefusal(await liveRun({ firstFrame: ff }, no), "still-not-looked", sha(FRAME));
    const stale = mkTmp();
    handRecord(stale, sha(FRAME), { checklist_version: "000000000000" });
    await expectLookRefusal(await liveRun({ firstFrame: ff }, stale), "look-stale", sha(FRAME));
  });

  it("7 a record with no checklist version (the field missing, or null) refuses look-stale and says so: 0 key reads, no lock, 0 calls, the spend record as it was", async () => {
    const ff = plainImage(mkTmp(), "frame.png", FRAME);
    for (const held of [undefined, null]) {
      const look = mkTmp();
      handRecord(look, sha(FRAME), { checklist_version: held });
      const h = await liveRun({ firstFrame: ff }, look);
      await expectLookRefusal(h, "look-stale", sha(FRAME));
      expect(h.r.err.trim()).toBe(
        `look-stale first-frame image frame.png sha256=${sha(FRAME)}: its look record has no checklist version (field missing, blank or not a string), this code holds ${sl.LOOK_CHECKLIST_VERSION}; ` +
          "look at it again and ack it under the current lines",
      );
    }
  });

  it("7 one of two refs unlooked: refuses still-not-looked naming that ref's sha256", async () => {
    const dir = mkTmp();
    const ff = writePng(dir, "frame.png", FRAME); // looked
    const refA = writePng(dir, "ref-a.png", REF_A); // looked
    const refB = plainImage(dir, "ref-b.png", REF_UNLOOKED); // not looked
    const h = await liveRun({ firstFrame: ff, refs: [refA, refB] }, LOOK_DIR);
    await expectLookRefusal(h, "still-not-looked", sha(REF_UNLOOKED));
  });

  it("7 both looked: with a passing record for each image the call goes out (1 call)", async () => {
    const dir = mkTmp();
    const ff = writePng(dir, "frame.png", FRAME);
    const refA = writePng(dir, "ref-a.png", REF_A);
    const refB = writePng(dir, "ref-b.png", REF_B);
    const h = await liveRun({ firstFrame: ff, refs: [refA, refB] }, LOOK_DIR);
    expect(h.r.code).toBe(0);
    expect(h.keyReader).toHaveBeenCalledTimes(1);
    expect(h.fake.generateCount).toBe(1);
    expect(h.fake.calls.length).toBe(1);
    const body = JSON.parse(h.fake.calls[0].body as string) as { input: unknown[] };
    expect(body.input.length).toBe(4); // three images, then the text
    const lines = ledgerLines(h.ctx.ledger);
    expect(lines.length).toBe(3); // the line that was there, one attempt, one outcome
    expect((lines[1].sent as Record<string, unknown>).image_sha256).toEqual([sha(FRAME), sha(REF_A), sha(REF_B)]);
  });

  it("7 no image: a --live run with no --look sends 1 call", async () => {
    const h = await liveRun({}, NONE);
    expect(h.r.code).toBe(0);
    expect(h.keyReader).toHaveBeenCalledTimes(1);
    expect(h.fake.generateCount).toBe(1);
  });

  it("7 the dry run prints one look line per image, ok or missing, and exits 0", async () => {
    const dir = mkTmp();
    const ff = writePng(dir, "frame.png", FRAME);
    const refB = plainImage(dir, "ref-b.png", REF_UNLOOKED);
    const ctx = makeCtx();
    const fake = new FakeCaller();
    const keyReader = jest.fn(() => KEY);
    const r = await run(ctx.args({ firstFrame: ff, refs: [refB] }), fake, keyReader);
    expect(r.code).toBe(0);
    expect(r.out.split("\n").filter((l) => l.startsWith("video-gen: look "))).toEqual([
      `video-gen: look role=first-frame still-sha256=${sha(FRAME)} ok`,
      `video-gen: look role=ref still-sha256=${sha(REF_UNLOOKED)} missing`,
    ]);
    expect(keyReader).not.toHaveBeenCalled();
    expect(fake.calls.length).toBe(0);
    expect(readBytes(ctx.ledger)).toBeNull();
    const noImage = makeCtx();
    const r2 = await run(noImage.args({ look: NONE }), new FakeCaller());
    expect(r2.code).toBe(0);
    expect(r2.out).not.toContain("video-gen: look ");
  });

  // ── (A70) the record of still-look/2; the old records go stale; a hostile record does not pass ──

  it("7 a70 a still-look/1 record, and a still-look/2 record of the S1 to S6 version, refuse look-stale: 0 key reads, no lock, 0 calls, the spend record as it was", async () => {
    const ff = plainImage(mkTmp(), "frame.png", FRAME);
    const six = sl.checklistVersion(sl.LOOK_LINES.slice(0, 6));
    expect(six).toBe("36b0a4f49d9b");
    const old = mkTmp();
    handRecord(old, sha(FRAME), { schema: "still-look/1", checklist_version: six, answers: { S1: "yes", S2: "yes", S3: "yes", S4: "yes", S5: "yes", S6: "yes" } });
    const file = path.join(old, `${sha(FRAME)}.look.json`);
    const a69 = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, unknown>;
    for (const k of ["film", "item", "place", "place_ref_sha256", "people", "cast_ref_sha256"]) delete a69[k];
    fs.writeFileSync(file, JSON.stringify(a69));
    const h = await liveRun({ firstFrame: ff }, old);
    await expectLookRefusal(h, "look-stale", sha(FRAME));
    // the old schema makes the record stale: the detail names the schema and no version
    expect(h.r.err.trim()).toBe(
      `look-stale first-frame image frame.png sha256=${sha(FRAME)}: its look record is of the old schema still-look/1, this code reads still-look/2; look at it again and ack it under the current lines`,
    );
    expect(h.r.err).not.toContain(six);
    const sixUnderTwo = mkTmp();
    handRecord(sixUnderTwo, sha(FRAME), { checklist_version: six });
    const h2 = await liveRun({ firstFrame: ff }, sixUnderTwo);
    await expectLookRefusal(h2, "look-stale", sha(FRAME));
    expect(h2.r.err.trim()).toBe(
      `look-stale first-frame image frame.png sha256=${sha(FRAME)}: its look record holds checklist version ${six}, this code holds ${sl.LOOK_CHECKLIST_VERSION}; look at it again and ack it under the current lines`,
    );
    // the record of the current lines passes as before
    const now = mkTmp();
    handRecord(now, sha(FRAME), {});
    const ok = await liveRun({ firstFrame: ff }, now);
    expect([ok.r.code, ok.fake.generateCount, ok.keyReader.mock.calls.length]).toEqual([0, 1, 1]);
  });

  /** Hand-written records of the current version that do not hold together; each refuses still-not-looked. */
  const HOSTILE: [string, Record<string, unknown>][] = [
    ["na on S7 with place car-park and a place reference", { scene: "no-car", place: "car-park", place_ref_sha256: "ab".repeat(32), answers: { S1: "na", S2: "na", S3: "na", S4: "yes", S5: "na", S6: "yes", S7: "na", S8: "yes", S9: "yes" } }],
    ["na on S9 with place car-park and a place reference", { scene: "no-car", place: "car-park", place_ref_sha256: "ab".repeat(32), answers: { S1: "na", S2: "na", S3: "na", S4: "yes", S5: "na", S6: "yes", S7: "yes", S8: "yes", S9: "na" } }],
    ["na on S9 with place car-park and a null place reference", { scene: "no-car", place: "car-park", answers: { S1: "na", S2: "na", S3: "na", S4: "yes", S5: "na", S6: "yes", S7: "yes", S8: "yes", S9: "na" } }],
    ["na on S8 with a character reference", { people: ["p1"], cast_ref_sha256: { p1: "cd".repeat(32) }, answers: { S1: "yes", S2: "yes", S3: "yes", S4: "yes", S5: "yes", S6: "yes", S7: "yes", S8: "na", S9: "yes" } }],
    ["a duplicate id in people", { people: ["p1", "p1"] }],
    ["a place outside the places", { place: "street" }],
    ["a place reference in upper case", { place: "car-park", place_ref_sha256: "AB".repeat(32) }],
    ["a place reference of 63 hex", { place: "car-park", place_ref_sha256: "a".repeat(63) }],
    ["no item", { item: undefined }],
    ["no film", { film: undefined }],
    ["people that are not a list", { people: "p1" }],
    ["place other with a place reference", { place_ref_sha256: "ab".repeat(32) }],
    ["character references that differ from the people", { people: ["p1", "p2"], cast_ref_sha256: { p1: "ab".repeat(32) } }],
  ];
  for (const [named, over] of HOSTILE) {
    it(`7 a70 a hand record with ${named} refuses still-not-looked: 0 key reads, no lock, 0 calls, the spend record as it was`, async () => {
      const ff = plainImage(mkTmp(), "frame.png", FRAME);
      const look = mkTmp();
      handRecord(look, sha(FRAME), over);
      await expectLookRefusal(await liveRun({ firstFrame: ff }, look), "still-not-looked", sha(FRAME));
    });
  }
});

// ── (A69) the film spec check: --spec, the spend file of the spec, the ceiling against its cap ──

describe("a69 film spec", () => {
  const LINE = line("gemini-omni", 0.04);
  const locks = (dir: string): string[] => fs.readdirSync(dir).filter((f) => f.endsWith(".lock"));

  /** A temp folder with a spec (the fixture with the given cap) whose budget.ledger is spend.jsonl. */
  function specFolder(cap = 1): { spec: string; spend: string } {
    const dir = mkTmp();
    const spec = path.join(dir, "film-spec.json");
    fs.writeFileSync(spec, JSON.stringify(specJson("spend.jsonl", cap)));
    return { spec, spend: path.join(dir, "spend.jsonl") };
  }

  /** A generation of the made-up prompt on the spec's folder: the given ledger and ceiling. */
  function specRun(s: { spec: string; spend: string }, o: { ledger?: string; ceiling?: string; live?: boolean; prompt?: string } = {}): { r: Promise<CliResult>; ctx: Ctx; fake: FakeCaller; keyReader: jest.Mock; dir: string } {
    const ctx = makeCtx();
    const opts: ArgsOpts = { ledger: o.ledger ?? s.spend, ceiling: o.ceiling ?? "1", spec: s.spec, prompt: o.prompt, look: "" };
    const argv = ctx.args(o.live ? { ...opts, extra: ["--live"] } : opts);
    const fake = new FakeCaller();
    fake.gen = async () => okReply();
    const keyReader = jest.fn(() => KEY);
    return { r: run(argv, fake, keyReader), ctx, fake, keyReader, dir: path.dirname(s.spec) };
  }

  /** A refusal of the spec check: exit 2, one stderr line starting with the code; no call, no
   *  key read, no lock file. Returns the line. */
  async function expectSpecRefusal(r: CliResult, code: string, h: { ctx: Ctx; fake: FakeCaller; keyReader: jest.Mock; dir: string }): Promise<string> {
    expect([code, r.code]).toEqual([code, 2]);
    expect([code, r.out]).toEqual([code, ""]);
    const line = r.err.trim();
    expect([code, line.split("\n").length]).toEqual([code, 1]);
    expect([code, line.split(/\s+/)[0]]).toEqual([code, code]);
    expect([code, h.fake.calls.length]).toEqual([code, 0]);
    expect(h.keyReader).not.toHaveBeenCalled();
    expect([code, locks(h.dir)]).toEqual([code, []]);
    expect(fs.readdirSync(h.ctx.out)).toEqual([]); // no file written to out/
    expect(fetchCount).toBe(0);
    return line;
  }

  it("6 another spend file: --live with a --ledger of another name in the spec's folder refuses wrong-ledger, and nothing is spent", async () => {
    const s = specFolder();
    writeLedger(s.spend, [LINE]);
    const before = readBytes(s.spend);
    const other = path.join(path.dirname(s.spec), "other.jsonl");
    const h = specRun(s, { ledger: other, live: true });
    const line = await expectSpecRefusal(await h.r, "wrong-ledger", h);
    expect(line).toContain(fs.realpathSync(s.spend)); // it names both paths
    expect(line).toContain(path.join(fs.realpathSync(path.dirname(s.spec)), "other.jsonl"));
    expect([readBytes(s.spend), readBytes(other)]).toEqual([before, null]); // byte-equal, and the other file stays absent
  });

  it("6 the same argv as a dry run refuses with the same wrong-ledger line and spends nothing", async () => {
    const s = specFolder();
    const other = path.join(path.dirname(s.spec), "other.jsonl");
    const liveH = specRun(s, { ledger: other, live: true });
    const liveLine = await expectSpecRefusal(await liveH.r, "wrong-ledger", liveH);
    const dry = specRun(s, { ledger: other });
    const dryLine = await expectSpecRefusal(await dry.r, "wrong-ledger", dry);
    expect(dryLine).toBe(liveLine);
    expect(readBytes(other)).toBeNull();
  });

  it("6 order: the spec check runs before the build step, so a prompt file that names no file gives wrong-ledger, not input-missing", async () => {
    const s = specFolder();
    const other = path.join(path.dirname(s.spec), "other.jsonl");
    const h = specRun(s, { ledger: other, live: true, prompt: path.join(mkTmp(), "no-such-prompt.txt") });
    await expectSpecRefusal(await h.r, "wrong-ledger", h);
    expect(readBytes(s.spend)).toBeNull(); // no spend file was written
  });

  it("7 a ceiling above the spec cap: --spec (cap 1), --live, the spec's spend file and --ceiling-usd 1.01 refuse over-spec-cap; nothing is spent", async () => {
    const s = specFolder();
    writeLedger(s.spend, [LINE]);
    const before = readBytes(s.spend);
    const h = specRun(s, { ceiling: "1.01", live: true });
    const line = await expectSpecRefusal(await h.r, "over-spec-cap", h);
    expect(line).toContain("1.01");
    expect(line).toContain("budget.cap_usd 1");
    expect(line).toContain(fs.realpathSync(s.spec));
    expect(readBytes(s.spend)).toEqual(before); // no attempt line
  });

  it("7 the same argv as a dry run refuses with the same over-spec-cap line and spends nothing", async () => {
    const s = specFolder();
    const liveH = specRun(s, { ceiling: "1.01", live: true });
    const liveLine = await expectSpecRefusal(await liveH.r, "over-spec-cap", liveH);
    const dry = specRun(s, { ceiling: "1.01" });
    const dryLine = await expectSpecRefusal(await dry.r, "over-spec-cap", dry);
    expect(dryLine).toBe(liveLine);
    expect(readBytes(s.spend)).toBeNull();
  });

  it("8 a --live run with no --spec refuses spec-missing; nothing is spent", async () => {
    const ctx = makeCtx();
    const fake = new FakeCaller();
    const keyReader = jest.fn(() => KEY);
    const argv = ctx.args({ spec: false, extra: ["--live"] });
    expect(argv).not.toContain("--spec");
    await expectSpecRefusal(await run(argv, fake, keyReader), "spec-missing", { ctx, fake, keyReader, dir: ctx.tmp });
    expect(readBytes(ctx.ledger)).toBeNull(); // no attempt line
  });

  it("8 the same argv as a dry run (no --live, no --spec) exits 0 with the dry-run output as it was", async () => {
    const ctx = makeCtx();
    const fake = new FakeCaller();
    const keyReader = jest.fn(() => KEY);
    const r = await run(ctx.args({ spec: false }), fake, keyReader);
    expect(r.code).toBe(0);
    expect(r.err).toBe("");
    expect(r.out).toBe(
      "video-gen: dry-run (no request sent, no key read, nothing written)\n" +
        "video-gen: would-send model=gemini-omni-1.2-flash seconds=6 resolution=720p aspect=9:16\n" +
        `video-gen: prompt sha256=${sha(Buffer.from(SAFE_PROMPT, "utf8"))}\n` +
        "video-gen: prompt-text:\n" +
        `${SAFE_PROMPT}\n` +
        "video-gen: estimate usd=0.420 model=gemini-omni-1.2-flash seconds=6 resolution=720p rate=0.070 price-read=2026-11-21\n" +
        "video-gen: spend group=all spent usd=0.000 ceiling=1 room usd=1.000 room-after usd=0.580\n",
    );
    expect(r.out).not.toContain("film-spec");
    expect(keyReader).not.toHaveBeenCalled();
    expect(fake.calls.length).toBe(0);
    expect(readBytes(ctx.ledger)).toBeNull();
  });

  it("9 the engine cap still holds: a ceiling of PAID_SPEND_CAP_USD plus 0.01 refuses usage before the spec check", async () => {
    const s = specFolder(vg.PAID_SPEND_CAP_USD);
    const over = vg.PAID_SPEND_CAP_USD + 0.01;
    const h = specRun(s, { ceiling: String(over), live: true });
    const r = await h.r;
    expect([over, r.code]).toEqual([over, 2]);
    expect(r.err).toBe(`usage --ceiling-usd must be above 0 and at most ${vg.PAID_SPEND_CAP_USD}\n`);
    expect(h.keyReader).not.toHaveBeenCalled();
    expect(h.fake.calls.length).toBe(0);
    expect(readBytes(s.spend)).toBeNull();
  });

  it("9 a good run still runs: --spec, the spec's spend file and a ceiling equal to the cap write the lines into that file", async () => {
    const s = specFolder(1);
    writeLedger(s.spend, [LINE]);
    const h = specRun(s, { ceiling: "1", live: true });
    const r = await h.r;
    expect(r.code).toBe(0);
    expect(h.fake.generateCount).toBe(1);
    const lines = ledgerLines(s.spend);
    expect(lines.length).toBe(3); // the line that was there, one attempt, one outcome
    expect([lines[1].kind, lines[1].service, lines[2].status]).toEqual(["attempt", "gemini-omni", "ok"]);
    expect(locks(h.dir)).toEqual([]);
  });

  it("10 a dry run with --spec ends with the film-spec line: the real path of the spec, its cap and the resolved spend file", async () => {
    const s = specFolder(1);
    writeLedger(s.spend, [LINE]);
    const h = specRun(s, { ceiling: "0.5" }); // a ceiling below the cap is allowed
    const r = await h.r;
    expect(r.code).toBe(0);
    expect(h.keyReader).not.toHaveBeenCalled();
    const lines = r.out.split("\n");
    expect(lines.length).toBe(9); // seven lines, the film-spec line, the final newline
    expect(lines[7]).toBe(`video-gen: film-spec file=${fs.realpathSync(s.spec)} cap usd=1 ledger=${fs.realpathSync(s.spend)}`);
    expect(lines[6]).toBe("video-gen: spend group=all spent usd=0.040 ceiling=0.5 room usd=0.460 room-after usd=0.040");
    expect(readBytes(s.spend)?.toString("utf8").trim()).toBe(JSON.stringify(LINE)); // writes nothing
  });
});
