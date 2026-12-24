import { addFunds, removeFunds } from "@musubi/ai/accounts";
import type {
  AddFundsInput,
  AiAccountCalls,
  AiError,
  CireAiCalls,
  FundsAnswer,
  PaidBy,
  Refused,
  RemoveFundsInput,
  RunAnswer,
  RunInput,
  SettleInput,
} from "@musubi/ai/contract";
import { settle } from "@musubi/ai/ledger";
import { createD1Db } from "@shared/db-utils";
import { Temporal } from "@shared/temporal";
import { Effect } from "effect";

import type { AnswerReply, ReplyUsage, StandIn } from "../../../src/outbound";
import { startLocalAi, type AiVariables, type Entrypoint, type LocalAi } from "../../../src/runner";
import { writeResult } from "./results";

/** What every call sends, unless a case says otherwise. */
export const TEXT = "Say hello to the couple who are planning a spring wedding.";

/** 1,234 tokens at 0.1 of a millionth and 250 at 0.5 come to 248.4, which is charged as 249. */
export const USAGE: ReplyUsage = { input: 1_234, output: 250 };
export const COST = 249;

/** `probe`'s largest input, 2,000 bytes and 2,000 tokens more at 0.1, with 1,024 tokens out at 0.5. */
export const LARGEST = 912;

export const REPLY = { reply: "Hello back" };
export const ANSWER: AnswerReply = {
  kind: "answer",
  text: JSON.stringify(REPLY),
  usage: USAGE,
};

export const OK = { ok: true } as const;
export const refused = (error: AiError): Refused => ({ ok: false, error });
export const answered = (paidBy: PaidBy): RunAnswer => ({ ok: true, output: REPLY, paidBy });

/** The two ways to be refused for want of money. */
export const NO_MONEY: readonly string[] = ["no_payer", "limit_reached"];
export const errorOf = (answer: RunAnswer): string => (answer.ok ? "it ran" : answer.error);

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

export const now = (): number => Temporal.Now.instant().epochMilliseconds;

export const monthStart = (): number =>
  Temporal.Now.zonedDateTimeISO("UTC").with({ day: 1 }).startOfDay().epochMilliseconds;

const TABLES = [
  "wallets",
  "funds",
  "fund_changes",
  "permissions",
  "free_use",
  "day_spend",
  "calls",
] as const;

export type Table = (typeof TABLES)[number];

export type Row = Readonly<Record<string, string | number | null>>;

/** What the day's and the free limits have kept. */
export interface Totals {
  readonly spent: number;
  readonly freeSpent: number;
  readonly freeUse: Readonly<Record<string, number>>;
}

interface Refusable {
  readonly ok: boolean;
}

type Recorded<Calls> = Pick<Entrypoint<Calls>, "call">;

/** One case's Worker, with every answer it gives kept for the record. */
export interface Scenario {
  readonly ai: LocalAi;
  readonly provider: StandIn;
  readonly cire: Recorded<CireAiCalls>;
  readonly account: Recorded<AiAccountCalls>;
  /** What a call of {@link TEXT} holds, read from the row of one made beforehand. */
  readonly hold: number;
  /** `run` with a call id of its own, `profile_a`, `group_a`, `probe`, {@link TEXT} and `asked`. */
  run(input?: Partial<RunInput>): ReturnType<CireAiCalls["run"]>;
  /** Queues {@link ANSWER} and runs. */
  runAnswered(input?: Partial<RunInput>): ReturnType<CireAiCalls["run"]>;
  addFunds(input: AddFundsInput): Promise<FundsAnswer>;
  removeFunds(input: RemoveFundsInput): Promise<FundsAnswer>;
  settle(input: SettleInput): Promise<void>;
  /** Notes a step of the set-up that was refused, and goes on, so the case fails on its own assertion. */
  given<Answer extends Refusable>(what: string, answer: Promise<Answer>): Promise<Answer>;
  /** Opens a wallet, approves cire for `profile`, and adds `credits` when there are any. */
  givenWallet(input: {
    readonly wallet: string;
    readonly profile: string;
    readonly monthlyLimit?: number;
    readonly credits?: number;
  }): Promise<void>;
  /** Opens a wallet with `credits`, and lends it to `group`. Answers the loan's id. */
  givenLoan(input: {
    readonly wallet: string;
    readonly profile: string;
    readonly group: string;
    readonly monthlyLimit?: number;
    readonly credits?: number;
  }): Promise<string>;
  givenCredits(wallet: string, amount: number, source: string): Promise<string>;
  rows(table: Table): Promise<readonly Row[]>;
  /** Every `table.column` whose value holds `text`, over every table the database has. */
  columnsHolding(text: string): Promise<readonly string[]>;
  /** The row of one call, or an empty one when there is none. */
  callRow(callId: string): Promise<Row>;
  totals(): Promise<Totals>;
  execute(sql: string, ...parameters: readonly (string | number)[]): Promise<void>;
  backdate(callId: string, createdAt: number): Promise<void>;
  /** Adds a value of the case's own to its record. */
  note(what: string, value: unknown): void;
}

