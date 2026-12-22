import { WorkerEntrypoint } from "cloudflare:workers";

import { UNAVAILABLE, type AiAccountCalls, type CireAiCalls, type RunInput } from "./contract";
import type { Env } from "./env";
import { run } from "./run";
import { runAi } from "./runtime";

const unavailable = () => Promise.resolve(UNAVAILABLE);

/** What cire-api may call. */
export class CireAi extends WorkerEntrypoint<Env> implements CireAiCalls {
  run(input: RunInput) {
    return runAi(run(this.env, input));
  }

  whoPays() {
    return unavailable();
  }

  setIncluded() {
    return unavailable();
  }

  endLoans() {
    return unavailable();
  }

  forgetGroup() {
    return unavailable();
  }
}

// WARNING: osn-api alone may bind AiAccount; a class shared with CireAi would hand Cire its methods.
/** What osn-api may call. */
export class AiAccount extends WorkerEntrypoint<Env> implements AiAccountCalls {
  openWallet() {
    return unavailable();
  }

  approve() {
    return unavailable();
  }

  lend() {
    return unavailable();
  }

  endPermission() {
    return unavailable();
  }

  usage() {
    return unavailable();
  }

  forgetWallet() {
    return unavailable();
  }

  forgetProfile() {
    return unavailable();
  }

  tidy() {
    return unavailable();
  }

  health() {
    return unavailable();
  }
}

export default {
  fetch: () => new Response(null, { status: 404 }),
} satisfies ExportedHandler<Env>;
