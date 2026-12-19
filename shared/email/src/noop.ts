import { Temporal } from "@shared/temporal";
import { Effect, Layer } from "effect";

import {
  metricEmailRenderDuration,
  metricEmailSendAttempt,
  metricEmailSendDuration,
} from "./metrics";
import { EmailError, EmailService, type SendEmailInput } from "./service";
import { renderTemplate } from "./templates";

/**
 * Creates a `NoopEmailLive` layer. Stateless — every call returns an equivalent
 * layer; there is nothing to capture or reset (by design — see module docs).
 */
export function makeNoopEmailLive(): Layer.Layer<EmailService> {
  return Layer.succeed(EmailService, {
    send: (input: SendEmailInput) =>
      Effect.gen(function* () {
        const started = Temporal.Now.instant().epochMilliseconds;

        try {
          renderTemplate(input.template, input.data);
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

        yield* Effect.logWarning(`email suppressed (degraded mode): ${input.template}`);

        metricEmailSendAttempt(input.template, "skipped");
        metricEmailSendDuration(
          (Temporal.Now.instant().epochMilliseconds - started) / 1000,
          input.template,
          "skipped",
        );
      }).pipe(Effect.withSpan("email.send", { attributes: { template: input.template } })),
  });
}
