/**
 * Test fixture for clip:edit — a small clip made at test time by the system ffmpeg in a folder
 * under the OS temp dir, plus a spec and a minimal intake record, beside it a ready check list.
 * No clip file lives in the repo.
 */

import { spawnSync } from "child_process";
import * as crypto from "crypto";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import { SERVICE_CAP_GROUPS } from "../adapters/videogen";
import type { ClipEditSpec } from "./clipEdit";
import { checklistVersion, frameTimes } from "./clipLook";
import { buildChecklist } from "./clipIntake";
import { resolveSystemFfmpeg } from "./contactSheet";

export interface EditFixture {
  root: string;
  clipsDir: string;
  intakeDir: string;
  outDir: string;
  specPath: string;
  spec: ClipEditSpec;
  sha256: string;
  clipFile: string;
  cleanup: () => void;
}

/** A check list as the tests read and change one. */
export interface TestChecklist {
  schema: string;
  sha256: string;
  file_name: string;
  looked_by: string;
  lines: { kind: string; answer: string; note: string }[];
  shown?: unknown;
}

/** The check list of a take as clip intake writes it: the 15 lines not checked, no looker. */
export function openChecklist(sha256: string, fileName: string): TestChecklist {
  return buildChecklist(sha256, fileName) as unknown as TestChecklist;
}

/** A ready check list of a made-up take: the 15 lines clear and a made-up looker. */
export function readyChecklist(sha256: string, fileName: string): TestChecklist {
  const c = openChecklist(sha256, fileName);
  return { ...c, looked_by: "made-up looker", lines: c.lines.map((l) => ({ ...l, answer: "clear" })) };
}

/** Write a check list of a take into an intake folder (its name is <sha256>.checklist.json). */
export function writeChecklist(intakeDir: string, list: TestChecklist): string {
  const p = path.join(intakeDir, `${list.sha256}.checklist.json`);
  fs.writeFileSync(p, JSON.stringify(list) + "\n");
  return p;
}

/** The intake record of a made-up take (intake's shape, with the tmp path of its clip) and its
 *  ready check list, both into the intake folder. */
export function writeTakeFiles(intakeDir: string, fileName: string, clipFile: string, sha256: string): void {
  fs.writeFileSync(
    path.join(intakeDir, `${sha256}.intake.json`),
    JSON.stringify({ schema: "clip-intake/1", file_name: fileName, source_path: clipFile, sha256 }) + "\n",
  );
  writeChecklist(intakeDir, readyChecklist(sha256, fileName));
}

/** The fixture spec for a clip with this sha256: 2 beats, 75 frames, 2.5 s at 30 fps. */
export function fixtureSpec(sha256: string, slug = "test-cut"): ClipEditSpec {
  return {
    schema: "clip-edit/1",
    output: { width: 360, height: 640, fps: 30, crop_top: 80, pad_color: "#FFFFFF" },
    sources: [
      {
        id: "a",
        file: "fixture.mp4",
        sha256,
        width: 360,
        height: 568,
        blur: [
          { from: 0, to: 1.5, x: 20, y: 100, w: 160, h: 120, hides: "made-up test plate" },
          { from: 2.2, to: 2.8, x: 180, y: 300, w: 160, h: 120, hides: "made-up test name" },
        ],
        cut: [{ from: 1.5, to: 2, hides: "made-up test plate" }],
      },
    ],
    videos: [
      {
        slug,
        beats: [
          { n: 1, clip: "first", dur: 1.5, pieces: [{ src: "a", from: 0, to: 1 }, { src: "a", still: 1, sec: 0.5 }] },
          { n: 2, clip: "second", dur: 1, pieces: [{ src: "a", from: 2, to: 3 }] },
        ],
      },
    ],
  };
}

