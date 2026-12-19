import { Database } from "bun:sqlite";

import { dbGates, type DbGates } from "@anomaly/tear/host/db";
import { assert, choice, env, expect, host, test, type Choice } from "@anomaly/tear/mbt";
import { Db } from "@osn/db/service";
import { applySchema } from "@osn/db/testing";
import { makeLogEmailLive } from "@shared/email";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { Cause, Exit, Layer, Logger, ManagedRuntime } from "effect";
import { exportJWK } from "jose";

import { ROTATION_RACE_MESSAGE } from "../../src/lib/grant-failure";
import {
  createTotpKeyRing,
  generateEphemeralTotpEncryptionKey,
} from "../../src/lib/totp-secret-crypto";
import { createAuthService } from "../../src/services/auth";
import { ROTATION_GRACE } from "../../src/services/auth/constants";
import { hashSessionToken } from "../../src/services/auth/helpers";
import { registerWithPasskey } from "../helpers/passkey-row";
import { gateDb, PLANTED_BUGS, slotContext, type PlantedBug } from "./gated-db";

type Action = { readonly op: "signIn" } | { readonly op: "refresh"; readonly token: string };
type Outcome = "ok" | "race" | "db-error" | "invalid";
interface Reply {
  readonly outcome: Outcome;
  readonly token?: string;
  readonly family?: string;
}
interface Snapshot {
  readonly families: Readonly<Record<string, { readonly live: number; readonly records: number }>>;
}
interface TokenState {
  readonly family: string;
  rotatedAtMs: number | null;
  rotatedStep: number | null;
}
interface StepEntry {
  readonly step: number;
  readonly family: string;
  readonly presentedLive: boolean;
  readonly outcome: Outcome;
}
interface State {
  tokens: Record<string, TokenState>;
  families: Record<string, { live: string | null; ended: boolean }>;
  stepLog: StepEntry[];
}

interface App {
  readonly runtime: ManagedRuntime.ManagedRuntime<Db, never>;
  readonly auth: ReturnType<typeof createAuthService>;
  readonly gates: DbGates;
  readonly sqlite: Database;
  readonly profile: {
    id: string;
    accountId: string;
    email: string;
    handle: string;
    displayName: string | null;
  };
  readonly problems: string[];
  readonly secrets: Map<string, string>;
  readonly familyOf: Map<string, string>;
  readonly familyIds: Map<string, string>;
  next: number;
  families: number;
}

const ADVANCES = [1_000, 9_000, 10_000, 11_000] as const;
const MAX_FAMILIES = 3;

let current: DbGates | null = null;
const rawSign = crypto.subtle.sign.bind(crypto.subtle);
crypto.subtle.sign = (async (...args: Parameters<SubtleCrypto["sign"]>) => {
  const slot = slotContext.getStore();
  const gates = current;
  if (gates === null || slot === undefined) return rawSign(...args);
  const signature = await gates.track("sign", rawSign(...args));
  await gates.reached(`${slot}:signed`);
  return signature;
}) as SubtleCrypto["sign"];

const nowMs = (nowNs: bigint): number => Number(nowNs / 1_000_000n);

