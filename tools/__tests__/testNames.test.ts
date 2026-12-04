/**
 * tools/testNames.ts. Each arm builds a scratch git repo under the OS temp folder at run time (no fixture folder is
 * committed) and calls the tool by its command line, as the gate and the PR workflow call it. Nothing is installed:
 * a scratch clone links this checkout's node_modules.
 */
import { execFileSync, spawnSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import * as testNames from "../testNames";

jest.setTimeout(180000);

const REPO = path.join(__dirname, "..", "..");
const TOOL = path.join(REPO, "tools", "testNames.ts");
const TSX = path.join(REPO, "node_modules", "tsx", "dist", "cli.mjs");
const idFor = testNames.idFor;
/** The shape of an id, and the shape with the line `list` prints. */
const ID = /^[^\s]+::[0-9a-f]{12}$/;
const LINE = /^[^\s]+::[0-9a-f]{12}\t[^\n]+$/;

const BASE = ['describe("d", () => {', '  it("x", () => {});', '  it("y", () => {});', "});", ""].join("\n");
const RENAMED = BASE.replace('it("x"', 'it("x2"');
const X = idFor("a.test.ts", ["d", "x"]);
const Y = idFor("a.test.ts", ["d", "y"]);

/** Arms that need a POSIX shell or file modes return at the top on Windows, where the gate and the workflow do not run; they stay written as it( so each has an id. */
const win32 = process.platform === "win32";

const made: string[] = [];
afterAll(() => {
  for (const d of made) fs.rmSync(d, { recursive: true, force: true });
});

/** One git call in a scratch repo: a fixed identity, no hook, no signature, no global config. */
function git(dir: string, ...args: string[]): string {
  return execFileSync("git", ["-C", dir, "-c", "user.name=scratch", "-c", "user.email=", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args], {
    encoding: "utf8",
    env: { PATH, HOME: os.tmpdir(), GIT_CONFIG_GLOBAL: "/dev/null" },
    stdio: ["ignore", "pipe", "pipe"],
  });
}

/** Writes files of a scratch repo (folders are made). */
function put(dir: string, files: Record<string, string>): void {
  for (const [file, text] of Object.entries(files)) {
    const p = path.join(dir, file);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, text);
  }
}

/** Stages what changed (a deleted file too) and commits it; returns the new head. */
function commit(dir: string, message: string): string {
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", message);
  return git(dir, "rev-parse", "HEAD").trim();
}

/** A scratch repo whose first commit holds these files. With `ignored`, a .gitignore for the clone's extras comes first. */
function scratch(files: Record<string, string>, ignored = false): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "test-names-"));
  made.push(dir);
  // No trailing slash: git matches a link (node_modules) by name only.
  put(dir, ignored ? { ".gitignore": "node_modules\ntools\ngates\n", ...files } : files);
  git(dir, "init", "-q");
  commit(dir, "base");
  return dir;
}

/**
 * A scratch clone that can run the gate script and the workflow step: it holds a copy of the gate, a copy of the
 * tool, and (link) this checkout's node_modules, (no-tsx) a node_modules without tsx, or (none) no node_modules.
 */
function clone(files: Record<string, string>, deps: "link" | "no-tsx" | "none" = "link"): string {
  const dir = scratch(files, true);
  put(dir, {
    "tools/testNames.ts": fs.readFileSync(TOOL, "utf8"),
    "gates/test-names.sh": fs.readFileSync(path.join(REPO, "gates", "test-names.sh"), "utf8"),
  });
  fs.chmodSync(path.join(dir, "gates", "test-names.sh"), 0o755);
  if (deps === "link") fs.symlinkSync(path.join(REPO, "node_modules"), path.join(dir, "node_modules"));
  if (deps === "no-tsx") fs.mkdirSync(path.join(dir, "node_modules", "typescript"), { recursive: true });
  return dir;
}

interface Run {
  status: number;
  out: string;
  err: string;
}

