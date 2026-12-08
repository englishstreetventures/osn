#!/usr/bin/env bun

import { createHash } from "node:crypto";
import { appendFileSync } from "node:fs";

class DeriveError extends Error {
  readonly variable: string;

  constructor(variable: string, message: string) {
    super(message);
    this.name = "DeriveError";
    this.variable = variable;
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COORDINATE = /^[A-Za-z0-9_-]{43}$/;

function clientSecretHash(secret: string): string {
  return createHash("sha256").update(secret, "utf8").digest("hex");
}

const refuseKey = (reason: string): DeriveError =>
  new DeriveError(
    "CIRE_API_ARC_PRIVATE_KEY",
    `CIRE_API_ARC_PRIVATE_KEY ${reason}; it must be a raw ES256 JWK (kty EC, crv P-256, with x and y).`,
  );

interface JwkFields {
  readonly kty?: unknown;
  readonly crv?: unknown;
  readonly x?: unknown;
  readonly y?: unknown;
}

function arcPublicJwk(privateJwk: string): string {
  let parsed: JwkFields | null;
  try {
    parsed = JSON.parse(privateJwk) as JwkFields | null;
  } catch {
    throw refuseKey("is not JSON");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw refuseKey("is not a JSON object");
  }
  const { kty, crv, x, y } = parsed;
  if (kty !== "EC" || crv !== "P-256") throw refuseKey("is not an EC P-256 key");
  if (typeof x !== "string" || typeof y !== "string") throw refuseKey("has no x or no y");
  if (!COORDINATE.test(x) || !COORDINATE.test(y)) {
    throw refuseKey("has an x or y that is not a 32-byte base64url value");
  }
  return JSON.stringify({ kty, crv, x, y });
}

function readSecret(env: Readonly<Record<string, string | undefined>>, name: string): string {
  const value = env[name] ?? "";
  if (value.trim() === "") {
    throw new DeriveError(name, `GitHub Environment secret ${name} is unset or blank.`);
  }
  if (value !== value.trim()) {
    throw new DeriveError(
      name,
      `GitHub Environment secret ${name} has leading or trailing whitespace; set it without.`,
    );
  }
  return value;
}

function deriveCireSeed(
  env: Readonly<Record<string, string | undefined>>,
): readonly (readonly [string, string])[] {
  const keyId = readSecret(env, "CIRE_API_ARC_KEY_ID");
  if (!UUID.test(keyId)) {
    throw new DeriveError("CIRE_API_ARC_KEY_ID", "CIRE_API_ARC_KEY_ID is not a UUID.");
  }
  const publicJwk = arcPublicJwk(readSecret(env, "CIRE_API_ARC_PRIVATE_KEY"));
  const hash = clientSecretHash(readSecret(env, "CIRE_OIDC_CLIENT_SECRET"));
  return [
    ["key_id", keyId],
    ["public_jwk", publicJwk],
    ["client_secret_sha256", hash],
  ];
}

function main(env: Readonly<Record<string, string | undefined>>): number {
  try {
    const outputs = deriveCireSeed(env);
    const target = env.GITHUB_OUTPUT ?? "";
    if (target === "") {
      throw new DeriveError(
        "GITHUB_OUTPUT",
        "GITHUB_OUTPUT is not set; this runs as deploy.yml's cire_seed step.",
      );
    }
    const hash = outputs.find(([name]) => name === "client_secret_sha256")?.[1] ?? "";
    process.stdout.write(`::add-mask::${hash}\n`);
    appendFileSync(target, outputs.map(([name, value]) => `${name}=${value}\n`).join(""));
    return 0;
  } catch (error) {
    const reason =
      error instanceof DeriveError
        ? error.message
        : `failed (${error instanceof Error ? error.name : "unknown error"})`;
    process.stderr.write(`derive-cire-seed: ${reason}\n`);
    return 1;
  }
}

if (import.meta.main) {
  process.exitCode = main(process.env);
}
