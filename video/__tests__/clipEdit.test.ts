/**
 * Row A41-clip-cut — clip:edit tests. Real system ffmpeg on a small clip made at test time:
 * a fake ffmpeg cannot show frame counts or blur. Tests that need it are skipped, with the
 * reason in the name, when it is missing.
 */

import { spawnSync } from "child_process";
import * as crypto from "crypto";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import { buildGraph, buildManifest, filterNames, pixelShape, runCli, validateSpec, zoomAt, type ClipEditSpec } from "../clipEdit";
import { runCli as runIntakeCli } from "../clipIntake";
import * as clipLook from "../clipLook";
import { CLIP_LINES, checklistVersion } from "../clipLook";
import {
  AI_ATTEMPT,
  OTHER_ATTEMPT,
  STILL_SERVICE,
  VIDEO_SERVICE,
  aiMixedSpec,
  fixtureSpec,
  makeAiMixedFixture,
  makeAiPaperFixture,
  makeEditFixture,
  makeMixedFixture,
  makeSecondTake,
  makeSource,
  makeZoomFixture,
  mixedSpec,
  openChecklist,
  outcomeLine,
  passingClipLook,
  readyChecklist,
  twoAiSpec,
  twoTakeSpec,
  writeChecklist,
  writeClipLook,
  writeLines,
  writeTakeFiles,
  zoomSpec,
  type AiFixture,
  type EditFixture,
  type PaperFixture,
  type SpecFixture,
  type TestChecklist,
} from "../clipEditFixture";
import { hasSystemFfmpeg, resolveSystemFfmpeg } from "../contactSheet";
import * as contactSheet from "../contactSheet";

jest.setTimeout(120000);

const SHA = "ab".repeat(32);
const made: string[] = [];
const fixtures: EditFixture[] = [];

function fixture(): EditFixture {
  const f = makeEditFixture();
  fixtures.push(f);
  return f;
}
function mixed(): SpecFixture {
  const f = makeMixedFixture();
  fixtures.push(f);
  return f;
}
function zoomFx(): SpecFixture {
  const f = makeZoomFixture();
  fixtures.push(f);
  return f;
}
function aiMixed(): AiFixture {
  const f = makeAiMixedFixture();
  fixtures.push(f);
  return f;
}
/** The --spend arguments of a call, one pair for each file. */
function spendArgs(files: string[]): string[] {
  return files.flatMap((p) => ["--spend", p]);
}
function tmp(name: string): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), `clip-edit-${name}-`));
  made.push(d);
  return d;
}
afterAll(() => {
  for (const f of fixtures) f.cleanup();
  for (const d of made) fs.rmSync(d, { recursive: true, force: true });
});

function ffTest(name: string, fn: () => void): void {
  if (process.platform === "win32") test.skip(`${name} (win32)`, fn);
  else if (!hasSystemFfmpeg()) test.skip(`${name} (no-system-ffmpeg)`, fn);
  else test(name, fn);
}

function apply(
  f: EditFixture,
  extra: string[] = [],
  over: Partial<Record<string, string | null>> = {},
) {
  // an ai-mixed fixture names its look folder (it holds a passing record of the AI clip), unless
  // the case names its own folder (look) or none (look null)
  const look = over.look !== undefined ? over.look : "lookDir" in f ? (f.lookDir as string) : undefined;
  return runCli([
    "apply",
    "--spec",
    over.spec ?? f.specPath,
    "--clips",
    over.clips ?? f.clipsDir,
    "--intake",
    over.intake ?? f.intakeDir,
    "--out",
    over.out ?? f.outDir,
    ...(look ? ["--clip-look", look] : []),
    ...extra,
  ]);
}
function ffprobeBin(): string {
  return path.join(path.dirname(resolveSystemFfmpeg()), "ffprobe");
}
function clone(s: ClipEditSpec): ClipEditSpec {
  return JSON.parse(JSON.stringify(s)) as ClipEditSpec;
}
/** Gray bytes of output frame n. */
function frameBytes(mp4: string, n: number): Buffer {
  const r = spawnSync(
    resolveSystemFfmpeg(),
    ["-v", "error", "-i", mp4, "-vf", `trim=start_frame=${n}:end_frame=${n + 1},format=gray`, "-f", "rawvideo", "-"],
    { maxBuffer: 64 * 1024 * 1024 },
  );
  return r.stdout as Buffer;
}
/** Output frame n of a video, gray, with a filter tail on the frame. */
function outGray(mp4: string, n: number, tail = ""): Buffer {
  const r = spawnSync(
    resolveSystemFfmpeg(),
    ["-v", "error", "-i", mp4, "-an", "-vf", `trim=start_frame=${n}:end_frame=${n + 1}${tail ? `,${tail}` : ""},format=gray`, "-f", "rawvideo", "-"],
    { maxBuffer: 64 * 1024 * 1024 },
  );
  if (r.status !== 0) throw new Error(`the output read failed: ${r.stderr}`);
  return r.stdout as Buffer;
}
/** Output frame n of a video as rgb24. */
function outRgb(mp4: string, n: number): Buffer {
  return spawnSync(resolveSystemFfmpeg(), ["-v", "error", "-i", mp4, "-vf", `trim=start_frame=${n}:end_frame=${n + 1},format=rgb24`, "-f", "rawvideo", "-"], {
    maxBuffer: 64 * 1024 * 1024,
  }).stdout as Buffer;
}
/** Source frame k on apply's grid (setpts, fps), gray, with a filter tail on the frame. */
function srcGray(clip: string, fps: number, k: number, tail = ""): Buffer {
  const r = spawnSync(
    resolveSystemFfmpeg(),
    ["-v", "error", "-i", clip, "-an", "-vf", `setpts=PTS-STARTPTS,fps=${fps},trim=start_frame=${k}:end_frame=${k + 1}${tail ? `,${tail}` : ""},format=gray`, "-f", "rawvideo", "-"],
    { maxBuffer: 64 * 1024 * 1024 },
  );
  if (r.status !== 0) throw new Error(`the source read failed: ${r.stderr}`);
  return r.stdout as Buffer;
}
function mad(a: Buffer, b0: Buffer): number {
  // a source read may hold the frame more than once (the muxer pads to a constant rate): the first copy is the frame
  const b = b0.subarray(0, a.length);
  expect(b.length).toBe(a.length);
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
  return sum / a.length;
}
function ff(args: string[]): void {
  const r = spawnSync(resolveSystemFfmpeg(), ["-y", "-v", "error", ...args], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`ffmpeg failed: ${r.stderr}`);
}
function sha(file: string): string {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}
function writeSpec(f: EditFixture, name: string, s: ClipEditSpec): string {
  const p = path.join(f.root, name);
  fs.writeFileSync(p, JSON.stringify(s, null, 2) + "\n");
  return p;
}

