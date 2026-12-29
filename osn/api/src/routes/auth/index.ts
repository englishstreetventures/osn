import { DbLive, type Db } from "@osn/db/service";
import { EmailService, makeLogEmailLive } from "@shared/email";
import type { ClientIpOptions } from "@shared/rate-limit";
import type { TurnstileVerifier } from "@shared/turnstile";
import { Layer } from "effect";
import { Elysia } from "elysia";

import type { CookieSessionConfig } from "../../lib/cookie-session";
import type { AppRuntime } from "../../lib/route-runtime";
import type { AuthConfig } from "../../services/auth";
import {
  DISABLED_CIRE_ORGANISER_REVOKE,
  type CireOrganiserRevokeConfig,
} from "../../services/cire-organiser-revoke";
import { NO_DELETION_APPS, type DeletionAppsConfig } from "../../services/deletion-apps";
import { createAuthRouteContext } from "./context";
import { createCrossDeviceRoutes } from "./cross-device";
import { createDevLoginRoutes, type DevLoginConfig } from "./dev-login";
import { createEmailChangeRoutes } from "./email-change";
import { createEmailLinkRoutes } from "./email-link";
import { createDefaultAuthRateLimiters, type AuthRateLimiters } from "./limiters";
import { createPasskeyLoginRoutes } from "./login";
import { createOidcRoutes } from "./oidc";
import { createOidcClientRoutes } from "./oidc-clients";
import { createPasskeyEnrollRoutes } from "./passkey-enroll";
import { createPasskeyManagementRoutes } from "./passkey-management";
import { createProfileSwitchRoutes } from "./profile-switch";
import { createRecoveryRoutes } from "./recovery";
import { createRegistrationRoutes } from "./registration";
import { createSecurityEventRoutes } from "./security-events";
import { createSessionRoutes } from "./sessions";
import { createStepUpRoutes } from "./step-up";
import { createTokenRoutes } from "./tokens";
import { createTotpRoutes } from "./totp";
import { createWellKnownRoutes } from "./well-known";

export { createDefaultAuthRateLimiters, type AuthRateLimiters } from "./limiters";

export function createAuthRoutes(
  authConfig: AuthConfig,
  dbLayer: Layer.Layer<Db | EmailService> = Layer.merge(DbLive, makeLogEmailLive().layer),
  loggerLayer: Layer.Layer<never> = Layer.empty,
  rateLimiters: AuthRateLimiters = createDefaultAuthRateLimiters(),
  cookieConfig: CookieSessionConfig = { secure: false },
  clientIpConfig: Omit<ClientIpOptions, "socketIp"> = {},
  runtime?: AppRuntime,
  turnstileVerifier: TurnstileVerifier | null = null,
  devLogin: DevLoginConfig | null = null,
  cireOrganiserRevoke: CireOrganiserRevokeConfig = DISABLED_CIRE_ORGANISER_REVOKE,
  deletionApps: DeletionAppsConfig = NO_DELETION_APPS,
) {
  const ctx = createAuthRouteContext({
    authConfig,
    dbLayer,
    loggerLayer,
    rateLimiters,
    cookieConfig,
    clientIpConfig,
    runtime,
    turnstileVerifier,
    cireOrganiserRevoke,
    deletionApps,
  });

  const devLoginPlugin = devLogin ? createDevLoginRoutes(ctx, devLogin) : new Elysia();

  return new Elysia({ prefix: "" })
    .use(devLoginPlugin)
    .use(createRegistrationRoutes(ctx))
    .use(createEmailLinkRoutes(ctx))
    .use(createTokenRoutes(ctx))
    .use(createPasskeyEnrollRoutes(ctx))
    .use(createPasskeyLoginRoutes(ctx))
    .use(createProfileSwitchRoutes(ctx))
    .use(createRecoveryRoutes(ctx))
    .use(createStepUpRoutes(ctx))
    .use(createTotpRoutes(ctx))
    .use(createSessionRoutes(ctx))
    .use(createEmailChangeRoutes(ctx))
    .use(createSecurityEventRoutes(ctx))
    .use(createPasskeyManagementRoutes(ctx))
    .use(createCrossDeviceRoutes(ctx))
    .use(createOidcRoutes(ctx))
    .use(createOidcClientRoutes(ctx))
    .use(createWellKnownRoutes(ctx));
}