async function openApp(bug: string | undefined): Promise<App> {
  const planted = bug === undefined ? undefined : (bug as PlantedBug);
  if (planted !== undefined && !PLANTED_BUGS.includes(planted)) {
    throw new Error(`unknown planted bug: ${bug}`);
  }
  const gates = dbGates();
  current = gates;
  const sqlite = new Database(":memory:");
  applySchema(sqlite);
  const { db, problems } = gateDb(drizzle({ client: sqlite }), gates, planted, (sql, params) => {
    sqlite.query(sql).run(...(params as never[]));
  });
  const layer = Layer.mergeAll(
    Layer.succeed(Db, { db }),
    makeLogEmailLive().layer,
    Logger.layer([Logger.make(() => {})]),
  );
  const runtime = ManagedRuntime.make(layer) as ManagedRuntime.ManagedRuntime<Db, never>;
  const keys = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);
  if (!("privateKey" in keys)) throw new Error("Ed25519 generateKey returned one key");
  const { privateKey, publicKey } = keys;
  const auth = createAuthService({
    rpId: "localhost",
    rpName: "Musubi Test",
    instanceName: "Musubi",
    origin: "http://localhost:5173",
    issuerUrl: "http://localhost:4000",
    pairwiseSalt: "tear-pairwise-salt-0123456789abcdef",
    sessionIpPepper: "tear-session-ip-pepper-0123456789abcdef",
    jwtPrivateKey: privateKey,
    jwtPublicKey: publicKey,
    jwtKid: "tear",
    jwtPublicKeyJwk: await exportJWK(publicKey),
    totpEncryptionKeys: createTotpKeyRing(await generateEphemeralTotpEncryptionKey()),
  });
  const profile = await runtime.runPromise(registerWithPasskey(auth, "tear@example.com", "tear"));
  return {
    runtime,
    auth,
    gates,
    sqlite,
    profile,
    problems,
    secrets: new Map(),
    familyOf: new Map(),
    familyIds: new Map(),
    next: 0,
    families: 0,
  };
}

function outcomeOf(
  exit: Exit.Exit<unknown, { readonly _tag: string; readonly message?: string }>,
): Outcome {
  if (Exit.isSuccess(exit)) return "ok";
  const failure = Cause.findErrorOption(exit.cause);
  if (failure._tag === "None") return "invalid";
  if (failure.value._tag === "DatabaseError") return "db-error";
  if (failure.value._tag === "AuthError" && failure.value.message === ROTATION_RACE_MESSAGE)
    return "race";
  return "invalid";
}

async function perform(app: App, action: Action): Promise<Reply> {
  if (action.op === "signIn") {
    const { profile } = app;
    const { refreshToken } = await app.runtime.runPromise(
      app.auth.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
      ),
    );
    const family = `f${app.families++}`;
    const row = app.sqlite
      .query<{ family_id: string }, [string]>('select "family_id" from "sessions" where "id" = ?')
      .get(hashSessionToken(refreshToken));
    if (row === null) throw new Error("a sign-in left no session row");
    app.familyIds.set(family, row.family_id);
    const token = `t${app.next++}`;
    app.secrets.set(token, refreshToken);
    app.familyOf.set(token, family);
    return { outcome: "ok", token, family };
  }
  const secret = app.secrets.get(action.token);
  const family = app.familyOf.get(action.token);
  if (secret === undefined || family === undefined)
    throw new Error(`unknown token ${action.token}`);
  const exit = await app.runtime.runPromiseExit(app.auth.refreshTokens(secret));
  const outcome = outcomeOf(exit);
  if (!Exit.isSuccess(exit)) return { outcome, family };
  const token = `t${app.next++}`;
  app.secrets.set(token, exit.value.refreshToken);
  app.familyOf.set(token, family);
  return { outcome, token, family };
}

const inSlot = <A>(slot: string, run: () => Promise<A>): Promise<A> =>
  slotContext.run(slot, () => current!.task(slot, run));

const auth = host<App, Action, Reply, Snapshot>({
  clock: "virtual",
  open: (ctx) => openApp(ctx.bug),
  act: (app, action) => {
    const slot = slotContext.getStore();
    return slot === undefined ? inSlot("s0", () => perform(app, action)) : perform(app, action);
  },
  round: (app, actions) =>
    Promise.all(actions.map((action, index) => inSlot(`s${index}`, () => perform(app, action)))),
  scheduler: (app) => app.gates,
  observe: (app) => {
    const families: Record<string, { live: number; records: number }> = {};
    for (const [label, id] of app.familyIds) {
      const row = app.sqlite
        .query<{ n: number }, [string]>(
          'select count(*) as "n" from "sessions" where "family_id" = ?',
        )
        .get(id);
      const records = app.sqlite
        .query<{ n: number }, [string]>(
          'select count(*) as "n" from "rotated_sessions" where "family_id" = ?',
        )
        .get(id);
      families[label] = { live: row?.n ?? 0, records: records?.n ?? 0 };
    }
    return { families };
  },
  close: async (app) => {
    current = null;
    await app.runtime.dispose();
    app.sqlite.close();
  },
});