/** Make the fixture folder. Needs the system ffmpeg (drawbox, noise, select, testsrc2). */
export function makeEditFixture(): EditFixture {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "clip-edit-"));
  const clipsDir = path.join(root, "clips");
  const intakeDir = path.join(root, "intake");
  const outDir = path.join(root, "out");
  for (const d of [clipsDir, intakeDir, outDir]) fs.mkdirSync(d);
  const clipFile = path.join(clipsDir, "fixture.mp4");
  // Noise on a test pattern, magenta over the whole frame from 1.5 s up to (not including) 2 s,
  // then two of three frames kept: a variable-frame-rate clip.
  const vf =
    "noise=alls=40:allf=t+u," +
    "drawbox=x=0:y=0:w=iw:h=ih:color=magenta:t=fill:enable='gte(t,1.5)*lt(t,2)'," +
    "select='not(eq(mod(n,3),1))'";
  const res = spawnSync(
    resolveSystemFfmpeg(),
    ["-y", "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=size=360x568:rate=25:duration=4", "-vf", vf, "-fps_mode", "vfr", "-c:v", "libx264", "-pix_fmt", "yuv420p", clipFile],
    { encoding: "utf8" },
  );
  if (res.status !== 0) throw new Error(`fixture clip failed: ${res.stderr}`);
  const sha256 = crypto.createHash("sha256").update(fs.readFileSync(clipFile)).digest("hex");
  writeTakeFiles(intakeDir, "fixture.mp4", clipFile, sha256);
  const spec = fixtureSpec(sha256);
  const specPath = path.join(root, "spec.json");
  fs.writeFileSync(specPath, JSON.stringify(spec, null, 2) + "\n");
  return { root, clipsDir, intakeDir, outDir, specPath, spec, sha256, clipFile, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

/** A root under the OS temp folder with the clips, intake and out folders of a fixture. */
function folders(): { root: string; clipsDir: string; intakeDir: string; outDir: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "clip-edit-"));
  const clipsDir = path.join(root, "clips");
  const intakeDir = path.join(root, "intake");
  const outDir = path.join(root, "out");
  for (const d of [clipsDir, intakeDir, outDir]) fs.mkdirSync(d);
  return { root, clipsDir, intakeDir, outDir };
}

/** A small test clip (the ffmpeg arguments after the log level) with its intake record and ready
 *  check list (neither for intake false, the AI clip of the ai-mixed fixture); returns its sha256. */
export function makeSource(f: { clipsDir: string; intakeDir: string }, file: string, args: string[], intake = true): string {
  const clipFile = path.join(f.clipsDir, file);
  const res = spawnSync(resolveSystemFfmpeg(), ["-y", "-hide_banner", "-loglevel", "error", ...args, clipFile], { encoding: "utf8" });
  if (res.status !== 0) throw new Error(`fixture clip ${file} failed: ${res.stderr}`);
  const sha256 = crypto.createHash("sha256").update(fs.readFileSync(clipFile)).digest("hex");
  if (intake) writeTakeFiles(f.intakeDir, file, clipFile, sha256);
  return sha256;
}

/** A second made-up take (second.mp4, 360x568, 30 fps, 2 s) beside the clip of a fixture, with its
 *  intake record and ready check list; returns its sha256. */
export function makeSecondTake(f: { clipsDir: string; intakeDir: string }): string {
  return makeSource(f, "second.mp4", ["-f", "lavfi", "-i", "testsrc2=size=360x568:rate=30:duration=2", "-c:v", "libx264", "-pix_fmt", "yuv420p"]);
}

/** A spec of two takes, a and b, and two videos: first-cut plays a alone, second-cut plays b alone. */
export function twoTakeSpec(aSha: string, bSha: string): ClipEditSpec {
  return {
    schema: "clip-edit/1",
    output: { width: 360, height: 640, fps: 30, crop_top: 80, pad_color: "#FFFFFF" },
    sources: [
      { id: "a", file: "fixture.mp4", sha256: aSha, width: 360, height: 568, blur: [], cut: [] },
      { id: "b", file: "second.mp4", sha256: bSha, width: 360, height: 568, blur: [], cut: [] },
    ],
    videos: [
      { slug: "first-cut", beats: [{ n: 1, clip: "one", dur: 1, pieces: [{ src: "a", from: 0, to: 1 }] }] },
      { slug: "second-cut", beats: [{ n: 1, clip: "one", dur: 1, pieces: [{ src: "b", from: 0, to: 1 }] }] },
    ],
  };
}

