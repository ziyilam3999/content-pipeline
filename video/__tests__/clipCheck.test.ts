/**
 * Row A41-clip-cut — clip:edit check tests. The parts read pixels, so these need the system
 * ffmpeg on the fixture clip; they are skipped, with the reason in the name, when it is missing.
 */

import { spawnSync } from "child_process";
import * as crypto from "crypto";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import { buildGraph, runCli, type ClipEditSpec } from "../clipEdit";
import { runCheckCli } from "../clipCheck";
import * as clipLook from "../clipLook";
import { CLIP_CHECKLIST_VERSION, checklistVersion } from "../clipLook";
import {
  OTHER_ATTEMPT,
  STILL_SERVICE,
  fixtureSpec,
  makeAiMixedFixture,
  makeAiPaperFixture,
  makeEditFixture,
  makeMixedFixture,
  makeZoomFixture,
  mixedSpec,
  outcomeLine,
  twoAiSpec,
  writeClipLook,
  writeLines,
  writeTakeFiles,
  zoomSpec,
  type AiFixture,
  type EditFixture,
  type PaperFixture,
  type SpecFixture,
} from "../clipEditFixture";
import { hasSystemFfmpeg, resolveSystemFfmpeg } from "../contactSheet";

jest.setTimeout(120000);

const made: string[] = [];
const fixtures: EditFixture[] = [];
let good: { f: EditFixture; specPa: string; out: string } | null = null;

afterAll(() => {
  for (const f of fixtures) f.cleanup();
  for (const d of made) fs.rmSync(d, { recursive: true, force: true });
});

function tmp(name: string): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), `clip-check-${name}-`));
  made.push(d);
  return d;
}

function ffTest(name: string, fn: () => void): void {
  if (process.platform === "win32") test.skip(`${name} (win32)`, fn);
  else if (!hasSystemFfmpeg()) test.skip(`${name} (no-system-ffmpeg)`, fn);
  else test(name, fn);
}

function clone(s: ClipEditSpec): ClipEditSpec {
  return JSON.parse(JSON.stringify(s)) as ClipEditSpec;
}

function sha(file: string): string {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

function ff(args: string[]): void {
  const r = spawnSync(resolveSystemFfmpeg(), ["-y", "-v", "error", ...args], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`ffmpeg failed: ${r.stderr}`);
}

function check(spec: string, clips: string, out: string, extra: string[] = []) {
  return runCheckCli(["check", "--spec", spec, "--clips", clips, "--out", out, ...extra]);
}

function applySpec(f: EditFixture, spec: string, out: string) {
  return runCli(["apply", "--spec", spec, "--clips", f.clipsDir, "--intake", f.intakeDir, "--out", out]);
}

/** One shared fixture with a good apply of spec-pa (prove_absent does not change the graph). */
function goodOnce(): { f: EditFixture; specPa: string; out: string } {
  if (!good) {
    const f = makeEditFixture();
    fixtures.push(f);
    const pa = clone(f.spec);
    pa.sources[0].cut[0].prove_absent = { from: 1.55, to: 1.95 };
    const specPa = path.join(f.root, "spec-pa.json");
    fs.writeFileSync(specPa, JSON.stringify(pa, null, 2) + "\n");
    const r = applySpec(f, specPa, f.outDir);
    if (r.code !== 0) throw new Error(`the good apply failed: ${r.err}`);
    good = { f, specPa, out: f.outDir };
  }
  return good;
}

/** A variant spec of spec-pa, written into the fixture root. */
function variant(g: { f: EditFixture; specPa: string }, name: string, plant: (s: ClipEditSpec) => void): string {
  const s = clone(JSON.parse(fs.readFileSync(g.specPa, "utf8")) as ClipEditSpec);
  plant(s);
  const p = path.join(g.f.root, name);
  fs.writeFileSync(p, JSON.stringify(s, null, 2) + "\n");
  return p;
}

/** An applied variant, cut into its own out folder so the good mp4 stays. */
function applied(g: { f: EditFixture; specPa: string }, name: string, plant: (s: ClipEditSpec) => void): { spec: string; out: string } {
  const spec = variant(g, name, plant);
  const out = tmp(name.replace(/\.json$/, ""));
  const r = applySpec(g.f, spec, out);
  if (r.code !== 0) throw new Error(`the variant apply failed: ${r.err}`);
  return { spec, out };
}

function expectFail(r: { code: number; out: string; err: string }, line: string, n?: number): void {
  expect(r.code).toBe(1);
  expect(r.out).toContain(`${line}\n`);
  const lines = r.out.split("\n").filter((l) => l !== "");
  expect(lines[lines.length - 1]).toMatch(n === undefined ? /^clip-edit check: videos=1 fail=[1-9][0-9]*$/ : new RegExp(`^clip-edit check: videos=1 fail=${n}$`));
}

/** The good output with a filter on top, re-encoded lossless so a planted pixel survives. */
function planted(g: { out: string }, vf: string): string {
  const out = tmp("planted");
  ff(["-i", path.join(g.out, "test-cut.mp4"), "-vf", vf, "-an", "-c:v", "libx264", "-crf", "0", "-pix_fmt", "yuv420p", path.join(out, "test-cut.mp4")]);
  return out;
}

/** The graph of spec-pa with the crop offset 80 replaced, run by the test. */
function cropAt(g: { f: EditFixture; specPa: string }, offset: number): string {
  const spec = clone(JSON.parse(fs.readFileSync(g.specPa, "utf8")) as ClipEditSpec);
  const gr = buildGraph(spec, spec.videos[0]);
  const s0 = spec.sources[0];
  const ct = spec.output.crop_top;
  const graph = gr.graph.replace(`crop=${s0.width}:${s0.height - ct}:0:${ct}`, `crop=${s0.width}:${s0.height - ct}:0:${offset}`);
  if (graph === gr.graph) throw new Error("the crop offset was not planted");
  const out = tmp(`crop${offset}`);
  ff(["-i", g.f.clipFile, "-filter_complex", graph, "-map", `[${gr.outLabel}]`, "-map_metadata", "-1", "-an", "-c:v", "libx264", "-pix_fmt", "yuv420p", path.join(out, "test-cut.mp4")]);
  return out;
}

/** sha256 of the content of each file under a folder, by relative path. */
function snapshot(dir: string): Record<string, string> {
  const res: Record<string, string> = {};
  const walk = (d: string, pre: string): void => {
    for (const n of fs.readdirSync(d).sort()) {
      const p = path.join(d, n);
      if (fs.statSync(p).isDirectory()) {
        res[`${pre}${n}/`] = "dir";
        walk(p, `${pre}${n}/`);
      } else res[`${pre}${n}`] = sha(p);
    }
  };
  walk(dir, "");
  return res;
}

/** A test-made source whose rows are equal (a left-to-right ramp), a spec of its own and an
 *  output cut with the apply graph by the system ffmpeg. */
function rampCase(): { spec: string; clips: string; out: string } {
  const root = tmp("ramp");
  const clips = path.join(root, "clips");
  const out = path.join(root, "out");
  fs.mkdirSync(clips);
  fs.mkdirSync(out);
  const clip = path.join(clips, "fixture.mp4");
  ff(["-f", "lavfi", "-i", "nullsrc=size=360x568:rate=30:duration=1", "-vf", "format=yuv420p,geq=lum='X*255/359':cb=128:cr=128", "-c:v", "libx264", "-crf", "0", "-pix_fmt", "yuv420p", clip]);
  const s = fixtureSpec(sha(clip));
  s.sources[0].blur = [];
  s.sources[0].cut = [];
  s.videos[0].beats = [{ n: 1, clip: "first", dur: 1, pieces: [{ src: "a", from: 0, to: 1 }] }];
  const spec = path.join(root, "spec.json");
  fs.writeFileSync(spec, JSON.stringify(s, null, 2) + "\n");
  ff(["-i", clip, "-vf", "setpts=PTS-STARTPTS,fps=30,crop=360:488:0:80,pad=360:640:0:76:color=0xFFFFFF,format=yuv420p", "-frames:v", "30", "-an", "-c:v", "libx264", "-pix_fmt", "yuv420p", path.join(out, "test-cut.mp4")]);
  return { spec, clips, out };
}

function expectRefused(r: { code: number; out: string; err: string }, code: string): void {
  expect(r.code).toBe(2);
  expect(r.err.startsWith(`${code}:`)).toBe(true);
  expect(r.out).toBe("");
}

function list(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string, pre: string): void => {
    for (const n of fs.readdirSync(d).sort()) {
      out.push(pre + n);
      const p = path.join(d, n);
      if (fs.statSync(p).isDirectory()) walk(p, `${pre}${n}/`);
    }
  };
  walk(dir, "");
  return out;
}

