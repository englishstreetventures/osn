import type { Row, Scenario } from "./scenario";

const FINISHED = {
  product: "cire",
  call_id: null,
  attempt: "attempt_seeded",
  paid_by: "own",
  feature: "probe",
  model: "claude-haiku-5-5",
  profile_id: null,
  group_id: null,
  fund_id: "fund_seeded",
  permission_id: null,
  free: 0,
  free_owner: null,
  held: 700,
  charged: 0,
  counted: 0,
  input_tokens: null,
  output_tokens: null,
  outcome: "ok",
  created_at: 0,
} as const satisfies Row;

/** Writes finished calls straight to the table, in the order given, each with its own columns over a plain one's. */
export const seedCalls = async (
  s: Scenario,
  calls: readonly (Partial<Row> & { readonly call_id: string })[],
): Promise<void> => {
  const columns = Object.keys(FINISHED);
  await s.execute(
    `INSERT INTO calls (${columns.join(", ")})
      SELECT ${columns.map((column) => `json_extract(value, '$.${column}')`).join(", ")} FROM json_each(?) ORDER BY key`,
    JSON.stringify(calls.map((call) => ({ ...FINISHED, ...call }))),
  );
};