/** The cut window of the second mixed source, 1.5 s up to (not including) 1.8 s: black and white
 *  bands of 50 rows down its 400 rows. A read with another crop moves the bands, so the cut proof
 *  of the check depends on the crop (a one-colour window would look the same under another crop). */
const BAND_WINDOW_VF = [0, 50, 100, 150, 200, 250, 300, 350]
  .map((y, i) => `drawbox=x=0:y=${y}:w=iw:h=50:color=${i % 2 === 0 ? "black" : "white"}:t=fill:enable='gte(t,1.5)*lt(t,1.8)'`)
  .join(",");

/** Two sources that differ in size, frame rate and crop_top, one video of 90 frames (3 s at 30 fps):
 *  a 360x500 25 fps gray noise clip with a green band on its top 80 rows (crop_top 80), and a 240x400
 *  24 fps noise clip with a sound track, a blur box that plays, a window of bands with prove_absent
 *  and a held frame (crop_top 0). output.crop_top (40) is neither source's crop. */
export function mixedSpec(bandSha: string, soundSha: string, slug = "mixed-cut"): ClipEditSpec {
  return {
    schema: "clip-edit/1",
    output: { width: 360, height: 640, fps: 30, crop_top: 40, pad_color: "#FFFFFF" },
    sources: [
      { id: "band", file: "band.mp4", sha256: bandSha, width: 360, height: 500, crop_top: 80, blur: [], cut: [] },
      {
        id: "sound",
        file: "sound.mp4",
        sha256: soundSha,
        width: 240,
        height: 400,
        crop_top: 0,
        blur: [{ from: 0, to: 1, x: 100, y: 150, w: 80, h: 80, hides: "made-up test plate" }],
        cut: [{ from: 1.5, to: 1.8, hides: "made-up test name", prove_absent: { from: 1.55, to: 1.75 } }],
      },
    ],
    videos: [
      {
        slug,
        beats: [
          { n: 1, clip: "first", dur: 1, pieces: [{ src: "band", from: 0, to: 1 }] },
          { n: 2, clip: "second", dur: 2, pieces: [{ src: "sound", from: 0, to: 1 }, { src: "sound", still: 1.2, sec: 0.5 }, { src: "sound", from: 2, to: 2.5 }] },
        ],
      },
    ],
  };
}

export interface SpecFixture extends EditFixture {
  /** The other clips of the fixture, by source id. */
  clipOf: Record<string, string>;
}

export function makeMixedFixture(): SpecFixture {
  const f = folders();
  const band = makeSource(f, "band.mp4", [
    "-f",
    "lavfi",
    "-i",
    "color=c=0x808080:s=360x500:r=25:d=3",
    "-vf",
    "noise=alls=20:allf=t,drawbox=x=0:y=0:w=iw:h=80:color=0x00FF00:t=fill",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
  ]);
  const sound = makeSource(f, "sound.mp4", [
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=240x400:rate=24:duration=4",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:duration=4",
    "-vf",
    `noise=alls=40:allf=t+u,${BAND_WINDOW_VF}`,
    "-map",
    "0:v",
    "-map",
    "1:a",
    "-c:a",
    "aac",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
  ]);
  const spec = mixedSpec(band, sound);
  const specPath = path.join(f.root, "spec.json");
  fs.writeFileSync(specPath, JSON.stringify(spec, null, 2) + "\n");
  const clipOf = { band: path.join(f.clipsDir, "band.mp4"), sound: path.join(f.clipsDir, "sound.mp4") };
  return { ...f, specPath, spec, sha256: band, clipFile: clipOf.band, clipOf, cleanup: () => fs.rmSync(f.root, { recursive: true, force: true }) };
}

// ── the ai-mixed fixture: a recorded take beside an ai-clip source ─────────────────────────

