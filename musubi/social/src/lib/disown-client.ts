import { createRecoveryClient } from "@osn/client";

import { OSN_ISSUER_URL } from "./auth";

const client = createRecoveryClient({
  issuerUrl: OSN_ISSUER_URL,
  authFetch: (input, init) => fetch(input, init),
});

/** Submits a recovery disown token without pulling in the rest of the auth clients. */
export function disownRecovery(token: string): Promise<void> {
  return client.disown({ token });
}
