import type { Db } from "@shared/db-utils";
import { Effect } from "effect";

import {
  UNAVAILABLE,
  type AddFundsInput,
  type FundsAnswer,
  type RemoveFundsInput,
} from "./contract";

/** Adds a plan period or credits to a wallet, once for each `source`. On neither entrypoint. */
export const addFunds = (_db: Db, _input: AddFundsInput): Effect.Effect<FundsAnswer> =>
  Effect.succeed(UNAVAILABLE);

/** Takes money back from a plan or credits fund, once for each `source`. On neither entrypoint. */
export const removeFunds = (_db: Db, _input: RemoveFundsInput): Effect.Effect<FundsAnswer> =>
  Effect.succeed(UNAVAILABLE);
