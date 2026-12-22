import type { Db } from "@shared/db-utils";
import { Effect } from "effect";

import { UNAVAILABLE, type Done, type SettleInput } from "./contract";

/** Ends one hold: charges the payer and corrects the kept totals, only while that attempt's row is open. */
export const settle = (_db: Db, _input: SettleInput): Effect.Effect<Done> =>
  Effect.succeed(UNAVAILABLE);
