import type { D1Database } from "@cloudflare/workers-types";
import { exportKeyToJwk, generateArcKeyPair } from "@shared/crypto";
import type { WorkersRateLimitBinding } from "@shared/rate-limit";

import { buildWorker, type Env } from "./worker-app";

const randomHex = (bytes: number): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");

async function parsedSecretValues(): Promise<Record<string, string>> {
  const pair = await generateArcKeyPair();
  return {
    CIRE_API_ARC_PRIVATE_KEY: await exportKeyToJwk(pair.privateKey),
    OSN_API_URL: "https://osn.capture.invalid",
    STRIPE_SECRET_KEY: `sk_test_${randomHex(24)}`,
    STRIPE_WEBHOOK_SECRET: `whsec_${randomHex(24)}`,
    STRIPE_PLATFORM_WEBHOOK_SECRET: `whsec_${randomHex(24)}`,
    STRIPE_CONNECT_CLIENT_ID: `ca_${randomHex(16)}`,
    CIRE_MEMBER_STEP_EXCLUDED_WEDDING_IDS: "",
  };
}

async function captureEnv(): Promise<Env> {
  const parsed = await parsedSecretValues();
  const secrets = Object.fromEntries(
    __AOT_SECRETS__.map((name) => [name, parsed[name] ?? randomHex(32)]),
  );
  const binding: WorkersRateLimitBinding = { limit: async () => ({ success: true }) };
  const declared = (name: string): string => {
    const value = __AOT_VARS__[name];
    if (value === undefined) throw new Error(`cire-api declares no ${name} var to capture with`);
    return value;
  };
  return {
    ...__AOT_VARS__,
    ...secrets,
    ...Object.fromEntries(__AOT_BINDINGS__.map((name) => [name, binding])),
    WEB_ORIGIN: declared("WEB_ORIGIN"),
    OSN_JWKS_URL: declared("OSN_JWKS_URL"),
    OSN_AUDIENCE: declared("OSN_AUDIENCE"),
    OSN_ISSUER_URL: declared("OSN_ISSUER_URL"),
  };
}

/**
 * The app the Elysia AOT build plugin captures. Built through the Worker's own
 * {@link buildWorker} from the Worker's declared vars, its binding names and
 * throwaway values for every secret any tier may hold, so its routes and hooks
 * have the shape the deployed Worker builds. Undefined in every shipped bundle.
 */
export const app =
  typeof __AOT_CAPTURE__ !== "undefined" && __AOT_CAPTURE__
    ? (await buildWorker(await captureEnv(), {} as D1Database)).app
    : undefined;
