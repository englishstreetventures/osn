import type { D1Database, R2Bucket } from "@cloudflare/workers-types";
import type { CoordinationNamespace } from "@shared/coordination";
import { exportKeyToJwk, generateArcKeyPair } from "@shared/crypto";
import type { WorkersRateLimitBinding } from "@shared/rate-limit";

import { ALL_TIERS } from "./lib/native-rate-limiters";
import type { OrganisationBillingBinding } from "./services/organisation-billing";
import { buildAll, type Env } from "./worker-app";

const randomBase64 = (bytes: number): string =>
  btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(bytes))));

async function parsedSecretValues(): Promise<Record<string, string>> {
  const pair = await generateArcKeyPair();
  return {
    OSN_JWT_PRIVATE_KEY: btoa(await exportKeyToJwk(pair.privateKey)),
    OSN_JWT_PUBLIC_KEY: btoa(await exportKeyToJwk(pair.publicKey)),
    OSN_TOTP_ENCRYPTION_KEY: randomBase64(32),
    OSN_TOTP_ENCRYPTION_KEY_PREVIOUS: randomBase64(32),
  };
}

async function captureEnv(): Promise<Env> {
  const parsed = await parsedSecretValues();
  const secrets = Object.fromEntries(
    __AOT_SECRETS__.map((name) => [name, parsed[name] ?? randomBase64(48)]),
  );
  const limiter: WorkersRateLimitBinding = { limit: async () => ({ success: true }) };
  return {
    ...__AOT_VARS__,
    ...secrets,
    ...Object.fromEntries(ALL_TIERS.map((tier) => [tier, limiter])),
    DB: {} as D1Database,
    COORDINATION: {} as CoordinationNamespace,
    DELETION_RECORDS: {} as R2Bucket,
    BILLING: {} as OrganisationBillingBinding,
  };
}

/**
 * The app the Elysia AOT build plugin captures. Built through the Worker's own
 * {@link buildAll} from the Worker's declared vars and throwaway values for
 * its tier's secrets, so its routes and hooks have the shape the deployed
 * Worker builds. Undefined in every shipped bundle.
 */
export const app =
  typeof __AOT_CAPTURE__ !== "undefined" && __AOT_CAPTURE__
    ? (await buildAll(await captureEnv())).app
    : undefined;
