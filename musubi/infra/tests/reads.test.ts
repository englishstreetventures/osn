import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { stageHosts, tierSecrets } from "@shared/infra/no-alchemy";
import { describe, expect, test } from "vitest";

import { musubiDeclaration } from "../src/declaration";

const osnApiSource = fileURLToPath(new URL("../../../osn/api/src", import.meta.url));

const READ = /\benv\??\.([A-Z][A-Z0-9_]*)\b|\benv\[\s*["']([A-Z][A-Z0-9_]*)["']\s*\]/g;

const UNSET_ON_DEV: Readonly<Record<string, string>> = {
  AI_HTTP_URL:
    "the local Musubi AI Worker's origin, read only by src/local.ts, the Bun dev server (lib/local-ai.ts); the Worker binds AI instead, and the inventory forbids it on dev",
  BILLING:
    "the billing Worker's BillingErasure entrypoint, which the cire stack declares; the musubi stack binds it across stacks once englishstreetventures/osn#2773 closes, and until then each cron pass leaves the billing forget queue waiting (services/organisation-billing.ts)",
  BILLING_HTTP_URL:
    "the local billing Worker's origin, read only by src/local.ts, the Bun dev server (lib/local-billing.ts); the Worker binds BILLING instead, and the inventory forbids it on dev",
  CLOUDFLARE_ACCOUNT_ID:
    "the Cloudflare Email Service fallback (lib/email-layer.ts); Resend is the transport whenever RESEND_API_KEY is set, and it is required",
  CLOUDFLARE_EMAIL_API_TOKEN: "the same Cloudflare Email Service fallback",
  NODE_ENV: "read only by src/local.ts, the Bun dev server",
  OSN_ACCESS_TOKEN_TTL: "defaults to 300 seconds (build-deps.ts); production sets none either",
  OSN_AI_OPERATOR_SECRET:
    "an operator puts it on dev for one run and deletes it after: unset, the wallet route answers 501 (routes/ai-operator.ts), and no deploy uploads it",
  OSN_BILLING_FORGET_MAX_PASSES:
    "dev is on Workers Free: unset, the cron makes one pass of the billing forget queue (services/organisation-billing.ts), inside the 50 D1 queries one cron run may make",
  OSN_CHANGE_NOTICE_SECRET:
    "neither operator run (change notice, display names) runs on dev: unset, both routes answer 501 (routes/change-notices.ts, routes/display-name-sweep.ts)",
  OSN_DELETION_REPLAY_SECRET:
    "the operator replays production's deletion records alone: unset, the replay route answers 501 (routes/deletion-replay.ts); put by hand for a dev drill",
  OSN_CHANGE_NOTICES_FILE:
    "read only by src/local.ts, the Bun dev server, and only while OSN_ENV is local; the E2E suite names its own registry",
  OSN_DELETION_FANOUT_MAX_JOBS:
    "dev is on Workers Free: unset, the deletion sweeps keep their default of 4 jobs a run (services/account-erasure.ts), inside the 50 D1 queries one cron run may make",
  OSN_DELETION_SWEEPER_INTERVAL_MS:
    "read only by src/local.ts; the Worker sweeps on its cron instead",
  OSN_E2E_CLIENT_ADDRESS: "read only by src/local.ts, the Bun dev server, for the E2E suite",
  OSN_EMAIL_VERIFICATION_EMULATOR_URL:
    "the local E2E issuer stand-in's origin; osn-api refuses to boot with it unless OSN_ENV is local (build-deps.ts), and the inventory forbids it on dev",
  OSN_LOCAL_HOSTNAME:
    "read only by src/local.ts, the Bun dev server, which listens on the address it names; the E2E suite sets it to loopback",
  OSN_REFRESH_TOKEN_TTL: "defaults to 30 days (build-deps.ts); production sets none either",
  OSN_ROTATED_SESSION_SWEEP_MAX_CHUNKS:
    "dev is on Workers Free: unset, the sweep keeps its default of 6 chunks (services/auth/tokens.ts), inside the 50 D1 queries one cron run may make",
  OSN_WEBAUTHN_SUPPORTED_ALGORITHM_IDS:
    "unset, passkeys offer @simplewebauthn/server's default algorithm list (build-deps.ts); production sets none either",
  PORT: "read only by src/local.ts, the Bun dev server",
  PULSE_API_URL:
    "dev runs no pulse-api; OSN_DELETION_ABSENT_APPS names Pulse instead (tests/deletion-apps.test.ts)",
  RESEND_API_URL:
    "the local Resend emulator's origin; a deployed tier refuses to boot with it, and the inventory forbids it on dev",
  SUPPORT_HTTP_URL:
    "the local Musubi support Worker's origin, read only by src/local.ts, the Bun dev server (lib/local-support.ts); the Worker binds SUPPORT instead, and the inventory forbids it on dev",
  TRUSTED_PROXY_COUNT:
    "ignored on Workers, which key per-IP limits on cf-connecting-ip (build-deps.ts)",
  TURNSTILE_SECRET_KEY: "dev does not enforce Turnstile; osn-api is key-optional",
};

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

describe("what osn-api reads on dev", () => {
  test("K9: every env name osn-api's source reads is declared, or deliberately unset with a reason", () => {
    const read = new Set(
      sourceFiles(osnApiSource).flatMap((path) =>
        [...readFileSync(path, "utf8").matchAll(READ)].map((match) => match[1] ?? match[2] ?? ""),
      ),
    );
    const declared = musubiDeclaration({
      stage: "dev",
      hosts: stageHosts("example.test", "dev"),
      generatedDir: ".generated",
    }).osnApi;
    const secrets = tierSecrets("osn-api", "dev");
    const onDev = new Set([
      ...Object.keys(declared.vars),
      ...Object.keys(declared.bindings),
      ...secrets.secrets,
      ...secrets.optional,
    ]);

    expect([...read].filter((name) => !onDev.has(name)).toSorted()).toEqual(
      Object.keys(UNSET_ON_DEV).toSorted(),
    );
  });
});