/** PATH of this run, for a child env that holds PATH and what an arm names. */
const PATH = process.env.PATH ?? "";

/** The tool by its command line in `cwd`. */
function tool(args: string[], cwd: string, env: Record<string, string> = {}): Run {
  const r = spawnSync("node", [TSX, TOOL, ...args], { cwd, encoding: "utf8", env: { PATH, ...env } });
  if (r.error) throw r.error;
  return { status: r.status ?? -1, out: r.stdout, err: r.stderr };
}

/** gates/test-names.sh of the scratch clone, started as the engine starts it. An undefined value is left unset. */
function gate(dir: string, env: Record<string, string | undefined>): Run {
  const e: Record<string, string> = { PATH };
  for (const [k, v] of Object.entries(env)) if (v !== undefined) e[k] = v;
  const r = spawnSync(path.join(dir, "gates", "test-names.sh"), [], { cwd: dir, encoding: "utf8", env: e });
  if (r.error) throw r.error;
  return { status: r.status ?? -1, out: r.stdout, err: r.stderr };
}

/** The ids of the lines `list` prints. */
function ids(listed: Run): string[] {
  return listed.out.split("\n").filter((l) => l !== "").map((l) => l.split("\t")[0]);
}

describe("tools/testNames.ts", () => {
  describe("1. lost and kept", () => {
    it("a renamed test is lost-test, with its id and its title on one line, and passes once that id is named", () => {
      const dir = scratch({ "a.test.ts": BASE });
      const base = git(dir, "rev-parse", "HEAD").trim();
      expect(tool(["list", "--rev", base], dir).out).toContain(`${X}\td > x\n`);
      put(dir, { "a.test.ts": RENAMED });
      commit(dir, "rename");

      const lost = tool(["check", "--base", base], dir, { HARNESS_GATE_REMOVED_TESTS: "" });
      expect(lost.status).toBe(1);
      const line = lost.err.split("\n").find((l) => l.includes(X));
      expect(line).toContain("lost-test");
      expect(line).toContain("d > x");
      expect(lost.err).not.toContain("named-not-removed");

      const named = tool(["check", "--base", base], dir, { HARNESS_GATE_REMOVED_TESTS: X });
      expect([named.status, named.out]).toEqual([0, "test-names: ok (1 named)\n"]);
    });

    it("a named id on an unchanged head is named-not-removed; a head that adds a test passes", () => {
      const dir = scratch({ "a.test.ts": BASE });
      const base = git(dir, "rev-parse", "HEAD").trim();
      const kept = tool(["check", "--base", base], dir, { HARNESS_GATE_REMOVED_TESTS: X });
      expect(kept.status).toBe(1);
      expect(kept.err.split("\n").find((l) => l.includes(X))).toContain("named-not-removed");
      expect(kept.err).not.toContain("lost-test");

      put(dir, { "a.test.ts": BASE.replace('it("y", () => {});', 'it("y", () => {}); it("z", () => {});') });
      commit(dir, "add");
      expect(tool(["check", "--base", base], dir, { HARNESS_GATE_REMOVED_TESTS: "" }).status).toBe(0);
    });

    it("a file moved with its content unchanged is lost-test: the id carries the path", () => {
      const dir = scratch({ "a.test.ts": BASE });
      const base = git(dir, "rev-parse", "HEAD").trim();
      fs.unlinkSync(path.join(dir, "a.test.ts"));
      put(dir, { "b.test.ts": BASE });
      commit(dir, "move");

      const lost = tool(["check", "--base", base], dir, { HARNESS_GATE_REMOVED_TESTS: "" });
      expect(lost.status).toBe(1);
      expect(lost.err).toContain(`lost-test: ${X}\t`);
      expect(lost.err).toContain(`lost-test: ${Y}\t`);
    });
  });

  describe("2. what counts as a name", () => {
    const EACH = 'describe("d", () => { test.each([[1, 2]])("adds %i and %i", (a, b) => {}); });\n';
    const TPL = "describe(\"d\", () => { it(`x ${1}`, () => {}); });\n";
    const SKIP = 'describe("d", () => { it.skip("x", () => {}); });\n';
    const ONE = BASE.replace('  it("y", () => {});\n', "");
    const D2 = 'describe("d2"';
    /** name, the base file, the head file, the titles of the base name, the titles of the head name. */
    const CHANGES: [string, string, string, string[], string[]][] = [
      ["describe title", ONE, ONE.replace('describe("d"', D2), ["d", "x"], ["d2", "x"]],
      ["an .each format string", EACH, EACH.replace("adds %i", "sums %i"), ["d", "adds %i and %i"], ["d", "sums %i and %i"]],
      ["a template-literal source", TPL, TPL.replace("${1}", "${2}"), ["d", "`x ${1}`"], ["d", "`x ${2}`"]],
      ["the title of it.skip", SKIP, SKIP.replace('it.skip("x"', 'it.skip("x3"'), ["d", "x"], ["d", "x3"]],
    ];

    it.each(CHANGES)("a changed %s is lost-test, and passes when the id of the base title is named", (_, before, after, was, now) => {
      const dir = scratch({ "a.test.ts": before });
      const base = git(dir, "rev-parse", "HEAD").trim();
      put(dir, { "a.test.ts": after });
      commit(dir, "change");
      const lostId = idFor("a.test.ts", was);

      const lost = tool(["check", "--base", base], dir, { HARNESS_GATE_REMOVED_TESTS: "" });
      expect([lost.status, lost.err.includes(`lost-test: ${lostId}\t`)]).toEqual([1, true]);
      expect(ids(tool(["list"], dir))).toEqual([idFor("a.test.ts", now)]);
      const named = tool(["check", "--base", base], dir, { HARNESS_GATE_REMOVED_TESTS: lostId });
      expect([named.status, named.err]).toEqual([0, ""]);
    });

    it("a changed describe title loses each test of the block", () => {
      const dir = scratch({ "a.test.ts": BASE });
      const base = git(dir, "rev-parse", "HEAD").trim();
      put(dir, { "a.test.ts": BASE.replace('describe("d"', D2) });
      commit(dir, "describe");
      const lost = tool(["check", "--base", base], dir, { HARNESS_GATE_REMOVED_TESTS: "" });
      expect(lost.err.split("\n").filter((l) => l.startsWith("test-names: lost-test: ")).map((l) => l.split("\t")[1])).toEqual(["d > x", "d > y"]);
    });

    it("a base file with it(x) twice and one copy deleted at the head is lost-test; one named id covers each lost copy", () => {
      const dir = scratch({ "a.test.ts": BASE.replace('it("y"', 'it("x"') });
      const base = git(dir, "rev-parse", "HEAD").trim();
      expect(ids(tool(["list", "--rev", base], dir))).toEqual([X, X]);

      put(dir, { "a.test.ts": 'describe("d", () => { it("x", () => {}); });\n' });
      commit(dir, "one copy");
      const lost = tool(["check", "--base", base], dir, { HARNESS_GATE_REMOVED_TESTS: "" });
      expect([lost.status, lost.err.split("\n").filter((l) => l.includes(`lost-test: ${X}`))]).toEqual([1, [expect.stringContaining("d > x")]]);

      put(dir, { "a.test.ts": 'describe("d", () => {});\n' });
      commit(dir, "no copy");
      expect(tool(["check", "--base", base], dir, { HARNESS_GATE_REMOVED_TESTS: "" }).status).toBe(1);
      expect(tool(["check", "--base", base], dir, { HARNESS_GATE_REMOVED_TESTS: X }).status).toBe(0);
    });

    it("a changed body with the title kept passes, and a title moved from it( to test( keeps its id", () => {
      const dir = scratch({ "a.test.ts": BASE });
      const base = git(dir, "rev-parse", "HEAD").trim();
      put(dir, { "a.test.ts": BASE.replace('it("x", () => {});', 'test("x", () => { throw new Error("new body"); });') });
      commit(dir, "body");
      expect(ids(tool(["list"], dir))).toEqual([X, Y]);
      expect(tool(["check", "--base", base], dir, { HARNESS_GATE_REMOVED_TESTS: "" }).status).toBe(0);
    });

    it("lists one entry per it/test call behind skip, only, todo, each and concurrent", () => {
      const text = [
        'describe("a", () => {',
        '  describe("b", () => { it("x", () => {}); });',
        '  it.only("y", () => {}); it.todo("z"); it.concurrent("w", () => {});',
        '  it.skip.each([[1]])("adds %i", (n) => {}); test.concurrent.each([[1]])("has %i", (n) => {});',
        "  it.each`table`(\"tagged\", () => {}); describe.each([[1]])(\"block %i\", () => { it(\"in a block\", () => {}); });",
        '  test("x", () => {});',
        "});",
      ].join("\n");
      expect(testNames.readEntries("a.test.ts", text).map((e) => e.title)).toEqual(["a > b > x", "a > y", "a > z", "a > w", "a > adds %i", "a > has %i", "a > tagged", "a > block %i > in a block", "a > x"]);
      // A string literal counts as its value; the hash is over the titles, not over their joined text.
      const id = (source: string) => testNames.readEntries("a.test.ts", source)[0].id;
      expect(id("it('x', () => {});")).toBe(id('it("x", () => {});'));
      expect(id("it.each([[1]])('x', (n) => {});")).toBe(id('it("x", () => {});'));
      expect(id("it.each([[1]])('x', (n) => {});")).toMatch(ID);
      expect(testNames.readEntries("a.test.ts", "it.each([[1]]); make()('x', () => {});")).toEqual([]);
      // The path and the order of the titles are part of the hash.
      expect(idFor("a.test.ts", ["a", "b"])).not.toBe(idFor("a.test.ts", ["b", "a"]));
      expect(idFor("a.test.ts", ["a", "b"])).not.toBe(idFor("b.test.ts", ["a", "b"]));
    });
  });

  describe("3. id shape", () => {
    it("at the head each id has the shape, is at most 300 bytes, and each tracked test file has its ids", () => {
      const listed = tool(["list"], REPO);
      expect(listed.status).toBe(0);
      const rows = listed.out.split("\n").filter((l) => l !== "");
      expect(rows.length).toBeGreaterThanOrEqual(1600);
      for (const row of rows) {
        expect(row).toMatch(LINE);
        expect(Buffer.byteLength(row.split("\t")[0])).toBeLessThanOrEqual(300);
      }
      const tracked = execFileSync("git", ["-C", REPO, "ls-files", "-z"]).toString().split("\0").filter((f) => f.endsWith(".test.ts"));
      const files = new Set(ids(listed).map((id) => id.split("::")[0]));
      expect(tracked.filter((f) => !files.has(f))).toEqual([]);
    });

    it("a 1000-byte title gives an id under 300 bytes", () => {
      const title = "t".repeat(1000);
      const dir = scratch({ "a.test.ts": `describe("d", () => { it("${title}", () => {}); });\n` });
      const listed = tool(["list"], dir);
      expect(listed.status).toBe(0);
      expect(ids(listed)).toEqual([idFor("a.test.ts", ["d", title])]);
      expect(Buffer.byteLength(ids(listed)[0])).toBeLessThan(300);
    });

    it("list --rev <base> prints the base ids while the folder holds a renamed title", () => {
      const dir = scratch({ "a.test.ts": BASE });
      const base = git(dir, "rev-parse", "HEAD").trim();
      put(dir, { "a.test.ts": RENAMED });
      expect(ids(tool(["list", "--rev", base], dir))).toEqual([X, Y]);
      expect(ids(tool(["list"], dir))).toEqual([idFor("a.test.ts", ["d", "x2"]), Y]);
    });

    it("a tracked test path holding a blank, or over 286 bytes, makes list exit 1", () => {
      const blank = scratch({ "a b.test.ts": 'it("x", () => {});\n' });
      const refused = tool(["list"], blank);
      expect([refused.status, refused.err]).toEqual([1, expect.stringContaining('"a b.test.ts"')]);
      expect(refused.out).toBe("");

      // Four folder names of 80 bytes: the path is over 286 bytes, each name under the file-name limit.
      // Git on Windows cannot commit a path this long, so the long half runs elsewhere.
      if (process.platform === "win32") return;
      const long = scratch({ [`${Array(4).fill("p".repeat(80)).join("/")}/x.test.ts`]: 'it("x", () => {});\n' });
      const tooLong = tool(["list"], long);
      expect([tooLong.status, tooLong.out]).toEqual([1, ""]);
    });
  });

  describe("4. gate caller", () => {
    /** A clone where the head renames x and drops y. */
    const renamed = (deps: "link" | "no-tsx" | "none" = "link") => {
      const dir = clone({ "a.test.ts": BASE }, deps);
      const base = git(dir, "rev-parse", "HEAD").trim();
      put(dir, { "a.test.ts": RENAMED.replace('  it("y", () => {});\n', "") });
      return { dir, base, head: commit(dir, "rename") };
    };

    it("fails closed on a bad HARNESS_GATE_BASE, a HARNESS_GATE_HEAD that is not the folder HEAD, an unset HARNESS_GATE_REMOVED_TESTS, and missing typescript or tsx", () => {
      if (win32) return;
      const { dir, base, head } = renamed();
      const good = { HARNESS_GATE_BASE: base, HARNESS_GATE_HEAD: head, HARNESS_GATE_REMOVED_TESTS: "" };
      const bad: [string, Record<string, string | undefined>][] = [
        ["base unset", { ...good, HARNESS_GATE_BASE: undefined }],
        ["base short", { ...good, HARNESS_GATE_BASE: "abc123" }],
        ["base uppercase", { ...good, HARNESS_GATE_BASE: base.toUpperCase() }],
        ["base not a commit", { ...good, HARNESS_GATE_BASE: "0".repeat(40) }],
        ["head is the base", { ...good, HARNESS_GATE_HEAD: base }],
        ["head short", { ...good, HARNESS_GATE_HEAD: head.slice(0, 7) }],
        ["removed unset", { ...good, HARNESS_GATE_REMOVED_TESTS: undefined }],
      ];
      for (const [name, env] of bad) {
        const r = gate(dir, env);
        expect([name, r.status, r.err]).toEqual([name, 1, expect.stringMatching(/^test-names: (HARNESS_GATE_|the base is not)/)]);
      }

      for (const deps of ["no-tsx", "none"] as const) {
        const same = renamed(deps);
        const r = gate(same.dir, { HARNESS_GATE_BASE: same.base, HARNESS_GATE_HEAD: same.head, HARNESS_GATE_REMOVED_TESTS: "" });
        expect([deps, r.status, r.err]).toEqual([deps, 1, expect.stringContaining("node_modules")]);
      }
    });

    it("passes with HARNESS_GATE_REMOVED_TESTS set and empty when no test is lost, and with a lost id named, newline joined", () => {
      if (win32) return;
      const same = clone({ "a.test.ts": BASE });
      const sha = git(same, "rev-parse", "HEAD").trim();
      const ok = gate(same, { HARNESS_GATE_BASE: sha, HARNESS_GATE_HEAD: sha, HARNESS_GATE_REMOVED_TESTS: "" });
      expect([ok.status, ok.out]).toEqual([0, "test-names: ok (0 named)\n"]);

      const { dir, base, head } = renamed();
      const unnamed = gate(dir, { HARNESS_GATE_BASE: base, HARNESS_GATE_HEAD: head, HARNESS_GATE_REMOVED_TESTS: "" });
      expect(unnamed.status).toBe(1);
      const named = gate(dir, { HARNESS_GATE_BASE: base, HARNESS_GATE_HEAD: head, HARNESS_GATE_REMOVED_TESTS: `${X}\n${Y}\n` });
      expect([named.status, named.out]).toEqual([0, "test-names: ok (2 named)\n"]);
    });

    it("is defined like node-checks and head only; the path map gives it to each key that lists node-checks", () => {
      const def = JSON.parse(fs.readFileSync(path.join(REPO, "gates", "test-names.json"), "utf8"));
      expect(Object.keys(def).sort()).toEqual(["args", "both_ends", "id", "max_output_bytes", "program", "timeout_ms"]);
      expect(def).toMatchObject({ id: "test-names", program: "gates/test-names.sh", args: [], both_ends: false });
      expect(def.timeout_ms).toBeGreaterThan(0);
      expect(def.max_output_bytes).toBeGreaterThan(0);

      const map: Record<string, string[]> = JSON.parse(fs.readFileSync(path.join(REPO, "gates", "path-map.json"), "utf8"));
      // Each key that lists node-checks lists test-names too, and no other key lists it.
      expect(Object.keys(map).filter((k) => map[k].includes("node-checks") !== map[k].includes("test-names"))).toEqual([]);
      expect(Object.keys(map).filter((k) => map[k].includes("test-names")).length).toBeGreaterThan(20);
    });

    it("installs nothing and can be started by the engine", () => {
      if (win32) return;
      const script = fs.readFileSync(path.join(REPO, "gates", "test-names.sh"), "utf8");
      expect(script).not.toMatch(/npm (ci|install)|npx /);
      expect(script).toContain("node_modules/typescript");
      expect(script).toContain("node_modules/tsx");
      // The engine starts the program itself: a gate file without the executable bit fails with spawn-error.
      expect(fs.statSync(path.join(REPO, "gates", "test-names.sh")).mode & 0o111).toBe(0o111);
    });
  });

  describe("5. workflow caller", () => {
    // A Windows checkout may hold CRLF; the checks below read LF.
    const WORKFLOW = fs.readFileSync(path.join(REPO, ".github", "workflows", "test-names.yml"), "utf8").replace(/\r\n/g, "\n");
    const lines = WORKFLOW.split("\n");
    const indent = (line: string) => line.length - line.trimStart().length;

    it("runs on pull_request to master for opened, synchronize, reopened and edited, on ubuntu only, with full history", () => {
      expect(WORKFLOW).toMatch(/pull_request:\n\s+branches:\s*\[master\]\n\s+types:\s*\[opened, synchronize, reopened, edited\]/);
      const runsOn = lines.filter((l) => /^\s+runs-on:/.test(l));
      expect(runsOn).toHaveLength(1);
      expect(runsOn[0]).toMatch(/ubuntu/);
      expect(WORKFLOW).toMatch(/fetch-depth:\s*0/);
    });

    it("passes the PR body and the base sha through an env map, and no run step holds an expression", () => {
      const uses = lines.map((l, i) => [l, i] as [string, number]).filter(([l]) => l.includes("${{ github.event"));
      expect(uses.length).toBeGreaterThan(0);
      for (const [line, i] of uses) {
        expect(line).toMatch(/^\s+[A-Z_]+: \$\{\{ github\.event\.pull_request\.(body|base\.sha) \}\}$/);
        let j = i - 1;
        while (j >= 0 && (lines[j].trim() === "" || indent(lines[j]) >= indent(line))) j -= 1;
        expect(lines[j].trim()).toBe("env:");
      }
      for (const line of lines.filter((l) => /^\s+run:/.test(l))) expect(line).not.toContain("${{");
    });

    /** The run step of the workflow that calls the tool, run with sh in a scratch clone and the two env values. */
    const step = (dir: string, env: Record<string, string>): Run => {
      const command = lines.map((l) => /^\s+run: (.+)$/.exec(l)).find((m) => m?.[1].includes("tools/testNames.ts"))?.[1];
      if (!command) throw new Error("the workflow holds no run step");
      const r = spawnSync("sh", ["-c", command], { cwd: dir, encoding: "utf8", env: { PATH, ...env } });
      if (r.error) throw r.error;
      return { status: r.status ?? -1, out: r.stdout, err: r.stderr };
    };

    it("the two Removed-test ids are named; a line without ` -- ` exits 1 and the message names it", () => {
      if (win32) return;
      const dir = clone({ "a.test.ts": BASE });
      const base = git(dir, "rev-parse", "HEAD").trim();
      put(dir, { "a.test.ts": BASE.replace('it("x"', 'it("x2"').replace('it("y"', 'it("y2"') });
      commit(dir, "rename two");
      const prose = "Renames two cases after the split.\n\nNo behaviour change.\n";
      const named = `${prose}Removed-test: ${X} -- the case now covers the split input\nRemoved-test: ${Y} -- same\n`;

      const ok = step(dir, { TEST_NAMES_BASE: base, TEST_NAMES_PR_BODY: named });
      expect([ok.status, ok.out]).toEqual([0, "test-names: ok (2 named)\n"]);

      const bad = `Removed-test: ${X} -- the case now covers the split input\nRemoved-test: no reason on this line\n`;
      const refused = step(dir, { TEST_NAMES_BASE: base, TEST_NAMES_PR_BODY: bad });
      expect([refused.status, refused.err]).toEqual([1, expect.stringContaining("Removed-test: no reason on this line")]);

      const unnamed = step(dir, { TEST_NAMES_BASE: base, TEST_NAMES_PR_BODY: prose });
      expect(unnamed.err.split("\n").filter((l) => l.startsWith("test-names: lost-test: ")).map((l) => l.split("\t")[0])).toEqual([`test-names: lost-test: ${X}`, `test-names: lost-test: ${Y}`]);
    });

    it("reads the base lines of a CRLF body and leaves prose alone", () => {
      const body = `Intro\r\n  Removed-test: ${X} -- why\r\nnot a removal: ${Y} -- nope\r\n`;
      expect(testNames.namedFromBody(body)).toEqual([X]);
      expect(() => testNames.namedFromBody(undefined)).toThrow("TEST_NAMES_PR_BODY is unset");
      expect(testNames.namedFromTicket(`${X}\n\n${Y}\n`)).toEqual([X, Y]);
      expect(() => testNames.namedFromTicket(undefined)).toThrow("HARNESS_GATE_REMOVED_TESTS is unset");
    });

    it("judges a PR from the merge base: a test added on master since the branch left is not lost", () => {
      if (win32) return;
      const dir = clone({ "a.test.ts": BASE });
      put(dir, { "c.test.ts": 'describe("new", () => { it("on master", () => {}); });\n' });
      const fork = git(dir, "rev-parse", "HEAD").trim();
      const master = commit(dir, "add on master");
      git(dir, "checkout", "-q", "-b", "topic", fork);
      put(dir, { "a.test.ts": RENAMED });
      const pr = commit(dir, "rename on the branch");
      expect(git(dir, "rev-parse", "HEAD").trim()).toBe(pr);

      const named = step(dir, { TEST_NAMES_BASE: master, TEST_NAMES_PR_BODY: `Removed-test: ${X} -- why\n` });
      expect([named.status, named.out, named.err]).toEqual([0, "test-names: ok (1 named)\n", ""]);
    });
  });

  describe("7. docs", () => {
    it("docs/test-names.md says what an id is, how to get one, the two classes and the two ways to name a removal", () => {
      const doc = fs.readFileSync(path.join(REPO, "docs", "test-names.md"), "utf8");
      for (const needle of ["tools/testNames.ts list", "lost-test", "named-not-removed", 'bw new --removed-test "<id> -- <reason>"', "Removed-test: <id> -- <reason>", "No jest run"]) {
        expect(doc).toContain(needle);
      }
    });
  });
});
