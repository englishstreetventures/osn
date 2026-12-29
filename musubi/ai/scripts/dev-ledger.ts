#!/usr/bin/env bun
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { epochMilliseconds } from "@shared/temporal/now";
import { sql, type SQL } from "drizzle-orm";
import { SQLiteDialect } from "drizzle-orm/sqlite-core";
import { Option, Schema } from "effect";

import { addFundsStatements, FundsAddition, newFundId } from "../src/accounts";
import { Id } from "../src/answer";
import { CIRE, type AddFundsInput } from "../src/contract";

const DATABASE = "musubi-ai-db-dev";

const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url).href);

const USAGE = `usage: dev-ledger.ts add-funds --wallet <id> --amount <millionths of a US dollar> --source <id>
       dev-ledger.ts check-call --call <id>
It runs on ${DATABASE} alone, and takes no database name and no environment.`;

const WHOLE_NUMBER = /^\d+$/;

const Added = Schema.Struct({ fund: Schema.String });

const Checked = Schema.Struct({
  charged: Schema.Number,
  inputTokens: Schema.NullOr(Schema.Number),
  outputTokens: Schema.NullOr(Schema.Number),
  model: Schema.String,
  outcome: Schema.String,
});

/** One statement's result, as `wrangler d1 execute --json` prints it. */
export interface StatementResult {
  readonly results?: readonly unknown[];
}

/** Runs SQL on the dev ledger, all of it or none, and answers each statement's result. */
export type Runner = (statements: string) => Promise<readonly StatementResult[]>;

/** The command that runs `statements` on the dev ledger. */
export const wranglerCommand = (statements: string): string[] => [
  "bunx",
  "--bun",
  "wrangler",
  "d1",
  "execute",
  DATABASE,
  "--remote",
  "--json",
  "--command",
  statements,
];

const onDev: Runner = async (statements) => {
  const wrangler = Bun.spawn(wranglerCommand(statements), {
    cwd: REPO_ROOT,
    stdout: "pipe",
    stderr: "inherit",
  });
  const answer = await new Response(wrangler.stdout).text();
  if ((await wrangler.exited) !== 0) throw new Error(`wrangler d1 execute failed: ${answer}`);
  return JSON.parse(answer) as readonly StatementResult[];
};

const written = (statement: SQL): string =>
  `${new SQLiteDialect().sqlToQuery(statement.inlineParams()).sql};`;

const flagsOf = (
  args: readonly string[],
  names: readonly string[],
): Readonly<Record<string, string | undefined>> | null => {
  try {
    const { values } = parseArgs({
      args: [...args],
      options: Object.fromEntries(names.map((name) => [name, { type: "string" as const }])),
    });
    return values;
  } catch {
    return null;
  }
};

const additionOf = (args: readonly string[]): AddFundsInput | null => {
  const flags = flagsOf(args, ["wallet", "amount", "source"]);
  if (flags === null || !WHOLE_NUMBER.test(flags.amount ?? "")) return null;
  return Option.getOrNull(
    Schema.decodeUnknownOption(FundsAddition)({
      wallet: flags.wallet,
      kind: "credits",
      amount: Number(flags.amount),
      source: flags.source,
      startsAt: null,
      endsAt: null,
    }),
  );
};

const lastRow = <Row>(schema: Schema.Codec<Row>, results: readonly StatementResult[]): Row | null =>
  Option.getOrNull(Schema.decodeUnknownOption(schema)(results.at(-1)?.results?.[0]));

const addFunds = async (
  addition: AddFundsInput,
  runner: Runner,
  print: (line: string) => void,
): Promise<number> => {
  const made = { id: newFundId(addition.kind), at: epochMilliseconds() };
  const statements = addFundsStatements(addition, made).map(written).join("\n");
  print(statements);
  if (lastRow(Added, await runner(statements)) === null) {
    print("Nothing was added: the wallet is not open, or the source was used for something else.");
    return 1;
  }
  print("The wallet holds this addition once.");
  return 0;
};

const checkCall = async (
  call: string,
  runner: Runner,
  print: (line: string) => void,
): Promise<number> => {
  const row = lastRow(
    Checked,
    await runner(
      written(
        sql`SELECT c.charged, c.input_tokens AS "inputTokens", c.output_tokens AS "outputTokens", c.model, c.outcome
          FROM calls c WHERE c.product = ${CIRE} AND c.call_id = ${call}`,
      ),
    ),
  );
  print(row === null ? "No call has that id." : JSON.stringify(row));
  return row?.outcome === "ok" ? 0 : 1;
};

/** Runs one command and answers its exit code: 2 when the arguments are refused, before anything is sent. */
export async function run(
  [command, ...args]: readonly string[],
  runner: Runner,
  print: (line: string) => void,
): Promise<number> {
  const addition = command === "add-funds" ? additionOf(args) : null;
  if (addition !== null) return addFunds(addition, runner, print);
  const call = command === "check-call" ? flagsOf(args, ["call"])?.call : undefined;
  if (Schema.is(Id)(call)) return checkCall(call, runner, print);
  print(USAGE);
  return 2;
}

if (import.meta.main) {
  process.exitCode = await run(
    Bun.argv.slice(2),
    onDev,
    (line) => void process.stdout.write(`${line}\n`),
  );
}
