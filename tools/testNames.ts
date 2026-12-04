/**
 * Test names, read from the test sources with the TypeScript compiler (no test run).
 *
 *   list [--rev <commit>]        one line per jest test: the id, a tab, the describe chain and the title
 *   check --base <commit>        the bw gate: named ids come from HARNESS_GATE_REMOVED_TESTS (newline joined)
 *   check-pr --base <commit>     the PR workflow: named ids come from `Removed-test:` lines of TEST_NAMES_PR_BODY
 *
 * A test id is `<file path>::<12 hex>`; the hex is the first 12 signs of sha256 over the describe titles then the test
 * title, joined by " > ". A title that is a string literal counts as its value, any other first argument as its source
 * text. Base and head are compared as multisets. Class lost-test: a base id is gone at the head and is not named.
 * Class named-not-removed: a named id is not lost. docs/test-names.md
 */
import { execFileSync } from "child_process";
import { createHash } from "crypto";
import * as fs from "fs";
import * as path from "path";
import * as ts from "typescript";

/** The engine refuses a test id over 300 bytes: 286 for the path, 2 for `::`, 12 for the hex. */
const PATH_MAX_BYTES = 286;
const HASH_HEX = 12;
const JOIN = " > ";
const ID_SHAPE = /^[^\s]+::[0-9a-f]{12}$/;
const ID_MAX_BYTES = 300;
const SHA_SHAPE = /^[0-9a-f]{40}$|^[0-9a-f]{64}$/;
const BODY_LINE = "Removed-test:";
const REASON_SPLIT = " -- ";
/** How many ids each class prints at most. */
const SHOWN = 50;
/** Bytes that are not UTF-8 refuse: a test file the tool cannot read is not a test file it lists. */
const UTF8 = new TextDecoder("utf-8", { fatal: true });

/** A refusal: the message is printed and the tool exits 1. */
class Refused extends Error {}

function refuse(message: string): never {
  throw new Refused(message);
}

export interface Entry {
  id: string;
  /** The describe titles then the test title, joined by " > ". */
  title: string;
}

export interface Options {
  rev?: string;
  base?: string;
}

/** One git call whose output is read; a failed call refuses. */
function git(root: string, args: string[], input?: string): string {
  try {
    return execFileSync("git", ["-C", root, ...args], { input, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["pipe", "pipe", "pipe"] });
  } catch {
    return refuse(`git ${args[0]} failed`);
  }
}

/** The full sha of a commit of this clone; anything else refuses. */
function commitSha(root: string, rev: string): string {
  const sha = git(root, ["rev-parse", "--verify", "--end-of-options", `${rev}^{commit}`]).trim();
  if (!SHA_SHAPE.test(sha)) refuse(`${rev} is not a commit of this clone`);
  return sha;
}

/** The tracked *.test.ts paths as git prints them, in place (no rev) or at a commit. */
function testFiles(root: string, rev?: string): string[] {
  const out = rev === undefined ? git(root, ["ls-files", "-z"]) : git(root, ["ls-tree", "-r", "--name-only", "-z", rev]);
  return out.split("\0").filter((f) => f.endsWith(".test.ts"));
}

/** A path that could not be named as a test id makes the tool refuse instead of listing an id the engine rejects. */
function checkPath(file: string): void {
  if (/[\s\p{Cc}]/u.test(file) || Buffer.byteLength(file) > PATH_MAX_BYTES) {
    refuse(`the test path ${JSON.stringify(file)} holds whitespace or a control character, or is over ${PATH_MAX_BYTES} bytes`);
  }
}

/** The id of one test: the path, then 12 hex over the describe titles then the test title. */
export function idFor(file: string, titles: string[]): string {
  const h = createHash("sha256").update(titles.join(JOIN), "utf8").digest("hex").slice(0, HASH_HEX);
  return `${file}::${h}`;
}

/** The node without the brackets, casts and non-null signs around it. */
function unwrap(e: ts.Expression): ts.Node {
  let n: ts.Node = e;
  while (ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isNonNullExpression(n) || ts.isTypeAssertionExpression(n) || ts.isSatisfiesExpression(n)) {
    n = n.expression;
  }
  return n;
}

type CallKind = "test" | "describe" | "table";

/** The `it`, `test` or `describe` identifier a call target ends with, and the links after it. Null for anything else. */
function targetOf(target: ts.Expression): { name: string; links: string[] } | null {
  const links: string[] = [];
  let e = unwrap(target);
  if (ts.isTaggedTemplateExpression(e)) e = unwrap(e.tag);
  while (ts.isPropertyAccessExpression(e)) {
    links.unshift(e.name.text);
    e = unwrap(e.expression);
  }
  if (!ts.isIdentifier(e) || (e.text !== "it" && e.text !== "test" && e.text !== "describe")) return null;
  return { name: e.text, links };
}

