/**
 * Row A69 — the spec check of the four paid tools, and film:budget room.
 *
 * A paid run names its film spec with --spec. One shared check reads the spec, runs
 * checkFilmSpec on it with no plan tie, and holds the call to the spend file that
 * budget.ledger names and to a ceiling that is not above budget.cap_usd. The check reads
 * no key, sends nothing and writes nothing; each paid tool runs it after its argument parse
 * and before its build step. docs/film-budget.md holds the lines and the code words.
 *
 * film:budget room is the same check plus the room left after one price: the price_usd of a
 * stills[] or clips[] item, or --price for a paid step the spec does not list.
 *
 * This file is imported by the paid adapters, and it imports adapters/videogen.ts and
 * video/filmSpec.ts (which imports the paid adapters back), so no imported value is read
 * while the module loads.
 */

import * as fs from "fs";
import * as path from "path";

import { checkFilmSpec } from "../video/filmSpec";
import { checkFolder, formatUsdMicro, formatUsdMicroDown, readLedgerTotal, Refusal, usdToMicro } from "./videogen";

export interface CliResult {
  code: number;
  out: string;
  err: string;
}

type Json = Record<string, unknown>;
const asObj = (v: unknown): Json => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Json) : {});
const asArr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

// ── the shared check ────────────────────────────────────────────────────────────────────

/** What a passing spec check hands back. */
export interface SpecBudget {
  /** The real path of the spec file. */
  specReal: string;
  /** budget.cap_usd in whole micro-USD. */
  capMicro: number;
  /** budget.reserve_usd in whole micro-USD. */
  reserveMicro: number;
  /** The spend file budget.ledger names: the real folder of the spec plus that name. */
  ledgerReal: string;
}

/** (a) and (b): the spec is readable JSON and passes checkFilmSpec with no plan tie. */
function readCheckedSpec(file: string): Json {
  let text: string;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch {
    throw new Refusal("spec-invalid", `spec ${file} is not readable JSON`);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Refusal("spec-invalid", `spec ${file} is not readable JSON`);
  }
  const faults = checkFilmSpec(raw);
  if (faults.length > 0) {
    throw new Refusal("spec-not-passed", `${file}: ${faults.length} fault${faults.length === 1 ? "" : "s"}; first: ${faults[0]}`);
  }
  return asObj(raw);
}

/** A spec that passes, with the budget read out of it: steps (a) to (c). */
interface CheckedSpec {
  raw: Json;
  s: SpecBudget;
}

/** (a) to (c): the spec passes and names its spend file. */
function loadChecked(specFile: string): CheckedSpec {
  const raw = readCheckedSpec(specFile);
  const budget = asObj(raw.budget);
  const specReal = fs.realpathSync(specFile);
  const specFolder = checkFolder(path.dirname(specReal), "ledger folder");
  const ledgerReal = path.join(specFolder, String(budget.ledger));
  // a name with a folder part (sub/spend.jsonl): that folder goes through checkFolder too
  checkFolder(path.dirname(ledgerReal), "ledger folder");
  return {
    raw,
    s: {
      specReal,
      capMicro: usdToMicro(budget.cap_usd as number),
      reserveMicro: usdToMicro(budget.reserve_usd as number),
      ledgerReal,
    },
  };
}

/** (d): --ledger against the current folder, the way the paid tools resolve it. */
export function resolveLedger(ledger: string): string {
  const folder = checkFolder(path.dirname(ledger), "ledger folder");
  return path.join(folder, path.basename(ledger));
}

/**
 * (a) to (e), the check of a paid call: the spec passes, --ledger is the file the spec
 * names, and --ceiling-usd is not above budget.cap_usd.
 */
export function checkSpecBudget(specFile: string, ledger: string, ceilingUsd: number): SpecBudget {
  const s = loadChecked(specFile).s;
  const ledgerArg = resolveLedger(ledger);
  if (ledgerArg !== s.ledgerReal) {
    throw new Refusal("wrong-ledger", `--ledger resolves to ${ledgerArg}, the spec names ${s.ledgerReal}`);
  }
  const ceilingMicro = usdToMicro(ceilingUsd);
  if (ceilingMicro > s.capMicro) {
    throw new Refusal("over-spec-cap", `--ceiling-usd ${printCap(ceilingMicro)} is above budget.cap_usd ${printCap(s.capMicro)} of spec ${s.specReal}`);
  }
  return s;
}

/**
 * The check of a paid run. A --live run without --spec refuses; a dry run without --spec
 * is allowed and returns undefined.
 */
export function checkPaidSpec(spec: string | undefined, ledger: string, ceilingUsd: number, live: boolean): SpecBudget | undefined {
  if (spec === undefined) {
    if (live) throw new Refusal("spec-missing", "a --live run needs --spec <film spec file>");
    return undefined;
  }
  return checkSpecBudget(spec, ledger, ceilingUsd);
}

/** The last stdout line of a dry run that names a spec (no final newline). */
export function filmSpecLine(prefix: string, s: SpecBudget): string {
  return `${prefix}: film-spec file=${s.specReal} cap usd=${printCap(s.capMicro)} ledger=${s.ledgerReal}`;
}

