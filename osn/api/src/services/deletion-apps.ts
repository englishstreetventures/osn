import { deletionJobs } from "@osn/db/schema";
import type { Db } from "@osn/db/service";
import { ARC_KID_SECRET_MIN_LENGTH, arcKidMacSecret } from "@shared/crypto/arc-kid";
import {
  DELETION_ACTION_ID_PATTERN,
  DELETION_CHOICE_PATTERN,
} from "@shared/db-utils/deletion-records";
import type { DeletionFanoutService } from "@shared/observability/metrics";
import type { AnySQLiteColumn } from "drizzle-orm/sqlite-core";
import { Data, Effect, Schema } from "effect";

import { BACKGROUND_SEND } from "../lib/background";
import {
  arcPostJsonEffect,
  OutboundArcHttpError,
  type OutboundArcConfig,
} from "../lib/outbound-arc";
import {
  metricAccountDeletionAppPreview,
  metricAppSessionRevocation,
  safeErrorSummary,
  type AppSessionRevokeTrigger,
} from "../metrics";

/** An app the deletion reaches. */
export type DeletionApp = DeletionFanoutService;

/** One app's place in the deletion. */
export interface DeletionAppEntry {
  readonly app: DeletionApp;
  /** Its ARC audience. */
  readonly audience: string;
  /** Its `deletion_jobs` mark: positive once the fan-out is done with it. */
  readonly done: AnySQLiteColumn;
  /** The mark's field on a `deletion_jobs` row. */
  readonly doneKey: "pulseDoneAt" | "zapDoneAt" | "cireDoneAt";
  /** The URL variable osn-api reads it from. */
  readonly urlVariable: "PULSE_API_URL" | "ZAP_API_URL" | "CIRE_API_URL";
  /**
   * Whether osn-api ends the person's sessions there over ARC
   * (`/internal/account-sessions/revoke`, {@link endAppSessions}). cire's
   * organiser sessions are ended through its own revoke instead
   * (`services/cire-organiser-revoke.ts`), the one way osn-api ends them for
   * every reason.
   */
  readonly endsSessionsOverArc: boolean;
}

export const DELETION_APPS: ReadonlyArray<DeletionAppEntry> = [
  {
    app: "pulse",
    audience: "pulse-api",
    done: deletionJobs.pulseDoneAt,
    doneKey: "pulseDoneAt",
    urlVariable: "PULSE_API_URL",
    endsSessionsOverArc: true,
  },
  {
    app: "zap",
    audience: "zap-api",
    done: deletionJobs.zapDoneAt,
    doneKey: "zapDoneAt",
    urlVariable: "ZAP_API_URL",
    endsSessionsOverArc: false,
  },
  {
    app: "cire",
    audience: "cire-api",
    done: deletionJobs.cireDoneAt,
    doneKey: "cireDoneAt",
    urlVariable: "CIRE_API_URL",
    endsSessionsOverArc: false,
  },
];

const APP_NAMES: ReadonlySet<string> = new Set(DELETION_APPS.map((entry) => entry.app));

const isDeletionApp = (name: string): name is DeletionApp => APP_NAMES.has(name);

/** Where each app is on this tier. */
export interface DeletionAppsConfig {
  /** A local run (`OSN_ENV` unset or `local`), where an app with no URL is skipped. */
  readonly local: boolean;
  readonly urls: Readonly<Partial<Record<DeletionApp, string>>>;
  /** Apps this tier does not run (`OSN_DELETION_ABSENT_APPS`): skipped, never called. */
  readonly absent: ReadonlySet<DeletionApp>;
  /** What signing the calls needs. */
  readonly arc: OutboundArcConfig;
  /** How long one app has to answer a preview: its own key fetch may take 5 s. */
  readonly previewTimeoutMs: number;
  /** How long one app has to finish an erasure, or to answer one call to end sessions. */
  readonly fanoutTimeoutMs: number;
}

const PREVIEW_TIMEOUT_MS = 8_000;

const FANOUT_TIMEOUT_MS = 10_000;

/**
 * The deletion's apps when the caller names none: every app skipped, as on a
 * local run with no app running.
 */
export const NO_DELETION_APPS: DeletionAppsConfig = {
  local: true,
  urls: {},
  absent: new Set(),
  arc: { kidSecret: undefined },
  previewTimeoutMs: PREVIEW_TIMEOUT_MS,
  fanoutTimeoutMs: FANOUT_TIMEOUT_MS,
};