describe("clip:edit", () => {
  ffTest("(1) apply writes the mp4, the edit record and the contact sheet; ffprobe shows h264 yuv420p 360x640 30/1 75 frames, no audio", () => {
    const f = fixture();
    const r = apply(f);
    expect(r.err).toBe("");
    expect(r.code).toBe(0);
    expect(r.out).toBe("clip-edit: wrote test-cut frames=75 sec=2.5\n");
    const mp4 = path.join(f.outDir, "test-cut.mp4");
    const p = spawnSync(
      ffprobeBin(),
      ["-v", "error", "-count_frames", "-show_entries", "stream=codec_type,codec_name,pix_fmt,width,height,r_frame_rate,avg_frame_rate,nb_read_frames", "-of", "json", mp4],
      { encoding: "utf8" },
    );
    const streams = (JSON.parse(p.stdout) as { streams: Record<string, string>[] }).streams;
    expect(streams).toHaveLength(1); // no audio stream
    expect(streams[0]).toMatchObject({
      codec_type: "video",
      codec_name: "h264",
      pix_fmt: "yuv420p",
      width: 360,
      height: 640,
      r_frame_rate: "30/1",
      avg_frame_rate: "30/1",
      nb_read_frames: "75",
    });
    const rec = JSON.parse(fs.readFileSync(path.join(f.outDir, "test-cut.edit.json"), "utf8")) as { schema: string; slug: string };
    expect(rec.schema).toBe("clip-edit-manifest/1");
    expect(rec.slug).toBe("test-cut");
    const eyeball = path.join(f.outDir, "review", "test-cut", "eyeball");
    const shaDir = fs.readdirSync(eyeball)[0];
    expect(fs.existsSync(path.join(eyeball, shaDir, "sheet.png"))).toBe(true);
    expect(fs.readdirSync(path.join(eyeball, shaDir)).filter((n) => n.startsWith("frame-"))).toHaveLength(3); // 2.5 s: one tile per second
  });

  ffTest("(3) the still frames are equal: first and last still frame differ by next to 0", () => {
    const f = fixture();
    expect(apply(f).code).toBe(0);
    const mp4 = path.join(f.outDir, "test-cut.mp4");
    // beat 1: frames 0..29 play [0,1), frames 30..44 hold the frame at 1.0 s
    const a = frameBytes(mp4, 30);
    const b = frameBytes(mp4, 44);
    const first = frameBytes(mp4, 0);
    expect(a.length).toBe(360 * 640);
    expect(b.length).toBe(a.length);
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff += Math.abs(a[i] - b[i]);
    // h264 is lossy: the repeats of one frame drift by a hair (0.012 measured), a wrong frame by far more
    expect(diff / a.length).toBeLessThan(0.1);
    // the check can fail: a playing frame differs from the held one
    let moving = 0;
    for (let i = 0; i < a.length; i++) moving += Math.abs(a[i] - first[i]);
    expect(moving / a.length).toBeGreaterThan(5);
  });

  test("(8) validateSpec gives each code for its planted fault, [] for the good spec", () => {
    const good = fixtureSpec(SHA);
    expect(validateSpec(good)).toEqual([]);
    // a piece [x, y) next to a cut [y, z) is not in the cut
    const touching = clone(good);
    touching.videos[0].beats[0].pieces[0] = { src: "a", from: 0.5, to: 1.5 };
    expect(validateSpec(touching)).toEqual([]);
    // a source crop_top of its own and a zoom piece on a source without boxes and cuts are valid
    const shaped = clone(good);
    shaped.sources[0].crop_top = 80;
    shaped.sources[0].blur = [];
    shaped.sources[0].cut = [];
    shaped.videos[0].beats[0].pieces[0] = { src: "a", from: 0, to: 1, zoom_to: 1.25 };
    expect(validateSpec(shaped)).toEqual([]);
    expect(validateSpec(mixedSpec(SHA, "cd".repeat(32)))).toEqual([]);
    expect(validateSpec(zoomSpec(SHA, 1.12, 1))).toEqual([]);

    const faults: [string, (s: ClipEditSpec) => void][] = [
      ["bad-schema", (s) => void (s.schema = "clip-edit/2")],
      ["unknown-key", (s) => void ((s as unknown as Record<string, unknown>).extra = 1)],
      ["unknown-key", (s) => void ((s.sources[0].blur[0] as unknown as Record<string, unknown>).extra = 1)],
      ["bad-number", (s) => void ((s.sources[0].blur[0] as unknown as Record<string, unknown>).x = "1,drawbox")],
      ["bad-number", (s) => void (s.output.fps = Infinity)],
      ["bad-id", (s) => void (s.sources[0].id = "A b")],
      ["bad-slug", (s) => void (s.videos[0].slug = "Bad Slug")],
      ["bad-file", (s) => void (s.sources[0].file = "../a.mp4")],
      ["bad-file", (s) => void (s.sources[0].file = "a..b.mp4")],
      ["bad-sha", (s) => void (s.sources[0].sha256 = "ABC")],
      ["src-twice", (s) => void s.sources.push(clone(s).sources[0])],
      ["slug-twice", (s) => void s.videos.push(clone(s).videos[0])],
      ["bad-output", (s) => void (s.output.width = 361)],
      ["bad-output", (s) => void (s.output.fps = 61)],
      ["bad-output", (s) => void (s.output.pad_color = "white")],
      ["bad-box", (s) => void (s.sources[0].blur[0].w = 4)],
      ["bad-box", (s) => void (s.sources[0].blur[0].x = 300)],
      ["box-above-crop", (s) => void Object.assign(s.sources[0].blur[0], { y: 10, h: 20 })],
      ["bad-time", (s) => void (s.sources[0].cut[0].to = s.sources[0].cut[0].from)],
      ["bad-time", (s) => void (s.sources[0].blur[0].from = -1)],
      ["unknown-src", (s) => void (s.videos[0].beats[0].pieces[0].src = "zz")],
      ["piece-in-cut", (s) => void (s.videos[0].beats[0].pieces[0] = { src: "a", from: 1.2, to: 2.2 })],
      ["still-in-cut", (s) => void (s.videos[0].beats[0].pieces[1] = { src: "a", still: 1.7, sec: 0.5 })],
      ["beat-order", (s) => void (s.videos[0].beats[0].n = 2)],
      ["beat-length", (s) => void (s.videos[0].beats[0].dur = 2)],
      ["content-too-tall", (s) => void (s.sources[0].height = 1708)],
      // the source crop
      ["bad-crop", (s) => void (s.sources[0].crop_top = 79)],
      ["bad-crop", (s) => void (s.sources[0].crop_top = -2)],
      ["bad-crop", (s) => void ((s.sources[0] as unknown as Record<string, unknown>).crop_top = "80")],
      ["bad-crop", (s) => void (s.sources[0].crop_top = 568)],
      // the crop of the source feeds the same two checks as output.crop_top
      ["content-too-tall", (s) => {
        s.sources[0].height = 700;
        s.sources[0].crop_top = 0;
      }],
      // also when output.crop_top is at or past the height of this source, which does not use it
      ["content-too-tall", (s) => {
        s.output.crop_top = 700;
        s.sources[0].height = 700;
        s.sources[0].crop_top = 0;
      }],
      ["box-above-crop", (s) => {
        s.sources[0].crop_top = 100; // the box sits at rows 10..30: above the source's own crop
        s.sources[0].blur[0].y = 10;
        s.sources[0].blur[0].h = 20;
      }],
      ["unknown-key", (s) => void ((s.sources[0] as unknown as Record<string, unknown>).source_kind = "ai-clip")],
      // the zoom piece
      ["zoom-on-still", (s) => void ((s.videos[0].beats[0].pieces[1] as unknown as Record<string, unknown>).zoom_to = 1.12)],
      ["bad-zoom", (s) => void ((s.videos[0].beats[0].pieces[0] as unknown as Record<string, unknown>).zoom_to = "1.12")],
      ["bad-zoom", (s) => void ((s.videos[0].beats[0].pieces[0] as unknown as Record<string, unknown>).zoom_to = 1)],
      ["bad-zoom", (s) => void ((s.videos[0].beats[0].pieces[0] as unknown as Record<string, unknown>).zoom_to = 1.26)],
      ["bad-zoom", (s) => void ((s.videos[0].beats[0].pieces[0] as unknown as Record<string, unknown>).zoom_to = 0.5)],
      ["bad-zoom", (s) => {
        s.sources[0].blur = [];
        s.sources[0].cut = [];
        s.videos[0].beats[0].pieces[0] = { src: "a", from: 0, to: 0.04, zoom_to: 1.12 }; // round(0.04*30) = 1 frame
      }],
      ["zoom-with-blur", (s) => void ((s.videos[0].beats[0].pieces[0] as unknown as Record<string, unknown>).zoom_to = 1.12)],
      ["zoom-with-cut", (s) => {
        s.sources[0].blur = [];
        s.videos[0].beats[0].pieces[0] = { src: "a", from: 0, to: 1, zoom_to: 1.12 };
      }],
    ];
    for (const [code, plant] of faults) {
      const s = clone(good);
      plant(s);
      const lines = validateSpec(s);
      expect(lines.some((l) => l.startsWith(`${code}:`))).toBe(true);
    }
  });

  test("(9) the graph holds only the allowed filter names and generated labels; a planted id and number are refused", () => {
    const spec = fixtureSpec(SHA);
    const g = buildGraph(spec, spec.videos[0]);
    const allowed = ["setpts", "split", "crop", "gblur", "overlay", "fps", "trim", "loop", "concat", "scale", "pad", "format"];
    const names = filterNames(g.graph);
    expect(names.length).toBeGreaterThan(10);
    for (const n of names) expect(allowed).toContain(n);
    const labels = [...g.graph.matchAll(/\[([^\]]*)\]/g)].map((m) => m[1]);
    expect(labels.length).toBeGreaterThan(10);
    for (const l of labels) expect(l).toMatch(/^([sk]\d+|\d+:v)$/);

    const planted = clone(spec);
    planted.sources[0].id = "a];movie=x[";
    (planted.sources[0].blur[0] as unknown as Record<string, unknown>).x = "1,drawbox";
    const lines = validateSpec(planted);
    expect(lines.some((l) => l.startsWith("bad-id:"))).toBe(true);
    expect(lines.some((l) => l.startsWith("bad-number:"))).toBe(true);
  });

  test("(10) out_start of beat k is the sum of earlier beat durs; pieces carry kind and source sha256", () => {
    const spec = fixtureSpec(SHA);
    const m = buildManifest(spec, spec.videos[0], "cd".repeat(32)) as {
      spec_sha256: string;
      beats: { n: number; out_start: number; dur: number; pieces: Record<string, unknown>[] }[];
    };
    expect(m.spec_sha256).toBe("cd".repeat(32));
    let sum = 0;
    m.beats.forEach((b, i) => {
      expect(b.out_start).toBeCloseTo(sum, 9);
      expect(b.dur).toBe(spec.videos[0].beats[i].dur);
      sum += b.dur;
      for (const p of b.pieces) {
        expect(p.kind).toBe("recorded-clip");
        expect(p.sha256).toBe(SHA);
        expect(p.source).toBe("a");
      }
    });
    expect(m.beats[1].out_start).toBeCloseTo(1.5, 9);
    expect(m.beats[0].pieces[1]).toMatchObject({ still: 1, sec: 0.5, out_start: 1 });
  });

  ffTest("(11) refusals exit 2 with nothing in --out", () => {
    const f = fixture();
    const expectRefused = (r: { code: number; out: string; err: string }, code: string, out: string) => {
      expect(r.code).toBe(2);
      expect(r.err.startsWith(`${code}:`)).toBe(true);
      expect(r.out).toBe("");
      expect(fs.readdirSync(out)).toEqual([]);
    };

    // --out inside a git work tree
    const work = tmp("work");
    fs.mkdirSync(path.join(work, ".git"));
    const inner = path.join(work, "o");
    fs.mkdirSync(inner);
    expectRefused(apply(f, [], { out: inner }), "inside-repo", inner);

    // --out a symlink into a git work tree
    if (process.platform !== "win32") {
      const linkDir = tmp("link");
      const link = path.join(linkDir, "out");
      fs.symlinkSync(inner, link);
      expectRefused(apply(f, [], { out: link }), "inside-repo", inner);
    }

    // --clips inside a git work tree (--out is outside, so the --out check is not what refuses)
    const clipsIn = path.join(work, "c");
    fs.mkdirSync(clipsIn);
    expectRefused(apply(f, [], { clips: clipsIn }), "inside-repo", f.outDir);

    // shape-mismatch: the spec source is wider than the probed clip
    const wide = clone(f.spec);
    wide.sources[0].width = 342;
    expect(validateSpec(wide)).toEqual([]);
    const widePath = path.join(f.root, "wide.json");
    fs.writeFileSync(widePath, JSON.stringify(wide));
    expectRefused(apply(f, [], { spec: widePath }), "shape-mismatch", f.outDir);

    // source-missing: the spec names a file that is not in --clips
    const missing = clone(f.spec);
    missing.sources[0].file = "gone.mp4";
    expect(validateSpec(missing)).toEqual([]);
    const missingPath = path.join(f.root, "missing.json");
    fs.writeFileSync(missingPath, JSON.stringify(missing));
    expectRefused(apply(f, [], { spec: missingPath }), "source-missing", f.outDir);

    // source-changed: the spec sha256 differs from the file
    const changed = clone(f.spec);
    changed.sources[0].sha256 = SHA;
    const changedPath = path.join(f.root, "changed.json");
    fs.writeFileSync(changedPath, JSON.stringify(changed));
    expectRefused(apply(f, [], { spec: changedPath }), "source-changed", f.outDir);

    // not-in-intake: no record for the source
    expectRefused(apply(f, [], { intake: tmp("empty-intake") }), "not-in-intake", f.outDir);

    // piece-past-end: a piece beyond the probed length
    const past = clone(f.spec);
    past.videos[0].beats[1] = { n: 2, clip: "second", dur: 6, pieces: [{ src: "a", from: 3, to: 9 }] };
    expect(validateSpec(past)).toEqual([]);
    const pastPath = path.join(f.root, "past.json");
    fs.writeFileSync(pastPath, JSON.stringify(past));
    expectRefused(apply(f, [], { spec: pastPath }), "piece-past-end", f.outDir);

    // one frame past the end of the 4.000 s source: a piece to 4.03, a still at 4.0
    const near = clone(f.spec);
    near.videos[0].beats[1] = { n: 2, clip: "second", dur: 1, pieces: [{ src: "a", from: 3.03, to: 4.03 }] };
    expect(validateSpec(near)).toEqual([]);
    const nearPath = path.join(f.root, "near.json");
    fs.writeFileSync(nearPath, JSON.stringify(near));
    expectRefused(apply(f, [], { spec: nearPath }), "piece-past-end", f.outDir);

    const still = clone(f.spec);
    still.videos[0].beats[1] = { n: 2, clip: "second", dur: 0.5, pieces: [{ src: "a", still: 4, sec: 0.5 }] };
    expect(validateSpec(still)).toEqual([]);
    const stillPath = path.join(f.root, "still.json");
    fs.writeFileSync(stillPath, JSON.stringify(still));
    expectRefused(apply(f, [], { spec: stillPath }), "piece-past-end", f.outDir);
  });

  ffTest("(14) a refusal after the first video was cut leaves nothing of the run in --out", () => {
    const f = fixture();
    const two = clone(f.spec);
    const second = clone(f.spec).videos[0];
    second.slug = "z-cut";
    two.videos.push(second);
    const twoPath = path.join(f.root, "two-fail.json");
    fs.writeFileSync(twoPath, JSON.stringify(two));
    // The means: a folder planted at the temp name of the second video, so ffmpeg cannot open
    // its output. The first video is cut by then.
    fs.mkdirSync(path.join(f.outDir, "z-cut.tmp.mp4"));
    const r = apply(f, [], { spec: twoPath });
    expect(r.code).toBe(2);
    expect(r.err.startsWith("ffmpeg-failed:")).toBe(true);
    expect(r.out).toBe("");
    expect(fs.readdirSync(f.outDir)).toEqual(["z-cut.tmp.mp4"]); // only the planted folder
  });

  test("(12) on a Linux CI run the system ffmpeg is there", () => {
    if (process.env.CI === "true" && process.platform === "linux") {
      expect(hasSystemFfmpeg()).toBe(true);
    } else {
      expect(typeof hasSystemFfmpeg()).toBe("boolean");
    }
  });

  ffTest("(13) --only writes only that slug", () => {
    const f = fixture();
    const two = clone(f.spec);
    const other = clone(f.spec).videos[0];
    other.slug = "other-cut";
    two.videos.push(other);
    const twoPath = path.join(f.root, "two.json");
    fs.writeFileSync(twoPath, JSON.stringify(two));
    const r = apply(f, ["--only", "other-cut"], { spec: twoPath });
    expect(r.err).toBe("");
    expect(r.code).toBe(0);
    expect(r.out).toBe("clip-edit: wrote other-cut frames=75 sec=2.5\n");
    const names = fs.readdirSync(f.outDir).sort();
    expect(names).toEqual(["other-cut.edit.json", "other-cut.mp4", "review"]);
  });

  test("(15) zoomAt: 1 at frame 0, zoom_to at the last frame, a quarter of the way at the middle frame of an odd N", () => {
    expect(zoomAt(0, 97, 1.12)).toBe(1);
    expect(zoomAt(96, 97, 1.12)).toBeCloseTo(1.12, 9);
    expect(zoomAt(48, 97, 1.12)).toBeCloseTo(1.03, 9);
    expect(zoomAt(15, 31, 1.25)).toBeCloseTo(1.0625, 9); // 1 + (1.25 - 1)/4, below the straight line's 1.125
    expect(zoomAt(0, 30, 1.12)).toBe(1);
    expect(zoomAt(29, 30, 1.12)).toBeCloseTo(1.12, 9);
    expect(zoomAt(1, 30, 1.12)).toBeCloseTo(1 + 0.12 / (29 * 29), 9);
  });

  test("(15b) pixelShape: 1:1 at the output width; 240x426 scaled to 360 is 640:639 and 240x428 is 1:1", () => {
    const o = { width: 360, crop_top: 80 };
    const src = (w: number, h: number, cropTop: number): ClipEditSpec["sources"][number] => ({
      id: "a",
      file: "a.mp4",
      sha256: SHA,
      width: w,
      height: h,
      crop_top: cropTop,
      blur: [],
      cut: [],
    });
    expect(pixelShape(src(360, 568, 80), o)).toBe("1:1");
    expect(pixelShape(src(240, 426, 0), o)).toBe("640:639");
    expect(pixelShape(src(240, 428, 0), o)).toBe("1:1");
    // without its own crop_top the output's is used: 240x428 crop_top 80 is 240x348 scaled, 1.5 times 348 is whole
    const noOwnCrop = (h: number): ClipEditSpec["sources"][number] => {
      const s = src(240, h, 0);
      delete s.crop_top;
      return s;
    };
    expect(pixelShape(noOwnCrop(428), o)).toBe("1:1");
    // 240x426 keeps 346 rows under the output's 80: 519 rows scaled, brought to 520
    expect(pixelShape(noOwnCrop(426), o)).toBe("520:519");
  });

  /** The graph of the fixture spec as the tool built it before the per-source shapes: the crop, the
   *  scale and the pad after the join, with the size of the first source. */
  function oldOrderGraph(o: ClipEditSpec["output"]): { graph: string; outLabel: string } {
    const ch = o.width === 360 ? 488 : 2 * Math.round((488 * o.width) / 360 / 2);
    const padTop = Math.floor((o.height - ch) / 2);
    const head = [
      "[0:v]setpts=PTS-STARTPTS[s0]",
      "[s0]split=2[s1][s2]",
      "[s2]crop=160:120:20:100,gblur=sigma=20:steps=3[s3]",
      "[s1][s3]overlay=20:100:enable='gte(t,0)*lt(t,1.5)'[s4]",
      "[s4]split=2[s5][s6]",
      "[s6]crop=160:120:180:300,gblur=sigma=20:steps=3[s7]",
      "[s5][s7]overlay=180:300:enable='gte(t,2.2)*lt(t,2.8)'[s8]",
      "[s8]fps=30[s9]",
      "[s9]split=3[k0][k1][k2]",
      "[k0]trim=start_frame=0:end_frame=30,setpts=N/30/TB[s10]",
      "[k1]trim=start_frame=30:end_frame=31,loop=loop=14:size=1,setpts=N/30/TB[s11]",
      "[k2]trim=start_frame=60:end_frame=90,setpts=N/30/TB[s12]",
      "[s10][s11][s12]concat=n=3:v=1:a=0[s13]",
      "[s13]crop=360:488:0:80[s14]",
    ];
    const tail =
      o.width === 360
        ? ["[s14]pad=360:640:0:76:color=0xFFFFFF[s15]", "[s15]format=yuv420p[s16]"]
        : [`[s14]scale=${o.width}:${ch}[s15]`, `[s15]pad=${o.width}:${o.height}:0:${padTop}:color=0xFFFFFF[s16]`, "[s16]format=yuv420p[s17]"];
    return { graph: [...head, ...tail].join(";"), outLabel: o.width === 360 ? "s16" : "s17" };
  }

  ffTest("(16) a spec without a new key gives the file of the old graph (crop, scale and pad after the join): same sha256, also scaled to 270x480", () => {
    const f = fixture();
    const tall = { ...fixtureSpec(SHA).output, width: 270, height: 480 };
    for (const o of [fixtureSpec(SHA).output, tall]) {
      const spec = clone(f.spec);
      spec.output = o;
      const p = writeSpec(f, `old-${o.width}.json`, spec);
      const out = tmp(`old-${o.width}`);
      const r = apply(f, [], { spec: p, out });
      expect(r.code).toBe(0);
      const old = path.join(f.root, `old-${o.width}.mp4`);
      const g = oldOrderGraph(o);
      ff(["-i", f.clipFile, "-filter_complex", g.graph, "-map", `[${g.outLabel}]`, "-map_metadata", "-1", "-an", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart", old]);
      expect(sha(old)).toBe(sha(path.join(out, "test-cut.mp4")));
    }
  });

  ffTest("(17) mixed: two sources that differ in size, frame rate and crop_top are cut, each with its own crop; the sound is dropped", () => {
    const f = mixed();
    expect(validateSpec(f.spec)).toEqual([]);
    const r = apply(f);
    expect(r.err).toBe("");
    expect(r.code).toBe(0);
    expect(r.out).toBe("clip-edit: wrote mixed-cut frames=90 sec=3\n");
    const mp4 = path.join(f.outDir, "mixed-cut.mp4");
    const p = spawnSync(
      ffprobeBin(),
      ["-v", "error", "-count_frames", "-show_entries", "stream=codec_type,codec_name,pix_fmt,width,height,sample_aspect_ratio,r_frame_rate,avg_frame_rate,nb_read_frames", "-of", "json", mp4],
      { encoding: "utf8" },
    );
    const streams = (JSON.parse(p.stdout) as { streams: Record<string, string>[] }).streams;
    expect(streams).toHaveLength(1); // the sound track of the second source is not carried over
    expect(streams[0]).toMatchObject({
      codec_name: "h264",
      pix_fmt: "yuv420p",
      width: 360,
      height: 640,
      sample_aspect_ratio: "1:1",
      r_frame_rate: "30/1",
      avg_frame_rate: "30/1",
      nb_read_frames: "90",
    });

    // frames 0..29 play the first source: picture rows 110..530, the green band of 80 rows is cut
    for (const n of [0, 15, 29]) {
      const rgb = outRgb(mp4, n);
      expect(rgb.length).toBe(360 * 640 * 3);
      let green = 0;
      let padMin = 255;
      for (let px = 0; px < 360 * 640; px++) {
        const red = rgb[3 * px];
        const g = rgb[3 * px + 1];
        const b = rgb[3 * px + 2];
        if (g - red > 100 && g - b > 100) green++;
        const row = Math.floor(px / 360);
        if (row < 110 - 16 || row >= 530 + 16) padMin = Math.min(padMin, red, g, b); // the 16 rows next to the picture ring
      }
      expect(green).toBe(0);
      expect(padMin).toBeGreaterThanOrEqual(240);
      const top = outGray(mp4, n, "crop=360:32:0:110");
      const below = srcGray(f.clipOf.band, 30, n, "crop=360:32:0:80");
      const band = srcGray(f.clipOf.band, 30, n, "crop=360:32:0:0");
      const dBelow = mad(top, below);
      const dBand = mad(top, band);
      console.log(`(17) first source, frame ${n}: top rows against rows below crop_top ${dBelow.toFixed(2)}, against the band ${dBand.toFixed(2)}`);
      expect(dBelow).toBeLessThan(8);
      expect(dBand).toBeGreaterThan(15); // the band is flat gray 150 against noise around 128: the luma moves by about a twelfth of the range
      expect(dBand).toBeGreaterThan(2 * dBelow);
    }
    // frames 30..59 play the second source from 0 s: picture rows 20..620 start at source row 0
    for (const n of [30, 45, 59]) {
      const top = outGray(mp4, n, "crop=360:32:0:20,scale=32:8");
      const from0 = srcGray(f.clipOf.sound, 30, n - 30, "crop=240:22:0:0,scale=32:8");
      const from60 = srcGray(f.clipOf.sound, 30, n - 30, "crop=240:22:0:60,scale=32:8");
      const d0 = mad(top, from0);
      const d60 = mad(top, from60);
      console.log(`(17) second source, frame ${n}: top rows against source rows 0.. ${d0.toFixed(2)}, against rows 60.. ${d60.toFixed(2)}`);
      expect(d0).toBeLessThan(8);
      expect(d60).toBeGreaterThan(20);
    }
  });

  ffTest("(18) pixel-shape: a 240x426 source beside a 360 wide one is refused with shape-mismatch and nothing written; 240x428 beside it is cut", () => {
    const f = fixture();
    const base = clone(f.spec);
    base.output = { width: 360, height: 644, fps: 30, crop_top: 80, pad_color: "#FFFFFF" };
    base.videos[0].beats = [{ n: 1, clip: "first", dur: 1, pieces: [{ src: "a", from: 0, to: 0.5 }] }];
    for (const [name, h] of [["narrow", 426], ["even", 428]] as const) {
      const file = `${name}.mp4`;
      const sha256 = makeSource(f, file, ["-f", "lavfi", "-i", `testsrc2=size=240x${h}:rate=30:duration=1`, "-c:v", "libx264", "-pix_fmt", "yuv420p"]);
      const spec = clone(base);
      spec.sources.push({ id: "n", file, sha256, width: 240, height: h, crop_top: 0, blur: [], cut: [] });
      spec.videos[0].beats[0].pieces.push({ src: "n", from: 0, to: 0.5 });
      expect(validateSpec(spec)).toEqual([]);
      const out = tmp(`shape-${name}`);
      const r = apply(f, [], { spec: writeSpec(f, `${name}.json`, spec), out });
      if (h === 426) {
        expect(r.out).toBe("");
        expect(r.err.startsWith("shape-mismatch:")).toBe(true);
        expect(r.code).toBe(2);
        expect(fs.readdirSync(out)).toEqual([]);
      } else {
        expect(r.err).toBe("");
        expect(r.code).toBe(0);
        expect(r.out).toBe("clip-edit: wrote test-cut frames=30 sec=1\n");
      }
    }
  });

  ffTest("(19) zoom: the piece starts at zoom 1 and ends at zoom_to around the centre; the middle frame of an odd N follows the ease-in", () => {
    const f = zoomFx();
    /** Source frame k (the 360x480 picture) with a filter tail; the output picture area is the same size. */
    const pic = (k: number, tail: string): Buffer => srcGray(f.clipOf.z, 30, k, `crop=360:480:0:0,${tail}`);
    /** The source frame scaled by z (the size brought down to even pixels), then cut back to 360x480
     *  around the centre or at the top left corner. */
    const scaled = (z: number, where: "centre" | "corner"): string => {
      const w = 2 * Math.floor((360 * z) / 2);
      const h = 2 * Math.floor((480 * z) / 2);
      const [x, y] = where === "centre" ? [w / 2 - 180, h / 2 - 240] : [0, 0];
      return `scale=${w}:${h},crop=360:480:${x}:${y}`;
    };
    // 31 frames would end 1.03 s in: the contact sheet of a video that stops just past a full second
    // has no frame for that second, so the odd N here is 45 (1.5 s)
    for (const [zoomTo, to, frames] of [[1.12, 1, 30], [1.25, 1.5, 45]] as const) {
      const slug = `zoom-${Math.round(zoomTo * 100)}`;
      const out = tmp(slug);
      const r = apply(f, [], { spec: writeSpec(f, `${slug}.json`, zoomSpec(f.sha256, zoomTo, to, slug)), out });
      expect(r.err).toBe("");
      expect(r.code).toBe(0);
      expect(r.out).toBe(`clip-edit: wrote ${slug} frames=${frames} sec=${frames / 30}\n`);
      const mp4 = path.join(out, `${slug}.mp4`);
      // the zoom scales with both sizes set: the stream must still have square pixels
      const probe = spawnSync(ffprobeBin(), ["-v", "error", "-show_entries", "stream=width,height,sample_aspect_ratio", "-of", "json", mp4], { encoding: "utf8" });
      expect((JSON.parse(probe.stdout) as { streams: Record<string, string>[] }).streams[0]).toMatchObject({ width: 360, height: 640, sample_aspect_ratio: "1:1" });
      const frame = (n: number): Buffer => outGray(mp4, n, "crop=360:480:0:80");
      const last = frames - 1;
      const first = {
        plain: mad(frame(0), pic(0, "scale=360:480")),
        centre: mad(frame(0), pic(0, scaled(zoomTo, "centre"))),
      };
      const end = {
        centre: mad(frame(last), pic(last, scaled(zoomTo, "centre"))),
        plain: mad(frame(last), pic(last, "scale=360:480")),
        corner: mad(frame(last), pic(last, scaled(zoomTo, "corner"))),
      };
      console.log(`(19) zoom_to ${zoomTo}, ${frames} frames: first frame against no zoom ${first.plain.toFixed(2)}, against the zoom ${first.centre.toFixed(2)}; last frame against the centred zoom ${end.centre.toFixed(2)}, against no zoom ${end.plain.toFixed(2)}, against the top left zoom ${end.corner.toFixed(2)}`);
      expect(first.plain).toBeLessThan(8);
      expect(first.plain * 4).toBeLessThan(first.centre);
      expect(end.centre * 2).toBeLessThan(end.plain);
      expect(end.centre * 4).toBeLessThan(end.corner);
      if (frames % 2 === 1) {
        const mid = frames >> 1;
        const eased = mad(frame(mid), pic(mid, scaled(1 + (zoomTo - 1) / 4, "centre")));
        const straight = mad(frame(mid), pic(mid, scaled(1 + (zoomTo - 1) / 2, "centre")));
        console.log(`(19) zoom_to ${zoomTo}, middle frame ${mid} of ${frames}: against the eased zoom 1.0625 ${eased.toFixed(2)}, against the straight-line zoom 1.125 ${straight.toFixed(2)}`);
        expect(eased * 1.5).toBeLessThan(straight);
      }
    }
  });

  // ── the ai-clip source kind (A57) ────────────────────────────────────────────────────────

  test("(20) validateSpec: the kind and the attempt id of a source give bad-kind, bad-attempt-id, attempt-on-recorded and crop-on-ai for a planted fault; recorded-clip written out and crop_top 0 pass", () => {
    const good = aiMixedSpec(SHA, "cd".repeat(32));
    expect(validateSpec(good)).toEqual([]);
    const ai = (s: ClipEditSpec): Record<string, unknown> => s.sources[1] as unknown as Record<string, unknown>;
    const set =
      (over: Record<string, unknown>): ((s: ClipEditSpec) => void) =>
      (s) =>
        void Object.assign(ai(s), over);
    // The 32 hex characters of AI_ATTEMPT with the dashes moved (8-8-4-4-8): 36 characters of
    // lower-case hex and dashes, in a layout other than 8-4-4-4-12
    const movedDashes = "1a2b3c4d-5e6f4a7b-8c9d-0e1f-2a3b4c5d";
    expect(movedDashes).toMatch(/^[0-9a-f-]{36}$/);
    const faults: [string, (s: ClipEditSpec) => void][] = [
      ["bad-kind", set({ kind: "ai" })],
      ["bad-kind", set({ kind: "AI-CLIP" })],
      ["bad-kind", set({ kind: 1 })],
      ["bad-kind", set({ kind: null })],
      ["bad-attempt-id", (s) => void delete ai(s).attempt_id],
      ["bad-attempt-id", set({ attempt_id: AI_ATTEMPT.toUpperCase() })],
      ["bad-attempt-id", set({ attempt_id: AI_ATTEMPT.slice(1) })], // 35 characters
      ["bad-attempt-id", set({ attempt_id: AI_ATTEMPT.replace(/-/g, "") })], // 32 characters
      ["bad-attempt-id", set({ attempt_id: movedDashes })], // 36 characters, the dashes moved
      ["bad-attempt-id", set({ attempt_id: 42 })],
      ["attempt-on-recorded", set({ kind: "recorded-clip" })],
      ["attempt-on-recorded", (s) => void delete ai(s).kind],
      ["crop-on-ai", (s) => void (s.sources[1].crop_top = 80)],
      ["crop-on-ai", (s) => void (s.sources[1].crop_top = 2)],
      ["crop-on-ai", set({ crop_top: "0" })],
    ];
    for (const [code, plant] of faults) {
      const s = clone(good);
      plant(s);
      expect(validateSpec(s).some((l) => l.startsWith(`${code}:`))).toBe(true);
    }
    // the keys on a recorded take, and the crop_top 0 of an AI clip written out
    const spelled = clone(good);
    Object.assign(spelled.sources[0] as unknown as Record<string, unknown>, { kind: "recorded-clip" });
    spelled.sources[1].crop_top = 0;
    expect(validateSpec(spelled)).toEqual([]);
    // listed as a recorded take, the AI clip is one: cut by output.crop_top, no attempt id
    const asTake = clone(good);
    Object.assign(ai(asTake), { kind: "recorded-clip" });
    delete asTake.sources[1].attempt_id;
    expect(validateSpec(asTake)).toEqual([]);
  });

  test("(20b) validateSpec: an attempt id with one hex character less or one more in a group is refused with bad-attempt-id, each of the five groups in turn", () => {
    const good = aiMixedSpec(SHA, "cd".repeat(32));
    expect(validateSpec(good)).toEqual([]);
    expect(good.sources[1].attempt_id).toBe("1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d");
    // [the group and its count, the id written out]
    const ids: [string, string][] = [
      ["first group, 7", "1a2b3c4-5e6f-4a7b-8c9d-0e1f2a3b4c5d"],
      ["first group, 9", "1a2b3c4d0-5e6f-4a7b-8c9d-0e1f2a3b4c5d"],
      ["second group, 3", "1a2b3c4d-5e6-4a7b-8c9d-0e1f2a3b4c5d"],
      ["second group, 5", "1a2b3c4d-5e6f0-4a7b-8c9d-0e1f2a3b4c5d"],
      ["third group, 3", "1a2b3c4d-5e6f-4a7-8c9d-0e1f2a3b4c5d"],
      ["third group, 5", "1a2b3c4d-5e6f-4a7b0-8c9d-0e1f2a3b4c5d"],
      ["fourth group, 3", "1a2b3c4d-5e6f-4a7b-8c9-0e1f2a3b4c5d"],
      ["fourth group, 5", "1a2b3c4d-5e6f-4a7b-8c9d0-0e1f2a3b4c5d"],
      ["last group, 11", "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5"],
      ["last group, 13", "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d0"],
    ];
    for (const [named, id] of ids) {
      const s = clone(good);
      s.sources[1].attempt_id = id;
      expect([named, validateSpec(s)]).toEqual([
        named,
        [`bad-attempt-id: sources[1].attempt_id is "${id}", not lower-case hex in the layout 8-4-4-4-12`],
      ]);
    }
  });

  test("(21) the crop of an ai-clip source is 0 in the validator: with output.crop_top 80 an AI clip 360x60 passes and a recorded one of that shape does not; 360x660 fits the output height only after the crop; a box in the top 80 rows", () => {
    const base = aiMixedSpec(SHA, "cd".repeat(32));
    expect(base.output.crop_top).toBe(80); // 80 of the 640 output rows
    expect(base.output.height).toBe(640);
    const spec = (aiSource: boolean, h: number, box?: boolean): ClipEditSpec => {
      const s = clone(base);
      s.sources = [
        {
          id: "s",
          file: "s.mp4",
          sha256: SHA,
          ...(aiSource ? { kind: "ai-clip" as const, attempt_id: AI_ATTEMPT } : {}),
          width: 360,
          height: h,
          blur: box ? [{ from: 0, to: 1, x: 20, y: 10, w: 100, h: 20, hides: "made-up test plate" }] : [],
          cut: [],
        },
      ];
      s.videos = [{ slug: "probe", beats: [{ n: 1, clip: "one", dur: 1, pieces: [{ src: "s", from: 0, to: 1 }] }] }];
      return s;
    };
    // 360x60: an AI clip is used whole; a recorded take of that shape has no picture under output.crop_top
    expect(validateSpec(spec(true, 60))).toEqual([]);
    expect(validateSpec(spec(false, 60))).toEqual(["bad-output: output.crop_top leaves no picture of sources[0]"]);
    // 360x660 at the output height 640: a recorded take fits after the crop, an AI clip is taller than the output
    expect(validateSpec(spec(false, 660))).toEqual([]);
    expect(validateSpec(spec(true, 660))).toEqual(["content-too-tall: sources[0] is taller than 640 px after the crop and the scale to 360"]);
    // a box at rows 10..30 sits inside the top 80 rows: above the crop of a recorded take, inside the picture of an AI clip
    expect(validateSpec(spec(false, 500, true))).toEqual(["box-above-crop: sources[0].blur[0] sits inside the cropped top 80 rows"]);
    expect(validateSpec(spec(true, 500, true))).toEqual([]);
  });

  test("(22) pixelShape of an ai-clip source 720x1278 at output width 1080 and output.crop_top 2 is not 1:1; the same source as a recorded take, cropped by 2, is", () => {
    const o = { width: 1080, crop_top: 2 };
    const src = (aiSource: boolean): ClipEditSpec["sources"][number] => ({
      id: "a",
      file: "a.mp4",
      sha256: SHA,
      ...(aiSource ? { kind: "ai-clip" as const, attempt_id: AI_ATTEMPT } : {}),
      width: 720,
      height: 1278,
      blur: [],
      cut: [],
    });
    expect(pixelShape(src(false), o)).toBe("1:1"); // 720x1276 scaled to 1080 is 1914 rows
    expect(pixelShape(src(true), o)).toBe("1918:1917"); // 720x1278 scaled to 1080 is brought to 1918 rows
    const cropped = src(true);
    cropped.crop_top = 2;
    expect(pixelShape(cropped, o)).toBe("1918:1917"); // the crop_top of an AI clip is not taken
  });

  ffTest("(23) ai-mixed: a recorded take cut by output.crop_top beside an ai-clip source with no intake record and a sound track; the edit record lists the kinds and the attempt id; no audio; the AI frames start at source row 0", () => {
    const f = aiMixed();
    expect(validateSpec(f.spec)).toEqual([]);
    expect(fs.existsSync(path.join(f.intakeDir, `${f.aiSha256}.intake.json`))).toBe(false); // an AI clip needs no intake record
    const spend = writeLines(f.spendDir, "record.jsonl", [outcomeLine(f.aiSha256)]);
    const spendText = fs.readFileSync(spend, "utf8");
    const r = apply(f, spendArgs([spend]));
    expect(r.err).toBe("");
    expect(r.code).toBe(0);
    expect(r.out).toBe("clip-edit: wrote ai-mixed frames=90 sec=3\n");
    expect(fs.readFileSync(spend, "utf8")).toBe(spendText); // the record is only read
    const mp4 = path.join(f.outDir, "ai-mixed.mp4");
    const p = spawnSync(
      ffprobeBin(),
      ["-v", "error", "-count_frames", "-show_entries", "stream=codec_type,codec_name,pix_fmt,width,height,sample_aspect_ratio,r_frame_rate,avg_frame_rate,nb_read_frames", "-of", "json", mp4],
      { encoding: "utf8" },
    );
    const streams = (JSON.parse(p.stdout) as { streams: Record<string, string>[] }).streams;
    expect(streams).toHaveLength(1); // the aac track of the AI clip is not carried over
    expect(streams[0]).toMatchObject({
      codec_type: "video",
      codec_name: "h264",
      pix_fmt: "yuv420p",
      width: 360,
      height: 640,
      sample_aspect_ratio: "1:1",
      r_frame_rate: "30/1",
      avg_frame_rate: "30/1",
      nb_read_frames: "90",
    });
    const rec = JSON.parse(fs.readFileSync(path.join(f.outDir, "ai-mixed.edit.json"), "utf8")) as {
      schema: string;
      beats: { pieces: Record<string, unknown>[] }[];
    };
    expect(rec.schema).toBe("clip-edit-manifest/1");
    const pieces = rec.beats.flatMap((b) => b.pieces);
    // a piece of a recorded take is written as before; a piece of an AI clip with its kind and the attempt id
    expect(pieces[0]).toEqual({ kind: "recorded-clip", source: "take", sha256: f.sha256, from: 0, to: 1, out_start: 0 });
    expect(pieces[1]).toEqual({ kind: "ai-clip", source: "ai", sha256: f.aiSha256, attempt_id: AI_ATTEMPT, from: 0, to: 1, out_start: 1 });
    expect(pieces[2]).toEqual({ kind: "ai-clip", source: "ai", sha256: f.aiSha256, attempt_id: AI_ATTEMPT, from: 1, to: 2, out_start: 2 });

    // frames 0..29 play the take: picture rows 110..530, the green band of 80 rows is cut
    for (const n of [0, 15, 29]) {
      const rgb = outRgb(mp4, n);
      expect(rgb.length).toBe(360 * 640 * 3);
      let green = 0;
      let padMin = 255;
      for (let px = 0; px < 360 * 640; px++) {
        const red = rgb[3 * px];
        const g = rgb[3 * px + 1];
        const b = rgb[3 * px + 2];
        if (g - red > 100 && g - b > 100) green++;
        const row = Math.floor(px / 360);
        if (row < 110 - 16 || row >= 530 + 16) padMin = Math.min(padMin, red, g, b);
      }
      expect(green).toBe(0);
      expect(padMin).toBeGreaterThanOrEqual(240);
      const top = outGray(mp4, n, "crop=360:32:0:110");
      const below = srcGray(f.clipOf.take, 30, n, "crop=360:32:0:80");
      const band = srcGray(f.clipOf.take, 30, n, "crop=360:32:0:0");
      console.log(`(23) the take, frame ${n}: top rows against rows below crop_top 80 ${mad(top, below).toFixed(2)}, against the band ${mad(top, band).toFixed(2)}`);
      expect(mad(top, below)).toBeLessThan(8);
      expect(mad(top, band)).toBeGreaterThan(15);
    }
    // frames 30..60 play the AI clip at zoom 1: picture rows 20..620 start at source row 0, with
    // the blue band of its top 80 rows that output.crop_top would have cut
    for (const n of [30, 45, 59, 60]) {
      const top = outGray(mp4, n, "crop=360:32:0:20,scale=32:8");
      const from0 = srcGray(f.clipOf.ai, 30, n - 30, "crop=240:22:0:0,scale=32:8");
      const from80 = srcGray(f.clipOf.ai, 30, n - 30, "crop=240:22:0:80,scale=32:8");
      console.log(`(23) the AI clip, frame ${n}: top rows against source rows 0.. ${mad(top, from0).toFixed(2)}, against rows 80.. ${mad(top, from80).toFixed(2)}`);
      expect(mad(top, from0)).toBeLessThan(8);
      expect(mad(top, from80)).toBeGreaterThan(20);
    }
  });

  ffTest("(24) the spend rule of apply: each refusal code with a made-up record file gives exit 2, one line, and nothing in --out", () => {
    const f = aiMixed();
    /** One --spend file, or more than one, or none; the apply of the fixture spec is refused with `code`. */
    const refused = (files: string | string[] | undefined, code: string): void => {
      const out = tmp(`spend-${code}`);
      const r = apply(f, files === undefined ? [] : spendArgs(typeof files === "string" ? [files] : files), { out });
      expect(r.code).toBe(2);
      expect(r.out).toBe("");
      expect(r.err.split("\n").filter((l) => l !== "")).toEqual([expect.stringMatching(new RegExp(`^${code}: `))]);
      expect(fs.readdirSync(out)).toEqual([]);
    };
    /** A made-up record file with these lines; returns its path. */
    const record = (name: string, lines: unknown[]): string => writeLines(f.spendDir, name, lines);
    const noHash = outcomeLine(f.aiSha256);
    delete noHash.file_sha256; // the line of the video:gen tool carries a file name and no file_sha256

    // spend-missing: the spec holds an ai-clip source and no --spend was given
    refused(undefined, "spend-missing");

    // spend-unreadable: a missing file (not read as "no lines"); a line that is not JSON; a line
    // that is not an object; no final newline. Also when the clip is not in the other lines.
    refused([path.join(f.spendDir, "gone.jsonl")], "spend-unreadable");
    const torn = path.join(f.spendDir, "torn.jsonl");
    fs.writeFileSync(torn, `${JSON.stringify(outcomeLine(f.aiSha256))}\n{"kind": "outcome"`);
    refused([torn], "spend-unreadable");
    refused(record("array.jsonl", [[1, 2]]), "spend-unreadable");
    refused(record("number.jsonl", [42]), "spend-unreadable");
    const noNewline = path.join(f.spendDir, "no-newline.jsonl");
    fs.writeFileSync(noNewline, JSON.stringify(outcomeLine(f.aiSha256)));
    refused([noNewline], "spend-unreadable");
    const otherOnly = writeLines(f.spendDir, "other-only.jsonl", [outcomeLine("ef".repeat(32), { attempt_id: OTHER_ATTEMPT })]);
    refused([path.join(f.spendDir, "gone.jsonl"), otherOnly], "spend-unreadable"); // before not-in-spend

    // not-in-spend: no outcome line of status ok for the attempt id
    refused(record("zero-bytes.jsonl", []), "not-in-spend"); // a file of zero bytes reads as no lines
    refused(record("other-attempt.jsonl", [outcomeLine(f.aiSha256, { attempt_id: OTHER_ATTEMPT })]), "not-in-spend"); // the right hash under another attempt id
    refused(
      record("attempt.jsonl", [{ kind: "attempt", attempt_id: AI_ATTEMPT, service: VIDEO_SERVICE, cost_usd: 0.1, status: "attempted" }]),
      "not-in-spend",
    );
    refused(record("attempt-fits.jsonl", [outcomeLine(f.aiSha256, { kind: "attempt", status: "ok" })]), "not-in-spend"); // kind attempt, all else fits
    refused(record("failed.jsonl", [outcomeLine(f.aiSha256, { status: "failed" })]), "not-in-spend");
    refused(record("not-ok.jsonl", [outcomeLine(f.aiSha256, { status: "error" }), outcomeLine(f.aiSha256, { status: "timeout" })]), "not-in-spend");

    // spend-not-video: the outcome lines of the attempt are of a service outside the AI video group
    refused(record("still.jsonl", [outcomeLine(f.aiSha256, { service: STILL_SERVICE })]), "spend-not-video"); // the line of a still picture
    refused(record("unknown-service.jsonl", [outcomeLine(f.aiSha256, { service: "made-up-video-service" })]), "spend-not-video"); // not a key of the table
    refused(record("no-service.jsonl", [outcomeLine(f.aiSha256, { service: undefined })]), "spend-not-video");
    // before spend-hash-mismatch: a line outside the video group with another hash too
    refused(record("order.jsonl", [outcomeLine("ef".repeat(32), { service: STILL_SERVICE })]), "spend-not-video");

    // spend-hash-mismatch: no ok video line of the attempt has the sha256 of the clip file
    refused(record("other-hash.jsonl", [outcomeLine("ef".repeat(32))]), "spend-hash-mismatch");
    refused(record("no-hash.jsonl", [noHash]), "spend-hash-mismatch");
    refused(record("upper-hash.jsonl", [outcomeLine(f.aiSha256, { file_sha256: f.aiSha256.toUpperCase() })]), "spend-hash-mismatch");
    refused(record("hash-outside.jsonl", [outcomeLine("ef".repeat(32)), outcomeLine(f.aiSha256, { service: STILL_SERVICE })]), "spend-hash-mismatch");

    // ai-as-recorded: a spec that lists the AI clip as a recorded take, with an intake record
    // written by hand, and --spend named
    const asTake = clone(f.spec);
    const ai = asTake.sources[1] as unknown as Record<string, unknown>;
    delete ai.kind;
    delete ai.attempt_id;
    expect(validateSpec(asTake)).toEqual([]);
    writeTakeFiles(f.intakeDir, "ai.mp4", f.clipOf.ai, f.aiSha256);
    const asTakePath = writeSpec(f, "as-take.json", asTake);
    const oneLine = (lines: unknown[], name: string): void => {
      const out = tmp(name);
      const r = apply(f, spendArgs([record(`${name}.jsonl`, lines)]), { spec: asTakePath, out });
      expect(r.code).toBe(2);
      expect(r.out).toBe("");
      expect(r.err).toBe(`ai-as-recorded: source ai is a recorded-clip source whose sha256 is the file_sha256 of a line in --spend\n`);
      expect(fs.readdirSync(out)).toEqual([]);
    };
    oneLine([outcomeLine(f.aiSha256)], "as-take-ok");
    oneLine([outcomeLine(f.aiSha256, { status: "failed" })], "as-take-failed"); // any line of the record
    oneLine([outcomeLine(f.aiSha256, { attempt_id: OTHER_ATTEMPT, service: STILL_SERVICE })], "as-take-other-attempt");
    // a record without a line for this file: the take is cut as a recorded one
    const otherOut = tmp("as-take-unlisted");
    const other = apply(f, spendArgs([record("as-take-unlisted.jsonl", [outcomeLine("ef".repeat(32))])]), { spec: asTakePath, out: otherOut });
    expect(other.err).toBe("");
    expect(other.code).toBe(0);
    expect(fs.readdirSync(otherOut)).toContain("ai-mixed.edit.json");
  });

  ffTest("(25) more than one --spend file is read: the outcome line alone in the first file, alone in the second, or in both; a zero-byte file and a blank line read as no lines; several outcome lines of one attempt", () => {
    const f = aiMixed();
    const cut = (files: string[], name: string): void => {
      const out = tmp(name);
      const r = apply(f, spendArgs(files), { out });
      expect(r.err).toBe("");
      expect(r.code).toBe(0);
      expect(fs.readdirSync(out)).toContain("ai-mixed.mp4");
    };
    const line = outcomeLine(f.aiSha256);
    const unrelated = outcomeLine("ef".repeat(32), { attempt_id: OTHER_ATTEMPT, service: STILL_SERVICE });
    const first = writeLines(f.spendDir, "first.jsonl", [line, unrelated]);
    const second = writeLines(f.spendDir, "second.jsonl", [line]);
    const rest = writeLines(f.spendDir, "rest.jsonl", [unrelated]);
    cut([first, rest], "first-only"); // the outcome line stands only in the FIRST of the two files
    cut([rest, second], "second-only"); // and only in the second
    cut([first, second], "both"); // the live record and its archive share lines
    const empty = path.join(f.spendDir, "empty.jsonl");
    fs.writeFileSync(empty, "");
    cut([empty, second], "zero-bytes");
    const blank = path.join(f.spendDir, "blank.jsonl");
    fs.writeFileSync(blank, `  \n${JSON.stringify(line)}\n\n`);
    cut([blank], "blank-line");
    // several outcome lines of the attempt: one of another status and one of another hash beside the one that fits
    const several = writeLines(f.spendDir, "several.jsonl", [outcomeLine(f.aiSha256, { status: "failed" }), outcomeLine("ef".repeat(32)), line]);
    cut([several], "several");
  });

  ffTest("(26) --intake stays required, also for a spec with ai-clip sources only; that spec is cut with --spend and an empty intake folder", () => {
    const f = aiMixed();
    const spend = writeLines(f.spendDir, "record.jsonl", [outcomeLine(f.aiSha256)]);
    const out = tmp("no-intake");
    const r = runCli(["apply", "--spec", f.specPath, "--clips", f.clipsDir, "--out", out, ...spendArgs([spend])]);
    expect(r.code).toBe(2);
    expect(r.out).toBe("");
    expect(r.err.startsWith("usage:")).toBe(true);
    expect(fs.readdirSync(out)).toEqual([]);

    const only = clone(f.spec);
    only.sources = [only.sources[1]];
    only.videos[0].beats = [{ n: 1, clip: "two", dur: 2, pieces: only.videos[0].beats[1].pieces }];
    expect(validateSpec(only)).toEqual([]);
    const cut = apply(f, spendArgs([spend]), { spec: writeSpec(f, "only-ai.json", only), intake: tmp("empty-intake") });
    expect(cut.err).toBe("");
    expect(cut.code).toBe(0);
    expect(cut.out).toBe("clip-edit: wrote ai-mixed frames=60 sec=2\n");
  });

  ffTest("(27) a spec with no ai-clip source: it is cut as before; with --spend each named file is read, also here (spend-unreadable for a missing one)", () => {
    const f = fixture();
    const plain = apply(f);
    expect(plain.err).toBe("");
    expect(plain.code).toBe(0);
    const out = tmp("no-ai-spend");
    const missing = apply(f, spendArgs([path.join(f.root, "gone.jsonl")]), { out });
    expect(missing.code).toBe(2);
    expect(missing.out).toBe("");
    expect(missing.err).toBe("spend-unreadable: gone.jsonl cannot be read\n");
    expect(fs.readdirSync(out)).toEqual([]);
    const dir = tmp("spend-other");
    const other = apply(f, spendArgs([writeLines(dir, "record.jsonl", [outcomeLine("ef".repeat(32), { attempt_id: OTHER_ATTEMPT })])]));
    expect(other.err).toBe("");
    expect(other.code).toBe(0);
  });

  ffTest("(28) an ai-clip source that --only leaves unused is held to the spend rule: spend-missing without --spend, not-in-spend without its line", () => {
    const f = aiMixed();
    const two = clone(f.spec);
    const takeOnly = clone(f.spec).videos[0];
    takeOnly.slug = "take-only";
    takeOnly.beats = [takeOnly.beats[0]];
    two.videos.push(takeOnly);
    const twoPath = writeSpec(f, "two.json", two);
    expect(validateSpec(two)).toEqual([]);
    const missing = apply(f, ["--only", "take-only"], { spec: twoPath });
    expect(missing.code).toBe(2);
    expect(missing.out).toBe("");
    expect(missing.err.split("\n").filter((l) => l !== "")).toEqual([expect.stringMatching(/^spend-missing: /)]);
    const absent = apply(
      f,
      [...spendArgs([writeLines(f.spendDir, "other.jsonl", [outcomeLine(f.aiSha256, { attempt_id: OTHER_ATTEMPT })])]), "--only", "take-only"],
      { spec: twoPath },
    );
    expect(absent.code).toBe(2);
    expect(absent.out).toBe("");
    expect(absent.err.split("\n").filter((l) => l !== "")).toEqual([expect.stringMatching(/^not-in-spend: /)]);
    const good = apply(f, [...spendArgs([writeLines(f.spendDir, "good.jsonl", [outcomeLine(f.aiSha256)])]), "--only", "take-only"], { spec: twoPath });
    expect(good.err).toBe("");
    expect(good.code).toBe(0);
    expect(good.out).toBe("clip-edit: wrote take-only frames=30 sec=1\n");
  });

  // ── the order of the spend codes is over all ai-clip sources of the spec ───────────────────

  /** apply of twoAiSpec with a record of `lines(sha256 of the AI clip)`. */
  function applyTwoAi(lines: (aiSha: string) => unknown[]): { f: AiFixture; spec: string; r: ReturnType<typeof apply> } {
    const f = aiMixed();
    const two = twoAiSpec(f.sha256, f.aiSha256);
    expect(validateSpec(two)).toEqual([]);
    const spec = writeSpec(f, "two-ai.json", two);
    return { f, spec, r: apply(f, spendArgs([writeLines(f.spendDir, "record.jsonl", lines(f.aiSha256))]), { spec }) };
  }
  const WRONG_SHA = "ef".repeat(32);

  ffTest("(29) two ai-clip sources, the first with a wrong hash and the second with an attempt id in no line: not-in-spend, naming the second", () => {
    const { f, r } = applyTwoAi(() => [outcomeLine(WRONG_SHA)]);
    expect(r.err).toBe("not-in-spend: source ai2 has no outcome line of status ok for its attempt_id in --spend\n");
    expect(r.code).toBe(2);
    expect(r.out).toBe("");
    expect(fs.readdirSync(f.outDir)).toEqual([]);
  });

  ffTest("(30) two ai-clip sources, the first with the line of a still service and the second with a wrong hash: spend-not-video, naming the first", () => {
    const { f, r } = applyTwoAi((aiSha) => [outcomeLine(aiSha, { service: STILL_SERVICE }), outcomeLine(WRONG_SHA, { attempt_id: OTHER_ATTEMPT })]);
    expect(r.err).toBe("spend-not-video: source ai has no outcome line of status ok of a service of the AI video group in --spend\n");
    expect(r.code).toBe(2);
    expect(r.out).toBe("");
    expect(fs.readdirSync(f.outDir)).toEqual([]);
  });

  ffTest("(31) two ai-clip sources, both with a wrong hash: spend-hash-mismatch, naming the first; with both lines right the spec is cut", () => {
    const { f, spec, r } = applyTwoAi(() => [outcomeLine(WRONG_SHA), outcomeLine(WRONG_SHA, { attempt_id: OTHER_ATTEMPT })]);
    expect(r.err).toBe("spend-hash-mismatch: source ai has no outcome line of status ok with the sha256 of the clip file in --spend\n");
    expect(r.code).toBe(2);
    expect(r.out).toBe("");
    expect(fs.readdirSync(f.outDir)).toEqual([]);
    const right = writeLines(f.spendDir, "right.jsonl", [outcomeLine(f.aiSha256), outcomeLine(f.aiSha256, { attempt_id: OTHER_ATTEMPT })]);
    const good = apply(f, spendArgs([right]), { spec });
    expect(good.err).toBe("");
    expect(good.code).toBe(0);
  });

  ffTest("(32) two ai-clip sources, the first with the line of a still service and the second with an attempt id in no line: not-in-spend, naming the second (before spend-not-video)", () => {
    const { f, r } = applyTwoAi((aiSha) => [outcomeLine(aiSha, { service: STILL_SERVICE })]);
    expect(r.err).toBe("not-in-spend: source ai2 has no outcome line of status ok for its attempt_id in --spend\n");
    expect(r.code).toBe(2);
    expect(r.out).toBe("");
    expect(fs.readdirSync(f.outDir)).toEqual([]);
  });

  // ── the check list of a recorded take (A59) ─────────────────────────────────────────────────

  /** The check list file of the fixture take. */
  const listPath = (f: EditFixture): string => path.join(f.intakeDir, `${f.sha256}.checklist.json`);
  /** The check list of the fixture take as the fixture wrote it. */
  const readList = (f: EditFixture): TestChecklist => JSON.parse(fs.readFileSync(listPath(f), "utf8")) as TestChecklist;
  /** The fixture take's check list after `change` worked on it. */
  const changeList = (f: EditFixture, change: (c: TestChecklist) => void): void => {
    const c = readList(f);
    change(c);
    writeChecklist(f.intakeDir, c);
  };
  /** The fixture take's check list with the lines of `kinds` answered `answer`. */
  const answered = (f: EditFixture, answer: string, kinds: string[]): void => {
    changeList(f, (c) => {
      expect(c.lines.filter((l) => kinds.includes(l.kind))).toHaveLength(kinds.length);
      for (const l of c.lines) if (kinds.includes(l.kind)) l.answer = answer;
    });
  };
  /** The intake record of the fixture take with `sourcePath` at its source_path key. */
  const recordWithPath = (f: EditFixture, sourcePath: string | null): void => {
    const rec: Record<string, unknown> = { schema: "clip-intake/1", file_name: "fixture.mp4", sha256: f.sha256 };
    if (sourcePath !== null) rec.source_path = sourcePath;
    fs.writeFileSync(path.join(f.intakeDir, `${f.sha256}.intake.json`), `${JSON.stringify(rec)}\n`);
  };
  /** A refusal of apply for the check list of source `id`: exit 2, the one stderr line, an empty stdout and nothing in --out. */
  const expectNotReady = (r: { code: number; out: string; err: string }, f: EditFixture, reasons: string, id = "a"): void => {
    expect(r.code).toBe(2);
    expect(r.out).toBe("");
    expect(r.err).toBe(`checklist-not-ready: source ${id}: ${reasons}\n`);
    expect(fs.readdirSync(f.outDir)).toEqual([]);
  };
  /** A cut of the fixture take: exit 0 and the mp4 written. */
  const expectCut = (r: { code: number; out: string; err: string }, f: EditFixture): void => {
    expect(r.err).toBe("");
    expect(r.code).toBe(0);
    expect(r.out).toBe("clip-edit: wrote test-cut frames=75 sec=2.5\n");
    expect(fs.existsSync(path.join(f.outDir, "test-cut.mp4"))).toBe(true);
  };

  /** The lists clip intake check calls not ready, each planted on the fixture take: its tag, the
   *  reason codes of the check in its order, the plant, and what it is. */
  const NOT_READY: [string, string, (f: EditFixture) => void, string][] = [
    ["a", "checklist-missing", (f) => fs.rmSync(listPath(f)), "no check list file"],
    [
      "b",
      "checklist-unreadable",
      (f) => {
        fs.rmSync(listPath(f));
        fs.mkdirSync(listPath(f));
      },
      "a folder at the name of the check list file",
    ],
    ["c", "checklist-unreadable", (f) => fs.writeFileSync(listPath(f), "not json\n"), "a file that is not JSON"],
    [
      "d",
      "checklist-unreadable",
      (f) =>
        fs.writeFileSync(
          listPath(f),
          `${JSON.stringify({ schema: "clip-checklist/1", sha256: f.sha256, file_name: "fixture.mp4", looked_by: "made-up looker" })}\n`,
        ),
      "JSON with no lines key",
    ],
    ["e", "open-lines", (f) => writeChecklist(f.intakeDir, openChecklist(f.sha256, "fixture.mp4")), "the list as intake writes it, 15 lines not checked"],
    ["f", "present-lines", (f) => answered(f, "present", ["number-plate-vehicle"]), "one line present"],
    ["g", "no-looker", (f) => changeList(f, (c) => void (c.looked_by = "")), "the lines answered and no looker"],
    ["h", "shown-no-decision", (f) => answered(f, "shown", ["own-name"]), "one line shown with no note"],
    [
      "i",
      "sha-mismatch",
      (f) => fs.writeFileSync(listPath(f), `${JSON.stringify({ ...readList(f), sha256: "cd".repeat(32) })}\n`),
      "a list whose sha256 key names another take",
    ],
    [
      "j",
      "source-missing",
      (f) => {
        // the record names a copy of the take, and that copy is gone; the take in --clips stays
        const copy = path.join(f.clipsDir, "moved.mp4");
        fs.copyFileSync(f.clipFile, copy);
        recordWithPath(f, copy);
        fs.rmSync(copy);
      },
      "a good list and the file at the source_path of the intake record removed",
    ],
    [
      "n",
      "present-lines, no-looker",
      (f) => {
        answered(f, "present", ["number-plate-vehicle"]);
        changeList(f, (c) => void (c.looked_by = ""));
      },
      "one line present and no looker, two reasons in the order of the check",
    ],
    ["o", "intake-missing", (f) => recordWithPath(f, null), "a good list beside an intake record with no source_path"],
  ];
  for (const [tag, reasons, plant, what] of NOT_READY) {
    ffTest(`(33${tag}) A59 not ready, ${what}: apply exits 2 with the one line checklist-not-ready (${reasons}) and nothing in --out`, () => {
      const f = fixture();
      plant(f);
      expectNotReady(apply(f), f, reasons);
    });
  }

  ffTest("(33p) A59 the reasons of apply are the ones clip intake check prints for the take, in its order; a ready list passes both", () => {
    const checkVerdicts = (f: EditFixture): Record<string, string[]> => {
      const written: string[] = [];
      const write = jest.spyOn(process.stdout, "write").mockImplementation((chunk: unknown) => {
        written.push(String(chunk));
        return true;
      });
      try {
        runIntakeCli(["check", "--out", f.intakeDir]);
      } finally {
        write.mockRestore();
      }
      const out: Record<string, string[]> = {};
      for (const line of written) {
        const r = JSON.parse(line) as { sha256?: string; reasons?: string[] };
        if (r.sha256 !== undefined) out[r.sha256] = r.reasons ?? [];
      }
      return out;
    };
    for (const [tag, , plant] of NOT_READY) {
      const f = fixture();
      plant(f);
      const r = apply(f);
      expect(r.code).toBe(2);
      const printed = checkVerdicts(f)[f.sha256];
      expect(printed).toBeDefined();
      expect(r.err).toBe(`checklist-not-ready: source a: ${printed.join(", ")}\n`);
    }
    const f = fixture();
    expect(checkVerdicts(f)[f.sha256]).toEqual([]);
    expectCut(apply(f), f);
  });

  ffTest("(33k) A59 ready: 15 lines clear and a looker (the list of the fixture): the take is cut", () => {
    const f = fixture();
    expect(readList(f).lines.map((l) => l.answer)).toEqual(new Array(15).fill("clear"));
    expect(readList(f).looked_by).not.toBe("");
    expectCut(apply(f), f);
  });

  ffTest("(33l) A59 ready: two lines cut, the rest clear: the take is cut", () => {
    const f = fixture();
    answered(f, "cut", ["number-plate-vehicle", "phone-number"]);
    expectCut(apply(f), f);
  });

  ffTest("(33m) A59 ready: own-name shown, the rest clear, under a good note for getspace-level3 and C-01: the take is cut", () => {
    const f = fixture();
    answered(f, "shown", ["own-name"]);
    changeList(f, (c) => {
      c.shown = { sha256: f.sha256, video: "getspace-level3", clips: ["C-01"], decision: "Made-up review board, decided 2026-01-05, written in the made-up minutes." };
    });
    expectCut(apply(f), f);
  });

  ffTest("(33q) A59 the order of the codes: not-in-intake of a source comes before checklist-not-ready, also before that of a later take", () => {
    const f = fixture();
    const b = makeSecondTake(f);
    const spec = writeSpec(f, "two-take.json", twoTakeSpec(f.sha256, b));
    writeChecklist(f.intakeDir, openChecklist(b, "second.mp4"));
    const refused = (): void => {
      const r = apply(f, [], { spec });
      expect(r.code).toBe(2);
      expect(r.out).toBe("");
      expect(r.err).toBe("not-in-intake: source a has no clip-intake/1 record in --intake\n");
      expect(fs.readdirSync(f.outDir)).toEqual([]);
    };
    // the first take's record is gone, its good list stays
    fs.rmSync(path.join(f.intakeDir, `${f.sha256}.intake.json`));
    refused();
    // the second take's record is gone too, its open list stays: the line still names the first
    fs.rmSync(path.join(f.intakeDir, `${b}.intake.json`));
    refused();
  });

  ffTest("(34) second-open: two takes, the first with a ready list and the second with an open list: exit 2 naming the second; --only does not narrow it; with both ready both runs exit 0", () => {
    const f = fixture();
    const b = makeSecondTake(f);
    const spec = writeSpec(f, "two-take.json", twoTakeSpec(f.sha256, b));
    expect(validateSpec(JSON.parse(fs.readFileSync(spec, "utf8")) as ClipEditSpec)).toEqual([]);
    writeChecklist(f.intakeDir, openChecklist(b, "second.mp4"));
    const line = "checklist-not-ready: source b: open-lines\n";
    const r = apply(f, [], { spec });
    expectNotReady(r, f, "open-lines", "b");
    // the video named by --only plays the first take alone: the second is asked all the same
    const only = apply(f, ["--only", "first-cut"], { spec });
    expectNotReady(only, f, "open-lines", "b");
    // both lists ready: both runs cut
    writeChecklist(f.intakeDir, readyChecklist(b, "second.mp4"));
    const both = apply(f, [], { spec });
    expect(both.err).toBe("");
    expect(both.code).toBe(0);
    expect(both.out).toBe("clip-edit: wrote first-cut frames=30 sec=1\nclip-edit: wrote second-cut frames=30 sec=1\n");
    const onlyOut = tmp("second-open-only");
    const onlyCut = apply(f, ["--only", "first-cut"], { spec, out: onlyOut });
    expect(onlyCut.err).toBe("");
    expect(onlyCut.code).toBe(0);
    expect(onlyCut.out).toBe("clip-edit: wrote first-cut frames=30 sec=1\n");
    expect(fs.existsSync(path.join(onlyOut, "first-cut.mp4"))).toBe(true);
  });

  ffTest("(35) open-beside-ai: a take with an open list and an ai-clip source whose attempt id is in no line of --spend: checklist-not-ready for the take, in both source orders; before it spend-missing and spend-unreadable; the ai-clip source is not asked for a list", () => {
    const f = aiMixed();
    writeChecklist(f.intakeDir, openChecklist(f.sha256, "take.mp4"));
    const other = writeLines(f.spendDir, "other.jsonl", [outcomeLine(f.aiSha256, { attempt_id: OTHER_ATTEMPT })]);
    const expectOpen = (r: { code: number; out: string; err: string }, out: string): void => {
      expect(r.code).toBe(2);
      expect(r.out).toBe("");
      expect(r.err).toBe("checklist-not-ready: source take: open-lines\n");
      expect(fs.readdirSync(out)).toEqual([]);
    };
    // the take first in the spec: its line, not the ai-clip source's not-in-spend
    expectOpen(apply(f, spendArgs([other])), f.outDir);
    // the ai-clip source first in the spec: the same line
    const aiFirst = clone(f.spec);
    aiFirst.sources = [aiFirst.sources[1], aiFirst.sources[0]];
    expect(validateSpec(aiFirst)).toEqual([]);
    const aiFirstPath = writeSpec(f, "ai-first.json", aiFirst);
    const out = tmp("open-beside-ai");
    expectOpen(apply(f, spendArgs([other]), { spec: aiFirstPath, out }), out);
    // the ai-clip source has no check list and is not asked for one: with the take's list ready its own code is given
    writeChecklist(f.intakeDir, readyChecklist(f.sha256, "take.mp4"));
    const spendOut = tmp("open-beside-ai-spend");
    const spendFault = apply(f, spendArgs([other]), { spec: aiFirstPath, out: spendOut });
    expect(spendFault.code).toBe(2);
    expect(spendFault.out).toBe("");
    expect(spendFault.err).toBe("not-in-spend: source ai has no outcome line of status ok for its attempt_id in --spend\n");
    expect(fs.readdirSync(spendOut)).toEqual([]);
    // given before the pass: no --spend, and a --spend file that is not JSON lines
    const missingOut = tmp("open-beside-ai-missing");
    const missing = apply(f, [], { spec: aiFirstPath, out: missingOut });
    expect(missing.code).toBe(2);
    expect(missing.out).toBe("");
    expect(missing.err).toBe("spend-missing: the spec holds an ai-clip source and --spend names no file\n");
    const torn = path.join(f.spendDir, "torn.jsonl");
    fs.writeFileSync(torn, '{"kind": "outcome"');
    const unreadable = apply(f, spendArgs([torn]), { spec: aiFirstPath, out: missingOut });
    expect(unreadable.code).toBe(2);
    expect(unreadable.out).toBe("");
    expect(unreadable.err).toBe("spend-unreadable: torn.jsonl has no final newline\n");
    expect(fs.readdirSync(missingOut)).toEqual([]);
  });

  // ── the clip look of an ai-clip source (A70) ──────────────────────────────────────────────

  /** A fixture with no video (makeAiPaperFixture): the gate comes before any probe or ffmpeg call. */
  function paper(): PaperFixture {
    const f = makeAiPaperFixture();
    fixtures.push(f);
    return f;
  }
  /** The sha256 of each file under a folder, by walking name; a folder is "dir". */
  function tree(dir: string): Record<string, string> {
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
  /** Run `fn` with the system ffmpeg reported missing (hasSystemFfmpeg of video/contactSheet.ts); the export is restored after. */
  function withoutFfmpeg<T>(fn: () => T): T {
    const spy = jest.spyOn(contactSheet, "hasSystemFfmpeg").mockReturnValue(false);
    try {
      return fn();
    } finally {
      spy.mockRestore();
    }
  }
  /** The paper fixture with a sentinel file in --out and a made-up spend record that fits its AI clip. */
  function gate(): { f: PaperFixture; before: Record<string, string>; spend: string } {
    const f = paper();
    fs.writeFileSync(path.join(f.outDir, "sentinel.txt"), "made-up: the out folder as it was\n");
    return { f, before: tree(f.outDir), spend: writeLines(f.spendDir, "record.jsonl", [outcomeLine(f.aiSha256)]) };
  }
  /** apply of a paper fixture with no system ffmpeg: a run that passes the gate goes on to its ffmpeg-missing. */
  const applyPaper = (f: PaperFixture, spend: string[], over: Partial<Record<string, string | null>> = {}, extra: string[] = []) =>
    withoutFfmpeg(() => apply(f, [...spendArgs(spend), ...extra], over));
  /** The refusal of the clip look gate: exit 2, the one stderr line of the code naming the source and its sha256, --out as it was. */
  function expectLookRefused(
    r: { code: number; out: string; err: string },
    f: PaperFixture,
    before: Record<string, string>,
    code: string,
    id: string,
    sha256: string,
  ): void {
    expect(r.code).toBe(2);
    expect(r.out).toBe("");
    const lines = r.err.split("\n").filter((l) => l !== "");
    expect(lines).toHaveLength(1);
    expect(lines[0].startsWith(`${code}: source ${id} sha256=${sha256}`)).toBe(true);
    expect(tree(f.outDir)).toEqual(before);
  }
  const NO_REASON = { line: "C4", by: "made-up looker", reason: "" };

  test("(36a) A70 no --clip-look: apply exits 2 with clip-not-looked naming the source and its sha256, --out as it was, also with no system ffmpeg (the gate is before the ffmpeg check)", () => {
    const { f, before, spend } = gate();
    expectLookRefused(applyPaper(f, [spend], { look: null }), f, before, "clip-not-looked", "ai", f.aiSha256);
  });

  test("(36b) A70 a --clip-look folder that does not exist: clip-not-looked naming the source and its sha256, --out as it was", () => {
    const { f, before, spend } = gate();
    expectLookRefused(applyPaper(f, [spend], { look: path.join(f.root, "gone-look") }), f, before, "clip-not-looked", "ai", f.aiSha256);
  });

  test("(36c) A70 a --clip-look folder with no passing record for the source's sha256: clip-not-looked naming the source and its sha256, --out as it was", () => {
    const { f, before, spend } = gate();
    expect(fs.readdirSync(f.lookDir)).toEqual([]);
    expectLookRefused(applyPaper(f, [spend], { look: f.lookDir }), f, before, "clip-not-looked", "ai", f.aiSha256);
  });

  test("(36d) A70 a source that --only leaves unused is still asked: clip-not-looked names it", () => {
    const { f, before, spend } = gate();
    const two = clone(f.spec);
    const takeOnly = clone(f.spec).videos[0];
    takeOnly.slug = "take-only";
    takeOnly.beats = [takeOnly.beats[0]];
    two.videos.push(takeOnly);
    expect(validateSpec(two)).toEqual([]);
    const spec = writeSpec(f, "two.json", two);
    expectLookRefused(applyPaper(f, [spend], { spec, look: null }, ["--only", "take-only"]), f, before, "clip-not-looked", "ai", f.aiSha256);
  });

  /** The paper fixture with a second ai-clip source, ai2, of its own file (other bytes, so another sha256) after the first. */
  function secondAi(f: PaperFixture): { spec: string; ai2: string; spend: string } {
    const text = "made-up bytes of a second AI clip, not a video";
    fs.writeFileSync(path.join(f.clipsDir, "ai2.mp4"), text);
    const ai2 = crypto.createHash("sha256").update(text).digest("hex");
    const two = clone(f.spec);
    two.sources.push({ ...two.sources[1], id: "ai2", file: "ai2.mp4", sha256: ai2, attempt_id: OTHER_ATTEMPT });
    expect(validateSpec(two)).toEqual([]);
    return { spec: writeSpec(f, "two-ai.json", two), ai2, spend: writeLines(f.spendDir, "two-ai.jsonl", [outcomeLine(f.aiSha256), outcomeLine(ai2, { attempt_id: OTHER_ATTEMPT })]) };
  }

  test("(36e) A70 two ai-clip sources, a stale record on the second and none on the first: clip-look-stale naming the second", () => {
    const { f, before } = gate();
    const { spec, ai2, spend } = secondAi(f);
    writeClipLook(f.lookDir, ai2, { checklist_version: "000000000000" });
    expectLookRefused(applyPaper(f, [spend], { spec, look: f.lookDir }), f, before, "clip-look-stale", "ai2", ai2);
  });

  test("(36f) A70 a spend fault and a missing look on one source give the spend code; with two ai-clip sources the first source's spend fault comes before the second's missing look", () => {
    const { f, before } = gate();
    const other = writeLines(f.spendDir, "other.jsonl", [outcomeLine(f.aiSha256, { attempt_id: OTHER_ATTEMPT })]);
    const r = applyPaper(f, [other], { look: null });
    expect(r.code).toBe(2);
    expect(r.out).toBe("");
    expect(r.err).toBe("not-in-spend: source ai has no outcome line of status ok for its attempt_id in --spend\n");
    expect(tree(f.outDir)).toEqual(before);
    const { spec } = secondAi(f);
    const onlyFirst = writeLines(f.spendDir, "only-ai.jsonl", [outcomeLine(f.aiSha256)]);
    const r2 = applyPaper(f, [onlyFirst], { spec, look: f.lookDir }); // ai2 has its spend line in no file and no look record
    expect(r2.code).toBe(2);
    expect(r2.out).toBe("");
    expect(r2.err).toBe("not-in-spend: source ai2 has no outcome line of status ok for its attempt_id in --spend\n");
    expect(tree(f.outDir)).toEqual(before);
  });

  test("(36g) A70 a record for another sha256 does not pass: clip-not-looked for the source", () => {
    const { f, before, spend } = gate();
    writeClipLook(f.lookDir, WRONG_SHA);
    expectLookRefused(applyPaper(f, [spend], { look: f.lookDir }), f, before, "clip-not-looked", "ai", f.aiSha256);
  });

  test("(36h) A70 a hand-written record with a no: clip-not-looked for the source", () => {
    const { f, before, spend } = gate();
    writeClipLook(f.lookDir, f.aiSha256, { answers: { C1: "no", C2: "yes", C3: "yes", C4: "yes", C5: "yes", C6: "yes", C7: "yes" } });
    expectLookRefused(applyPaper(f, [spend], { look: f.lookDir }), f, before, "clip-not-looked", "ai", f.aiSha256);
  });

  test("(36i) A70 a hand-written record whose frame times break the rule (2 frames): clip-not-looked for the source", () => {
    const { f, before, spend } = gate();
    writeClipLook(f.lookDir, f.aiSha256, { frame_times: [0, 3.958333], frame_sha256: ["ab".repeat(32), "cd".repeat(32)] });
    expectLookRefused(applyPaper(f, [spend], { look: f.lookDir }), f, before, "clip-not-looked", "ai", f.aiSha256);
  });

  test("(36j) A70 a record whose waived entry has no reason: clip-not-looked for the source; with a reason and a by name it passes the gate", () => {
    const { f, before, spend } = gate();
    const seven = { C1: "yes", C2: "yes", C3: "yes", C4: "waived", C5: "yes", C6: "yes", C7: "yes" };
    writeClipLook(f.lookDir, f.aiSha256, { answers: seven, waived: [NO_REASON] });
    expectLookRefused(applyPaper(f, [spend], { look: f.lookDir }), f, before, "clip-not-looked", "ai", f.aiSha256);
    writeClipLook(f.lookDir, f.aiSha256, { answers: seven, waived: [{ ...NO_REASON, reason: "made-up text on screen" }] });
    const pass = applyPaper(f, [spend], { look: f.lookDir });
    expect(pass.err.startsWith("ffmpeg-missing:")).toBe(true); // past the gate, stopped by the missing ffmpeg
    expect(pass.err).not.toContain("clip-not-looked");
  });

  test("(36k) A70 a record made under the old lines (one word of one line changed) refuses clip-look-stale for the source", () => {
    const { f, before, spend } = gate();
    const oldLines = CLIP_LINES.map((l) => (l.id === "C4" ? { ...l, text: l.text.replace("badge", "emblem") } : l));
    const oldVersion = checklistVersion(oldLines);
    expect(oldVersion).not.toBe(passingClipLook(f.aiSha256).checklist_version);
    writeClipLook(f.lookDir, f.aiSha256, { checklist_version: oldVersion });
    expectLookRefused(applyPaper(f, [spend], { look: f.lookDir }), f, before, "clip-look-stale", "ai", f.aiSha256);
  });

  test("(36l) A70 a clip-look/1 record (the four lines of ticket 8a) refuses clip-look-stale for the source: no ffmpeg run, --out as it was", () => {
    const { f, before, spend } = gate();
    // the record as ticket 8a wrote it: the four lines' version (docs/getspace-clip-look.md of 8a), no film, place or people
    const four = "b583f9a1dcea";
    writeClipLook(f.lookDir, f.aiSha256, { schema: "clip-look/1", checklist_version: four, answers: { C1: "yes", C2: "yes", C4: "yes", C5: "yes" } });
    const raw = JSON.parse(fs.readFileSync(path.join(f.lookDir, `${f.aiSha256}.cliplook.json`), "utf8")) as Record<string, unknown>;
    expect(raw.schema).toBe("clip-look/1");
    expect(raw.checklist_version).toBe(four);
    const r = applyPaper(f, [spend], { look: f.lookDir });
    expectLookRefused(r, f, before, "clip-look-stale", "ai", f.aiSha256);
    // the detail names the old schema, not a version pair
    expect(r.err).toContain(`: its clip look record is of the old schema clip-look/1, this code reads clip-look/2; look at the clip again and ack it under the current lines\n`);
  });

  test("(37) A70 the gate is not a wall: a spec with recorded-clip sources only needs no --clip-look, also when the folder named does not exist", () => {
    const f = paper();
    const takeOnly = clone(f.spec);
    takeOnly.sources = [takeOnly.sources[0]];
    takeOnly.videos[0].beats = [takeOnly.videos[0].beats[0]];
    takeOnly.videos[0].slug = "take-only";
    const spec = writeSpec(f, "take-only.json", takeOnly);
    expect(validateSpec(takeOnly)).toEqual([]);
    for (const look of [null, path.join(f.root, "gone-look")]) {
      const r = applyPaper(f, [], { spec, look });
      expect(r.code).toBe(2);
      expect(r.err.startsWith("ffmpeg-missing:")).toBe(true);
      expect(r.err).not.toContain("clip-not-looked");
      expect(r.err).not.toContain("clip-look-stale");
    }
  });

  test("(38) A70 apply calls checkClipLook once per ai-clip source, in spec order, and not for a recorded take", () => {
    const { f } = gate();
    const { spec, ai2, spend } = secondAi(f);
    writeClipLook(f.lookDir, f.aiSha256);
    writeClipLook(f.lookDir, ai2);
    const spy = jest.spyOn(clipLook, "checkClipLook");
    try {
      applyPaper(f, [spend], { spec, look: f.lookDir });
      expect(spy.mock.calls).toEqual([
        [f.lookDir, f.aiSha256],
        [f.lookDir, ai2],
      ]);
      spy.mockClear();
      applyPaper(f, [spend], { look: f.lookDir });
      expect(spy.mock.calls).toEqual([[f.lookDir, f.aiSha256]]);
    } finally {
      spy.mockRestore();
    }
  });

  ffTest("(39) A70 a passing record for each ai-clip source: the apply writes the cut as today; two sources with one sha256 are held to the one record", () => {
    const f = aiMixed();
    expect(fs.readdirSync(f.lookDir)).toEqual([`${f.aiSha256}.cliplook.json`]);
    const two = twoAiSpec(f.sha256, f.aiSha256);
    expect(validateSpec(two)).toEqual([]);
    const spec = writeSpec(f, "two-ai.json", two);
    const right = writeLines(f.spendDir, "right.jsonl", [outcomeLine(f.aiSha256), outcomeLine(f.aiSha256, { attempt_id: OTHER_ATTEMPT })]);
    const r = apply(f, spendArgs([right]), { spec }); // --clip-look names the look folder of the fixture
    expect(r.err).toBe("");
    expect(r.code).toBe(0);
    expect(r.out).toBe("clip-edit: wrote ai-mixed frames=90 sec=3\n");
    expect(fs.existsSync(path.join(f.outDir, "ai-mixed.mp4"))).toBe(true);
    expect(fs.readdirSync(f.lookDir)).toEqual([`${f.aiSha256}.cliplook.json`]); // the gate only reads
  });
});