const AMPLE = 1_000_000;

async function dump(ai: LocalAi, table: Table): Promise<readonly Row[]> {
  const { results } = await ai.db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all<Row>();
  return results;
}

async function columnsHolding(ai: LocalAi, text: string): Promise<readonly string[]> {
  const { results: tables } = await ai.db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT GLOB '_cf_*'")
    .all<{ name: string }>();
  const found = new Set<string>();
  for (const { name } of tables) {
    const { results } = await ai.db.prepare(`SELECT * FROM "${name}"`).all<Row>();
    for (const row of results) {
      for (const [column, value] of Object.entries(row)) {
        if (String(value).includes(text)) found.add(`${name}.${column}`);
      }
    }
  }
  return [...found].toSorted();
}

let learned: Promise<number> | undefined;

function learnHold(): Promise<number> {
  learned ??= (async () => {
    const ai = await startLocalAi();
    try {
      await ai.cire.call("setIncluded", {
        group: "group_measure",
        amount: AMPLE,
        owner: "profile_measure",
        free: false,
      });
      ai.provider.next(ANSWER);
      await ai.cire.call("run", {
        callId: "call_measure",
        profile: "profile_measure",
        group: "group_measure",
        feature: "probe",
        input: { text: TEXT },
        asked: true,
      });
      const [row] = await dump(ai, "calls");
      return Number(row?.held ?? 0);
    } finally {
      await ai.stop();
    }
  })();
  return learned;
}

const LONGEST_RECORD = 100;

const orderOf = ({ source, group_id }: Row) => `${source ?? ""} ${group_id ?? ""}`;

async function rowsForRecord(ai: LocalAi) {
  const dumped: [Table, unknown][] = [];
  for (const table of TABLES) {
    const rows = (await dump(ai, table)).toSorted((a, b) => orderOf(a).localeCompare(orderOf(b)));
    dumped.push([table, rows.length > LONGEST_RECORD ? `<${rows.length} rows>` : rows]);
  }
  return Object.fromEntries(dumped);
}

/**
 * Runs `body` against a Worker and a database of its own, then writes whether
 * the case passed, its answers, its rows and its provider requests to the
 * results file and stops the Worker.
 */
