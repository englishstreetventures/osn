import { Cause, Formatter, Layer, LogLevel, Logger, References, type Context } from "effect";

import type { LogLevel as ConfigLogLevel, ObservabilityConfig } from "../config";
import { redact } from "./redact";

const LOG_LEVEL_MAP = {
  trace: "Trace",
  debug: "Debug",
  info: "Info",
  warn: "Warn",
  error: "Error",
  fatal: "Fatal",
} satisfies { readonly [K in ConfigLogLevel]: LogLevel.LogLevel };

const redactedEntry = Logger.map(Logger.formatStructured, (entry) => ({
  ...entry,
  message: redact(entry.message),
  annotations: redact(entry.annotations),
}));

const onWorkerd = (): boolean =>
  typeof navigator !== "undefined" && navigator.userAgent === "Cloudflare-Workers";

const redactCause = (cause: Cause.Cause<unknown>): Cause.Cause<unknown> =>
  cause.reasons.length === 0
    ? cause
    : Cause.fromReasons(
        cause.reasons.map((reason) =>
          Cause.isFailReason(reason)
            ? Cause.makeFailReason(redact(reason.error))
            : Cause.isDieReason(reason)
              ? Cause.makeDieReason(redact(reason.defect))
              : reason,
        ),
      );

const redactInput = (inner: Logger.Logger<unknown, void>): Logger.Logger<unknown, void> =>
  Logger.make((options) => {
    const getRef = <A>(ref: Context.Reference<A>): A =>
      ref === (References.CurrentLogAnnotations as Context.Reference<unknown>)
        ? (redact(options.fiber.getRef(ref)) as A)
        : options.fiber.getRef(ref);
    const fiber = Object.create(options.fiber, {
      getRef: { value: getRef },
    }) as typeof options.fiber;
    return inner.log({
      ...options,
      message: redact(options.message),
      cause: redactCause(options.cause),
      fiber,
    });
  });

const withRedactedCause = <Output>(
  inner: Logger.Logger<unknown, Output>,
): Logger.Logger<unknown, Output> =>
  Logger.make((options) => inner.log({ ...options, cause: redactCause(options.cause) }));

const prettyRedactingLogger: Logger.Logger<unknown, void> = redactInput(Logger.consolePretty());

const jsonRedactingLogger: Logger.Logger<unknown, void> = Logger.withConsoleLog(
  withRedactedCause(redactedEntry).pipe(Logger.map((entry) => Formatter.formatJson(entry))),
);

const workersLogsLogger: Logger.Logger<unknown, void> = Logger.withLeveledConsole(
  withRedactedCause(redactedEntry),
);

const redactedTracerLogger: Logger.Logger<unknown, void> = redactInput(Logger.tracerLogger);

/**
 * Returns a Layer that:
 * - Replaces Effect's logger set with a redacting logger — colourised and
 *   readable on a developer's own terminal, a structured object in Workers
 *   Logs, a JSON line anywhere else a machine reads it
 * - Keeps the (redacted) tracer logger alongside it, so log lines stay attached
 *   to their span — except on a deployed Worker, where span events never leave
 *   the process (the Workers trace mirror forwards none) and Workers Logs files
 *   each line under the invocation's trace itself
 * - Applies the configured minimum log level
 *
 * `dev` gets the machine form, not the readable one. It reads like a developer
 * tier but it is a deployed one: its logs land in Workers Logs alongside
 * production's, where multi-line output costs several ingested events per
 * entry and cannot be queried by field. `local` is the only tier with a human
 * watching stdout, and it is the only one that gets the pretty logger. Whether
 * this is workerd is read once, when the layer is built.
 *
 * **`Logger.layer` replaces the whole active set**, where v3's `Logger.replace`
 * swapped a single logger and left the rest standing. The tracer logger is
 * therefore listed explicitly: omit it and log-to-span correlation disappears
 * with no error and no failing type-check. `{ mergeWithExisting: true }` is not
 * the v3 equivalent either — it *adds* to the set, leaving the default logger
 * running alongside so every line is emitted twice.
 *
 * Provide this once at the top of the application (via `ObservabilityLive`
 * in `../index.ts`).
 */
export const makeLoggerLayer = (config: ObservabilityConfig): Layer.Layer<never> =>
  Layer.mergeAll(
    Logger.layer(
      config.env === "local"
        ? [prettyRedactingLogger, redactedTracerLogger]
        : onWorkerd()
          ? [workersLogsLogger]
          : [jsonRedactingLogger, redactedTracerLogger],
    ),
    Layer.succeed(References.MinimumLogLevel, LOG_LEVEL_MAP[config.logLevel]),
  );

/**
 * The dev-server logger: the readable, colourised output plus the tracer
 * logger, and nothing else. Replaces v3's `Logger.pretty`, which was a Layer
 * the `local.ts` entrypoints provided directly.
 *
 * It lives here rather than being spelled out at each call site because
 * `Logger.layer` replaces the **whole** active set. Written inline in eleven
 * places, the tracer logger is one careless edit away from being dropped
 * from one of them — and dropping it costs log-to-span correlation with no
 * error and no failing type-check. One definition, one place to get it right.
 *
 * Redacted, like every other logger here: {@link redactInput} scrubs the
 * message and the annotations before `consolePretty` and the tracer logger see
 * them, and the colour survives because the pretty logger itself is untouched.
 * It carries no minimum log level, which is the one thing {@link makeLoggerLayer}
 * adds — so a deployed entry point wants that, not this.
 */
export const PrettyLoggerLive: Layer.Layer<never> = Logger.layer([
  prettyRedactingLogger,
  redactedTracerLogger,
]);
