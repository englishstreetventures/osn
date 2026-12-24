import type { Db } from "@shared/db-utils";
import { installWorkersTracing } from "@shared/observability/tracing";
import { WorkerEntrypoint } from "cloudflare:workers";
import { Effect } from "effect";

import * as accounts from "./accounts";
import { answering, withDatabase } from "./answer";
import {
  CIRE,
  UNAVAILABLE,
  type AiAccountCalls,
  type ApproveInput,
  type ChangeLimitInput,
  type CireAiCalls,
  type EndLoansInput,
  type EndPermissionInput,
  type ExportRowsInput,
  type ForgetGroupInput,
  type ForgetInput,
  type LendInput,
  type Refused,
  type RunInput,
  type SetIncludedInput,
  type WalletInput,
  type WhoPaysInput,
} from "./contract";
import type { Env } from "./env";
import { exportRows } from "./export";
import { whoPays } from "./ledger";
import { run } from "./run";
import { runAi } from "./runtime";
import type { StorageFailed } from "./storage";

type Method = keyof CireAiCalls | keyof AiAccountCalls;

// WARNING: run this on Effect's default runtime, never runAi; it reports that runAi's own failed.
const runtimeFailed = (method: Method): Promise<Refused> =>
  Effect.runPromise(
    Effect.logError("musubi_ai: the runtime failed").pipe(
      Effect.annotateLogs({ method }),
      Effect.as(UNAVAILABLE),
    ),
  );

const answer = <A extends { readonly ok: true } | Refused>(
  env: Env,
  ctx: ExecutionContext,
  method: Exclude<Method, "run">,
  body: (db: Db) => Effect.Effect<A, StorageFailed>,
): Promise<A | Refused> => {
  installWorkersTracing(ctx.tracing);
  return runAi(
    answering(method, withDatabase(env, body)).pipe(
      Effect.withSpan(`musubi_ai.${method}`, { attributes: { product: CIRE } }),
    ),
  ).catch(() => runtimeFailed(method));
};

/** What cire-api may call. */
export class CireAi extends WorkerEntrypoint<Env> implements CireAiCalls {
  // WARNING: keep waitUntil over the whole call; without it a caller that leaves stops the call before its cost is charged.
  run(input: RunInput) {
    installWorkersTracing(this.ctx.tracing);
    const answered = runAi(run(this.env, input)).catch(() => runtimeFailed("run"));
    this.ctx.waitUntil(answered);
    return answered;
  }

  whoPays(input: WhoPaysInput) {
    return answer(this.env, this.ctx, "whoPays", (db) => whoPays(this.env, db, CIRE, input));
  }

  setIncluded(input: SetIncludedInput) {
    return answer(this.env, this.ctx, "setIncluded", (db) => accounts.setIncluded(db, CIRE, input));
  }

  endLoans(input: EndLoansInput) {
    return answer(this.env, this.ctx, "endLoans", (db) => accounts.endLoans(db, CIRE, input));
  }

  forgetGroup(input: ForgetGroupInput) {
    return answer(this.env, this.ctx, "forgetGroup", (db) => accounts.forgetGroup(db, CIRE, input));
  }
}

// WARNING: osn-api alone may bind AiAccount; a class shared with CireAi would hand Cire its methods.
/** What osn-api may call. */
export class AiAccount extends WorkerEntrypoint<Env> implements AiAccountCalls {
  openWallet(input: WalletInput) {
    return answer(this.env, this.ctx, "openWallet", (db) => accounts.openWallet(db, input));
  }

  approve(input: ApproveInput) {
    return answer(this.env, this.ctx, "approve", (db) => accounts.approve(db, input));
  }

  lend(input: LendInput) {
    return answer(this.env, this.ctx, "lend", (db) => accounts.lend(db, input));
  }

  changeLimit(input: ChangeLimitInput) {
    return answer(this.env, this.ctx, "changeLimit", (db) => accounts.changeLimit(db, input));
  }

  endPermission(input: EndPermissionInput) {
    return answer(this.env, this.ctx, "endPermission", (db) => accounts.endPermission(db, input));
  }

  usage(input: WalletInput) {
    return answer(this.env, this.ctx, "usage", (db) => accounts.usage(db, input));
  }

  exportRows(input: ExportRowsInput) {
    return answer(this.env, this.ctx, "exportRows", (db) => exportRows(db, input));
  }

  forget(input: ForgetInput) {
    return answer(this.env, this.ctx, "forget", (db) => accounts.forget(db, input));
  }

  tidy() {
    return answer(this.env, this.ctx, "tidy", accounts.tidy);
  }

  health() {
    return answer(this.env, this.ctx, "health", (db) => accounts.health(this.env, db));
  }
}

export default {
  fetch: () => new Response(null, { status: 404 }),
} satisfies ExportedHandler<Env>;