/** A made-up attempt id of the AI clip of the ai-mixed fixture, and one of another attempt. */
export const AI_ATTEMPT = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
export const OTHER_ATTEMPT = "9f8e7d6c-5b4a-4938-8271-6f5e4d3c2b1a";

/** A service of the AI video cap group and one outside it, read from the exported table. */
const serviceOfGroup = (group: string): string => {
  const service = Object.keys(SERVICE_CAP_GROUPS).find((k) => SERVICE_CAP_GROUPS[k] === group);
  if (service === undefined) throw new Error(`the service table has no service of the cap group ${group}`);
  return service;
};
export const VIDEO_SERVICE = serviceOfGroup("ai-video");
export const STILL_SERVICE = serviceOfGroup("ai-image");

/** A made-up outcome line of a video clip whose file has `sha256`; a test plants its faults in `over`. */
export function outcomeLine(sha256: string, over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    kind: "outcome",
    attempt_id: AI_ATTEMPT,
    time: "2026-01-01T00:00:00.000Z",
    service: VIDEO_SERVICE,
    cost_usd: 0.1,
    status: "ok",
    file: "made-up-clip.mp4",
    file_sha256: sha256,
    ...over,
  };
}

/** Write `lines` as JSON lines (each ending with a newline) to <dir>/<name>; returns its path. */
export function writeLines(dir: string, name: string, lines: unknown[]): string {
  const p = path.join(dir, name);
  fs.writeFileSync(p, lines.map((l) => `${JSON.stringify(l)}\n`).join(""));
  return p;
}

/** One video of 90 frames (3 s at 30 fps): a recorded take of 360x500 with a green band on its top
 *  80 rows and no crop_top of its own (so output.crop_top, 80, cuts the band), then an ai-clip source
 *  of 240x400 with a blue band on its top 80 rows (used whole), a stretch and a zoom piece. Both
 *  sources are 1:1 at the output width 360 with crop 0, and the AI clip also with output.crop_top
 *  taken, as a spec that lists it as a recorded take does. */
export function aiMixedSpec(takeSha: string, aiSha: string, slug = "ai-mixed"): ClipEditSpec {
  return {
    schema: "clip-edit/1",
    output: { width: 360, height: 640, fps: 30, crop_top: 80, pad_color: "#FFFFFF" },
    sources: [
      { id: "take", file: "take.mp4", sha256: takeSha, width: 360, height: 500, blur: [], cut: [] },
      { id: "ai", file: "ai.mp4", sha256: aiSha, kind: "ai-clip", attempt_id: AI_ATTEMPT, width: 240, height: 400, blur: [], cut: [] },
    ],
    videos: [
      {
        slug,
        beats: [
          { n: 1, clip: "one", dur: 1, pieces: [{ src: "take", from: 0, to: 1 }] },
          { n: 2, clip: "two", dur: 2, pieces: [{ src: "ai", from: 0, to: 1 }, { src: "ai", from: 1, to: 2, zoom_to: 1.12 }] },
        ],
      },
    ],
  };
}

/** aiMixedSpec with a second ai-clip source, ai2, after the first: the same file under
 *  OTHER_ATTEMPT, played by no piece. */
export function twoAiSpec(takeSha: string, aiSha: string): ClipEditSpec {
  const s = aiMixedSpec(takeSha, aiSha);
  s.sources.push({ ...s.sources[1], id: "ai2", attempt_id: OTHER_ATTEMPT, blur: [], cut: [] });
  return s;
}

export interface AiFixture extends SpecFixture {
  /** The sha256 of the AI clip (sha256 is the take's). */
  aiSha256: string;
  /** A folder for the made-up spend record files the tests write. */
  spendDir: string;
  /** The look folder, holding a passing clip look record of the AI clip. */
  lookDir: string;
}

/** A passing clip look record of a made-up clip: 4 s at 24 fps, the AI clip of the ai-mixed
 *  fixture, no car, place other and no person (so it needs no reference); `over` replaces
 *  its fields. No video is read. */