/** The variables {@link deletionAppsConfig} reads. */
export interface DeletionAppsEnv {
  readonly OSN_ENV?: string;
  readonly PULSE_API_URL?: string;
  readonly ZAP_API_URL?: string;
  readonly CIRE_API_URL?: string;
  readonly OSN_DELETION_ABSENT_APPS?: string;
  readonly OSN_ARC_KID_SECRET?: string;
  /** Read only to refuse a kid secret equal to it. */
  readonly INTERNAL_SERVICE_SECRET?: string;
}

/** A deployment whose deletion settings cannot be right. */
export class DeletionAppsConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DeletionAppsConfigError";
  }
}

const isLoopbackHost = (hostname: string): boolean =>
  hostname === "localhost" ||
  hostname.endsWith(".localhost") ||
  hostname === "127.0.0.1" ||
  hostname === "[::1]";

const isUsableAppUrl = (url: string, local: boolean): boolean => {
  if (!URL.canParse(url)) return false;
  const { protocol, hostname } = new URL(url);
  return protocol === "https:" || (local && protocol === "http:" && isLoopbackHost(hostname));
};

/**
 * The deletion's app settings from the deployment's variables, with no
 * fallback address. Throws {@link DeletionAppsConfigError} for a name in
 * `OSN_DELETION_ABSENT_APPS` that is no app, an app both given a URL and
 * declared absent, an app URL that is not `https:` (or, on a local run,
 * `http:` to a loopback host), a deployed tier without an `OSN_ARC_KID_SECRET`
 * of at least 32 characters, whose calls every app holding the secret would
 * refuse, or, on any tier, an `OSN_ARC_KID_SECRET` equal to
 * `INTERNAL_SERVICE_SECRET`: the kid secret goes to cire-api, which must never
 * hold the bearer of service-key registration, and keys a MAC published on
 * every key id. A local run may leave the kid secret unset; its kids then
 * carry no MAC.
 */
export function deletionAppsConfig(env: DeletionAppsEnv): DeletionAppsConfig {
  const local = !env.OSN_ENV || env.OSN_ENV === "local";
  const absent = new Set<DeletionApp>();
  for (const name of (env.OSN_DELETION_ABSENT_APPS ?? "").split(",")) {
    const trimmed = name.trim();
    if (trimmed === "") continue;
    if (!isDeletionApp(trimmed)) {
      throw new DeletionAppsConfigError(
        `OSN_DELETION_ABSENT_APPS names "${trimmed}", which is not an app the deletion reaches`,
      );
    }
    absent.add(trimmed);
  }
  const given = {
    PULSE_API_URL: env.PULSE_API_URL,
    ZAP_API_URL: env.ZAP_API_URL,
    CIRE_API_URL: env.CIRE_API_URL,
  } satisfies Record<DeletionAppEntry["urlVariable"], string | undefined>;
  const urls: Partial<Record<DeletionApp, string>> = {};
  for (const entry of DELETION_APPS) {
    const url = given[entry.urlVariable]?.trim();
    if (!url) continue;
    if (absent.has(entry.app)) {
      throw new DeletionAppsConfigError(
        `${entry.urlVariable} is set but OSN_DELETION_ABSENT_APPS declares ${entry.app} absent`,
      );
    }
    if (!isUsableAppUrl(url, local)) {
      throw new DeletionAppsConfigError(
        `${entry.urlVariable} must be an https: URL${local ? ", or http: to a loopback host" : ""}`,
      );
    }
    urls[entry.app] = url.replace(/\/+$/, "");
  }
  const kidSecret = env.OSN_ARC_KID_SECRET || undefined;
  if (!local && arcKidMacSecret(kidSecret) === undefined) {
    throw new DeletionAppsConfigError(
      `OSN_ARC_KID_SECRET must be set to at least ${ARC_KID_SECRET_MIN_LENGTH} characters: every app refuses osn-api's ARC calls without its key-id MAC`,
    );
  }
  if (kidSecret !== undefined && kidSecret === env.INTERNAL_SERVICE_SECRET) {
    throw new DeletionAppsConfigError(
      "OSN_ARC_KID_SECRET must not equal INTERNAL_SERVICE_SECRET: generate it on its own",
    );
  }
  return {
    local,
    urls,
    absent,
    arc: { kidSecret },
    previewTimeoutMs: PREVIEW_TIMEOUT_MS,
    fanoutTimeoutMs: FANOUT_TIMEOUT_MS,
  };
}