export async function scenario(
  name: string,
  body: (s: Scenario) => Promise<void>,
  variables: AiVariables | ((hold: number) => AiVariables) = {},
): Promise<void> {
  const hold = await learnHold();
  const ai = await startLocalAi(typeof variables === "function" ? variables(hold) : variables);
  const steps: { step: string; value: unknown }[] = [];
  const refusals: string[] = [];
  let calls = 0;
  let passed = false;

  const record = async <Answer>(step: string, answer: Promise<Answer>): Promise<Answer> => {
    const slot: { step: string; value: unknown } = { step, value: "<no answer>" };
    steps.push(slot);
    const value = await answer;
    slot.value = value;
    return value;
  };
  const recorded = <Calls>(of: string, entrypoint: Entrypoint<Calls>): Recorded<Calls> => ({
    call: (method, ...args) => record(`${of}.${method}`, entrypoint.call(method, ...args)),
  });

  const s: Scenario = {
    ai,
    provider: ai.provider,
    cire: recorded("cire", ai.cire),
    account: recorded("account", ai.account),
    get hold() {
      const missing = "a call made to learn what one holds left no row";
      if (hold === 0 && !refusals.includes(missing)) refusals.push(missing);
      return hold;
    },
    run(input = {}) {
      calls += 1;
      return s.cire.call("run", {
        callId: `call_auto_${calls}`,
        profile: "profile_a",
        group: "group_a",
        feature: "probe",
        input: { text: TEXT },
        asked: true,
        ...input,
      });
    },
    runAnswered(input) {
      ai.provider.next(ANSWER);
      return s.run(input);
    },
    addFunds: (input) => record("addFunds", Effect.runPromise(addFunds(createD1Db(ai.db), input))),
    removeFunds: (input) =>
      record("removeFunds", Effect.runPromise(removeFunds(createD1Db(ai.db), input))),
    async settle(input) {
      await Effect.runPromise(settle(createD1Db(ai.db), input));
    },
    async given(what, answer) {
      const settled = await answer;
      if (!settled.ok) refusals.push(`${what}: ${(settled as unknown as Refused).error}`);
      return settled;
    },
    async givenCredits(wallet, amount, source) {
      const added = await s.given(
        `credits for ${wallet}`,
        s.addFunds({ wallet, kind: "credits", amount, source, startsAt: null, endsAt: null }),
      );
      return added.ok ? added.fund : "no fund";
    },
    async givenWallet({ wallet, profile, monthlyLimit = AMPLE, credits = 0 }) {
      await s.given(`opening ${wallet}`, s.account.call("openWallet", { wallet }));
      await s.given(
        `approving cire for ${profile}`,
        s.account.call("approve", { wallet, product: "cire", profile, monthlyLimit }),
      );
      if (credits > 0) await s.givenCredits(wallet, credits, `credits of ${wallet}`);
    },
    async givenLoan({ wallet, profile, group, monthlyLimit = AMPLE, credits = 0 }) {
      await s.given(`opening ${wallet}`, s.account.call("openWallet", { wallet }));
      const lent = await s.given(
        `lending ${wallet} to ${group}`,
        s.account.call("lend", { wallet, product: "cire", profile, group, monthlyLimit }),
      );
      if (credits > 0) await s.givenCredits(wallet, credits, `credits of ${wallet}`);
      return lent.ok ? lent.permission : "no loan";
    },
    rows: (table) => dump(ai, table),
    columnsHolding: (text) => columnsHolding(ai, text),
    async callRow(callId) {
      return (await dump(ai, "calls")).find((row) => row.call_id === callId) ?? {};
    },
    async totals() {
      const days = await dump(ai, "day_spend");
      const free = await dump(ai, "free_use");
      const sum = (column: string) => days.reduce((all, row) => all + Number(row[column]), 0);
      return {
        spent: sum("spent"),
        freeSpent: sum("free_spent"),
        freeUse: Object.fromEntries(free.map((row) => [row.profile_id, Number(row.spent)])),
      };
    },
    async execute(sql, ...parameters) {
      await ai.db
        .prepare(sql)
        .bind(...parameters)
        .run();
    },
    backdate: (callId, createdAt) =>
      s.execute("UPDATE calls SET created_at = ? WHERE call_id = ?", createdAt, callId),
    note(what, value) {
      steps.push({ step: what, value });
    },
  };

  const setUp = () => `the set-up was refused:\n  ${refusals.join("\n  ")}`;
  try {
    await body(s);
    if (refusals.length > 0) throw new Error(setUp());
    passed = true;
  } catch (error) {
    if (refusals.length > 0 && error instanceof Error && !error.message.includes(setUp())) {
      error.message = `${error.message}\n\n${setUp()}`;
    }
    throw error;
  } finally {
    try {
      writeResult(name, {
        passed,
        steps,
        rows: await rowsForRecord(ai),
        requests: ai.provider.requests.map(({ url, body: sent }) => ({
          url,
          body: JSON.parse(sent) as unknown,
        })),
        refusedRequests: ai.provider.refused.length,
      });
    } finally {
      await ai.stop();
    }
  }
}
