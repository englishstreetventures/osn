import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { REPO_ROOT } from "../../../src/bundle";

const DIR = join(REPO_ROOT, "e2e-artifacts/support");
const FILE = join(DIR, "results.json");

const REFERENCE = "CS-[23456789A-HJKMNP-TV-Z]{6}";
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

const DRAWN: ReadonlySet<string> = new Set([
  "id",
  "message_id",
  "next",
  "reference",
  "send_key",
  "ticket_id",
]);

const FIRST_MILLISECONDS = 1_000_000_000_000;

const MONTH =
  "(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)";
const WEEKDAY = "(?:(?:Mon|Tues?|Wed(?:nes)?|Thu(?:rs)?|Fri|Sat(?:ur)?|Sun)(?:day)?,? )?";
const DATE = "\\d{1,2}(?:st|nd|rd|th)?";
const WRITTEN_DAY = new RegExp(
  `\\b${WEEKDAY}(?:${DATE} (?:of )?${MONTH}|${MONTH} ${DATE})\\b(?:,? \\d{4})?`,
  "g",
);

const EMAILS_OF_AN_HOUR = /owner_tickets:[^\s"]+/g;
const TIMED: readonly (readonly [RegExp, string])[] = [
  [/\d{4}-\d{2}-\d{2}(?:T[\d:.]*Z?)?/g, "<day>"],
  [/\b\d{1,2}([/.])\d{1,2}\1\d{2}(?:\d{2})?\b/g, "<day>"],
  [WRITTEN_DAY, "<day>"],
  [/\b\d{1,2}(?::\d{2}(?::\d{2})?)? ?[ap]\.?m\b\.?(?: UTC)?/gi, "<hour>"],
  [/\b\d{1,2}:\d{2}(?::\d{2})?(?: UTC)?(?![\w:])/g, "<hour>"],
  [/MAIL-\d{2}[A-Z]{3}/g, "<code>"],
  [/(?<!\d)1\d{12}(?!\d)/g, "<time>"],
];

const drawnIn = (value: unknown, found: Set<string> = new Set()): Set<string> => {
  if (typeof value !== "object" || value === null) return found;
  for (const [name, held] of Object.entries(value)) {
    if (DRAWN.has(name) && typeof held === "string" && held !== "") found.add(held);
    else drawnIn(held, found);
  }
  return found;
};

const escaped = (text: string) => text.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);

function scrub(record: CaseRecord): CaseRecord {
  const ids = [...drawnIn(record)].toSorted((a, b) => b.length - a.length || (a < b ? -1 : 1));
  const drawn = new RegExp([...ids.map(escaped), UUID, REFERENCE].join("|"), "g");
  const names = new Map<string, string>();
  const nameOf = (id: string) => {
    const name = names.get(id) ?? `<id ${names.size + 1}>`;
    names.set(id, name);
    return name;
  };
  const clean = (text: string) =>
    TIMED.reduce(
      (left, [pattern, name]) => left.replaceAll(pattern, name),
      text.replaceAll(EMAILS_OF_AN_HOUR, "owner_tickets:<hour>").replaceAll(drawn, nameOf),
    );
  return JSON.parse(
    JSON.stringify(record, (_name, held: unknown) => {
      if (typeof held === "number" && held >= FIRST_MILLISECONDS) return "<time>";
      return typeof held === "string" ? clean(held) : held;
    }),
  );
}

const caseNumber = (name: string) => Number.parseInt(name.slice(1), 10);

rmSync(FILE, { force: true });
const written = new Map<string, unknown>();

interface CaseRecord {
  readonly rows: Readonly<Record<string, unknown>>;
}

const settled = (record: CaseRecord): CaseRecord => {
  const { outbox } = record.rows;
  if (!Array.isArray(outbox)) return record;
  const sorted = outbox.toSorted((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
  return { ...record, rows: { ...record.rows, outbox: sorted } };
};

/**
 * Writes one case's record into `e2e-artifacts/support/results.json` under its
 * name. Ids, references and keys are replaced by their order of appearance,
 * wherever they stand in the record, and times, hours, days and the codes made
 * from them are left out, so two runs write the same bytes. The file holds the
 * cases of this run alone, so none that was renamed or removed stays in it.
 */
export function writeResult(name: string, record: CaseRecord): void {
  written.set(name, settled(scrub(record)));
  const all = [...written].toSorted(
    ([a], [b]) => caseNumber(a) - caseNumber(b) || (a < b ? -1 : 1),
  );
  mkdirSync(DIR, { recursive: true });
  writeFileSync(FILE, `${JSON.stringify(Object.fromEntries(all), null, 2)}\n`);
}
