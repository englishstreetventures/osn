import { afterEach, describe, expect, it } from "bun:test";

import { installWorkersTracing } from "@shared/observability/tracing";
import { Effect } from "effect";

import handler, { type Env } from "../src/index";
import { runCire, runCireSync } from "../src/observability";
import { captureLogs } from "./test-helpers/capture-logs";

describe("runCire / runCireSync redaction wiring", () => {
  it("scrubs PII keys in a cire log message object", async () => {
    const out = await captureLogs(() =>
      runCire(
        Effect.logInfo("guest claimed invite", {
          firstName: "Ivy",
          cire_session: "ses_raw_secret_value",
          publicId: "SHARMA-IVY-QM42",
          weddingId: "wed_loggable",
        }),
      ),
    );

    expect(out).not.toContain("Ivy");
    expect(out).not.toContain("ses_raw_secret_value");
    expect(out).not.toContain("SHARMA-IVY-QM42");
    expect(out).toContain("[REDACTED]");
    expect(out).toContain("wed_loggable");
  });

  it("applies the same redaction on the synchronous path (app.ts onError / local.ts)", async () => {
    const out = await captureLogs(() =>
      runCireSync(
        Effect.logError("unhandled request error", { dietary: "coeliac", weddingId: "wed_sync" }),
      ),
    );

    expect(out).not.toContain("coeliac");
    expect(out).toContain("[REDACTED]");
    expect(out).toContain("wed_sync");
  });
});

describe("cire Workers trace mirror", () => {
  afterEach(() => {
    installWorkersTracing(undefined);
  });

  const recordingContext = () => {
    const opened: string[] = [];
    const tracing = {
      startSpan: (name: string) => {
        opened.push(name);
        return { isTraced: true, setAttribute: () => undefined, end: () => undefined };
      },
    };
    const ctx = {
      waitUntil: () => undefined,
      passThroughOnException: () => undefined,
      tracing,
    } as unknown as ExecutionContext;
    return { ctx, opened };
  };

  const spanOnRunCire = () => runCire(Effect.void.pipe(Effect.withSpan("probe.cire")));

  it("fetch installs ctx.tracing, and a span through runCire reaches it", async () => {
    const { ctx, opened } = recordingContext();
    const res = await handler.fetch!(
      new Request("https://api.example.test/") as Parameters<NonNullable<typeof handler.fetch>>[0],
      {} as Env,
      ctx,
    );
    expect(res.status).toBe(503);

    await spanOnRunCire();
    expect(opened).toEqual(["probe.cire"]);
  });

  it("scheduled installs ctx.tracing, and a span through runCire reaches it", async () => {
    const { ctx, opened } = recordingContext();
    await handler.scheduled!({} as ScheduledController, {} as Env, ctx);

    await spanOnRunCire();
    expect(opened).toEqual(["probe.cire"]);
  });
});