// ── the per-source shape and the zoom: fixtures with sources of their own ───────────────────

/** A spec written into the fixture root. */
function specAt(f: SpecFixture, name: string, s: unknown): string {
  const p = path.join(f.root, name);
  fs.writeFileSync(p, JSON.stringify(s, null, 2) + "\n");
  return p;
}
function appliedTo(f: SpecFixture, spec: string, name: string): string {
  const out = tmp(name);
  const r = runCli(["apply", "--spec", spec, "--clips", f.clipsDir, "--intake", f.intakeDir, "--out", out]);
  if (r.code !== 0) throw new Error(`the apply of ${name} failed: ${r.err}`);
  return out;
}
function expectPass(r: { code: number; out: string; err: string }, slug: string, parts: string[]): void {
  expect(r.err).toBe("");
  expect(r.code).toBe(0);
  const lines = r.out.split("\n").filter((l) => l !== "");
  expect(lines).toHaveLength(parts.length + 2);
  for (const part of parts) expect(lines).toContain(`PASS ${part} ${slug}`);
  expect(lines[lines.length - 1]).toBe("clip-edit check: videos=1 fail=0");
}

let mixedGood: { f: SpecFixture; out: string } | null = null;
/** The mixed fixture with a good apply of its spec (makeMixedFixture says what it holds). */
function mixedOnce(): { f: SpecFixture; out: string } {
  if (!mixedGood) {
    const f = makeMixedFixture();
    fixtures.push(f);
    mixedGood = { f, out: appliedTo(f, f.specPath, "mixed-good") };
  }
  return mixedGood;
}

let zoomGood: { f: SpecFixture; spec: string; out: string } | null = null;
/** The zoom fixture with a good apply: the detail clip 0..1 s ending at zoom 1.12. */
function zoomOnce(): { f: SpecFixture; spec: string; out: string } {
  if (!zoomGood) {
    const f = makeZoomFixture();
    fixtures.push(f);
    zoomGood = { f, spec: f.specPath, out: appliedTo(f, f.specPath, "zoom-good") };
  }
  return zoomGood;
}

