import { createAppStepUpClient } from "@osn/client";

import { OSN_ISSUER_URL, osnAuth } from "./auth";

export const appStepUpClient = createAppStepUpClient({
  issuerUrl: OSN_ISSUER_URL,
  authFetch: osnAuth.authFetch,
});
