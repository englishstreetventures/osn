import { expect } from "bun:test";

import type {
  About,
  CireSupportCalls,
  MusubiSupportCalls,
  OpenFromPortal,
  OpenSignedOut,
  Refused,
  SupportError,
} from "@musubi/support/contract";

import { addressOf, type EmailMessage, type EmailStandIn, recipientsOf } from "../../../src/email";
import {
  type Entrypoint,
  type LocalSupport,
  startLocalSupport,
  type SupportVariables,
} from "../../../src/runner";
import { type Owner, ownerAt } from "./inbox";
import { writeResult } from "./results";
import {
  type Row,
  type SeededEmail,
  type SeededLimit,
  type SeededTicket,
  seedEmails,
  seedLimits,
  seedMessage,
  seedTickets,
  seedWaitingAnswers,
} from "./seeds";
import { hourNow, now } from "./time";

export const OK = { ok: true } as const;
export const refused = (error: SupportError): Refused => ({ ok: false, error });
export const NOT_FOUND = refused("not_found");
export const BAD_REQUEST = refused("bad_request");
export const TOO_MANY = refused("too_many");
export const TICKET_FULL = refused("ticket_full");

/** A reference: random, with no letters that look alike. */
export const REFERENCE = /^CS-[23456789ABCDEFGHJKMNPQRSTVWXYZ]{6}$/;

const TABLES = ["tickets", "messages", "limits", "outbox"] as const;

export type Table = (typeof TABLES)[number];

/** What {@link Entrypoint.attempt} gives back. */
export type SupportAttempt = ReturnType<Entrypoint<unknown>["attempt"]>;

type Recorded<Calls> = Pick<Entrypoint<Calls>, "call">;

type HostOpen = OpenFromPortal;
type GuestOpen = OpenSignedOut;

/** One case's Worker, with every answer it gives kept for the record. */
export interface Scenario {
  readonly support: LocalSupport;
  readonly email: EmailStandIn;
  readonly cire: Recorded<CireSupportCalls>;
  readonly musubi: Recorded<MusubiSupportCalls>;
  /** The owner, signed in through Access. */
  readonly owner: Owner;
  /** Opens a ticket from `usr_host` on Cire's guests page, with a key of its own, begun now. */
  open(over?: Partial<HostOpen>): ReturnType<CireSupportCalls["open"]>;
  /** Opens a ticket from someone signed out of Cire, with a key of its own. */
  openSignedOut(over?: Partial<GuestOpen>): ReturnType<CireSupportCalls["openSignedOut"]>;
  /** Opens a ticket that must be taken, and answers its id. */
  opened(over?: Partial<HostOpen>): Promise<string>;
  seed(...tickets: readonly SeededTicket[]): Promise<void>;
  /** Commits a customer's message to a ticket straight to the database, stamped `createdAt`. */
  seedMessage(ticket: string, message: Parameters<typeof seedMessage>[2]): Promise<void>;
  seedEmails(...emails: readonly SeededEmail[]): Promise<void>;
  seedLimits(...limits: readonly SeededLimit[]): Promise<void>;
  seedWaitingAnswers(...answers: Parameters<typeof seedWaitingAnswers>[1]): Promise<void>;
  rows(table: Table): Promise<readonly Row[]>;
  /** Every table's rows, to compare before with after. */
  everything(): Promise<Readonly<Record<Table, readonly Row[]>>>;
  /** The row of one ticket, or an empty one when there is none. */
  ticket(id: string): Promise<Row>;
  /** One ticket's messages, in the order they were committed. */
  messages(ticket: string): Promise<readonly Row[]>;
  /** The outbox row under `key`, or an empty one when there is none. */
  emailRow(key: string): Promise<Row>;
  /** Every `table.column` whose value holds `text`, over every table the database has. */
  columnsHolding(text: string): Promise<readonly string[]>;
  execute(sql: string, ...parameters: readonly (string | number)[]): Promise<void>;
  /** Reads again and again until `done`, and answers the last reading either way, so a case fails on what it checks. */
  until<Value>(
    read: () => Promise<Value>,
    done: (value: Value) => boolean,
    patience?: number,
  ): Promise<Value>;
  /** Lets the Worker run for a moment, to see that something does not happen. */
  aMoment(): Promise<void>;
  /**
   * Waits until the Worker has nothing left to send now: no email is being
   * sent, and none is due. Those a case leaves are not waited for.
   */
  rests(): Promise<void>;
  /**
   * Names the emails this case leaves due or being sent to its end. Any other
   * must come to rest before the case is recorded, or it fails.
   */
  leaves(...keys: readonly string[]): void;
  /** Adds a value of the case's own to its record. */
  note(what: string, value: unknown): void;
}