export default test<Action | ReturnType<typeof env.advance>, State, { auth: typeof auth }>({
  id: "refresh-rotation",
  description:
    "osn-api refresh-token rotation under overlapping refreshes, replays and clock moves",
  maxSteps: 20,
  concurrency: 2,
  bug: "keep-lost-row",
  hosts: { auth },
  state: () => ({ tokens: {}, families: {}, stepLog: [] }),
  choices(w) {
    const list: Choice<Action | ReturnType<typeof env.advance>>[] = [];
    if (Object.keys(w.state.families).length < MAX_FAMILIES) {
      list.push(choice({ auth: { op: "signIn" } } as never, 1));
    }
    for (const [label, token] of Object.entries(w.state.tokens)) {
      const fam = w.state.families[token.family];
      const live = fam?.live === label;
      list.push(choice({ auth: { op: "refresh", token: label } } as never, live ? 4 : 1));
    }
    for (const ms of ADVANCES) list.push(choice(env.advance(ms), 1));
    return list;
  },
  reply(w, sent, raw) {
    const reply = raw as Reply;
    const action = sent.action as Action;
    const now = nowMs(w.nowNs);
    w.state.stepLog = w.state.stepLog.filter((entry) => entry.step === sent.step);
    if (action.op === "signIn") {
      assert(reply.outcome === "ok" && reply.token && reply.family, "sign-in-works");
      w.state.tokens[reply.token] = { family: reply.family, rotatedAtMs: null, rotatedStep: null };
      w.state.families[reply.family] = { live: reply.token, ended: false };
      return;
    }
    const presented = w.state.tokens[action.token]!;
    const fam = w.state.families[presented.family]!;
    if (presented.rotatedStep !== null && presented.rotatedStep < sent.step) {
      expect(reply.outcome, "replay-refused").toEqual("invalid");
    }
    w.state.stepLog.push({
      step: sent.step,
      family: presented.family,
      presentedLive: !fam.ended && fam.live === action.token,
      outcome: reply.outcome,
    });
    if (reply.outcome === "ok" && reply.token) {
      presented.rotatedAtMs = now;
      presented.rotatedStep = sent.step;
      w.state.tokens[reply.token] = {
        family: presented.family,
        rotatedAtMs: null,
        rotatedStep: null,
      };
      if (!fam.ended) fam.live = reply.token;
      return;
    }
    if (
      !fam.ended &&
      presented.rotatedAtMs !== null &&
      now - presented.rotatedAtMs >= ROTATION_GRACE.total("milliseconds")
    ) {
      fam.ended = true;
      fam.live = null;
    }
  },
  check(w) {
    expect([...w.apps.auth.problems], "known-sql").toEqual([]);
    for (const [label, fam] of Object.entries(w.state.families)) {
      const { live = 0, records = 0 } = w.snapshots.auth.families[label] ?? {};
      assert(live <= 1, "one-live-per-family", `${label} holds ${live} live sessions`);
      if (fam.ended) {
        expect(live, "reuse-ends-family").toEqual(0);
        expect(records, "reuse-clears-records").toEqual(0);
      } else expect(live, "family-keeps-session").toEqual(1);
    }
    const byFamily = new Map<string, StepEntry[]>();
    for (const entry of w.state.stepLog) {
      if (entry.step !== w.step) continue;
      byFamily.set(entry.family, [...(byFamily.get(entry.family) ?? []), entry]);
    }
    for (const entries of byFamily.values()) {
      const [only] = entries;
      if (entries.length === 1 && only!.presentedLive) {
        expect(only!.outcome, "live-token-refreshes").toEqual("ok");
      }
    }
  },
});