describe("clip:edit check", () => {
  ffTest("(2) good output: exit 0, fail=0, a PASS line for each of the six parts", () => {
    const g = goodOnce();
    const r = check(g.specPa, g.f.clipsDir, g.out);
    expect(r.err).toBe("");
    expect(r.code).toBe(0);
    const lines = r.out.split("\n").filter((l) => l !== "");
    expect(lines).toHaveLength(8);
    expect(lines[0]).toBe(`clip-edit check: test-cut mp4 sha256=${sha(path.join(g.out, "test-cut.mp4"))}`);
    for (const part of ["shape", "blur", "cut", "bars", "crop", "still"]) {
      expect(lines).toContain(`PASS ${part} test-cut`);
    }
    expect(lines[lines.length - 1]).toBe("clip-edit check: videos=1 fail=0");
  });

  ffTest("(4) FAIL blur: apply of spec-pa with blur: []", () => {
    const g = goodOnce();
    const v = applied(g, "no-blur.json", (s) => void (s.sources[0].blur = []));
    const r = check(g.specPa, g.f.clipsDir, v.out);
    expectFail(r, "FAIL blur test-cut");
  });

  ffTest("(5) FAIL cut: source 0-3 s played straight through the same crop and pad", () => {
    const g = goodOnce();
    const out = tmp("straight");
    ff([
      "-i",
      g.f.clipFile,
      "-vf",
      "setpts=PTS-STARTPTS,fps=30,crop=360:488:0:80,pad=360:640:0:76:color=0xFFFFFF,format=yuv420p",
      "-an",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      path.join(out, "test-cut.mp4"),
    ]);
    const r = check(g.specPa, g.f.clipsDir, out);
    expectFail(r, "FAIL cut test-cut");
  });

  ffTest("(6) FAIL shape: fps on the good output retimed to 25 fps (75 frames, 25/1)", () => {
    const g = goodOnce();
    const out = tmp("fps25");
    ff(["-i", path.join(g.out, "test-cut.mp4"), "-vf", "setpts=N/25/TB", "-r", "25", "-an", "-c:v", "libx264", "-pix_fmt", "yuv420p", path.join(out, "test-cut.mp4")]);
    const r = check(g.specPa, g.f.clipsDir, out);
    expectFail(r, "FAIL shape: fps test-cut");
    expect(r.out).not.toContain("FAIL shape: frames");
  });

  ffTest("(7) FAIL bars: output padded without the crop", () => {
    const g = goodOnce();
    const out = tmp("nocrop-pad");
    ff([
      "-i",
      g.f.clipFile,
      "-vf",
      "setpts=PTS-STARTPTS,fps=30,pad=360:640:0:36:color=0xFFFFFF,format=yuv420p",
      "-frames:v",
      "75",
      "-an",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      path.join(out, "test-cut.mp4"),
    ]);
    const r = check(g.specPa, g.f.clipsDir, out);
    expectFail(r, "FAIL bars test-cut");
  });

  ffTest("(14) FAIL flat-source: a variant without the cut plays 1.4-2.1 with a box at 1.5-2.0 (only magenta under it)", () => {
    const g = goodOnce();
    const v = applied(g, "flat.json", (s) => {
      s.sources[0].cut = [];
      s.sources[0].blur = [{ from: 1.5, to: 2, x: 20, y: 100, w: 160, h: 120, hides: "made-up test plate" }];
      s.videos[0].beats = [{ n: 1, clip: "first", dur: 0.7, pieces: [{ src: "a", from: 1.4, to: 2.1 }] }];
    });
    const r = check(v.spec, g.f.clipsDir, v.out);
    expectFail(r, "FAIL flat-source test-cut");
  });

  ffTest("(15) FAIL shape: frames on an output one frame short", () => {
    const g = goodOnce();
    const out = tmp("short");
    ff(["-i", path.join(g.out, "test-cut.mp4"), "-frames:v", "74", "-an", "-c:v", "libx264", "-pix_fmt", "yuv420p", path.join(out, "test-cut.mp4")]);
    const r = check(g.specPa, g.f.clipsDir, out);
    expectFail(r, "FAIL shape: frames test-cut");
  });

  ffTest("(16) refuses source-changed", () => {
    const g = goodOnce();
    const bad = variant(g, "changed.json", (s) => void (s.sources[0].sha256 = "ab".repeat(32)));
    expectRefused(check(bad, g.f.clipsDir, g.out), "source-changed");
  });

  ffTest("(17) refuses output-missing, spec-invalid and source-missing", () => {
    const g = goodOnce();
    expectRefused(check(g.specPa, g.f.clipsDir, tmp("empty-out")), "output-missing");
    const badJson = path.join(g.f.root, "bad.json");
    fs.writeFileSync(badJson, "{ not json");
    expectRefused(check(badJson, g.f.clipsDir, g.out), "spec-invalid");
    const missing = variant(g, "missing.json", (s) => void (s.sources[0].file = "gone.mp4"));
    expectRefused(check(missing, g.f.clipsDir, g.out), "source-missing");
  });

  ffTest("(18) refuses nothing-to-check for videos: [] and for beats: []", () => {
    const g = goodOnce();
    const noVideos = variant(g, "no-videos.json", (s) => void (s.videos = []));
    expectRefused(check(noVideos, g.f.clipsDir, g.out), "nothing-to-check");
    const noBeats = variant(g, "no-beats.json", (s) => void (s.videos[0].beats = []));
    expectRefused(check(noBeats, g.f.clipsDir, g.out), "nothing-to-check");
  });

  ffTest("(19) refuses usage for --only naming no slug and for a missing --spec", () => {
    const g = goodOnce();
    expectRefused(check(g.specPa, g.f.clipsDir, g.out, ["--only", "nope"]), "usage");
    expectRefused(runCheckCli(["check", "--clips", g.f.clipsDir, "--out", g.out]), "usage");
  });

  ffTest("(20) FAIL cut: apply and check of the leak variant (cut from 1.52, the still at 1.519)", () => {
    const g = goodOnce();
    const v = applied(g, "leak.json", (s) => {
      s.sources[0].cut[0].from = 1.52;
      s.videos[0].beats[0].pieces[1] = { src: "a", still: 1.519, sec: 0.5 };
    });
    const r = check(v.spec, g.f.clipsDir, v.out);
    expectFail(r, "FAIL cut test-cut");
  });

  ffTest("(21) FAIL crop: buildGraph's graph with the crop offset set to 0, run by the test", () => {
    const g = goodOnce();
    const spec = clone(JSON.parse(fs.readFileSync(g.specPa, "utf8")) as ClipEditSpec);
    const gr = buildGraph(spec, spec.videos[0]);
    const s0 = spec.sources[0];
    const ct = spec.output.crop_top;
    const planted = gr.graph.replace(`crop=${s0.width}:${s0.height - ct}:0:${ct}`, `crop=${s0.width}:${s0.height - ct}:0:0`);
    if (planted === gr.graph) throw new Error("the crop offset was not planted");
    const out = tmp("crop0");
    ff(["-i", g.f.clipFile, "-filter_complex", planted, "-map", `[${gr.outLabel}]`, "-map_metadata", "-1", "-an", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart", path.join(out, "test-cut.mp4")]);
    const r = check(g.specPa, g.f.clipsDir, out);
    expectFail(r, "FAIL crop test-cut");
  });

  ffTest("(22) FAIL still: apply of spec-pa with the still at 0.667, checked against spec-pa", () => {
    const g = goodOnce();
    const v = applied(g, "early.json", (s) => void (s.videos[0].beats[0].pieces[1] = { src: "a", still: 0.667, sec: 0.5 }));
    const r = check(g.specPa, g.f.clipsDir, v.out);
    expectFail(r, "FAIL still test-cut");
  });

  ffTest("(23) writes nothing: names and file contents of <out>, the spec folder and the clips folder are the same before and after test 2's check", () => {
    const g = goodOnce();
    const names = list(g.f.root);
    const before = [snapshot(g.f.root), snapshot(g.out), snapshot(g.f.clipsDir)];
    const r = check(g.specPa, g.f.clipsDir, g.out);
    expect(r.code).toBe(0);
    expect(list(g.f.root)).toEqual(names);
    expect([snapshot(g.f.root), snapshot(g.out), snapshot(g.f.clipsDir)]).toEqual(before);
  });

  ffTest("(24) FAIL cut: unproven, the cut of a played source has no prove_absent", () => {
    const g = goodOnce();
    const spec = variant(g, "unproven.json", (s) => void delete s.sources[0].cut[0].prove_absent);
    expectFail(check(spec, g.f.clipsDir, g.out), "FAIL cut: unproven test-cut", 1);
  });

  ffTest("(25) FAIL cut: empty-window, a prove_absent window with no native frame", () => {
    const g = goodOnce();
    for (const [name, win] of [["narrow.json", { from: 1.551, to: 1.552 }], ["past-end.json", { from: 50, to: 51 }]] as const) {
      const spec = variant(g, name, (s) => void (s.sources[0].cut[0].prove_absent = { ...win }));
      expectFail(check(spec, g.f.clipsDir, g.out), "FAIL cut: empty-window test-cut", 1);
    }
  });

  ffTest("(26) FAIL cut: short-read, the output one frame short", () => {
    const g = goodOnce();
    const out = tmp("short-cut");
    ff(["-i", path.join(g.out, "test-cut.mp4"), "-frames:v", "74", "-an", "-c:v", "libx264", "-pix_fmt", "yuv420p", path.join(out, "test-cut.mp4")]);
    expectFail(check(g.specPa, g.f.clipsDir, out), "FAIL cut: short-read test-cut");
  });

  ffTest("(27) FAIL shape: codec, one planted mp4 not h264 and one not yuv420p", () => {
    const g = goodOnce();
    for (const enc of [["-c:v", "mpeg4", "-pix_fmt", "yuv420p"], ["-c:v", "libx264", "-pix_fmt", "yuv444p"]]) {
      const out = tmp("codec");
      ff(["-i", path.join(g.out, "test-cut.mp4"), "-an", ...enc, path.join(out, "test-cut.mp4")]);
      expectFail(check(g.specPa, g.f.clipsDir, out), "FAIL shape: codec test-cut");
    }
  });

  ffTest("(28) FAIL shape: size, another size with the same frame count", () => {
    const g = goodOnce();
    const out = planted(g, "scale=320:568");
    expectFail(check(g.specPa, g.f.clipsDir, out), "FAIL shape: size test-cut", 1);
  });

  ffTest("(29) FAIL shape: audio, a silent track added to the good video", () => {
    const g = goodOnce();
    const out = tmp("audio");
    ff(["-i", path.join(g.out, "test-cut.mp4"), "-f", "lavfi", "-i", "anullsrc=r=44100:cl=mono", "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-shortest", path.join(out, "test-cut.mp4")]);
    expectFail(check(g.specPa, g.f.clipsDir, out), "FAIL shape: audio test-cut", 1);
  });

  ffTest("(30) FAIL bars: a flat band of the wrong colour (the mean test)", () => {
    const g = goodOnce();
    const out = planted(g, "drawbox=x=0:y=0:w=iw:h=60:color=0xE0E0E0:t=fill,drawbox=x=0:y=580:w=iw:h=60:color=0xE0E0E0:t=fill");
    expectFail(check(g.specPa, g.f.clipsDir, out), "FAIL bars test-cut", 1);
  });

  ffTest("(31) FAIL bars: one band pixel a few levels off, the row mean within 2 (the flat test)", () => {
    const g = goodOnce();
    const out = planted(g, "drawbox=x=100:y=10:w=1:h=1:color=0xF8F8F8:t=fill");
    expectFail(check(g.specPa, g.f.clipsDir, out), "FAIL bars test-cut", 1);
  });

  ffTest("(32) FAIL crop: crop offset 28, 8 or more from rows crop_top.. (11.2) but nearer them than rows 0.. (15.9)", () => {
    const g = goodOnce();
    expectFail(check(g.specPa, g.f.clipsDir, cropAt(g, 28)), "FAIL crop test-cut");
  });

  ffTest("(33) FAIL crop: rows 0..32 equal the rows below crop_top, so the difference to them is not below the other", () => {
    const r = rampCase();
    expectFail(check(r.spec, r.clips, r.out), "FAIL crop test-cut", 1);
  });

  ffTest("(34) FAIL cut: the straight-through source with brightness +0.06 (best pair score about 14, between 0.5 and 20)", () => {
    const g = goodOnce();
    const out = tmp("bright");
    ff(["-i", g.f.clipFile, "-vf", "setpts=PTS-STARTPTS,fps=30,eq=brightness=0.06,crop=360:488:0:80,pad=360:640:0:76:color=0xFFFFFF,format=yuv420p", "-an", "-c:v", "libx264", "-pix_fmt", "yuv420p", path.join(out, "test-cut.mp4")]);
    expectFail(check(g.specPa, g.f.clipsDir, out), "FAIL cut test-cut");
  });

  ffTest("(35) a truncated output (10 frames) is an error line with no summary", () => {
    const g = goodOnce();
    const out = tmp("ten");
    ff(["-i", path.join(g.out, "test-cut.mp4"), "-frames:v", "10", "-an", "-c:v", "libx264", "-pix_fmt", "yuv420p", path.join(out, "test-cut.mp4")]);
    const r = check(g.specPa, g.f.clipsDir, out);
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/^clip-edit check: error: /);
    expect(r.out).toBe("");
    expect(r.err).not.toContain("videos=");
  });

  ffTest("(36) mixed: check on the good output exits 0 with fail=0; PASS blur, cut and still among the six parts, 8 lines", () => {
    const g = mixedOnce();
    const r = check(g.f.specPath, g.f.clipsDir, g.out);
    expectPass(r, "mixed-cut", ["shape", "blur", "cut", "bars", "crop", "still"]);
    expect(r.out).not.toContain("zoom");
  });

  ffTest("(37) mixed FAIL crop: an output applied with the second source's crop_top set to the first source's (80)", () => {
    const g = mixedOnce();
    const s = clone(g.f.spec);
    s.sources[1].crop_top = s.sources[0].crop_top;
    const out = appliedTo(g.f, specAt(g.f, "crop-80.json", s), "mixed-crop80");
    expectFail(check(g.f.specPath, g.f.clipsDir, out), "FAIL crop mixed-cut");
  });

  ffTest("(38) mixed FAIL blur: an output applied with blur: [] on the second source", () => {
    const g = mixedOnce();
    const s = clone(g.f.spec);
    s.sources[1].blur = [];
    const out = appliedTo(g.f, specAt(g.f, "no-blur.json", s), "mixed-noblur");
    const r = check(g.f.specPath, g.f.clipsDir, out);
    expectFail(r, "FAIL blur mixed-cut", 1);
    expect(r.out).toContain("PASS crop mixed-cut\n"); // the source's own crop_top (0) reads right
  });

  ffTest("(39) mixed FAIL cut: an output that plays the second source straight through its cut", () => {
    // The window is bands: it is found only when the cut part reads with the second source's own crop
    const g = mixedOnce();
    const out = tmp("mixed-straight");
    ff([
      "-i",
      path.join(g.f.clipsDir, "sound.mp4"),
      "-vf",
      "setpts=PTS-STARTPTS,fps=30,crop=240:400:0:0,scale=360:600,pad=360:640:0:20:color=0xFFFFFF,format=yuv420p",
      "-frames:v",
      "90",
      "-an",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      path.join(out, "mixed-cut.mp4"),
    ]);
    expectFail(check(g.f.specPath, g.f.clipsDir, out), "FAIL cut mixed-cut");
  });

  ffTest("(40) mixed FAIL still: an output applied with the held frame of the second source moved (1.2 s to 1.3 s)", () => {
    const g = mixedOnce();
    const s = clone(g.f.spec);
    s.videos[0].beats[1].pieces[1] = { src: "sound", still: 1.3, sec: 0.5 };
    const out = appliedTo(g.f, specAt(g.f, "moved-still.json", s), "mixed-still");
    const r = check(g.f.specPath, g.f.clipsDir, out);
    expectFail(r, "FAIL still mixed-cut", 1);
  });

  ffTest("(41) zoom: check on the good output exits 0 with PASS zoom (9 lines); an output applied without zoom_to fails on zoom alone", () => {
    const g = zoomOnce();
    const r = check(g.spec, g.f.clipsDir, g.out);
    expectPass(r, "zoom-cut", ["shape", "blur", "cut", "bars", "crop", "still", "zoom"]);
    const s = clone(g.f.spec);
    delete (s.videos[0].beats[0].pieces[0] as { zoom_to?: number }).zoom_to;
    const out = appliedTo(g.f, specAt(g.f, "no-zoom.json", s), "zoom-none");
    expectFail(check(g.spec, g.f.clipsDir, out), "FAIL zoom zoom-cut", 1);
  });

  ffTest("(42) zoom on a source with a band and crop_top 110: the band is gone in the first and the last frame; PASS crop, bars and zoom; an output applied with crop_top 0 fails on crop", () => {
    const g = zoomOnce();
    const f = g.f;
    const bandSha = sha(path.join(f.clipsDir, "zoom-band.mp4"));
    const s = zoomSpec(bandSha, 1.12, 1, "band-zoom");
    s.sources[0] = { id: "z", file: "zoom-band.mp4", sha256: bandSha, width: 360, height: 590, crop_top: 110, blur: [], cut: [] };
    const spec = specAt(f, "band-zoom.json", s);
    const out = appliedTo(f, spec, "band-zoom");
    const mp4 = path.join(out, "band-zoom.mp4");
    for (const n of [0, 29]) {
      const rgb = spawnSync(resolveSystemFfmpeg(), ["-v", "error", "-i", mp4, "-an", "-vf", `trim=start_frame=${n}:end_frame=${n + 1},format=rgb24`, "-f", "rawvideo", "-"], {
        maxBuffer: 64 * 1024 * 1024,
      }).stdout as Buffer;
      expect(rgb.length).toBe(360 * 640 * 3);
      let green = 0;
      let padMin = 255;
      for (let px = 0; px < 360 * 640; px++) {
        const red = rgb[3 * px];
        const grn = rgb[3 * px + 1];
        const blu = rgb[3 * px + 2];
        if (grn - red > 100 && grn - blu > 100) green++;
        const row = Math.floor(px / 360);
        if (row < 80 - 16 || row >= 560 + 16) padMin = Math.min(padMin, red, grn, blu);
      }
      expect(green).toBe(0);
      expect(padMin).toBeGreaterThanOrEqual(240);
    }
    expectPass(check(spec, f.clipsDir, out), "band-zoom", ["shape", "blur", "cut", "bars", "crop", "still", "zoom"]);
    const flatCrop = clone(s);
    flatCrop.sources[0].crop_top = 0;
    const out0 = appliedTo(f, specAt(f, "band-zoom-0.json", flatCrop), "band-zoom0");
    expectFail(check(spec, f.clipsDir, out0), "FAIL crop band-zoom");
  });

  ffTest("(43) zoom-flat: check on a cut of a one-colour source with a zoom piece exits 1 with FAIL zoom", () => {
    const g = zoomOnce();
    const f = g.f;
    const flatSha = sha(path.join(f.clipsDir, "flat.mp4"));
    const s = zoomSpec(flatSha, 1.12, 1, "flat-cut");
    s.sources[0].file = "flat.mp4";
    const spec = specAt(f, "flat.json", s);
    const out = appliedTo(f, spec, "flat-cut");
    expectFail(check(spec, f.clipsDir, out), "FAIL zoom flat-cut", 1);
  });

  ffTest("(44) zoom FAIL: an output zoomed from its first frame (1.12 held for the whole piece)", () => {
    const g = zoomOnce();
    const out = tmp("zoom-held");
    // 400x536 is the size apply gives this picture at zoom 1.12; the cut is centred, the pad is apply's
    ff([
      "-i",
      g.f.clipFile,
      "-vf",
      "setpts=PTS-STARTPTS,fps=30,scale=400:536,crop=360:480:20:28,pad=360:640:0:80:color=0xFFFFFF,format=yuv420p",
      "-frames:v",
      "30",
      "-an",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      path.join(out, "zoom-cut.mp4"),
    ]);
    const r = check(g.spec, g.f.clipsDir, out);
    expect(r.out).toContain("PASS shape zoom-cut\n");
    expectFail(r, "FAIL zoom zoom-cut");
  });

  // ── the ai-clip source kind: the check verb follows the spend record (A57) ──────────────────

  /** The --spend arguments of a call, one pair for each file. */
  function spendArgs(files: string[]): string[] {
    return files.flatMap((p) => ["--spend", p]);
  }
  function appliedAi(f: AiFixture, spec: string, spend: string[], name: string): string {
    const out = tmp(name);
    const r = runCli(["apply", "--spec", spec, "--clips", f.clipsDir, "--intake", f.intakeDir, "--out", out, ...spendArgs(spend), "--clip-look", f.lookDir]);
    if (r.code !== 0) throw new Error(`the apply of ${name} failed: ${r.err}`);
    return out;
  }
  /** check of a spec with ai-clip sources: the spend record and the look folder of the fixture, then `extra`. */
  function checkAi(g: { f: AiFixture; spend: string }, spec: string, out: string, extra: string[] = []) {
    return check(spec, g.f.clipsDir, out, [...spendArgs([g.spend]), "--clip-look", g.f.lookDir, ...extra]);
  }
  /** A refusal of check: exit 2, one line with the code, no PASS line. */
  function refusedBySpend(r: { code: number; out: string; err: string }, code: string): void {
    expect(r.code).toBe(2);
    expect(r.out).toBe("");
    expect(r.err.split("\n").filter((l) => l !== "")).toEqual([expect.stringMatching(new RegExp(`^${code}: `))]);
  }

  let aiGood: { f: AiFixture; spend: string; out: string } | null = null;
  /** The ai-mixed fixture (makeAiMixedFixture says what it holds) with a good apply of its spec,
   *  made with --spend of one made-up outcome line. */
  function aiOnce(): { f: AiFixture; spend: string; out: string } {
    if (!aiGood) {
      const f = makeAiMixedFixture();
      fixtures.push(f);
      const spend = writeLines(f.spendDir, "record.jsonl", [outcomeLine(f.aiSha256)]);
      aiGood = { f, spend, out: appliedAi(f, f.specPath, [spend], "ai-good") };
    }
    return aiGood;
  }

  let asTakeGood: { spec: string; out: string } | null = null;
  /** The AI clip listed as a recorded take (an intake record written by hand), cut without --spend:
   *  the take's crop (output.crop_top, 80) is taken on it. */
  function asTakeOnce(): { spec: string; out: string } {
    if (!asTakeGood) {
      const { f } = aiOnce();
      const s = clone(f.spec);
      const ai = s.sources[1] as unknown as Record<string, unknown>;
      delete ai.kind;
      delete ai.attempt_id;
      writeTakeFiles(f.intakeDir, "ai.mp4", f.clipOf.ai, f.aiSha256);
      const spec = specAt(f, "as-take.json", s);
      asTakeGood = { spec, out: appliedAi(f, spec, [], "ai-as-take") };
    }
    return asTakeGood;
  }

  ffTest("(45) ai-mixed: check with --spend on the good output exits 0 with fail=0 and PASS zoom among the seven parts (9 lines); the record file is only read", () => {
    const g = aiOnce();
    const text = fs.readFileSync(g.spend, "utf8");
    const r = checkAi(g, g.f.specPath, g.out);
    expectPass(r, "ai-mixed", ["shape", "blur", "cut", "bars", "crop", "still", "zoom"]);
    expect(fs.readFileSync(g.spend, "utf8")).toBe(text);
  });

  ffTest("(46) check refuses spend-hash-mismatch: one hex character of the outcome line's file_sha256 changed in a copy of the record; also spend-not-video and not-in-spend (another attempt id, another status, kind attempt), each one line and no PASS line", () => {
    const g = aiOnce();
    const look = ["--clip-look", g.f.lookDir];
    const line = outcomeLine(g.f.aiSha256);
    const hash = line.file_sha256 as string;
    const changed = writeLines(g.f.spendDir, "changed.jsonl", [{ ...line, file_sha256: `${hash.slice(0, -1)}${hash.endsWith("0") ? "1" : "0"}` }]);
    expect(changed).not.toBe(g.spend);
    refusedBySpend(check(g.f.specPath, g.f.clipsDir, g.out, [...spendArgs([changed]), ...look]), "spend-hash-mismatch");
    const still = writeLines(g.f.spendDir, "still.jsonl", [outcomeLine(g.f.aiSha256, { service: STILL_SERVICE })]);
    refusedBySpend(check(g.f.specPath, g.f.clipsDir, g.out, [...spendArgs([still]), ...look]), "spend-not-video");
    const other = writeLines(g.f.spendDir, "other.jsonl", [outcomeLine(g.f.aiSha256, { attempt_id: OTHER_ATTEMPT })]);
    refusedBySpend(check(g.f.specPath, g.f.clipsDir, g.out, [...spendArgs([other]), ...look]), "not-in-spend");
    // an outcome line of another status, and a line of kind attempt with all else fitting
    const notOk = writeLines(g.f.spendDir, "not-ok.jsonl", [outcomeLine(g.f.aiSha256, { status: "failed" })]);
    refusedBySpend(check(g.f.specPath, g.f.clipsDir, g.out, [...spendArgs([notOk]), ...look]), "not-in-spend");
    const attemptKind = writeLines(g.f.spendDir, "attempt-kind.jsonl", [outcomeLine(g.f.aiSha256, { kind: "attempt", status: "ok" })]);
    refusedBySpend(check(g.f.specPath, g.f.clipsDir, g.out, [...spendArgs([attemptKind]), ...look]), "not-in-spend");
    // the same call with the record as it was passes
    expect(check(g.f.specPath, g.f.clipsDir, g.out, [...spendArgs([changed, g.spend]), ...look]).code).toBe(0);
  });

  ffTest("(47) check without --spend on a spec with an ai-clip source is refused with spend-missing; a --spend without a file is usage", () => {
    const g = aiOnce();
    refusedBySpend(check(g.f.specPath, g.f.clipsDir, g.out), "spend-missing"); // before the clip look: no --clip-look here either
    expectRefused(check(g.f.specPath, g.f.clipsDir, g.out, ["--spend"]), "usage");
  });

  ffTest("(48) check with --spend on a spec that lists the AI clip file as a recorded-clip source is refused with ai-as-recorded", () => {
    const g = aiOnce();
    const t = asTakeOnce();
    refusedBySpend(check(t.spec, g.f.clipsDir, t.out, spendArgs([g.spend])), "ai-as-recorded");
    // without --spend the intake folder is trusted: the output cut as a take passes with its own spec
    expect(check(t.spec, g.f.clipsDir, t.out).code).toBe(0);
  });

  ffTest("(49) FAIL crop: the ai-mixed spec checked on an output in which the AI clip was cut with the recorded source's crop", () => {
    const g = aiOnce();
    const t = asTakeOnce();
    expectFail(checkAi(g, g.f.specPath, t.out), "FAIL crop ai-mixed");
  });

  ffTest("(50) check holds an ai-clip source that --only leaves unused to the spend rule", () => {
    const g = aiOnce();
    const s = clone(g.f.spec);
    const takeOnly = clone(s).videos[0];
    takeOnly.slug = "take-only";
    takeOnly.beats = [takeOnly.beats[0]];
    s.videos.push(takeOnly);
    const spec = specAt(g.f, "two.json", s);
    refusedBySpend(check(spec, g.f.clipsDir, g.out, ["--only", "take-only"]), "spend-missing");
    const other = writeLines(g.f.spendDir, "take-only-other.jsonl", [outcomeLine(g.f.aiSha256, { attempt_id: OTHER_ATTEMPT })]);
    refusedBySpend(check(spec, g.f.clipsDir, g.out, [...spendArgs([other]), "--only", "take-only"]), "not-in-spend");
    // check still takes no --intake
    expectRefused(check(g.f.specPath, g.f.clipsDir, g.out, ["--intake", g.f.intakeDir]), "usage");
  });

  ffTest("(51) check with a missing --spend file is refused with spend-unreadable, also for a spec with no ai-clip source", () => {
    const g = aiOnce();
    refusedBySpend(check(g.f.specPath, g.f.clipsDir, g.out, spendArgs([path.join(g.f.spendDir, "gone.jsonl")])), "spend-unreadable");
    const b = goodOnce();
    const out = tmp("spend-no-ai");
    refusedBySpend(check(b.specPa, b.f.clipsDir, b.out, spendArgs([path.join(out, "gone.jsonl")])), "spend-unreadable");
  });

  // ── the order of the spend codes is over all ai-clip sources of the spec ───────────────────

  /** check of twoAiSpec on the good ai-mixed output (ai2 is played by no piece) with a record of
   *  `lines(sha256 of the AI clip)`. */
  function checkTwoAi(name: string, lines: (aiSha: string) => unknown[]) {
    const g = aiOnce();
    const spec = specAt(g.f, "two-ai.json", twoAiSpec(g.f.sha256, g.f.aiSha256));
    const record = writeLines(g.f.spendDir, `${name}.jsonl`, lines(g.f.aiSha256));
    return { g, spec, r: check(spec, g.f.clipsDir, g.out, [...spendArgs([record]), "--clip-look", g.f.lookDir]) };
  }
  const WRONG_SHA = "ef".repeat(32);

  ffTest("(52) check, two ai-clip sources, the first with a wrong hash and the second with an attempt id in no line: not-in-spend, naming the second", () => {
    const { r } = checkTwoAi("two-a", () => [outcomeLine(WRONG_SHA)]);
    expect(r.err).toBe("not-in-spend: source ai2 has no outcome line of status ok for its attempt_id in --spend\n");
    expect(r.code).toBe(2);
    expect(r.out).toBe("");
  });

  ffTest("(53) check, two ai-clip sources, the first with the line of a still service and the second with a wrong hash: spend-not-video, naming the first", () => {
    const { r } = checkTwoAi("two-b", (aiSha) => [outcomeLine(aiSha, { service: STILL_SERVICE }), outcomeLine(WRONG_SHA, { attempt_id: OTHER_ATTEMPT })]);
    expect(r.err).toBe("spend-not-video: source ai has no outcome line of status ok of a service of the AI video group in --spend\n");
    expect(r.code).toBe(2);
    expect(r.out).toBe("");
  });

  ffTest("(54) check, two ai-clip sources, both with a wrong hash: spend-hash-mismatch, naming the first; with both lines right the check passes", () => {
    const { g, spec, r } = checkTwoAi("two-c", () => [outcomeLine(WRONG_SHA), outcomeLine(WRONG_SHA, { attempt_id: OTHER_ATTEMPT })]);
    expect(r.err).toBe("spend-hash-mismatch: source ai has no outcome line of status ok with the sha256 of the clip file in --spend\n");
    expect(r.code).toBe(2);
    expect(r.out).toBe("");
    const right = writeLines(g.f.spendDir, "two-right.jsonl", [outcomeLine(g.f.aiSha256), outcomeLine(g.f.aiSha256, { attempt_id: OTHER_ATTEMPT })]);
    const good = check(spec, g.f.clipsDir, g.out, [...spendArgs([right]), "--clip-look", g.f.lookDir]);
    expect(good.err).toBe("");
    expect(good.code).toBe(0);
  });

  ffTest("(55) check, two ai-clip sources, the first with the line of a still service and the second with an attempt id in no line: not-in-spend, naming the second (before spend-not-video)", () => {
    const { r } = checkTwoAi("two-d", (aiSha) => [outcomeLine(aiSha, { service: STILL_SERVICE })]);
    expect(r.err).toBe("not-in-spend: source ai2 has no outcome line of status ok for its attempt_id in --spend\n");
    expect(r.code).toBe(2);
    expect(r.out).toBe("");
  });

  // ── the clip look of an ai-clip source (A70): the gate of check, and the one verdict ───────

  /** A fixture with no video (makeAiPaperFixture): check reaches the clip look gate before it
   *  looks for the output or calls ffmpeg. The spec, the clips and the spend record are set. */
  function paper(): { f: PaperFixture; spec: string; extra: string[] } {
    const f = makeAiPaperFixture();
    fixtures.push(f);
    const spend = writeLines(f.spendDir, "record.jsonl", [outcomeLine(f.aiSha256)]);
    return { f, spec: f.specPath, extra: spendArgs([spend]) };
  }
  /** A refusal of the clip look gate in check: exit 2, the one stderr line of the code naming the source and its sha256, no part line. */
  function expectLookRefused(r: { code: number; out: string; err: string }, code: string, f: PaperFixture, id = "ai"): void {
    expect(r.code).toBe(2);
    expect(r.out).toBe("");
    expect(r.err.split("\n").filter((l) => l !== "")).toEqual([expect.stringMatching(new RegExp(`^${code}: source ${id} sha256=${f.aiSha256}`))]);
    expect(r.err).not.toContain("PASS");
    expect(r.err).not.toContain("output-missing");
  }

  test("(58c) A70 hand-written clip-look/2 records of the current version that break the reference rule refuse clip-not-looked", () => {
    const { f, spec, extra } = paper();
    const all = { C1: "yes", C2: "yes", C3: "yes", C4: "yes", C5: "yes", C6: "yes", C7: "yes" };
    const hostile: [string, Record<string, unknown>][] = [
      ["na on C3 with a place reference", { place: "car-park", place_ref_sha256: "ab".repeat(32), answers: { ...all, C3: "na" } }],
      ["na on C7 with a place reference", { place: "car-park", place_ref_sha256: "ab".repeat(32), answers: { ...all, C7: "na" } }],
      ["na on C6 with a person", { people: ["p1"], cast_ref_sha256: { p1: "cd".repeat(32) }, answers: { ...all, C6: "na" } }],
      ["place car-park with no place reference", { place: "car-park" }],
      ["no film", { film: "" }],
      ["people that are not a list", { people: "p1" }],
    ];
    for (const [named, over] of hostile) {
      writeClipLook(f.lookDir, f.aiSha256, over);
      const r = check(spec, f.clipsDir, f.outDir, [...extra, "--clip-look", f.lookDir]);
      expect([named, r.code]).toEqual([named, 2]);
      expect([named, r.out]).toEqual([named, ""]);
      expect(r.err.split("\n").filter((l) => l !== "")).toEqual([expect.stringMatching(/^clip-not-looked: source ai sha256=/)]);
    }
  });

  test("(56) A70 check without --clip-look on a spec with an ai-clip source is refused with clip-not-looked before any part line is printed", () => {
    const { f, spec, extra } = paper();
    expectLookRefused(check(spec, f.clipsDir, f.outDir, extra), "clip-not-looked", f);
  });

  test("(57) A70 check with a --clip-look folder that holds no passing record for the source is refused with clip-not-looked; also a folder that does not exist", () => {
    const { f, spec, extra } = paper();
    expect(fs.readdirSync(f.lookDir)).toEqual([]);
    expectLookRefused(check(spec, f.clipsDir, f.outDir, [...extra, "--clip-look", f.lookDir]), "clip-not-looked", f);
    expectLookRefused(check(spec, f.clipsDir, f.outDir, [...extra, "--clip-look", path.join(f.root, "gone-look")]), "clip-not-looked", f);
  });

  test("(58) A70 check with a stale record is refused with clip-look-stale; a passing record lets check go on to output-missing", () => {
    const { f, spec, extra } = paper();
    writeClipLook(f.lookDir, f.aiSha256, { checklist_version: "000000000000" });
    expectLookRefused(check(spec, f.clipsDir, f.outDir, [...extra, "--clip-look", f.lookDir]), "clip-look-stale", f);
    writeClipLook(f.lookDir, f.aiSha256);
    const past = check(spec, f.clipsDir, f.outDir, [...extra, "--clip-look", f.lookDir]);
    expectRefused(past, "output-missing"); // the gate passed: the mp4 is looked for next
  });

  test("(58b) A70 check with a clip-look/1 record (the four lines of ticket 8a) is refused with clip-look-stale; no part line, no ffmpeg run", () => {
    const { f, spec, extra } = paper();
    const before = list(f.outDir);
    writeClipLook(f.lookDir, f.aiSha256, { schema: "clip-look/1", answers: { C1: "yes", C2: "yes", C4: "yes", C5: "yes" } });
    const r = check(spec, f.clipsDir, f.outDir, [...extra, "--clip-look", f.lookDir]);
    expect(r.code).toBe(2);
    expect(r.out).toBe("");
    expect(r.err.split("\n").filter((l) => l !== "")).toEqual([expect.stringMatching(/^clip-look-stale: source ai sha256=/)]);
    // the record holds the current checklist version: the detail names the old schema, and no version
    expect(r.err).toContain(`clip-look-stale: source ai sha256=${f.aiSha256}: its clip look record is of the old schema clip-look/1, this code reads clip-look/2; look at the clip again and ack it under the current lines\n`);
    expect(r.err).not.toContain(CLIP_CHECKLIST_VERSION);
    expect(r.err).not.toContain("PASS");
    expect(list(f.outDir)).toEqual(before);
    // a record of the current lines under the old version of the four lines is stale the same way
    const four = checklistVersion(
      ["No car door or other moving part touches another car, a pillar or a wall in any frame.", "Each car keeps the colour and body the film spec gives it in every frame.", "No logo, badge, readable text or readable licence plate shows, and no real person is shown, in any frame.", "Every car body stays whole in every frame: nothing shows through it and no part is missing."].map(
        (text, i) => ({ id: ["C1", "C2", "C4", "C5"][i], text, na: "car-only" as const }),
      ),
    );
    writeClipLook(f.lookDir, f.aiSha256, { checklist_version: four });
    expect(check(spec, f.clipsDir, f.outDir, [...extra, "--clip-look", f.lookDir]).err).toMatch(/^clip-look-stale: /);
  });

  test("(59) A70 one verdict: apply and check call checkClipLook once per ai-clip source, in spec order; a spec with recorded-clip sources only calls it not once", () => {
    const { f, spec, extra } = paper();
    writeClipLook(f.lookDir, f.aiSha256);
    const spy = jest.spyOn(clipLook, "checkClipLook");
    try {
      runCli(["apply", "--spec", spec, "--clips", f.clipsDir, "--intake", f.intakeDir, "--out", f.outDir, ...extra, "--clip-look", f.lookDir]);
      expect(spy.mock.calls).toEqual([[f.lookDir, f.aiSha256]]);
      spy.mockClear();
      check(spec, f.clipsDir, f.outDir, [...extra, "--clip-look", f.lookDir]);
      expect(spy.mock.calls).toEqual([[f.lookDir, f.aiSha256]]);
      spy.mockClear();
      // two ai-clip sources: called for each, in spec order (the spend record is right for both)
      const two = twoAiSpec(f.sha256, f.aiSha256);
      const twoPath = specAt(f, "two-ai.json", two);
      const both = writeLines(f.spendDir, "both.jsonl", [outcomeLine(f.aiSha256), outcomeLine(f.aiSha256, { attempt_id: OTHER_ATTEMPT })]);
      check(twoPath, f.clipsDir, f.outDir, [...spendArgs([both]), "--clip-look", f.lookDir]);
      expect(spy.mock.calls).toEqual([
        [f.lookDir, f.aiSha256],
        [f.lookDir, f.aiSha256],
      ]);
      spy.mockClear();
      // a spec with a recorded take only: the verdict is not asked
      const takeOnly = clone(f.spec);
      takeOnly.sources = [takeOnly.sources[0]];
      takeOnly.videos[0].beats = [takeOnly.videos[0].beats[0]];
      check(specAt(f, "take-only.json", takeOnly), f.clipsDir, f.outDir);
      expect(spy.mock.calls).toEqual([]);
    } finally {
      spy.mockRestore();
    }
  });
});
