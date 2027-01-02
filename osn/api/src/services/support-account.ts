import { Effect, Schema } from "effect";

import { WorkerDone, askWorker } from "../lib/ask-worker";

type SupportAnswer = { readonly ok: true } | { readonly ok: false; readonly error: string };

/** The profiles one `forget` names: at most 200. */
export interface SupportForgetInput {
  readonly profiles: readonly string[];
}

/** One page of the tickets of at most 200 profiles, in every product: the first, or the one that starts after `after`, the last page's `next`. */
export interface SupportExportInput {
  readonly profiles: readonly string[];
  readonly after?: string;
}

const SupportPage = Schema.Struct({
  ok: Schema.Literal(true),
  tickets: Schema.Array(
    Schema.Struct({
      reference: Schema.String,
      product: Schema.String,
      sender: Schema.String,
      profile: Schema.String,
      replyTo: Schema.NullOr(Schema.String),
      status: Schema.String,
      about: Schema.Struct({
        page: Schema.String,
        subject: Schema.optional(Schema.Struct({ id: Schema.String, name: Schema.String })),
        reason: Schema.optional(Schema.String),
        limit: Schema.optional(Schema.Struct({ kind: Schema.String, day: Schema.String })),
      }),
      createdAt: Schema.Int,
      lastMessageAt: Schema.Int,
      readAt: Schema.NullOr(Schema.Int),
      messages: Schema.Array(
        Schema.Struct({ author: Schema.String, text: Schema.String, createdAt: Schema.Int }),
      ),
    }),
  ),
  next: Schema.NullOr(Schema.String),
});

/** One page of the profiles' tickets. */
export type SupportExportPage = typeof SupportPage.Type;

/** What the Worker answers for one page, decoded before any of it is written: a field this names is written, and no other. */
export const SupportExportAnswer = Schema.Union([
  SupportPage,
  Schema.Struct({ ok: Schema.Literal(false) }),
]);

export type SupportExportAnswer = typeof SupportExportAnswer.Type;

/** What osn-api asks of the Musubi support Worker's `MusubiSupport`, over the `SUPPORT` service binding. */
export interface SupportBinding {
  /** Deletes the profiles' tickets in every product. */
  forget(input: SupportForgetInput): Promise<SupportAnswer>;
  /** The profiles' tickets in every product, a page at a time. */
  exportRows(input: SupportExportInput): Promise<SupportExportAnswer>;
  /** Reads the Worker's database once. */
  health(): Promise<SupportAnswer>;
  /** Deletes what the Worker has kept past its time, and sends the emails that wait. */
  tidy(): Promise<SupportAnswer>;
}

const TIDY_TIMEOUT_MS = 10_000;

/**
 * Asks the Musubi support Worker, which has no cron, for its scheduled work. A
 * throw, a refusal and no answer within ten seconds are each logged as an
 * error, by a fixed reason or the Worker's own error code and never by the text
 * it threw. Never fails.
 */
export const tidySupport = (support: Pick<SupportBinding, "tidy">): Effect.Effect<void> =>
  askWorker(() => support.tidy(), WorkerDone, TIDY_TIMEOUT_MS).pipe(
    Effect.flatMap((answer) => (answer.ok ? Effect.void : Effect.fail<string>(answer.error))),
    Effect.catch((reason) => Effect.logError("scheduled Musubi support tidy failed", { reason })),
    Effect.withSpan("musubi_support.tidy.request"),
  );
