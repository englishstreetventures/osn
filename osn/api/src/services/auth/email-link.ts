import { createHash } from "node:crypto";

import type { Db } from "@osn/db/service";
import { timingSafeEqualString } from "@shared/crypto/timing-safe";
import type { EmailLinkConfirmOutcome } from "@shared/observability/metrics";
import { Temporal } from "@shared/temporal";
import { Effect } from "effect";

import { forkBackground } from "../../lib/background";
import type { CeremonyStore } from "../../lib/ceremony-store";
import { now, ttlUntil } from "../../lib/clock";
import {
  RECOVERY_LOCKOUT_THRESHOLD,
  type RecoveryLockoutStore,
} from "../../lib/recovery-lockout-store";
import { metricRecoveryLockout, metricStepUpLockout, withEmailLinkConfirm } from "../../metrics";
import { claimEntry, guessEntry } from "./attempts";
import {
  EMAIL_LINK_CLAIM_HOLD,
  EMAIL_LINK_MAX_SENDS,
  EMAIL_LINK_PAIRING_CANDIDATES,
  MAX_OTP_ATTEMPTS,
} from "./constants";
import type { AuthContext } from "./context";
import { CoordinationError } from "./errors";
import { frontendOrigin, genId } from "./helpers";
import { recordLinkEvent } from "./link-event";
import { isProbeKey } from "./server-mac";
import { storeCall } from "./store-call";
import type { EmailLinkChallenge, EmailLinkClaim, EmailLinkFlow, PendingSignUp } from "./stores";
import type { SessionMeta } from "./types";

/** The request-id prefix of each flow. The confirm page reads the flow off it. */
export const EMAIL_LINK_ID_PREFIX = {
  registration: "signup_",
  recovery: "recovery_",
  step_up: "stepup_",
  email_change: "emailchange_",
} as const satisfies Record<EmailLinkFlow, string>;

const idPattern = (prefixes: readonly string[]) =>
  `^(?:${prefixes.map((p) => p.slice(0, -1)).join("|")})_[a-f0-9]{12}$`;

/** A request id of any flow, as a route parameter pattern. */
export const EMAIL_LINK_ID_PATTERN = idPattern(Object.values(EMAIL_LINK_ID_PREFIX));

/** A request id of one flow, as a route parameter pattern. */
export const emailLinkIdPattern = (flow: EmailLinkFlow): string =>
  idPattern([EMAIL_LINK_ID_PREFIX[flow]]);

/** A link, claim or retire secret: 32 bytes, hex. */
export const EMAIL_LINK_SECRET_PATTERN = "^[a-f0-9]{64}$";

/**
 * How a flow's reader proves they can see the waiting screen: `pick` the
 * number among five candidates (a blind pick is right one time in five), or
 * `type` it (one time in a hundred: two digits, `00`–`99`).
 */
export type EmailLinkPairingMode = "pick" | "type";

export const EMAIL_LINK_PAIRING_MODE = {
  registration: "pick",
  recovery: "type",
  step_up: "type",
  email_change: "pick",
} as const satisfies Record<EmailLinkFlow, EmailLinkPairingMode>;

/**
 * Whether a flow answers the tab that began alike after its request ends at
 * the reader's hand (a decline, a wrong pick, a number the account's lockout
 * refused): `pending` to a poll and `sent` to a Resend, nothing mailed, until
 * the request expires, as for a request whose link was never mailed. A flow
 * whose link can go to an address the tab that began has not proven is quiet:
 * sign-up and email change (an address anyone can type), and recovery (an
 * address that may name no account). Step-up's link goes to the signed-in
 * account's own address, so its tab is told at once.
 */
export const EMAIL_LINK_QUIET = {
  registration: true,
  recovery: true,
  step_up: false,
  email_change: true,
} as const satisfies Record<EmailLinkFlow, boolean>;

const PICK_FORMAT = {
  pick: /^(?:[0-9]{2}|none)$/,
  type: /^(?:[0-9]{1,6}|none)$/,
} as const satisfies Record<EmailLinkPairingMode, RegExp>;

/** The pick that says the reader did not ask for the request. */
export const EMAIL_LINK_DECLINE = "none";

