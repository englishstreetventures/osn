import { Temporal } from "@shared/temporal";
import { Effect, Layer } from "effect";

import {
  metricEmailRenderDuration,
  metricEmailSendAttempt,
  metricEmailSendDuration,
} from "./metrics";
import { EmailError, EmailService, replyToOf, type SendEmailInput } from "./service";
import { renderTemplate, type RenderedEmail, type EmailTemplate } from "./templates";

/** A captured send. Exposed via `recordedEmails` for unit tests. */
export interface RecordedEmail {
  readonly template: EmailTemplate;
  readonly to: string;
  /** The send's reply-to address, when it named one. */
  readonly replyTo?: string;
  readonly subject: string;
  readonly text: string;
  readonly html: string;
  readonly at: number;
}

const MAX_RECORD = 256;

/** An isolated `LogEmailLive` layer plus the recorder that backs it. */
export interface LogEmailTransport {
  readonly layer: Layer.Layer<EmailService>;
  readonly recorded: () => readonly RecordedEmail[];
  readonly reset: () => void;
}

/**
 * Creates a fresh `LogEmailLive` layer with its own in-memory recorder.
 * Each call returns an isolated `{ layer, recorded, reset }` — use a new
 * one per test so captured payloads from one test don't bleed into the
 * next.
 */
export function makeLogEmailLive(): LogEmailTransport {
  const ring: RecordedEmail[] = [];

  const layer = Layer.succeed(EmailService, {
    send: (input: SendEmailInput) =>
      Effect.gen(function* () {
        const started = Temporal.Now.instant().epochMilliseconds;

        let rendered: RenderedEmail;
        try {
          rendered = renderTemplate(input.template, input.data);
          metricEmailRenderDuration(
            (Temporal.Now.instant().epochMilliseconds - started) / 1000,
            input.template,
            "ok",
          );
        } catch (cause) {
          metricEmailRenderDuration(
            (Temporal.Now.instant().epochMilliseconds - started) / 1000,
            input.template,
            "error",
          );
          return yield* Effect.fail(new EmailError({ reason: "render_failed", cause }));
        }

        const replyTo = yield* replyToOf(input);

        if (ring.length >= MAX_RECORD) ring.shift();
        const record: RecordedEmail = {
          template: input.template,
          to: input.to,
          subject: rendered.subject,
          text: rendered.text,
          html: rendered.html,
          at: Temporal.Now.instant().epochMilliseconds,
        };
        ring.push(replyTo === undefined ? record : { ...record, replyTo });

        yield* Effect.logDebug(
          `[email:log] template=${input.template} subject="${rendered.subject}" to=${input.to}`,
        );

        metricEmailSendAttempt(input.template, "skipped");
        metricEmailSendDuration(
          (Temporal.Now.instant().epochMilliseconds - started) / 1000,
          input.template,
          "skipped",
        );
      }).pipe(Effect.withSpan("email.send", { attributes: { template: input.template } })),
  });

  return {
    layer,
    recorded: () => ring.slice(),
    reset: () => {
      ring.length = 0;
    },
  };
}