/** How the deletion reaches one app on this tier. */
export type AppTarget =
  | { readonly kind: "url"; readonly url: string }
  | { readonly kind: "skip" }
  | { readonly kind: "unconfigured" };

export function appTarget(config: DeletionAppsConfig, app: DeletionApp): AppTarget {
  const url = config.urls[app];
  if (url) return { kind: "url", url };
  if (config.absent.has(app) || config.local) return { kind: "skip" };
  return { kind: "unconfigured" };
}

const MAX_APP_ACTIONS = 200;

const MAX_KEPT_ITEMS = 100;

const Text = (max: number) => Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(max));

const UnixSecondsOrNull = Schema.NullOr(
  Schema.Number.check(Schema.isInt(), Schema.isBetween({ minimum: 0, maximum: 32_503_680_000 })),
);

const HttpsUrlOrNull = Schema.NullOr(
  Schema.String.check(Schema.isMaxLength(2048), Schema.isPattern(/^https:\/\/[^\s]+$/)),
);

const HttpUrlOrNull = Schema.NullOr(
  Schema.String.check(Schema.isMaxLength(2048), Schema.isPattern(/^https?:\/\/[^\s]+$/)),
);

const ActionId = Text(128).check(Schema.isPattern(DELETION_ACTION_ID_PATTERN));
const ChoiceToken = Text(32).check(Schema.isPattern(DELETION_CHOICE_PATTERN));

const AppChoice = Schema.Struct({
  choice: ChoiceToken,
  description: Text(500),
  erasedOn: UnixSecondsOrNull,
});

const AppOpenActionSchema = Schema.Struct({
  id: ActionId,
  kind: Text(64),
  label: Text(500),
  choices: Schema.Array(AppChoice).check(Schema.isMaxLength(10)),
  defaultChoice: Schema.NullOr(ChoiceToken),
  link: HttpUrlOrNull,
});

const PreviewAnswer = Schema.Struct({
  openActions: Schema.Array(AppOpenActionSchema).check(Schema.isMaxLength(MAX_APP_ACTIONS)),
});

const KeptItemSchema = Schema.Struct({
  what: Text(500),
  erasedOn: UnixSecondsOrNull,
  requestUrl: HttpsUrlOrNull,
});

const DeletedAnswer = Schema.Struct({
  kept: Schema.Array(KeptItemSchema).check(Schema.isMaxLength(MAX_KEPT_ITEMS)),
});

/** One thing an app holds that the person may answer before deleting. */
export type AppOpenAction = typeof AppOpenActionSchema.Type;

/** One thing an app keeps after the account is gone. */
export type KeptItem = typeof KeptItemSchema.Type;

class AppAnswerRefused extends Data.TaggedError("AppAnswerRefused")<{
  readonly app: DeletionApp;
  readonly reason: string;
}> {}

function checkActions(
  app: DeletionApp,
  actions: ReadonlyArray<AppOpenAction>,
  local: boolean,
): Effect.Effect<ReadonlyArray<AppOpenAction>, AppAnswerRefused> {
  const seen = new Set<string>();
  for (const action of actions) {
    if (action.link !== null && !isUsableAppUrl(action.link, local)) {
      return Effect.fail(new AppAnswerRefused({ app, reason: "link_not_usable" }));
    }
    if (!action.id.startsWith(`${app}:`)) {
      return Effect.fail(new AppAnswerRefused({ app, reason: "action_of_another_app" }));
    }
    if (seen.has(action.id)) {
      return Effect.fail(new AppAnswerRefused({ app, reason: "action_twice" }));
    }
    seen.add(action.id);
    if (
      action.defaultChoice !== null &&
      !action.choices.some((choice) => choice.choice === action.defaultChoice)
    ) {
      return Effect.fail(new AppAnswerRefused({ app, reason: "default_not_a_choice" }));
    }
  }
  return Effect.succeed(actions);
}

/** One app's part of a deletion preview. */
export type AppPreview =
  | {
      readonly app: DeletionApp;
      readonly status: "checked";
      readonly actions: ReadonlyArray<AppOpenAction>;
    }
  | { readonly app: DeletionApp; readonly status: "skipped" }
  | { readonly app: DeletionApp; readonly status: "could_not_check" };

