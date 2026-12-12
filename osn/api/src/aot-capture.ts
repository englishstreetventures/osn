import { exportKeyToJwk, generateArcKeyPair } from "@shared/crypto";
import type { WorkersRateLimitBinding } from "@shared/rate-limit";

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
  const binding: WorkersRateLimitBinding = { limit: async () => ({ success: true }) };
  return {
    ...__AOT_VARS__,
    ...secrets,
    ...Object.fromEntries(__AOT_BINDINGS__.map((name) => [name, binding])),
  } as Env;
}

/**
 * The app the Elysia AOT build plugin captures. Built through the Worker's own
 * {@link buildAll} from the Worker's declared vars, its binding names and throwaway
 * values for every secret any tier may hold, so its routes and hooks have the shape the deployed
 * Worker builds. Undefined in every shipped bundle.
 */
export const app =
  typeof __AOT_CAPTURE__ !== "undefined" && __AOT_CAPTURE__
    ? (await buildAll(await captureEnv())).app
    : undefined;
