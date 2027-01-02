---
title: Metrics
aliases: [metrics rules, counters, histograms, cardinality]
tags: [observability, metrics]
status: active
related:
  - "[[overview]]"
  - "[[logging]]"
  - "[[tracing]]"
  - "[[feature-checklist]]"
  - "[[support]]"
packages: ["@shared/observability", "@osn/api", "@pulse/api", "@shared/crypto", "@shared/realtime", "@shared/billing", "@shared/billing-worker", "@musubi/ai", "@musubi/support"]
last-reviewed: 2026-12-31
---
# Metrics

> [!warning] No metric reaches an exporter today
> The factory instruments (`createCounter`, `createHistogram`,
> `createUpDownCounter`) record into the global `@opentelemetry/api` meter, and
> no service registers a global `MeterProvider`, so every instrument is a
> type-checked no-op on every runtime. The Bun NodeSdk layer's metric reader
> reads Effect's own `Metric` registry, which no service uses. Cloudflare's
> Workers Observability offers no custom application metrics (its Metrics tab
> holds only Cloudflare's own request and resource counts). englishstreetventures/osn#501 holds
> the decision. Write metrics to the rules below anyway; the call sites are
> correct and will export once a provider exists.

## Naming convention

Follow [OTel semantic conventions](https://opentelemetry.io/docs/specs/semconv/general/metrics/) where they exist (`http.server.*`, `db.client.*`, `process.runtime.*`). For OSN-specific metrics:

```
{namespace}.{domain}.{subject}.{measurement}
```

- **namespace**: `osn`, `musubi`, `pulse`, `zap`, `cire`, `arc`, `realtime`, `db`, `http`, `process` -- identifies the owner
- **domain** + **subject**: lowercase, `snake_case` inside each segment, dots between
- No `_total` / `_count` suffix (OTel prometheus exporter adds `_total` for counters automatically)
- Unit lives in the metric's `unit` field, not the name
- UCUM-style units: `{attempt}`, `{event}`, `{token}`, `{operation}` for unit-less counts; `s` for seconds; `By` for bytes; `1` for dimensionless ratios

**Examples:** `osn.auth.register.attempts`, `osn.auth.login.duration`, `pulse.events.created`, `pulse.events.status_transitions`, `arc.token.issued`, `arc.token.verification`

## Default resource attributes

The SDK init applies these to every metric. Never set them per call.

| Attribute | Example |
|-----------|---------|
| `service.name` | `pulse-api` |
| `service.namespace` | `osn` (always) |
| `service.version` | from `package.json` |
| `service.instance.id` | `<hostname>-<pid>` |
| `deployment.environment` | `dev` / `staging` / `production` |

## Single-definition-site rule

Declare every metric **exactly once**, in a `metrics.ts` file that sits with its domain:

| File | Scope |
|------|-------|
| `pulse/api/src/metrics.ts` | Pulse API domain metrics |
| `osn/api/src/metrics.ts` | OSN auth + graph metrics, account deletion, the queued Musubi AI forgets by kind and outcome (`osn.ai.forgets`, [[ai-worker]]), and the queued Musubi support forgets by outcome (`osn.support.forgets`, [[support#Watching it]]) |
| `shared/crypto/src/arc-metrics.ts` | ARC token metrics |
| `shared/billing/src/metrics.ts` | Billing: checkouts, portal sessions, webhook deliveries by event type, subscription status changes, access checks and applications, Stripe call duration, reconcile outcomes; one-off purchases started, purchase status changes, refund outcomes, purchase-change hook calls, re-sends and purchases stuck unacknowledged — see [[billing]] |
| `shared/billing-worker/src/metrics.ts` | The billing Worker: binding calls by method and outcome (`osn.billing_worker.calls`) and cron steps by step and outcome (`osn.billing_worker.cron.steps`); the Worker's script name tells deployments apart — see [[billing-worker]] |
| `cire/api/src/metrics.ts` | Cire API domain metrics, its calls to Musubi AI by method and outcome (`cire.ai.calls`), its queued endings by kind and outcome (`cire.ai.endings`), and its calls to Musubi support by operation and outcome (`cire.support.calls`) among them — see [[ai-worker]] and [[support#Watching it]] |
| `musubi/ai/src/metrics.ts` | The Musubi AI Worker: every call to run a feature by feature, outcome and who paid (`musubi.ai.calls`), and what calls were charged in millionths of a US dollar by feature, model and who paid (`musubi.ai.spend`) — see [[ai-worker]] |
| `musubi/support/src/metrics.ts` | The Musubi support Worker: tickets sent by product, kind of sender and outcome (`musubi.support.tickets`), tries at an email by kind and outcome (`musubi.support.emails`), and inbox requests by page and outcome (`musubi.support.inbox`) ([[support#Watching it]]) |
| `shared/observability/src/metrics/http.ts` | Shared HTTP RED metrics (used by Elysia plugin) |
| `shared/realtime/src/server/metrics.ts` | Realtime push: subscribe outcomes, signals published, hub capacity refusals, and client fallbacks (`realtime.client.fallbacks`, from the product's fallback beacon, by `product` and `outcome`) — see [[realtime]] |

Each file exports:

1. An **`OSN_METRICS`** (or `PULSE_METRICS`, `ARC_METRICS`, etc.) const object of metric name strings -- the single source of truth, grep-able, refactor-safe.
2. **Typed counter/histogram instances** built via `createCounter<Attrs>(...)` from `@shared/observability/metrics/factory`. The `Attrs` generic pins the allowed attribute keys at declaration -- TypeScript rejects any caller that passes an unknown key, so cardinality mistakes become compile errors.
3. Optionally, small **wrapper functions** for common call sites (`metricLoginAttempt(method, result)`) so the call site reads as a verb, not a `.inc()`.

## Per-metric attribute rules

### Must be bounded

The `Attrs` type is a `Record<string, string>` where every value is a string-literal union (`"ok" | "error" | "rate_limited"`, not `string`).

### Must be documented at the declaration site

The TypeScript type *is* the contract.

### Never include user/request/session identifiers

No `userId`, no `requestId`, no `sessionId` -- even via `as`. Reviewers reject the diff; [[logging]] and [[tracing]] are the correct home for those.

### Max ~5 attributes per metric

More than that and you're probably modelling what should be two metrics.

### Free-text to bounded bucket

When an attribute value comes from user input or a runtime registry whose set can't be known at compile time (e.g. event category, ARC service ID), do NOT type it as `string`. Define a closed allow-list and a `bucketX()` / `safeX()` helper that collapses unknown values to `"other"` or `"unknown"` before emission. See `bucketCategory()` in `pulse/api/src/metrics.ts` and `safeIssuer()` in `shared/crypto/src/arc-metrics.ts` for the canonical pattern. This is the runtime analogue of the compile-time string-literal-union rule.

### Route attributes default to a fixed sentinel

Never set HTTP-style route labels from a raw URL path. The shared Elysia plugin defaults `http.route` to `"unmatched"` and only overwrites it with Elysia's matched route template in `onAfterHandle`. Any request that short-circuits before then (404, body validation failure) records as `unmatched`, not as a raw attacker-controlled path. The method attribute is one of the standard HTTP methods or `_OTHER` (`HTTP_METHOD_VALUES` in `attrs.ts`), so a made-up method cannot add series either.

## Canonical code examples

### Typed factory (`shared/observability/src/metrics/factory.ts`)

```typescript
import { metrics, type Attributes } from "@opentelemetry/api";

const meter = metrics.getMeter("osn");

export interface Counter<A extends Attributes> {
  add(value: number, attrs: A): void;
  inc(attrs: A): void;
}

export const createCounter = <A extends Attributes>(opts: {
  name: string;
  description: string;
  unit: string;
}): Counter<A> => {
  const c = meter.createCounter(opts.name, {
    description: opts.description,
    unit: opts.unit,
  });
  return {
    add: (value, attrs) => c.add(value, attrs),
    inc: (attrs) => c.add(1, attrs),
  };
};

// Standard latency buckets (seconds) -- use for all HTTP / DB / Effect-span histograms
export const LATENCY_BUCKETS_S = [
  0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10,
] as const;
```

### Shared attribute types (`shared/observability/src/metrics/attrs.ts`)

```typescript
// `Result` is derived from a runtime tuple so the type and the set that
// `classifyError` validates against cannot drift apart.
export const RESULT_VALUES = [
  "ok", "error", "unauthorized", "forbidden",
  "not_found", "rate_limited", "validation_error", "conflict",
] as const;
export type Result = (typeof RESULT_VALUES)[number];

export type AuthMethod = "passkey" | "recovery_code" | "refresh";
export type ArcVerifyResult =
  | "ok" | "expired" | "bad_signature" | "unknown_issuer"
  | "scope_denied" | "audience_mismatch";
```

#### Overriding the inferred result

`classifyError` (`osn/api/src/metrics.ts`) normally infers the `result` bucket
from the error's tag and then from keywords in its message. That inference is
wrong wherever the caller-facing message is deliberately vague, because the
message no longer describes what happened.

`AuthError` therefore carries an optional `metricResult`, and `classifyError`
honours it ahead of every inference — but only on that tag, so an error rebuilt
from an upstream JSON body cannot steer a bucket, and only when the value is a
member of `RESULT_VALUES`, so the attribute stays bounded.

The one use today: a `completeEmailChange` that loses the `UNIQUE(email)` race
returns "Invalid or expired code" — byte-identical to a wrong OTP, so the
endpoint does not confirm that an address is taken — and sets
`metricResult: "conflict"`. **A `conflict` spike on the email-change dashboard
means lost races, not validation errors, and the caller saw a 400 whose body
says nothing about a conflict.** Set the field wherever a message is vague on
purpose; do not set it to make an ordinary failure read better.

### Domain metrics (`osn/api/src/metrics.ts`)

```typescript
import { createCounter, createHistogram, LATENCY_BUCKETS_S } from "@shared/observability/metrics";
import type { Result, AuthMethod } from "@shared/observability/metrics";

/** Single source of truth for OSN Core metric names. */
export const OSN_METRICS = {
  authRegisterAttempts: "osn.auth.register.attempts",
  authRegisterDuration: "osn.auth.register.duration",
  authLoginAttempts: "osn.auth.login.attempts",
  authLoginDuration: "osn.auth.login.duration",
  authTokenRefresh: "osn.auth.token.refresh",
  authHandleCheck: "osn.auth.handle.check",
  graphConnectionOps: "osn.graph.connection.operations",
  graphBlockOps: "osn.graph.block.operations",
  graphRateLimited: "osn.graph.rate_limited",
} as const;

type RegisterAttrs = { step: "begin" | "complete"; result: Result };
type LoginAttrs    = { method: AuthMethod; result: Result };

export const authRegisterAttempts = createCounter<RegisterAttrs>({
  name: OSN_METRICS.authRegisterAttempts,
  description: "Registration flow attempts by step and outcome",
  unit: "{attempt}",
});

export const authLoginAttempts = createCounter<LoginAttrs>({
  name: OSN_METRICS.authLoginAttempts,
  description: "Login attempts by auth method and outcome",
  unit: "{attempt}",
});

export const authLoginDuration = createHistogram<LoginAttrs>({
  name: OSN_METRICS.authLoginDuration,
  description: "Login flow duration by method",
  unit: "s",
  advice: { explicitBucketBoundaries: LATENCY_BUCKETS_S },
});
```

### Call site (`osn/api/src/services/auth/`)

```typescript
import { authLoginAttempts } from "../metrics";

export const login = (input: LoginInput) =>
  Effect.gen(function* () {
    // ... verification logic ...
    return session;
  }).pipe(
    Effect.withSpan("auth.login", { attributes: { "auth.method": input.method } }),
    Effect.tap(() =>
      Effect.sync(() => authLoginAttempts.inc({ method: input.method, result: "ok" })),
    ),
    Effect.tapError((e) =>
      Effect.sync(() =>
        authLoginAttempts.inc({
          method: input.method,
          result: e._tag === "RateLimited" ? "rate_limited" : "error",
        }),
      ),
    ),
  );
```

TypeScript rejects `authLoginAttempts.inc({ userId: "u_123" })` at compile time because `userId` is not in `LoginAttrs`. **Cardinality is enforced by the compiler, not by code review.**