export function passingClipLook(sha256: string, over: Record<string, unknown> = {}): Record<string, unknown> {
  const times = frameTimes(4, 24);
  return {
    schema: "clip-look/2",
    clip_sha256: sha256,
    checklist_version: checklistVersion(),
    duration_s: 4,
    fps: 24,
    frame_times: times,
    frame_sha256: times.map((_, i) => crypto.createHash("sha256").update(`made-up frame ${i} of ${sha256}`).digest("hex")),
    item: "made-up-clip",
    cars: [],
    film: "test-film",
    place: "other",
    place_ref_sha256: null,
    people: [],
    cast_ref_sha256: {},
    answers: { C1: "yes", C2: "yes", C3: "yes", C4: "yes", C5: "yes", C6: "yes", C7: "yes" },
    waived: [],
    by: "made-up looker",
    time: "2026-01-01T00:00:00.000Z",
    ...over,
  };
}

/** Write a passing clip look record of `sha256` into a look folder; returns its path. */
export function writeClipLook(lookDir: string, sha256: string, over: Record<string, unknown> = {}): string {
  const p = path.join(lookDir, `${sha256}.cliplook.json`);
  fs.writeFileSync(p, `${JSON.stringify(passingClipLook(sha256, over), null, 2)}\n`);
  return p;
}

/** The clips of aiMixedSpec: the take at 25 fps, the AI clip at 24 fps with a sound track and no
 *  intake record; the look folder holds a passing record of the AI clip. */
export function makeAiMixedFixture(): AiFixture {
  const f = folders();
  const spendDir = path.join(f.root, "spend");
  fs.mkdirSync(spendDir);
  const lookDir = path.join(f.root, "look");
  fs.mkdirSync(lookDir);
  const take = makeSource(f, "take.mp4", [
    "-f",
    "lavfi",
    "-i",
    "color=c=0x808080:s=360x500:r=25:d=3",
    "-vf",
    "noise=alls=20:allf=t,drawbox=x=0:y=0:w=iw:h=80:color=0x00FF00:t=fill",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
  ]);
  const aiSha256 = makeSource(
    f,
    "ai.mp4",
    [
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=240x400:rate=24:duration=4",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=4",
      "-vf",
      "noise=alls=40:allf=t+u,drawbox=x=0:y=0:w=iw:h=80:color=0x2040E0:t=fill",
      "-map",
      "0:v",
      "-map",
      "1:a",
      "-c:a",
      "aac",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
    ],
    false,
  );
  const spec = aiMixedSpec(take, aiSha256);
  const specPath = path.join(f.root, "spec.json");
  fs.writeFileSync(specPath, JSON.stringify(spec, null, 2) + "\n");
  const clipOf = { take: path.join(f.clipsDir, "take.mp4"), ai: path.join(f.clipsDir, "ai.mp4") };
  writeClipLook(lookDir, aiSha256);
  return { ...f, spendDir, lookDir, specPath, spec, sha256: take, clipFile: clipOf.take, clipOf, aiSha256, cleanup: () => fs.rmSync(f.root, { recursive: true, force: true }) };
}

export interface PaperFixture extends SpecFixture {
  /** The sha256 of the made-up AI clip bytes (sha256 is the take's). */
  aiSha256: string;
  /** A folder for the made-up spend record files the tests write. */
  spendDir: string;
  /** An empty look folder for the clip look records a test writes. */
  lookDir: string;
}

/** A fixture with no video at all: take.mp4 and ai.mp4 hold made-up bytes, and the spec is
 *  aiMixedSpec of their sha256. clip:edit reaches the clip look gate before it probes a source
 *  or runs ffmpeg, so the gate cases run without ffmpeg. */