/** Whole micro-USD as plain decimals: no exponent and no trailing zeros (1 -> "1", 250000 -> "0.25"). */
export function printCap(micro: number): string {
  const whole = Math.floor(micro / 1e6);
  const frac = String(micro - whole * 1e6).padStart(6, "0").replace(/0+$/, "");
  return frac === "" ? String(whole) : `${whole}.${frac}`;
}

// ── film:budget room ────────────────────────────────────────────────────────────────────

export const PASS_LINE = "PASS film-budget";
/** The verb and its options, without the npm run part (docs/film-budget.md holds the run line). */
export const USAGE = "film:budget room --spec <file> (--item <id> | --price <usd>)";
const ROOM_FLAGS = new Set(["--spec", "--item", "--price"]);
/** A plain number: no sign, exponent or separators (a copy of CEILING_RE of adapters/videogen.ts). */
const PLAIN_NUMBER_RE = /^(?:\d+(?:\.\d+)?|\.\d+)$/;

export interface RoomArgs {
  spec: string;
  item?: string;
  price?: string;
}

/** The first argument is the verb; this file builds room and refuses another verb with usage. */
export function parseRoomArgs(argv: string[]): RoomArgs {
  if (argv[0] !== "room") throw new Refusal("usage", `the first argument is the verb room: ${USAGE}`);
  const vals: Record<string, string> = {};
  for (let i = 1; i < argv.length; i++) {
    const k = argv[i];
    if (!ROOM_FLAGS.has(k)) throw new Refusal("usage", `unknown option ${JSON.stringify(k)}`);
    if (i + 1 >= argv.length) throw new Refusal("usage", `bad or incomplete argument ${k}`);
    if (k in vals) throw new Refusal("usage", `${k} is given twice`);
    vals[k] = argv[++i];
  }
  if (vals["--spec"] === undefined) throw new Refusal("usage", `missing required argument --spec (${USAGE})`);
  const item = vals["--item"];
  const price = vals["--price"];
  if ((item === undefined) === (price === undefined)) throw new Refusal("usage", `give one of --item <id> and --price <usd> (${USAGE})`);
  if (price !== undefined && !PLAIN_NUMBER_RE.test(price)) throw new Refusal("usage", "--price must be a plain number");
  return { spec: vals["--spec"], item, price };
}

/** The price of --item: the price_usd of the one stills[] or clips[] item of that id, in whole micro-USD. */
function itemPriceMicro(raw: Json, id: string): number {
  const found = ["stills", "clips"].flatMap((key) => asArr(raw[key]).map(asObj).filter((o) => o.id === id));
  if (found.length > 1) throw new Refusal("item-ambiguous", `${id} is in stills[] and in clips[]`);
  if (found.length === 0) throw new Refusal("item-missing", `${id} is in no stills[] or clips[] item`);
  return usdToMicro(found[0].price_usd as number);
}

/**
 * The free pre-check: exit 0 with three stdout lines, exit 2 with one stderr line that
 * starts with its code word. It reads the spec and the spend file, writes nothing, sends
 * nothing and reads no key.
 */
export function runFilmBudget(argv: string[]): CliResult {
  try {
    const a = parseRoomArgs(argv);
    const { raw, s } = loadChecked(a.spec);
    const priceMicro = a.price !== undefined ? usdToMicro(Number(a.price)) : itemPriceMicro(raw, a.item as string);
    const itemText = a.price !== undefined ? "price-flag" : (a.item as string);

    const lockPath = `${s.ledgerReal}.lock`;
    if (fs.existsSync(lockPath)) throw new Refusal("ledger-busy", `lock file ${lockPath} exists`);
    // a spend file that does not exist yet reads as 0 spent
    const present = fs.existsSync(s.ledgerReal);
    const spentMicro = present ? readLedgerTotal(s.ledgerReal) : 0;
    const cap = printCap(s.capMicro);
    if (spentMicro + priceMicro > s.capMicro) {
      throw new Refusal(
        "over-cap",
        `spent usd ${formatUsdMicro(spentMicro)} plus price usd ${formatUsdMicro(priceMicro)} is above cap usd ${cap}`,
      );
    }
    const roomAfter = s.capMicro - spentMicro - priceMicro;
    const out =
      `film-budget ledger=${present ? "present" : "absent"} spent usd=${formatUsdMicro(spentMicro)} price usd=${formatUsdMicro(priceMicro)}` +
      ` cap usd=${cap} room-after usd=${formatUsdMicroDown(roomAfter)} reserve usd=${formatUsdMicro(s.reserveMicro)} item=${itemText}\n` +
      `paid-flags --spec ${s.specReal} --ledger ${s.ledgerReal} --ceiling-usd ${cap}\n` +
      `${PASS_LINE}\n`;
    return { code: 0, out, err: "" };
  } catch (e) {
    if (e instanceof Refusal) return { code: 2, out: "", err: `${e.message}\n` };
    return { code: 1, out: "", err: `film-budget: error: ${e instanceof Error ? e.message : String(e)}\n` };
  }
}