/**
 * What a call names: `it` or `test` (test), `describe`, or the table call of an `.each` form (table), behind
 * any modifier links (skip, only, todo, each, concurrent). Anything else is null. `it.each(rows)("title", fn)` and
 * `it.each`table`("title", fn)` are one test each: a call is read from the target of its table call.
 */
function callKind(target: ts.Expression): CallKind | null {
  const kind = (t: { name: string; links: string[] } | null): CallKind | null => (t === null ? null : t.name === "describe" ? "describe" : "test");
  const e = unwrap(target);
  if (ts.isTaggedTemplateExpression(e)) return kind(targetOf(e.tag)); // it.each`table`("title", fn)
  if (ts.isCallExpression(e)) {
    // A call whose target is a call (it.each(rows)("title", fn)): one test, named by the table call's own target.
    const table = targetOf(e.expression);
    return table !== null && table.links[table.links.length - 1] === "each" ? kind(table) : null;
  }
  const t = targetOf(target);
  if (t === null) return null;
  return t.links[t.links.length - 1] === "each" ? "table" : kind(t);
}

/** A string literal counts as its value; anything else (a template, a variable, an .each format) as its source text. */
function titleText(arg: ts.Expression, source: ts.SourceFile): string {
  const a = unwrap(arg);
  return ts.isStringLiteral(a) || ts.isNoSubstitutionTemplateLiteral(a) ? a.text : a.getText(source);
}

/** One entry per it/test call of a test file, in source order. */
export function readEntries(file: string, text: string): Entry[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const out: Entry[] = [];
  const walk = (node: ts.Node, chain: string[]) => {
    if (ts.isCallExpression(node)) {
      const kind = callKind(node.expression);
      const first = node.arguments[0];
      if (kind === "test" && first !== undefined) {
        const titles = [...chain, titleText(first, source)];
        out.push({ id: idFor(file, titles), title: titles.join(JOIN) });
      } else if (kind === "describe") {
        chain = first === undefined ? [...chain, ""] : [...chain, titleText(first, source)];
      }
    }
    ts.forEachChild(node, (child) => walk(child, chain));
  };
  walk(source, []);
  return out;
}

/** The texts of the test files of one commit, read from git in one call (no checkout). */
function readAtRev(root: string, rev: string, files: string[]): string[] {
  let out: Buffer;
  try {
    out = execFileSync("git", ["-C", root, "cat-file", "--batch"], { input: files.map((f) => `${rev}:${f}\n`).join(""), maxBuffer: 256 * 1024 * 1024 });
  } catch {
    return refuse("the base test files cannot be read from git");
  }
  const texts: string[] = [];
  let pos = 0;
  for (const file of files) {
    const eol = out.indexOf(10, pos);
    const header = eol < 0 ? "" : out.slice(pos, eol).toString("utf8");
    const m = /^[0-9a-f]+ blob (\d+)$/.exec(header);
    if (!m) refuse(`${file} cannot be read at the base commit`);
    const size = Number(m[1]);
    try {
      texts.push(UTF8.decode(out.slice(eol + 1, eol + 1 + size)));
    } catch {
      refuse(`${file} at the base commit is not UTF-8 text`);
    }
    pos = eol + 1 + size + 1;
  }
  return texts;
}

/** The entries of the folder (the head) or of a commit (the base). */
export function listEntries(root: string, opts: Options = {}): Entry[] {
  const rev = opts.rev === undefined ? undefined : commitSha(root, opts.rev);
  const files = testFiles(root, rev);
  files.forEach(checkPath);
  const texts = rev === undefined
    ? files.map((f) => {
        try {
          return UTF8.decode(fs.readFileSync(path.join(root, f)));
        } catch {
          return refuse(`${f} cannot be read as UTF-8 text`);
        }
      })
    : readAtRev(root, rev, files);
  return files.flatMap((f, i) => readEntries(f, texts[i]));
}

/** The named ids of a ticket: HARNESS_GATE_REMOVED_TESTS, newline joined. Unset refuses; empty names nothing. */
export function namedFromTicket(text: string | undefined): string[] {
  if (text === undefined) refuse("HARNESS_GATE_REMOVED_TESTS is unset");
  return text.split("\n").filter((line) => line !== "");
}

/**
 * The named ids of a PR body: the lines `Removed-test: <id> -- <reason>`. Other lines are prose and are not read.
 * Unset refuses; a Removed-test line without ` -- ` refuses, naming the line.
 */
export function namedFromBody(body: string | undefined): string[] {
  if (body === undefined) refuse("TEST_NAMES_PR_BODY is unset");
  const named: string[] = [];
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line.startsWith(BODY_LINE)) continue;
    const entry = line.slice(BODY_LINE.length).trim();
    const split = entry.indexOf(REASON_SPLIT);
    if (split < 0) refuse(`a Removed-test line holds no "${REASON_SPLIT}" (id -- reason): ${JSON.stringify(line)}`);
    named.push(entry.slice(0, split).trim());
  }
  return named;
}