/** What a preview asks each app about. */
export interface DeletionPreviewInput {
  readonly profileIds: ReadonlyArray<string>;
  /** Unix seconds the fan-out will reach the apps, if the deletion is asked for now. */
  readonly deletesAt: number;
}

const resultOf = (cause: unknown): "timeout" | "error" =>
  cause instanceof Error && (cause.name === "TimeoutError" || cause.name === "AbortError")
    ? "timeout"
    : "error";

const previewOne = (
  config: DeletionAppsConfig,
  entry: DeletionAppEntry,
  input: DeletionPreviewInput,
): Effect.Effect<AppPreview, never, Db> => {
  const target = appTarget(config, entry.app);
  if (target.kind === "skip") {
    metricAccountDeletionAppPreview(entry.app, "skipped");
    return Effect.succeed({ app: entry.app, status: "skipped" });
  }
  if (target.kind === "unconfigured") {
    metricAccountDeletionAppPreview(entry.app, "error");
    return Effect.logError("account.deletion app has no URL on a deployed tier", {
      app: entry.app,
    }).pipe(Effect.as({ app: entry.app, status: "could_not_check" } as const));
  }
  return arcPostJsonEffect(
    `${target.url}/internal/account-deletion-preview`,
    { profileIds: input.profileIds, deletesAt: input.deletesAt },
    {
      audience: entry.audience,
      scope: "account:deletion-preview",
      timeoutMs: config.previewTimeoutMs,
    },
    config.arc,
  ).pipe(
    Effect.flatMap((raw) =>
      Schema.decodeUnknownEffect(PreviewAnswer)(raw).pipe(
        Effect.mapError(() => new AppAnswerRefused({ app: entry.app, reason: "undecodable" })),
      ),
    ),
    Effect.flatMap((answer) => checkActions(entry.app, answer.openActions, config.local)),
    Effect.map((actions): AppPreview => {
      metricAccountDeletionAppPreview(entry.app, "ok");
      return { app: entry.app, status: "checked", actions };
    }),
    Effect.catch((cause) => {
      metricAccountDeletionAppPreview(entry.app, resultOf(cause));
      return Effect.logWarning("account.deletion app preview failed", {
        app: entry.app,
        ...safeErrorSummary(cause),
      }).pipe(Effect.as({ app: entry.app, status: "could_not_check" } as const));
    }),
    Effect.withSpan("account.deletion.app_preview", { attributes: { app: entry.app } }),
  );
};

/**
 * Every app's open actions for `input`, all asked at once. An app that does
 * not answer in time, answers an error, or answers outside the contract is
 * `could_not_check`; one this tier does not run is `skipped`. Never fails.
 */
export const previewDeletionApps = (
  config: DeletionAppsConfig,
  input: DeletionPreviewInput,
): Effect.Effect<ReadonlyArray<AppPreview>, never, Db> =>
  Effect.all(
    DELETION_APPS.map((entry) => previewOne(config, entry, input)),
    { concurrency: "unbounded" },
  );

/** What the fan-out sends one app. */
export interface AccountDeletedBody {
  readonly accountId: string;
  readonly profileIds: ReadonlyArray<string>;
  /** The person's answers to this app's actions only, by action id. */
  readonly choices: Readonly<Record<string, { readonly choice: string }>>;
  readonly deleteEverything: boolean;
}

/** An app did not finish the erasure: unreachable, an error, or an answer outside the contract. */
export class AppErasureFailed extends Data.TaggedError("AppErasureFailed")<{
  readonly app: DeletionApp;
  readonly result: "timeout" | "error";
  readonly cause: unknown;
}> {}

/** Sends `body` to `entry`'s app at `url` and answers what it kept. */
export const sendAccountDeleted = (
  config: DeletionAppsConfig,
  entry: DeletionAppEntry,
  url: string,
  body: AccountDeletedBody,
): Effect.Effect<ReadonlyArray<KeptItem>, AppErasureFailed, Db> =>
  arcPostJsonEffect(
    `${url}/internal/account-deleted`,
    body,
    { audience: entry.audience, scope: "account:erase", timeoutMs: config.fanoutTimeoutMs },
    config.arc,
  ).pipe(
    Effect.flatMap((raw) =>
      Schema.decodeUnknownEffect(DeletedAnswer)(raw).pipe(
        Effect.mapError(() => new AppAnswerRefused({ app: entry.app, reason: "undecodable" })),
      ),
    ),
    Effect.map((answer) => answer.kept),
    Effect.mapError(
      (cause) => new AppErasureFailed({ app: entry.app, result: resultOf(cause), cause }),
    ),
    Effect.withSpan("account.deletion.fanout_app", { attributes: { app: entry.app } }),
  );

