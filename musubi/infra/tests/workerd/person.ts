import { importKeyFromJwk } from "@shared/crypto/jwk";
import { expect } from "vitest";

import { now, toEpochSeconds } from "../../../../osn/api/src/lib/clock";
import { hashSessionToken, signJwt } from "../../../../osn/api/src/services/auth/helpers";
import { osnApiOf } from "./boot";
import { booted, ORIGIN } from "./bound";

const CRON = "0 */6 * * *";

/** An account with two profiles, the first its main one. */
export interface Person {
  readonly account: string;
  readonly profiles: readonly [string, string];
}

const nowSeconds = () => toEpochSeconds(now());

/** The booted osn-api's database. */
export const osnDb = () => booted.mf.getD1Database("DB", "osn-api");

/** Puts one row in `table`. */
export async function insert(
  db: Awaited<ReturnType<typeof osnDb>>,
  table: string,
  row: Readonly<Record<string, string | number | null>>,
): Promise<void> {
  const names = Object.keys(row);
  await db
    .prepare(`INSERT INTO ${table} (${names}) VALUES (${names.map(() => "?")})`)
    .bind(...Object.values(row))
    .run();
}

/** Puts the account and its profiles in osn-api's database. */
export async function signUp({ account, profiles }: Person): Promise<void> {
  const db = await osnDb();
  const [created_at, updated_at] = [nowSeconds(), nowSeconds()];
  await insert(db, "accounts", {
    id: account,
    email: `${account}@example.test`,
    passkey_user_id: `pku_${account}`,
    created_at,
    updated_at,
  });
  for (const [index, id] of profiles.entries()) {
    // oxlint-disable-next-line no-await-in-loop -- the default profile goes in first
    await insert(db, "users", {
      id,
      account_id: account,
      handle: id.replace("usr_", ""),
      is_default: index === 0 ? 1 : 0,
      created_at,
      updated_at,
    });
  }
}

/** The lines of the account's export, over `GET /account/export`, whose section is one of `worker`'s. */
export async function exported(
  { account, profiles }: Person,
  worker: "musubi_ai" | "musubi_support",
): Promise<readonly unknown[]> {
  const session = `ses_${account}_signs_in_with`;
  const family = `sfam_${account}`;
  const signedInAt = nowSeconds();
  await insert(await osnDb(), "sessions", {
    id: hashSessionToken(session),
    account_id: account,
    family_id: family,
    expires_at: signedInAt + 3_600,
    created_at: signedInAt,
    authenticated_at: signedInAt,
    last_used_at: signedInAt,
  });
  const key = await importKeyFromJwk(
    JSON.parse(atob(booted.secrets.OSN_JWT_PRIVATE_KEY ?? "")) as Record<string, unknown>,
  );
  const issuer = String(osnApiOf("dev").vars.OSN_ISSUER_URL);
  const access = { sub: profiles[0], aud: "osn-access", email: "", handle: "", scope: "" };
  const stepUp = {
    sub: account,
    aud: "osn-step-up",
    amr: ["otp"],
    jti: crypto.randomUUID(),
    purpose: "account_export",
    osn_fam: family,
  };
  const response = await booted.mf.dispatchFetch(`${ORIGIN}/account/export`, {
    headers: {
      authorization: `Bearer ${await signJwt(access, key, "test", 300, issuer)}`,
      "x-step-up-token": await signJwt(stepUp, key, "test", 300, issuer),
      cookie: `__Host-osn_session=${session}`,
      "cf-connecting-ip": "198.51.100.9",
    },
  });
  const text = await response.text();
  expect({ status: response.status, refusal: response.ok ? null : text }).toEqual({
    status: 200,
    refusal: null,
  });
  return text
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as { readonly section?: string })
    .filter(({ section }) => section?.startsWith(worker) ?? false);
}

/** Schedules the account's deletion, its window over and every app done. */
export async function endGrace({ account }: Person): Promise<void> {
  const db = await osnDb();
  const past = nowSeconds() - 60;
  await db.prepare("UPDATE accounts SET deleted_at = ? WHERE id = ?").bind(past, account).run();
  await insert(db, "deletion_jobs", {
    account_id: account,
    soft_deleted_at: past,
    hard_delete_at: past,
    pulse_done_at: past,
    zap_done_at: past,
    cire_done_at: past,
    job_id: `job_${account}`,
  });
}

/** One run of osn-api's cron; it answers before the run has ended. */
export const runCron = async () => {
  const worker = await booted.mf.getWorker("osn-api");
  await worker.scheduled({ cron: CRON });
};

/** 1 while the account stands, 0 once it is deleted. */
export const accountsLeft = async ({ account }: Person) => {
  const db = await osnDb();
  return await db
    .prepare("SELECT count(*) AS held FROM accounts WHERE id = ?")
    .bind(account)
    .first<number>("held");
};