function checkNamed(named: string[]): string[] {
  for (const id of named) {
    if (!ID_SHAPE.test(id) || Buffer.byteLength(id) > ID_MAX_BYTES) {
      refuse(`a named id is not a test id (path, ::, 12 hex, no whitespace): ${JSON.stringify(id)}`);
    }
  }
  return named;
}

export interface Verdict {
  /** Lost and not named: the base entry, with its readable title. */
  lost: Entry[];
  /** Named and not lost. */
  kept: string[];
}

/** Base against head as multisets: a base id held twice and once at the head is lost once. */
export function compare(base: Entry[], head: Entry[], named: string[]): Verdict {
  const left = new Map<string, number>();
  for (const e of head) left.set(e.id, (left.get(e.id) ?? 0) + 1);
  const lost: Entry[] = [];
  for (const e of base) {
    const n = left.get(e.id) ?? 0;
    if (n > 0) left.set(e.id, n - 1);
    else lost.push(e);
  }
  const lostIds = new Set(lost.map((e) => e.id));
  return {
    lost: lost.filter((e) => !named.includes(e.id)),
    kept: [...new Set(named)].filter((id) => !lostIds.has(id)).sort(),
  };
}

/** The problem lines of a check; empty when the head keeps or names each base test. */
export function verdict(root: string, base: string, head: Entry[], named: string[]): string[] {
  const baseEntries = listEntries(root, { rev: base });
  if (baseEntries.length === 0) refuse("the base test list holds no test id");
  const v = compare(baseEntries, head, checkNamed(named));
  const lines: string[] = [];
  if (v.lost.length > 0) {
    lines.push(`class lost-test: ${v.lost.length} base test(s) are gone and not named. Name each id, in the ticket (bw new --removed-test "<id> -- <reason>") or in a PR body line (Removed-test: <id> -- <reason>):`);
    for (const e of v.lost.slice(0, SHOWN)) lines.push(`lost-test: ${e.id}\t${e.title}`);
    if (v.lost.length > SHOWN) lines.push(`lost-test: and ${v.lost.length - SHOWN} more`);
  }
  if (v.kept.length > 0) {
    lines.push(`class named-not-removed: ${v.kept.length} named test(s) are not lost:`);
    for (const id of v.kept.slice(0, SHOWN)) lines.push(`named-not-removed: ${id}`);
    if (v.kept.length > SHOWN) lines.push(`named-not-removed: and ${v.kept.length - SHOWN} more`);
  }
  return lines;
}

function usage(): never {
  refuse("usage: tools/testNames.ts list [--rev <commit>] | check --base <commit> | check-pr --base <commit>");
}

function parseOptions(args: string[]): Options {
  const o: Options = {};
  for (let i = 0; i < args.length; i += 1) {
    const key = args[i];
    const value = args[i + 1];
    if ((key === "--rev" || key === "--base") && value !== undefined && !(key in o)) {
      o[key === "--rev" ? "rev" : "base"] = value;
      i += 1;
    } else usage();
  }
  return o;
}

function main(argv: string[]): number {
  const root = process.cwd();
  const [mode, ...rest] = argv;
  try {
    const o = parseOptions(rest);
    if (mode === "list" && o.base === undefined) {
      for (const e of listEntries(root, { rev: o.rev })) process.stdout.write(`${e.id}\t${e.title}\n`);
      return 0;
    }
    if ((mode === "check" || mode === "check-pr") && o.rev === undefined && o.base !== undefined) {
      const named = mode === "check" ? namedFromTicket(process.env.HARNESS_GATE_REMOVED_TESTS) : namedFromBody(process.env.TEST_NAMES_PR_BODY);
      // A PR is judged from where it left the base branch, so a test added on master since is not lost.
      const base = mode === "check" ? commitSha(root, o.base) : commitSha(root, git(root, ["merge-base", commitSha(root, o.base), "HEAD"]).trim());
      const lines = verdict(root, base, listEntries(root), named);
      if (lines.length > 0) {
        for (const line of lines) process.stderr.write(`test-names: ${line}\n`);
        return 1;
      }
      process.stdout.write(`test-names: ok (${named.length} named)\n`);
      return 0;
    }
    usage();
  } catch (e) {
    if (e instanceof Refused) {
      process.stderr.write(`test-names: ${e.message}\n`);
      return 1;
    }
    throw e;
  }
}

// The exit code is set, not forced: process.exit() can drop output still queued for a pipe (the engine reads one).
if (require.main === module) process.exitCode = main(process.argv.slice(2));