export function makeAiPaperFixture(): PaperFixture {
  const f = folders();
  const spendDir = path.join(f.root, "spend");
  const lookDir = path.join(f.root, "look");
  for (const d of [spendDir, lookDir]) fs.mkdirSync(d);
  const bytes = (file: string, tag: string): string => {
    const text = `made-up bytes of ${tag}, not a video`;
    fs.writeFileSync(path.join(f.clipsDir, file), text);
    return crypto.createHash("sha256").update(text).digest("hex");
  };
  const take = bytes("take.mp4", "the take");
  const aiSha256 = bytes("ai.mp4", "the AI clip");
  writeTakeFiles(f.intakeDir, "take.mp4", path.join(f.clipsDir, "take.mp4"), take);
  const spec = aiMixedSpec(take, aiSha256);
  const specPath = path.join(f.root, "spec.json");
  fs.writeFileSync(specPath, JSON.stringify(spec, null, 2) + "\n");
  const clipOf = { take: path.join(f.clipsDir, "take.mp4"), ai: path.join(f.clipsDir, "ai.mp4") };
  return { ...f, spendDir, lookDir, specPath, spec, sha256: take, clipFile: clipOf.take, clipOf, aiSha256, cleanup: () => fs.rmSync(f.root, { recursive: true, force: true }) };
}

/** A zoom video of one piece: the detail clip 0 .. to s, ending at zoom_to. 30 fps. */
export function zoomSpec(sha256: string, zoomTo: number, to: number, slug = "zoom-cut"): ClipEditSpec {
  return {
    schema: "clip-edit/1",
    output: { width: 360, height: 640, fps: 30, crop_top: 0, pad_color: "#FFFFFF" },
    sources: [{ id: "z", file: "zoom.mp4", sha256, width: 360, height: 480, blur: [], cut: [] }],
    videos: [{ slug, beats: [{ n: 1, clip: "one", dur: to, pieces: [{ src: "z", from: 0, to, zoom_to: zoomTo }] }] }],
  };
}

/** The picture of the zoom clips: a dark gray base under a 16 px grid, with a red, a yellow and a
 *  blue box off centre (no green in it, so a green band can be told from the picture). */
const DETAIL_VF =
  "drawgrid=w=16:h=16:t=1:color=0x808080," +
  "drawbox=x=20:y=150:w=100:h=80:color=0xE02020:t=fill," +
  "drawbox=x=210:y=130:w=60:h=60:color=0xF0F000:t=fill," +
  "drawbox=x=250:y=380:w=90:h=90:color=0x2050E0:t=fill";

/** Three clips for the zoom tests: a 360x480 detail clip; a 360x590 one drawn with DETAIL_VF at
 *  its own frame rows, then a green band on its top 110 rows; and a flat gray 360x480 one. The spec
 *  is zoomSpec of the detail clip, zoom_to 1.12 over one second. */
export function makeZoomFixture(): SpecFixture {
  const f = folders();
  const z = makeSource(f, "zoom.mp4", ["-f", "lavfi", "-i", "color=c=0x404040:s=360x480:r=30:d=2", "-vf", DETAIL_VF, "-c:v", "libx264", "-pix_fmt", "yuv420p"]);
  makeSource(f, "zoom-band.mp4", [
    "-f",
    "lavfi",
    "-i",
    "color=c=0x404040:s=360x590:r=30:d=2",
    "-vf",
    `${DETAIL_VF},drawbox=x=0:y=0:w=iw:h=110:color=0x00FF00:t=fill`,
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
  ]);
  makeSource(f, "flat.mp4", ["-f", "lavfi", "-i", "color=c=0x808080:s=360x480:r=30:d=2", "-c:v", "libx264", "-pix_fmt", "yuv420p"]);
  const spec = zoomSpec(z, 1.12, 1);
  const specPath = path.join(f.root, "spec.json");
  fs.writeFileSync(specPath, JSON.stringify(spec, null, 2) + "\n");
  const clipOf = {
    z: path.join(f.clipsDir, "zoom.mp4"),
    band: path.join(f.clipsDir, "zoom-band.mp4"),
    flat: path.join(f.clipsDir, "flat.mp4"),
  };
  return { ...f, specPath, spec, sha256: z, clipFile: clipOf.z, clipOf, cleanup: () => fs.rmSync(f.root, { recursive: true, force: true }) };
}