const PATIENCE = 20_000;
const PATIENCE_ONCE_FAILED = 1_000;
const BETWEEN_READS = 25;
const A_MOMENT = 700;

async function dump(support: LocalSupport, table: Table): Promise<readonly Row[]> {
  const { results } = await support.db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all<Row>();
  return results;
}

async function columnsHolding(support: LocalSupport, text: string): Promise<readonly string[]> {
  const { results: tables } = await support.db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT GLOB '_cf_*'")
    .all<{ name: string }>();
  const found = new Set<string>();
  for (const { name } of tables) {
    const { results } = await support.db.prepare(`SELECT * FROM "${name}"`).all<Row>();
    for (const row of results) {
      for (const [column, value] of Object.entries(row)) {
        if (String(value).includes(text)) found.add(`${name}.${column}`);
      }
    }
  }
  return [...found].toSorted();
}

async function until<Value>(
  read: () => Promise<Value>,
  done: (value: Value) => boolean,
  patience = PATIENCE,
): Promise<Value> {
  const from = performance.now();
  for (;;) {
    const value = await read();
    if (done(value) || performance.now() - from > patience) return value;
    await Bun.sleep(BETWEEN_READS);
  }
}

const LONGEST_RECORD = 60;

const MESSAGES_BY_TICKET = `SELECT messages.* FROM messages
  JOIN tickets ON tickets.id = messages.ticket_id ORDER BY tickets.rowid, messages.seq`;

// WARNING: record neither the order of one batch's rows nor `seq`; two runs of the same case can differ in both.
async function rowsForRecord(support: LocalSupport) {
  const dumped: [Table, unknown][] = [];
  for (const table of TABLES) {
    const rows =
      table === "messages"
        ? (await support.db.prepare(MESSAGES_BY_TICKET).all<Row>()).results.map(
            ({ seq: _seq, ...row }) => row,
          )
        : await dump(support, table);
    dumped.push([table, rows.length > LONGEST_RECORD ? `<${rows.length} rows>` : rows]);
  }
  return Object.fromEntries(dumped);
}

const emailForRecord = (message: EmailMessage) => ({
  from: addressOf(message.from),
  to: recipientsOf(message),
  subject: message.subject,
});