/** The actions of `app` in a job's stored answers, by action id. */
export function choicesForApp(
  app: DeletionApp,
  stored: Readonly<Record<string, { readonly choice: string }>>,
): Record<string, { readonly choice: string }> {
  return Object.fromEntries(
    Object.entries(stored)
      .filter(([action]) => action.startsWith(`${app}:`))
      .map(([action, answer]) => [action, { choice: answer.choice }]),
  );
}

class ProfileIdsReadError extends Data.TaggedError("ProfileIdsReadError")<{}> {}

const refusedForGood = (cause: unknown): boolean =>
  cause instanceof OutboundArcHttpError && cause.status < 500 && cause.status !== 401;

const endSessionsIn = <E, R>(
  config: DeletionAppsConfig,
  entry: DeletionAppEntry,
  profileIds: Effect.Effect<ReadonlyArray<string>, E, R>,
  trigger: AppSessionRevokeTrigger,
): Effect.Effect<void, never, Db | R> => {
  const { app } = entry;
  const target = appTarget(config, app);
  if (target.kind === "skip") return Effect.void;
  if (target.kind === "unconfigured") {
    metricAppSessionRevocation(app, trigger, "error");
    return Effect.logError("app sessions not ended: the app has no URL on a deployed tier").pipe(
      Effect.annotateLogs({ app, trigger }),
    );
  }
  return profileIds.pipe(
    Effect.retry(BACKGROUND_SEND.retry),
    Effect.mapError(() => new ProfileIdsReadError()),
    Effect.flatMap((ids) =>
      arcPostJsonEffect(
        `${target.url}/internal/account-sessions/revoke`,
        { profileIds: ids },
        {
          audience: entry.audience,
          scope: "account:sessions-revoke",
          timeoutMs: config.fanoutTimeoutMs,
        },
        config.arc,
      ).pipe(Effect.retry({ ...BACKGROUND_SEND.retry, while: (cause) => !refusedForGood(cause) })),
    ),
    Effect.timeout(BACKGROUND_SEND.limit),
    Effect.tap(() => Effect.sync(() => metricAppSessionRevocation(app, trigger, "ok"))),
    Effect.catch((cause) => {
      metricAppSessionRevocation(app, trigger, resultOf(cause));
      return Effect.logWarning("app sessions not ended").pipe(
        Effect.annotateLogs({ app, trigger, ...safeErrorSummary(cause) }),
      );
    }),
    Effect.asVoid,
  );
};

/**
 * Ends the sessions of `profileIds` in each app that keeps its own and takes
 * this call (`endsSessionsOverArc`), for the reason `trigger` names. Meant for
 * `forkBackground`: it never fails, and ends within 25 seconds
 * ({@link BACKGROUND_SEND}).
 *
 * The read of the ids and the call to the app are each tried up to three times,
 * so a failing app costs one read. An answer under 500 is final, but for a 401:
 * an app that could not fetch osn-api's key gives that too, and another isolate
 * of it may have the key. An app the
 * tier does not run costs nothing, the read included; one a deployed tier gives
 * no URL is logged and counted as an error. After the last try nothing asks
 * again: the app's sessions then last until they expire, or until the account's
 * erasure deletes them.
 */
export const endAppSessions = <E, R>(
  config: DeletionAppsConfig,
  profileIds: Effect.Effect<ReadonlyArray<string>, E, R>,
  trigger: AppSessionRevokeTrigger,
): Effect.Effect<void, never, Db | R> =>
  Effect.forEach(
    DELETION_APPS.filter((entry) => entry.endsSessionsOverArc),
    (entry) => endSessionsIn(config, entry, profileIds, trigger),
    { concurrency: "unbounded", discard: true },
  ).pipe(Effect.withSpan("auth.app_session.revoke", { attributes: { trigger } }));