const flowOfId = (requestId: string): EmailLinkFlow | null => {
  for (const flow of Object.keys(EMAIL_LINK_ID_PREFIX) as EmailLinkFlow[]) {
    if (requestId.startsWith(EMAIL_LINK_ID_PREFIX[flow])) return flow;
  }
  return null;
};

const typedAsShown = (typed: string): string => {
  const value = Number(typed);
  return value < 100 ? String(value).padStart(2, "0") : typed;
};

const ANY_ID = new RegExp(EMAIL_LINK_ID_PATTERN);

/** What a confirm sends: the link's secret and the number the reader picked. */
export interface EmailLinkConfirmInput {
  readonly linkSecret: string;
  /** A candidate, or {@link EMAIL_LINK_DECLINE}. */
  readonly pairingPick: string;
}

/** A request just opened: what the flow mails, and what it hands the tab that began. */
export interface OpenedEmailLink {
  readonly requestId: string;
  readonly claimSecret: string;
  /** The number the tab that began shows, which the reader picks on the confirm page. */
  readonly pairingCode: string;
  /** The link to mail, secret included. */
  readonly url: string;
  readonly expiresAt: Temporal.Instant;
  /** The entry as written, for a write that must name the value it replaces. */
  readonly entry: EmailLinkChallenge;
}

/** A request opened to be retirable: as {@link OpenedEmailLink}, with its retire secret. */
export interface RetirableEmailLink extends OpenedEmailLink {
  /** Ends the request ({@link retire}) and can do nothing else. */
  readonly retireSecret: string;
}

interface OpenExtra {
  readonly signUp?: PendingSignUp;
  readonly bound?: string;
  readonly purpose?: string;
}

/**
 * What the confirm page learns from its read. `pairingCandidates` comes sorted
 * ascending; the waiting screen's number is equally likely to be at any place
 * in it, so hosts pass it on as given.
 */
export type EmailLinkCandidates =
  | { readonly status: "ready"; readonly pairingCandidates: string[] }
  | { readonly status: "confirmed" }
  | { readonly status: "expired" };

/** What a confirm answers: a number accepted, a decline accepted, or a refusal. */
export type EmailLinkConfirmAnswer = "confirmed" | "declined" | "expired";

/** What the tab that began learns from a poll. */
export type EmailLinkPoll =
  | {
      readonly state: "pending";
      /**
       * The number the waiting screen shows, so a tab that lost it (a reload)
       * can show it again. Absent only when the server's key changed since the
       * request began, and then no pick can confirm it either.
       */
      readonly pairingCode?: string;
    }
  | { readonly state: "expired" }
  | { readonly state: "confirmed"; readonly entry: EmailLinkChallenge };

/** A request one poll holds to finish: claimed, with what it finishes with. */
export type ClaimedEmailLink = EmailLinkChallenge & {
  readonly status: "claimed";
  readonly claim: EmailLinkClaim;
};

/** What a Resend may do. */
export type EmailLinkResend =
  | {
      readonly state: "sent";
      readonly subject: string;
      /** The sign-up the request parks at `subject`; registration only. */
      readonly signUp?: PendingSignUp;
      /** The request's `bound`, or undefined when its flow set none. */
      readonly bound: string | undefined;
      /** The request's `purpose`, or undefined when its flow set none. */
      readonly purpose: string | undefined;
      /**
       * True when the request has ended (a quiet flow's ended or declined
       * request): the caller mails nothing, and makes the calls it makes for a
       * request whose link it never mails.
       */
      readonly ended: boolean;
      readonly url: string;
      /** The request's own expiry, unchanged by the Resend. */
      readonly expiresAt: Temporal.Instant;
    }
  | { readonly state: "expired" }
  | { readonly state: "limit" }
  | { readonly state: "confirmed" };

const sha256 = (value: string): string => createHash("sha256").update(value).digest("hex");

const newSecret = (): string => {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Buffer.from(bytes).toString("hex");
};

interface StrikeCounter {
  readonly store: RecoveryLockoutStore;
  readonly key: string;
  readonly counted?: (
    count: number | "unknown",
    sessionMeta?: SessionMeta,
  ) => Effect.Effect<void, never, Db>;
}

