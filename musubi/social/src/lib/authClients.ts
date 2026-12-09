import {
  createAccountClient,
  createConnectionsClient,
  createEmailLinkClient,
  createLoginClient,
  createPasskeysClient,
  createRecoveryClient,
  createRegistrationClient,
  createSecurityEventsClient,
  createSessionsClient,
  createStepUpClient,
  createTotpClient,
} from "@osn/client";

import { OSN_ISSUER_URL, osnAuth } from "./auth";

export const registrationClient = createRegistrationClient({ issuerUrl: OSN_ISSUER_URL });
export const loginClient = createLoginClient({ issuerUrl: OSN_ISSUER_URL });
export const emailLinkClient = createEmailLinkClient({ issuerUrl: OSN_ISSUER_URL });

const authenticated = { issuerUrl: OSN_ISSUER_URL, authFetch: osnAuth.authFetch };

export const recoveryClient = createRecoveryClient(authenticated);
export const passkeysClient = createPasskeysClient(authenticated);
export const stepUpClient = createStepUpClient(authenticated);
export const connectionsClient = createConnectionsClient(authenticated);
export const securityEventsClient = createSecurityEventsClient(authenticated);
export const sessionsClient = createSessionsClient(authenticated);
export const totpClient = createTotpClient(authenticated);
export const accountClient = createAccountClient(authenticated);