const emailsForRecord = (messages: readonly EmailMessage[]) => {
  if (messages.length > LONGEST_RECORD) return `<${messages.length} emails>`;
  return messages
    .map(emailForRecord)
    .toSorted((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
};

interface Step {
  readonly step: string;
  value: unknown;
}

const emailsStillToGo = async (
  support: LocalSupport,
  leaving: ReadonlySet<string>,
  busy: (row: Row) => boolean,
  patience = PATIENCE,
): Promise<readonly Row[]> => {
  const waitedFor = (rows: readonly Row[]) =>
    rows.filter((row) => !leaving.has(String(row.key)) && busy(row));
  return waitedFor(
    await until(
      () => dump(support, "outbox"),
      (rows) => waitedFor(rows).length === 0,
      patience,
    ),
  );
};

const isDue = ({ state, send_after }: Row) =>
  state === "pending" && Number(send_after ?? 0) <= now();

const isBusy = (row: Row) => row.state === "sending" || isDue(row);

const isBusyForOwner = (row: Row) => row.kind !== "answer" && isBusy(row);

const TELLS_OWNER: ReadonlySet<string> = new Set([
  "open",
  "openSignedOut",
  "writeAgain",
  "raiseLimit",
]);

const scenarioOn = (support: LocalSupport, steps: Step[], leaving: Set<string>): Scenario => {
  let drawn = 0;
  const key = () => {
    drawn += 1;
    return `key_auto_${drawn}`;
  };

  const record = async <Answer>(
    step: string,
    answer: Promise<Answer>,
    shown: (answer: Answer) => unknown = (value) => value,
  ): Promise<Answer> => {
    const slot: Step = { step, value: "<no answer>" };
    steps.push(slot);
    const value = await answer;
    slot.value = shown(value);
    return value;
  };
  const recorded = <Calls>(of: string, entrypoint: Entrypoint<Calls>): Recorded<Calls> => ({
    // WARNING: wait for the owner's email after each; whether it had gone decides if a later ticket makes another.
    call: async (method, ...args) => {
      const answer = await record(`${of}.${method}`, entrypoint.call(method, ...args));
      if (TELLS_OWNER.has(method)) await emailsStillToGo(support, leaving, isBusyForOwner);
      return answer;
    },
  });
  const owner = ownerAt(
    (path, init, token) =>
      record(
        `inbox ${init.method ?? "GET"} ${path}`,
        support.inbox(path, init, token),
        (response) => ({
          status: response.status,
          location: response.headers.get("location"),
        }),
      ),
    () => support.access.token(),
  );

  const about: About = { page: "guests" };
  const s: Scenario = {
    support,
    email: support.email,
    cire: recorded("cire", support.cire),
    musubi: recorded("musubi", support.musubi),
    owner,
    open: (over = {}) =>
      s.cire.call("open", {
        sendKey: key(),
        profile: "usr_host",
        sender: "host",
        text: "The page will not open.",
        about,
        begunAt: now(),
        ...over,
      }),
    openSignedOut: (over = {}) =>
      s.cire.call("openSignedOut", {
        sendKey: key(),
        sender: "signed_out",
        text: "I cannot sign in.",
        about,
        replyTo: "someone@example.test",
        ...over,
      }),
    async opened(over) {
      const answer = await s.open(over);
      expect(answer).toMatchObject({ ok: true, id: expect.any(String) });
      return answer.ok ? answer.id : "no ticket";
    },
    seed: (...tickets) => seedTickets(support.db, tickets),
    seedMessage: (ticket, message) => seedMessage(support.db, ticket, message),
    seedEmails: (...emails) => seedEmails(support.db, emails),
    seedLimits: (...limits) => seedLimits(support.db, limits),
    seedWaitingAnswers: (...answers) => seedWaitingAnswers(support.db, answers),
    rows: (table) => dump(support, table),
    everything: async () => ({
      tickets: await dump(support, "tickets"),
      messages: await dump(support, "messages"),
      limits: await dump(support, "limits"),
      outbox: await dump(support, "outbox"),
    }),
    async ticket(id) {
      return (await dump(support, "tickets")).find((row) => row.id === id) ?? {};
    },
    async messages(ticket) {
      return (await dump(support, "messages")).filter((row) => row.ticket_id === ticket);
    },
    async emailRow(name) {
      return (await dump(support, "outbox")).find((row) => row.key === name) ?? {};
    },
    columnsHolding: (text) => columnsHolding(support, text),
    async execute(sql, ...parameters) {
      await support.db
        .prepare(sql)
        .bind(...parameters)
        .run();
    },
    until,
    aMoment: () => Bun.sleep(A_MOMENT),
    async rests() {
      await emailsStillToGo(support, leaving, isBusy);
    },
    leaves(...keys) {
      for (const name of keys) leaving.add(name);
    },
    note(what, value) {
      steps.push({ step: what, value });
    },
  };
  return s;
};

/**
 * Runs `body` against a Worker and a database of its own, then writes whether
 * the case passed, its answers, its rows and its emails to the results file
 * and stops the Worker. It waits for the Worker to send what it has to first,
 * so the record holds no email half sent. A case an hour of UTC turned in is
 * run once more from the start, and only that run counts, so no case sees two
 * days or two hours.
 */
export async function scenario(
  name: string,
  body: (s: Scenario) => Promise<void>,
  variables: SupportVariables = {},
): Promise<void> {
  const attempt = async () => {
    const hour = hourNow();
    const support = await startLocalSupport(variables);
    const steps: Step[] = [];
    const leaving = new Set<string>();
    let failure: { readonly error: unknown } | undefined;
    try {
      await body(scenarioOn(support, steps, leaving));
      const busy = await emailsStillToGo(support, leaving, isBusy);
      expect(busy, "the case ended with emails still to go").toEqual([]);
    } catch (error) {
      failure = { error };
      await emailsStillToGo(support, leaving, isBusy, PATIENCE_ONCE_FAILED);
    }
    try {
      const record = {
        passed: failure === undefined,
        steps,
        rows: await rowsForRecord(support),
        sent: emailsForRecord(support.email.sent),
        wrongSenders: support.email.wrongSenders.length,
        strayFetches: support.strayFetches,
      };
      return { turned: hourNow() !== hour, record, failure };
    } finally {
      await support.stop();
    }
  };
  const first = await attempt();
  const { record, failure } = first.turned ? await attempt() : first;
  writeResult(name, record);
  if (failure !== undefined) throw failure.error;
}