const STATUSES: ReadonlySet<string> = new Set<EmailLinkChallenge["status"]>([
  "pending",
  "confirmed",
  "claimed",
  "declined",
  "ended",
]);

const isOver = (entry: EmailLinkChallenge): boolean =>
  entry.status === "declined" || entry.status === "ended";

const CLOSE_TRIES = EMAIL_LINK_MAX_SENDS + 1;

const UNSETTLED_SWEEP_AT = 1_000;

const isClaim = (claim: EmailLinkClaim | undefined): claim is EmailLinkClaim =>
  typeof claim === "object" &&
  claim !== null &&
  typeof claim.accountId === "string" &&
  claim.accountId.length > 0 &&
  typeof claim.profileId === "string" &&
  claim.profileId.length > 0 &&
  typeof claim.heldUntil === "number";

const randomIndex = (n: number): number => {
  const ceiling = Math.floor(256 / n) * n;
  const byte = new Uint8Array(1);
  do {
    crypto.getRandomValues(byte);
  } while (byte[0]! >= ceiling);
  return byte[0]! % n;
};

export function createEmailLinkModule(ctx: AuthContext) {
  const { config, stores, serverMac, hashIp, registrationLinkLockoutStore } = ctx;
  const { recoveryOtpLockoutStore, stepUpLinkLockoutStore } = ctx;
  const links = stores.emailLinks;

  const pendingStoreOf = (
    flow: EmailLinkFlow,
  ): CeremonyStore<{ readonly requestId: string }> | null => {
    switch (flow) {
      case "registration":
        return stores.pendingRegistrations;
      case "email_change":
        return stores.pendingEmailChanges;
      case "recovery":
      case "step_up":
        return null;
    }
  };

  const recoveryCounted =
    (subject: string) =>
    (count: number | "unknown", sessionMeta?: SessionMeta): Effect.Effect<void, never, Db> =>
      Effect.gen(function* () {
        if (count === "unknown") {
          metricRecoveryLockout("unavailable");
          return;
        }
        if (count < RECOVERY_LOCKOUT_THRESHOLD) {
          metricRecoveryLockout("recorded");
          return;
        }
        metricRecoveryLockout("locked");
        if (count === RECOVERY_LOCKOUT_THRESHOLD && !isProbeKey(subject)) {
          yield* forkBackground(
            recordLinkEvent(hashIp, subject, "recovery_otp_lockout", sessionMeta),
          );
        }
      });

  const stepUpCounted =
    (subject: string) =>
    (count: number | "unknown", sessionMeta?: SessionMeta): Effect.Effect<void, never, Db> =>
      Effect.gen(function* () {
        if (count === "unknown") {
          metricStepUpLockout("unavailable");
          return;
        }
        if (count < RECOVERY_LOCKOUT_THRESHOLD) {
          metricStepUpLockout("recorded");
          return;
        }
        metricStepUpLockout("locked");
        if (count === RECOVERY_LOCKOUT_THRESHOLD) {
          yield* forkBackground(
            recordLinkEvent(hashIp, subject, "step_up_link_lockout", sessionMeta),
          );
        }
      });

  const strikesOf = (entry: EmailLinkChallenge): StrikeCounter => {
    switch (entry.flow) {
      case "registration":
        return {
          store: registrationLinkLockoutStore,
          key: serverMac.probeKey(entry.subject.toLowerCase()),
        };
      case "email_change":
        return {
          store: registrationLinkLockoutStore,
          key: entry.bound ?? serverMac.probeKey(entry.subject),
        };
      case "recovery":
        return {
          store: recoveryOtpLockoutStore,
          key: entry.subject,
          counted: recoveryCounted(entry.subject),
        };
      case "step_up":
        return {
          store: stepUpLinkLockoutStore,
          key: entry.subject,
          counted: stepUpCounted(entry.subject),
        };
    }
  };

  const strike = (entry: EmailLinkChallenge, sessionMeta?: SessionMeta) =>
    Effect.gen(function* () {
      const strikes = strikesOf(entry);
      const count = yield* Effect.promise(() => strikes.store.recordFailure(strikes.key));
      if (strikes.counted) yield* strikes.counted(count, sessionMeta);
    });

  const declined = (entry: EmailLinkChallenge, sessionMeta?: SessionMeta) => {
    switch (entry.flow) {
      case "recovery":
        return isProbeKey(entry.subject)
          ? Effect.void
          : forkBackground(
              recordLinkEvent(hashIp, entry.subject, "recovery_link_declined", sessionMeta),
            );
      case "step_up":
        return forkBackground(
          recordLinkEvent(hashIp, entry.subject, "step_up_link_declined", sessionMeta),
        );
      case "registration":
      case "email_change":
        return Effect.void;
    }
  };

  const admits = (entry: EmailLinkChallenge): Effect.Effect<boolean, CoordinationError> =>
    Effect.gen(function* () {
      if (entry.flow === "step_up") {
        const reading = yield* Effect.promise(() => stepUpLinkLockoutStore.status(entry.subject));
        if (reading.status === "open") return true;
        if (reading.status === "locked") {
          metricStepUpLockout("locked");
          return false;
        }
        metricStepUpLockout("unavailable");
        return yield* Effect.fail(
          new CoordinationError({ store: "step_up_link_lockout", op: "count" }),
        );
      }
      if (entry.flow !== "recovery") return true;
      const reading = yield* Effect.promise(() => recoveryOtpLockoutStore.status(entry.subject));
      if (reading.status === "open") return true;
      if (reading.status === "locked") {
        metricRecoveryLockout("locked");
        return false;
      }
      metricRecoveryLockout("unavailable");
      return yield* Effect.fail(
        new CoordinationError({ store: "recovery_otp_lockout", op: "count" }),
      );
    });

  const linkUrl = (requestId: string, linkSecret: string): string =>
    `${frontendOrigin(config)}/verify/${requestId}#${linkSecret}`;

  const candidatesOf = (requestId: string): string[] =>
    serverMac.pairingCandidates(requestId, EMAIL_LINK_PAIRING_CANDIDATES);

  const pickedPairing = (requestId: string): string => {
    const candidates = candidatesOf(requestId);
    return candidates[randomIndex(candidates.length)]!;
  };

  const remaining = (entry: EmailLinkChallenge): Temporal.Duration =>
    ttlUntil(Temporal.Instant.fromEpochMilliseconds(entry.expiresAt));

  const usable = (entry: EmailLinkChallenge | null): entry is EmailLinkChallenge =>
    entry !== null &&
    entry.v === 1 &&
    typeof entry.pairingHash === "string" &&
    entry.pairingHash.length > 0 &&
    STATUSES.has(entry.status) &&
    (entry.status !== "claimed" || isClaim(entry.claim)) &&
    now().epochMilliseconds <= entry.expiresAt;

  const read = (requestId: string) => storeCall(links, "get", () => links.get(requestId));

  const held = (
    flow: EmailLinkFlow,
    requestId: string,
    claimSecret: string,
    subject?: string,
  ): Effect.Effect<EmailLinkChallenge | null, CoordinationError> =>
    Effect.gen(function* () {
      if (!ANY_ID.test(requestId)) return null;
      const entry = yield* read(requestId);
      if (!usable(entry)) return null;
      const claimMatches = timingSafeEqualString(entry.claimSecretHash, sha256(claimSecret));
      if (!claimMatches || entry.flow !== flow) return null;
      if (subject !== undefined && entry.subject !== subject) return null;
      return entry;
    });

  const release = (
    flow: EmailLinkFlow,
    subject: string,
    requestId: string,
  ): Effect.Effect<void, CoordinationError> =>
    Effect.gen(function* () {
      const pending = pendingStoreOf(flow);
      if (!pending) return;
      const value = yield* storeCall(pending, "get", () => pending.get(subject));
      const expected = value?.requestId === requestId ? value : { ...value, requestId };
      yield* storeCall(pending, "delete", () => pending.delete(subject, expected));
    });

  const removeEntry = (requestId: string, entry: EmailLinkChallenge) =>
    Effect.gen(function* () {
      let current: EmailLinkChallenge | null = entry;
      let outcome: "removed" | "gone" | "unanswered" = "gone";
      for (let attempt = 0; attempt < 2 && current; attempt++) {
        if (current.status === "claimed") return "gone" as const;
        const from: EmailLinkChallenge = current;
        const removed = yield* storeCall(links, "consume", () =>
          links.consume(requestId, from),
        ).pipe(Effect.catch(() => Effect.succeed(null)));
        if (removed === true) {
          outcome = "removed";
          break;
        }
        if (removed === null) {
          outcome = "unanswered";
          continue;
        }
        outcome = "gone";
        current = yield* read(requestId).pipe(Effect.catch(() => Effect.succeed(null)));
      }
      yield* release(entry.flow, entry.subject, requestId).pipe(Effect.ignore);
      return outcome;
    });

  const end = (requestId: string, entry: EmailLinkChallenge) =>
    removeEntry(requestId, entry).pipe(Effect.map((outcome) => outcome !== "gone"));

  const unsettled = new Map<string, Temporal.Instant>();

  const holdUnsettled = (requestId: string, entry: EmailLinkChallenge): void => {
    const at = now();
    if (unsettled.size >= UNSETTLED_SWEEP_AT) {
      for (const [id, until] of unsettled) {
        if (Temporal.Instant.compare(until, at) <= 0) unsettled.delete(id);
      }
    }
    unsettled.set(requestId, Temporal.Instant.fromEpochMilliseconds(entry.expiresAt));
  };

  const isUnsettled = (requestId: string): boolean => {
    const until = unsettled.get(requestId);
    if (until === undefined) return false;
    if (Temporal.Instant.compare(until, now()) > 0) return true;
    unsettled.delete(requestId);
    return false;
  };

  const openWith = (
    flow: EmailLinkFlow,
    subject: string,
    ttl: Temporal.Duration,
    extra: OpenExtra,
    retireSecret: string | null,
  ): Effect.Effect<OpenedEmailLink, CoordinationError> =>
    Effect.gen(function* () {
      const requestId = genId(EMAIL_LINK_ID_PREFIX[flow]);
      const claimSecret = newSecret();
      const linkSecret = newSecret();
      const pairingCode =
        EMAIL_LINK_PAIRING_MODE[flow] === "type"
          ? serverMac.typedPairing(requestId)
          : pickedPairing(requestId);
      const expiresAt = now().add(ttl);
      const entry: EmailLinkChallenge = {
        v: 1,
        flow,
        subject,
        mailSecretHashes: [sha256(linkSecret)],
        claimSecretHash: sha256(claimSecret),
        pairingHash: serverMac.pairingDigest(requestId, pairingCode),
        status: "pending",
        expiresAt: expiresAt.epochMilliseconds,
      };
      if (retireSecret !== null) entry.retireSecretHash = sha256(retireSecret);
      if (extra.signUp) entry.signUp = extra.signUp;
      if (extra.bound !== undefined) entry.bound = extra.bound;
      if (extra.purpose !== undefined) entry.purpose = extra.purpose;
      yield* storeCall(links, "set", () => links.set(requestId, entry, ttl));
      return {
        requestId,
        claimSecret,
        pairingCode,
        url: linkUrl(requestId, linkSecret),
        expiresAt,
        entry,
      };
    });

  const open = (
    flow: EmailLinkFlow,
    subject: string,
    ttl: Temporal.Duration,
    extra: OpenExtra = {},
  ): Effect.Effect<OpenedEmailLink, CoordinationError> => openWith(flow, subject, ttl, extra, null);

  const openRetirable = (
    flow: EmailLinkFlow,
    subject: string,
    ttl: Temporal.Duration,
    extra: OpenExtra = {},
  ): Effect.Effect<RetirableEmailLink, CoordinationError> =>
    Effect.gen(function* () {
      const retireSecret = newSecret();
      const opened = yield* openWith(flow, subject, ttl, extra, retireSecret);
      return { ...opened, retireSecret };
    });

  const markVerified = (
    opened: OpenedEmailLink,
    confirm: boolean,
  ): Effect.Effect<boolean, never> => {
    const from = opened.entry;
    const next: EmailLinkChallenge = confirm ? { ...from, status: "confirmed" } : from;
    return storeCall(links, "swap", () =>
      links.swap(opened.requestId, from, next, remaining(from)),
    ).pipe(
      Effect.map((won) => won && confirm),
      Effect.catch(() => Effect.succeed(false)),
    );
  };

  const holdsLink = (entry: EmailLinkChallenge, linkSecret: string): boolean => {
    const offered = sha256(linkSecret);
    let matched = false;
    for (const known of entry.mailSecretHashes) {
      if (timingSafeEqualString(known, offered)) matched = true;
    }
    return matched;
  };

  const picksRight = (requestId: string, entry: EmailLinkChallenge, pairingPick: string) => {
    if (pairingPick === EMAIL_LINK_DECLINE) return false;
    const offered =
      EMAIL_LINK_PAIRING_MODE[entry.flow] === "type" ? typedAsShown(pairingPick) : pairingPick;
    return timingSafeEqualString(entry.pairingHash, serverMac.pairingDigest(requestId, offered));
  };

  const pairingOf = (requestId: string, entry: EmailLinkChallenge): string | undefined => {
    if (EMAIL_LINK_PAIRING_MODE[entry.flow] === "type") {
      const typed = serverMac.typedPairing(requestId);
      return timingSafeEqualString(entry.pairingHash, serverMac.pairingDigest(requestId, typed))
        ? typed
        : undefined;
    }
    let found: string | undefined;
    for (const candidate of candidatesOf(requestId)) {
      if (timingSafeEqualString(entry.pairingHash, serverMac.pairingDigest(requestId, candidate))) {
        found = candidate;
      }
    }
    return found;
  };

  const candidates = (
    requestId: string,
    linkSecret: string,
  ): Effect.Effect<EmailLinkCandidates, CoordinationError> =>
    Effect.gen(function* () {
      if (!ANY_ID.test(requestId)) return { status: "expired" } as const;
      const entry = yield* read(requestId);
      if (!usable(entry)) return { status: "expired" } as const;
      if (EMAIL_LINK_PAIRING_MODE[entry.flow] === "type") return { status: "expired" } as const;
      if (holdsLink(entry, linkSecret)) {
        if (entry.status === "confirmed" || entry.status === "claimed") {
          return { status: "confirmed" } as const;
        }
        if (isOver(entry)) return { status: "expired" } as const;
        return { status: "ready", pairingCandidates: candidatesOf(requestId) } as const;
      }
      const guessed = yield* guessEntry(links, requestId, MAX_OTP_ATTEMPTS);
      if (guessed?.standing === "last" && !EMAIL_LINK_QUIET[guessed.entry.flow]) {
        yield* end(requestId, guessed.entry);
      }
      return { status: "expired" } as const;
    }).pipe(Effect.withSpan("auth.email_link.candidates"));

  type Confirmed = { answer: EmailLinkConfirmAnswer; outcome: EmailLinkConfirmOutcome };
  const REFUSED: Confirmed = { answer: "expired", outcome: "refused" };
  const WIPED: Confirmed = { answer: "expired", outcome: "wiped" };
  const WRONG_PICK: Confirmed = { answer: "expired", outcome: "wrong_pick" };
  const DECLINED: Confirmed = { answer: "declined", outcome: "declined" };
  const REPEAT_DECLINE: Confirmed = { answer: "declined", outcome: "repeat" };
  const LOCKED: Confirmed = { answer: "expired", outcome: "refused" };
  const REPEAT: Confirmed = { answer: "confirmed", outcome: "repeat" };
  const CONFIRMED: Confirmed = { answer: "confirmed", outcome: "confirmed" };

  type Closed = { readonly by: "closed" | "repeat" | "refused" | "lost" };

  const close = (
    requestId: string,
    entry: EmailLinkChallenge,
    to: "declined" | "ended",
  ): Effect.Effect<Closed, CoordinationError> =>
    Effect.gen(function* () {
      let current: EmailLinkChallenge | null = entry;
      for (let attempt = 0; ; attempt++) {
        if (!usable(current) || current.status === "claimed") return { by: "refused" } as const;
        if (isOver(current)) return { by: current.status === to ? "repeat" : "refused" } as const;
        if (attempt === CLOSE_TRIES) break;
        const from: EmailLinkChallenge = current;
        const won = yield* storeCall(links, "swap", () =>
          links.swap(requestId, from, { ...from, status: to }, remaining(from)),
        );
        if (won) {
          yield* release(from.flow, from.subject, requestId).pipe(Effect.ignore);
          return { by: "closed" } as const;
        }
        current = yield* read(requestId);
      }
      return { by: "lost" } as const;
    });

  const endAs = (
    requestId: string,
    entry: EmailLinkChallenge,
    to: "declined" | "ended",
  ): Effect.Effect<"closed" | "repeat" | "refused" | "unsettled"> =>
    Effect.gen(function* () {
      let faulted = false;
      for (let attempt = 0; attempt < 2; attempt++) {
        const closed = yield* close(requestId, entry, to).pipe(
          Effect.catch(() => Effect.succeed(null)),
        );
        if (closed === null) {
          faulted = true;
          continue;
        }
        if (closed.by === "repeat" && faulted) return "closed";
        if (closed.by !== "lost") return closed.by;
        break;
      }
      const removed = yield* removeEntry(requestId, entry);
      if (removed === "removed") return "closed";
      if (removed === "gone") return "refused";
      holdUnsettled(requestId, entry);
      return "unsettled";
    });

  const confirm = (
    requestId: string,
    input: EmailLinkConfirmInput,
    sessionMeta?: SessionMeta,
  ): Effect.Effect<EmailLinkConfirmAnswer, CoordinationError, Db> =>
    Effect.gen(function* () {
      if (!ANY_ID.test(requestId)) return REFUSED;
      const flow = flowOfId(requestId);
      if (!flow || !PICK_FORMAT[EMAIL_LINK_PAIRING_MODE[flow]].test(input.pairingPick)) {
        return REFUSED;
      }
      const guessed = yield* guessEntry(links, requestId, MAX_OTP_ATTEMPTS);
      if (!guessed || !usable(guessed.entry) || isUnsettled(requestId)) return REFUSED;
      const { entry, standing } = guessed;
      if (standing === "spent") {
        const declining = input.pairingPick === EMAIL_LINK_DECLINE;
        if (!declining || !holdsLink(entry, input.linkSecret)) return REFUSED;
      }
      if (!holdsLink(entry, input.linkSecret)) {
        if (standing !== "last" || EMAIL_LINK_QUIET[entry.flow]) return REFUSED;
        return (yield* end(requestId, entry)) ? WIPED : REFUSED;
      }
      const declining = input.pairingPick === EMAIL_LINK_DECLINE;
      if (entry.status === "declined") return declining ? REPEAT_DECLINE : REFUSED;
      if (entry.status === "ended") return REFUSED;
      if (declining) {
        const ending = yield* endAs(requestId, entry, "declined");
        if (ending === "repeat") return REPEAT_DECLINE;
        if (ending !== "closed") return REFUSED;
        yield* declined(entry, sessionMeta);
        return DECLINED;
      }
      if (!picksRight(requestId, entry, input.pairingPick)) {
        const ending = yield* endAs(requestId, entry, "ended");
        if (ending === "closed" || ending === "unsettled") yield* strike(entry, sessionMeta);
        return WRONG_PICK;
      }
      if (entry.status === "confirmed" || entry.status === "claimed") return REPEAT;
      if (!(yield* admits(entry))) {
        yield* endAs(requestId, entry, "ended");
        return LOCKED;
      }

      let current: EmailLinkChallenge | null = entry;
      for (let attempt = 0; attempt < 2 && usable(current); attempt++) {
        if (isOver(current)) return REFUSED;
        if (current.status === "confirmed" || current.status === "claimed") return REPEAT;
        const from: EmailLinkChallenge = current;
        const won = yield* storeCall(links, "swap", () =>
          links.swap(requestId, from, { ...from, status: "confirmed" }, remaining(from)),
        );
        if (won) return CONFIRMED;
        current = yield* read(requestId);
      }
      return REFUSED;
    }).pipe(
      withEmailLinkConfirm((result: Confirmed) => result.outcome),
      Effect.map((result) => result.answer),
    );

  const poll = (
    flow: EmailLinkFlow,
    requestId: string,
    claimSecret: string,
    subject?: string,
  ): Effect.Effect<EmailLinkPoll, CoordinationError> =>
    Effect.gen(function* () {
      const entry = yield* held(flow, requestId, claimSecret, subject);
      if (!entry || (isOver(entry) && !EMAIL_LINK_QUIET[flow])) {
        return { state: "expired" } as const;
      }
      if (entry.status === "confirmed" || entry.status === "claimed") {
        return { state: "confirmed", entry } as const;
      }
      return { state: "pending", pairingCode: pairingOf(requestId, entry) } as const;
    });

  const claim = (
    requestId: string,
    entry: EmailLinkChallenge,
    ids: Pick<EmailLinkClaim, "accountId" | "profileId" | "eventId">,
  ): Effect.Effect<ClaimedEmailLink | null, CoordinationError> =>
    Effect.gen(function* () {
      if (isUnsettled(requestId)) return null;
      const at = now();
      const heldUntil = at.add(EMAIL_LINK_CLAIM_HOLD).epochMilliseconds;
      let next: ClaimedEmailLink;
      if (entry.status === "confirmed") {
        next = { ...entry, status: "claimed", claim: { ...ids, heldUntil } };
      } else if (
        entry.status === "claimed" &&
        isClaim(entry.claim) &&
        entry.claim.heldUntil <= at.epochMilliseconds
      ) {
        next = { ...entry, status: "claimed", claim: { ...entry.claim, heldUntil } };
      } else {
        return null;
      }
      const won = yield* storeCall(links, "swap", () =>
        links.swap(requestId, entry, next, remaining(entry)),
      );
      return won ? next : null;
    });

  const letGo = (requestId: string, claimed: ClaimedEmailLink) =>
    storeCall(links, "swap", () =>
      links.swap(
        requestId,
        claimed,
        { ...claimed, claim: { ...claimed.claim, heldUntil: 0 } },
        remaining(claimed),
      ),
    );

  const spend = (requestId: string, claimed: ClaimedEmailLink) =>
    claimEntry(links, requestId, claimed);

  const resend = (
    flow: EmailLinkFlow,
    requestId: string,
    claimSecret: string,
    subject?: string,
  ): Effect.Effect<EmailLinkResend, CoordinationError> =>
    Effect.gen(function* () {
      let current = yield* held(flow, requestId, claimSecret, subject);
      for (let attempt = 0; attempt < 2 && current; attempt++) {
        if (current.status === "confirmed" || current.status === "claimed") {
          return { state: "confirmed" } as const;
        }
        const over = isOver(current);
        if (over && !EMAIL_LINK_QUIET[flow]) return { state: "expired" } as const;
        if (current.mailSecretHashes.length >= EMAIL_LINK_MAX_SENDS) {
          return { state: "limit" } as const;
        }
        const from: EmailLinkChallenge = current;
        const linkSecret = newSecret();
        const next: EmailLinkChallenge = {
          ...from,
          mailSecretHashes: [...from.mailSecretHashes, sha256(linkSecret)],
        };
        const won = yield* storeCall(links, "swap", () =>
          links.swap(requestId, from, next, remaining(from)),
        );
        if (won) {
          return {
            state: "sent",
            subject: from.subject,
            signUp: from.signUp,
            bound: from.bound,
            purpose: from.purpose,
            ended: over,
            url: linkUrl(requestId, linkSecret),
            expiresAt: Temporal.Instant.fromEpochMilliseconds(from.expiresAt),
          } as const;
        }
        current = yield* held(flow, requestId, claimSecret, subject);
      }
      return { state: "expired" } as const;
    });

  const retire = (
    flow: EmailLinkFlow,
    requestId: string,
    retireSecret: string,
    sameSubject: (entry: EmailLinkChallenge) => boolean,
  ): Effect.Effect<boolean, CoordinationError> =>
    Effect.gen(function* () {
      if (!ANY_ID.test(requestId)) return false;
      const entry = yield* read(requestId);
      if (!usable(entry) || entry.flow !== flow) return false;
      const stored = typeof entry.retireSecretHash === "string" ? entry.retireSecretHash : "";
      const holds = timingSafeEqualString(stored, sha256(retireSecret));
      const same = sameSubject(entry);
      if (!holds || !same) return false;
      return yield* end(requestId, entry);
    });

  return {
    open,
    openRetirable,
    markVerified,
    candidates,
    confirm,
    poll,
    claim,
    letGo,
    spend,
    resend,
    retire,
  };
}

export type EmailLinkModule = ReturnType<typeof createEmailLinkModule>;
