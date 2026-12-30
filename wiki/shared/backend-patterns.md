---
title: Backend Code Patterns
aliases:
  - code patterns
  - route patterns
  - service patterns
tags:
  - architecture
  - patterns
  - elysia
  - effect
status: current
related:
  - "[[effect-v4-api]]"
  - "[[d1-limits]]"
  - "[[schema-layers]]"
  - "[[testing-patterns]]"
  - "[[shared/observability/overview]]"
  - "[[database-environments]]"
  - "[[state-transitions]]"
packages:
  - "@pulse/api"
  - "@osn/api"
  - "@zap/api"
  - "@cire/api"
last-reviewed: 2026-12-30
---

# Backend Code Patterns

OSN's backend uses a layered architecture. **Routes** handle HTTP concerns: validation, status codes, serialisation. **Services** hold business logic as Effect pipelines. **Schemas** validate and transform data at each boundary. See [[schema-layers]] for the full schema separation strategy.

## Route Layer -- Elysia TypeBox for HTTP shapes

Routes use Elysia's built-in TypeBox (`t`) for request/response validation. This validates raw HTTP types and drives Eden client type inference.

> [!note] Cire's API decodes with Effect Schema instead
> `cire/api` routes pass a sentinel `parse` hook and decode `request.json()` with Effect Schema (`cire/api/src/schemas/`), so malformed JSON gets the schema's own 400. Follow that local pattern in cire; everywhere else TypeBox is the boundary. See [[schema-layers#Rules]] and [[cire-development]].

```typescript
export const createEventsRoutes = (dbLayer: Layer.Layer<Db> = DbLive) => {
  const runtime = ManagedRuntime.make(dbLayer); // once per factory, not per request
  return new Elysia({ prefix: "/events" })
    .post("/", async ({ body, set }) => {
      const result = await runtime.runPromise(createEvent(body));
      set.status = 201;
      return { event: result };
    }, {
      body: t.Object({
        title: t.String(),
        startTime: t.String({ format: "date-time" }), // string at HTTP layer
      }),
    });
};
```

Key points:
- Route factories accept an optional `dbLayer` (default `DbLive`) so tests can inject one, and build one `ManagedRuntime` from it when the factory runs — see `createEventsRoutes` in `pulse/api/src/routes/events.ts`
- TypeBox stays structural -- strings stay strings (no transforms)
- Handlers set `set.status` explicitly for non-200 responses
- Handlers run Effect pipelines with `runtime.runPromise` at the boundary

### Build the layer graph ONCE — never re-provide expensive layers per request

Build the graph once into a long-lived `ManagedRuntime` at boot and run every request against it. The reasons are **boot cost and lifecycle ownership**: one OTel SDK and one DB connection per process, owned by something that can close them, rather than a resource graph whose lifetime nobody names.

> [!note] What changed under Effect v4
> Before v4, the reason given here was rebuild cost: layer memoisation was
> per-`Effect.provide`, so two calls with overlapping layers built them twice
> and a per-request `Effect.provide(observabilityLayer)` started and tore down
> the whole OpenTelemetry SDK on every request — a teardown that blocks on an
> exporter flush (≈3 s locally with no collector listening). In `@osn/api` that
> surfaced as multi-second stalls on the debounced username-availability check.
>
> v4 shares the `MemoMap` across `Effect.provide` calls **within one run** —
> but not across separate `runPromise` roots, and a per-request provide is a
> new root every time. Five `Effect.provide` calls of a scoped layer produce
> **five acquires and five releases**, where a `ManagedRuntime` produces one
> acquire and zero releases until it is disposed.
>
> *Measured 2026-10-15 on `effect@4.0.3` — a `bun` script, not committed: a
> `Layer.effect` whose service is built with `Effect.acquireRelease` and counts
> each acquire and release; five separate
> `Effect.runPromise(eff.pipe(Effect.provide(layer)))` calls, then five
> `runtime.runPromise(eff)` calls on one `ManagedRuntime.make(layer)` (one
> release after `runtime.dispose()`).*
>
> So the rebuild-cost argument is **not** weakened where it actually applies.
> Both reasons stand.

```typescript
// index.ts — build once
const appRuntime = ManagedRuntime.make(Layer.merge(dbAndEmailLayer, observabilityLayer));

// route factory — reuse per request (see osn/api/src/lib/route-runtime.ts → makeAppRunner)
const { run } = makeAppRunner(appRuntime, Layer.merge(dbLayer, loggerLayer));
//   run(eff)  ⇒  appRuntime.runPromiseExit(eff), rejecting with the typed failure
//   or an OpaqueDefect — no per-request layer rebuild

// handler
const result = await run(createEvent(body));
```

Route factories keep accepting `dbLayer` / `loggerLayer` for tests (where `makeAppRunner` wraps the test layer in a one-time `ManagedRuntime`); production threads the single shared `appRuntime` through every factory so there is exactly one OTel SDK + one DB connection process-wide. Cheap, stateless effects that need no services (e.g. JWT verification) can still use a bare `Effect.runPromise` — the rule is: do not re-provide `DbLive` or the observability layer inside a hot request path.

`pulse/api` and `zap/api` route factories follow the same rule: each factory builds `const runtime = ManagedRuntime.make(dbLayer)` once at construction time and handlers call `runtime.runPromise(eff)`, never a per-request `Effect.provide(dbLayer)`. (They build one runtime per route group rather than threading a single shared `AppRuntime` like `osn/api`; consolidating to one runtime per process is a follow-up if those services grow an observability layer.)

`cire/api` (`cire/api/src/observability.ts`) builds its `ManagedRuntime` at **module scope**, not per route factory: one `const cireRuntime = ManagedRuntime.make(cireLoggerLayer)` for the whole file, and both `runCire`/`runCireSync` delegate to it. The layer it wraps (`cireLoggerLayer`) stays behind `Layer.suspend` even though the runtime is built eagerly at module load — `ManagedRuntime.make` only allocates a scope at construction (pure, no env access), it does not force the layer, so the suspended `loadConfig` still only runs on the first `runPromise`/`runSync`, inside a request or cron handler. That deferral is load-bearing on workerd: `nodejs_compat_populate_process_env` fills `process.env` from wrangler `[vars]`/secrets only on first access, so a config read during module evaluation would silently pin every deployed tier to `local` (pretty logs, debug level) with no error. Do not drop `Layer.suspend` to "simplify" this.

**Catching errors from `runPromise`:** Effect v4 has no `FiberFailure`. A raw `runPromise` rejects with `Cause.squash(cause)`. For a typed failure that is the tagged error itself, so `catch (e) { if ("_tag" in e) … }` does match. For a **defect** it is the defect object, which can carry an internal message — and, when `Effect.die` or `Effect.orDie` made the defect from a `Data.TaggedError`, a `_tag` as well. `makeSafeError` (`osn/api/src/lib/safe-error.ts`) cannot tell such a defect from a typed failure, so it would forward its message whenever the tag is allow-listed. Route handlers therefore run effects through `makeAppRunner`'s `run` (`osn/api/src/lib/route-runtime.ts`), which uses `runPromiseExit` and rejects with the typed failure or a tagless `OpaqueDefect`, and only that value reaches `makeSafeError`. Anywhere reading a raw `runPromise` rejection by hand must not assume it is a typed failure.

Reading an error out of a `Cause` directly (in a test, say) is `Cause.findErrorOption` — v4's `Cause` is a flat list of reasons, so there is no `Fail` node to match on:

```typescript
// v3: exit.cause._tag === "Fail" && exit.cause.error instanceof VendorNotInWedding
Option.getOrUndefined(Cause.findErrorOption(exit.cause)) instanceof VendorNotInWedding
```

`findErrorOption` returns `None` for a defect, so this refuses one exactly as the `Fail` check did.

Before v4 this whole area bit the graph/organisation routes for weeks: every business-rule message collapsed to a generic "Request failed" — see [[social-graph]] §Error Handling.

## Service Layer -- Effect Schema for domain validation + transforms

Services use Effect Schema to validate AND transform data into domain types. This is where strings become `Temporal.Instant`s ([[dates-and-times]]), enums are narrowed, and invariants are enforced. `MomentFromString` below is Pulse's own schema ([[dates-and-times#In Pulse]]); a service not yet off `Date` has `Schema.DateFromString` there.

```typescript
const InsertEventSchema = Schema.Struct({
  title: Schema.NonEmptyString,
  // a string, decoded to Temporal.Instant; text that is no time fails the decode
  startTime: MomentFromString,
  status: Schema.optional(
    Schema.Literals(["upcoming", "ongoing", "finished", "cancelled"])
  ),
});

export const createEvent = (data: unknown) =>
  Effect.gen(function* () {
    const validated = yield* Schema.decodeUnknownEffect(InsertEventSchema)(data).pipe(
      Effect.mapError((cause) => new ValidationError({ cause })),
    );
    // validated.startTime is now a Temporal.Instant
  });
```

Key points:
- `Schema.decodeUnknownEffect` returns `Effect<A, SchemaError>` -- integrates naturally with Effect pipelines. The failure is tagged `"SchemaError"`, so that is what `Effect.catchTag` takes (v3's tag was `"ParseError"`)
- Services map errors to domain-specific tagged errors (`ValidationError`, `EventNotFound`, etc.)
- Services use `Effect.gen` + generator syntax for sequential Effect composition
- Wrap every service function in `Effect.withSpan("<domain>.<operation>")` for tracing

### Large services: split into a module directory

When a service outgrows a single file, split it into a directory of domain modules composed by an `index.ts` factory — the canonical example is `osn/api/src/services/auth/`:

- `index.ts` — `createAuthService(config)` builds a shared context once, wires the domain module factories in dependency order, and returns the flat method surface. It also re-exports the service type and a few public types and helpers; code that needs a module's own helpers or constants imports that module directly.
- `context.ts` — `createAuthContext(config)`: config defaults resolved once + injected stores + cross-cutting helpers (e.g. `hashIp`). Every module factory takes this as its first argument.
- One file per domain (`tokens.ts`, `passkeys.ts`, `recovery.ts`, `step-up.ts`, …). A module that needs another module's methods takes it as a factory parameter (`createTokensModule(ctx, profiles)`) and destructures what it uses — the layering stays acyclic and explicit.
- Stateless building blocks live beside them: `errors.ts`, `types.ts` (public DTOs), `helpers.ts` (pure functions), `constants.ts` (tunables + rationale), `stores.ts` (store contracts + in-memory defaults), `config.ts`.

Two rules: module factories return only the methods other code calls (internals stay closed over); the composition root lists the public surface explicitly rather than spreading modules, so the service's API is pinned in one place.

The same shape applies at the route layer — `osn/api/src/routes/auth/` splits a large route factory into one Elysia group per domain (`registration.ts`, `step-up.ts`, `sessions.ts`, …), each a `createXxxRoutes(ctx)` factory over a shared `AuthRouteContext` (`context.ts`: service instance, app runner, rate-limit / Turnstile gates, IP + cookie plumbing). `index.ts` builds the context once and mounts the groups with `.use(...)`, keeping the original `createAuthRoutes` signature and re-exports intact.

### Writes of state

A write of a status, a flag or a lifecycle timestamp carries the state it expects in its WHERE and checks what it matched, moves the columns that belong with that state in the same statement, and keeps a first-time value with `COALESCE`. Another writer of the same column can always commit between this one's read and its write. The rules and the Drizzle idioms are in [[state-transitions]], and `prep-pr` runs the `review-state` lens on any diff that writes state.

## Route Factory Pattern

Every backend uses route factories that accept dependency layers, so tests can swap in `createTestLayer()` without touching production wiring:

```typescript
// osn/api/src/routes/auth/index.ts — factory definition
export const createAuthRoutes = (config: AuthConfig, dbLayer?: Layer) => { ... }
export const createGraphRoutes = (dbLayer?: Layer) => { ... }

// osn/api/src/app.ts — pure createApp factory (no process.env reads)
export const createApp = (deps: AppDeps) =>
  new Elysia()
    .use(createAuthRoutes(deps.authConfig))
    .use(createGraphRoutes(deps.loggerLayer));

// osn/api/src/local.ts — env-driven Bun entry
const deps = buildAppDeps();          // loads JWT keys, pepper, the coordination stores, builds the shared appRuntime ONCE
startBunServer(createApp(deps));      // app.listen + ephemeral-key warning + ARC rotation + erasure sweeper
```

Auth routes require an `AuthConfig` parameter (no global default). Graph routes accept an optional `loggerLayer` so the host application can provide its observability layer for Effect pipeline logging.

**App factory / entry split (osn-api).** osn-api uses the same
factory/entry split as **Zap** and **Pulse**: `src/app.ts` exports a pure
`createApp(deps)` that composes the routes and never reads `process.env`.
`buildAppDeps()` in `src/build-deps.ts`, shared by both entries, loads the JWT
key pair, validates the server pepper and builds the Effect layer graph once into
the shared `appRuntime`. `src/local.ts` is the Bun entry: it reads the
environment, builds the coordination bundle — rate limiters, ceremony stores,
lockouts — in memory and the email transport, and hands them to
`buildAppDeps()`; `startBunServer()` keeps `app.listen`, the ephemeral-key
warning, and the local sweeps. The Workers `fetch` entry (`src/index.ts`, served
through `src/entry.ts`, the `main` in `wrangler.toml`) runs on
`id.musubi.social`, with its shared state on the `COORDINATION` Durable Object
([[coordination-store]]). Zap/Pulse ship the same `createApp` + `local.ts` + Workers
`index.ts` shape per [[database-environments]].

The two entries differ in what they wire: `local.ts` starts the OTel SDK through
`initObservability()`, while `index.ts` builds the redacting logger layer with
the Workers trace mirror (`osnLoggerLayer`), installs `ctx.tracing` at the top
of `fetch` and `scheduled`, and sets `includeObservabilityPlugin: false` (the
per-request plugin times requests with `process.hrtime.bigint()`, which workerd
has only as a `nodejs_compat` polyfill). See [[logging]] and [[tracing]].

**Every route factory gets the shared auth config.** `createApp` (`osn/api/src/app.ts`) joins `authConfig` with the coordination stores — the step-up jti store, the passkey challenge claims, the ceremony stores — into `sharedAuthConfig`, and hands that to every factory. A factory given the bare `authConfig` builds its auth service on in-memory defaults, so its step-up guard is single-use only within one isolate, not across all of them.

### Elysia behaviour osn-api works around

- **Response schemas strip and refuse.** Elysia checks a body against the route's `response:` schema before sending it: a key the schema does not declare is deleted, and a value of the wrong type turns the answer into a 500. The check runs on the value before serialisation, so a `Date` never passes `t.String({ format: "date-time" })`; call `toISOString()` first (`osn/api/src/routes/response-schemas.ts`, `routes/auth/response-schemas.ts`). A wrong schema loses data with no error.
- **The two account-deletion bodies skip that check.** Their size grows with the account: TypeBox's cleaner took 1.4 ms per call on a deletion preview of 10 owned organisations with 50 candidates each (49 KB), and 0.02 ms on a typical one. `GET /account/deletion-preview` at 200 and `DELETE /account` at 409 return `largeBodyJson(schema, body, status)` (`osn/api/src/lib/large-body-json.ts`), a `Response` Elysia sends unchecked; the route still declares the schema, which types the body and documents it, and `tests/routes/account-erasure.test.ts` checks both bodies against it with nothing to strip. Use it only for a body built field by field.

  *Measured 2026-12-14 — `Value.Clean` (typebox 1.4.8) on `accountDeletionPreviewResponse` in Bun, 5,000 calls per body size after 2,000 warm-up calls.*
- **JWK schemas allow extra members.** The JWKS schemas in `routes/auth/well-known.ts` and `routes/arc-jwks.ts` set `additionalProperties`, because a JWK member the schema forgot would be deleted and leave a relying party or app unable to import the key.
- **A stream declares no 200 schema.** `GET /account/export` (`routes/account-export.ts`) lists its 200 in `detail.responses` only: a schema on 200 would make Elysia try to check, and so consume, the NDJSON stream.
- **A schema refusal answers before the handler.** `POST /token` checks `profile_id` in the handler, not the schema, so a bad value can still retract the session marker.
- **The default normaliser, and no union of objects as a body.** osn-api keeps Elysia's default normaliser, whose validators and exact mirrors the AOT build compiles. A union of two objects as a body leaves its mirror unbuilt, so Elysia builds it with `new Function` on first use and workerd refuses; `POST /internal/deletion-records/replay` takes one object and refuses a mixed or incomplete one with 422 in its handler. See [[#Elysia AOT build on Workers]].
- **Optional request bodies.** Elysia 2 answers 400 to `content-type: application/json` with an empty body. The routes whose body may be absent (`POST /totp/enroll/begin`, `DELETE /totp`, `DELETE /passkeys/:id`, the account restore route) take `parse: [parseOptionalJson, "application/json"]` (`osn/api/src/lib/optional-json-body.ts`): the function reads an empty body as `{}`, and the second entry keeps the OpenAPI document's request body.
- **CORS `exposeHeaders`.** The plugin's default exposes only request header names, so `createApp` lists each response header an app reads across origins: `Content-Disposition` (the export's file name, read by `@osn/client`'s `exportAccount`) and `Retry-After` (the client's pause after a refused grant). A new one goes on that list.
- **OpenAPI plugin.** Its static-asset rule drops any path with a dot in it, which would hide `/.well-known/openid-configuration` and `/.well-known/jwks.json`, so osn-api sets `staticFile: false`. Its `exclude.paths` matches with `includes` and ignores RegExp entries, so `osn/api/scripts/generate-openapi.ts` drops the internal prefixes (`/internal/`, `/graph/internal/`, `/organisations/internal/`) itself.

## Elysia AOT build on Workers

Elysia 2 compiles each route's handler and validators with `new Function` at runtime, and workerd refuses code generation from strings. So every API Worker that runs Elysia (osn-api, cire-api, zap-api, pulse-api) ships a bundle compiled at build time by Elysia's AOT plugin. Only a bare GET route with no validator survives without it; any other route answers 500 `EvalError: Code generation from strings disallowed`.

| Part | Where | What it does |
|---|---|---|
| Pin | root `package.json` `overrides`, each workspace | `elysia`, `typebox` and `exact-mirror` exact; `bun.lock` names one `elysia` version. The AOT manifest's fingerprint is the Elysia version |
| Capture module | `<api>/src/aot-capture.ts` | `export const app = __AOT_CAPTURE__ ? build(captureEnv()) : undefined`, built through the Worker's own builder (`worker-app.ts`) so the captured routes match the shipped ones. `index.ts` imports it for its side effect only: workerd treats every named export of the main module as an entrypoint |
| Capture env | `__AOT_VARS__`, `__AOT_SECRETS__`, `__AOT_BINDINGS__` (`aot-globals.d.ts`) | the Worker's declared vars, a throwaway value for every secret name any tier of the Worker lists, and a stub per binding. A route behind a secret is therefore always compiled; a Worker without that secret answers 404 on it as before |
| Plugin wiring | `apiBundleOptions()` and `elysiaAotPlugin()`, [`shared/infra/src/aot.ts`](../../shared/infra/src/aot.ts) | adds the plugin with `strip: true` (the build fails when a route still reaches the runtime compiler), fails the build on the plugin's unfrozen-slot warning and on its warning that an app gets no AOT manifest (a warning logged between two captures fails every build then running), defines `__AOT_CAPTURE__` `"false"` for the shipped bundle so the capture branch is dropped, and turns off `strictExecutionOrder` (the bundle is one module, and strict order initialises Elysia's validator subclass before its base). It also aliases the main module's `./aot-capture` import to a path that does not exist; the plugin's own `resolveId` runs before the alias and resolves the import to the real capture module, so a build that reaches Rolldown without the plugin's hooks (Alchemy's `stripEffects` drops every function in the props) fails with `Matched alias not found for './aot-capture'` at plan time, before any upload. The plugin fails a build in which no module beside the capture module imports it as `./aot-capture`, since the alias could not guard it. `withoutAotPlugin()` drops the plugin and that alias together |
| Declaration | `ApiWorkerInput.aot` in each stack's `declaration.ts` | `{ entry }` for a Worker that runs Elysia, `null` otherwise. `apiWorkerProps` refuses `aot: null` when the Worker's source imports `elysia` (`AotEntryMissingError`), and refuses a var or secret named `ELYSIA_AOT_BUILD` before it checks the secrets inventory |
| Compatibility | each API Worker's `flags` | `enable_weak_ref`: Elysia 2 needs `WeakRef`, which workerd hides before compatibility date 2025-05-05. Each also carries `temporal`, for the `Temporal` that `@shared/temporal` reads ([[dates-and-times#Workers and the temporal flag]]) |
| Rebuild rule | each API's `index.ts` | a Worker rebuilds its app on a new `env.DB` only while the app holds no AOT manifest (`Compiled.hasProgram`): a manifest is claimed once per app per isolate. A kept app logs one warning. osn-api and cire-api, whose builders await, build once per isolate behind one shared promise. Every step of a build that can throw runs before the app is created, so a failed build has claimed nothing and the next request builds again. A kept app holds the `env` values it was built with, so a secret an operator puts for one run and deletes after is read from each request's `env` (`cire/api/src/lib/run-secret.ts`), never copied at build |
| Settings | the default normaliser; `openapi({ embedSpec: true })` | `normalize: "typebox"` leaves every validator the build compiled unused, so each request is checked by TypeBox's interpreter; a non-embedded spec compiles at runtime. pulse-api still sets `"typebox"`: under the default, Elysia leaves the mirrors of its signed-in responses unbuilt, and K11 refuses the runtime attempt |

Wrangler's own build has no AOT plugin, so `wrangler dev` and `wrangler deploy` cannot serve these Workers. The Alchemy stacks build them; `bun run build` in `osn/api`, `cire/api` and `zap/api` runs [`shared/infra/scripts/bundle-worker.ts`](../../shared/infra/scripts/bundle-worker.ts), which bundles one Worker from its product's `tests/workerd/bundle-source.ts` in its own process and writes the bundle and `worker.json` (main, modules, compatibility, captured routes). For a Worker a stack declares (osn-api, cire-api, zap-api) the source hands over the stack's evaluated props whole, and the script builds through the installed provider's own plan-time `diff` (`LiveWorkerProvider`, offline, with a prior state that matches the props) and writes the bundle `diff` caches for the deploy to upload; it fails when `diff` caches none. pulse-api, which no stack deploys, is bundled by `WorkerBundle` directly. The local devloop is each API's Bun server.

**Tests.** Each product's `test:d1` boots the AOT bundle in Miniflare with the declaration's flags and bindings, for the dev and production captures: every captured route answers non-500, every validated route answers 422 to a bad input, and the log holds no runtime-compiler line (`zap/infra`, `musubi/infra`, `cire/infra` `tests/workerd/routes.test.ts`; `pulse/api/tests/d1/worker-routes.test.ts`). The bundle must also refuse: zap's tier holds a status per route, and the cire, osn and pulse tiers hold a named list of the public routes, the only ones that may answer 2xx or 3xx to a caller with no credential, and check that a cookie-bearing write from a foreign origin or with no `Origin` gets the origin guard's 403. cire's also checks that every organiser route answers 401 without a session and that an organiser with no seat on a wedding gets 403. For osn-api, cire-api and zap-api these tiers boot the bundle the provider's own `diff` built, the one a deploy uploads (K11 checks `worker.json` says so), so a provider that drops `build` from what `diff` bundles fails them. `shared/infra/tests/diff-keeps-build.test.ts` checks that the options `stripEffects` leaves are refused, that a main importing its capture module by another specifier is refused, and that the options whole build. The same build without the plugin must answer 500 on a validated route (`runtime-compiler.test.ts`), and two builds in one process must match byte for byte with no absolute path inside (`determinism.test.ts`). A new route fails these tests until it has a row, and a newly public one until it is on the list.

## Error Handling Pattern

Services use tagged errors (`Data.TaggedError` from Effect) so callers can match on `_tag`:

```typescript
// Definition
class EventNotFound extends Data.TaggedError("EventNotFound")<{ eventId: string }> {}
class ValidationError extends Data.TaggedError("ValidationError")<{ cause: unknown }> {}

// In service
export const getEvent = (id: string) =>
  Effect.gen(function* () {
    const event = yield* findEventById(id);
    if (!event) yield* Effect.fail(new EventNotFound({ eventId: id }));
    return event;
  }).pipe(Effect.withSpan("events.get"));

// In route
const result = await Effect.runPromise(
  getEvent(params.id).pipe(
    Effect.catchTag("EventNotFound", () => {
      set.status = 404;
      return Effect.succeed({ error: "not_found" });
    }),
    Effect.provide(dbLayer),
  )
);
```

## Metric Instrumentation Pattern

Every service function should emit metrics via typed counters/histograms. See [[shared/observability/metrics]] for the full metrics system.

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

## Cache-Control on Authenticated Routes

Every authenticated `@osn/api` route sets `Cache-Control` as the **first statement** of its handler — above the rate-limit call, above the auth guard, above anything that can return early:

```typescript
async ({ headers, set, server, request }) => {
  // Per-user and sensitive — never cached or stored by a shared cache or
  // the browser.
  set.headers["cache-control"] = "private, no-store";

  const rlErr = await rateLimit(...);
  // ...
};
```

Two values, chosen by what the response carries:

- `private, no-store` — an authenticated per-user read (sessions, passkeys, recovery-code counts, graph/recommendation lists, profile data). RFC 9111 §3.5.
- `no-store` — a token or credential response, where even `private` is too generous a promise to a shared cache (`/token`, `/recovery/generate`). RFC 6749 §5.1, RFC 6750 §5.3.

First-statement placement is the rule, not a style choice. A 401, a 429, or a 500 is still a response with the caller's account tied to the request that produced it, and a proxy or browser cache does not know or care that the body was an error — it caches whatever `Cache-Control` allows on whatever status came back. An assignment placed after the auth guard or inside a `try` only reaches the 200 path; every rejection leaves the endpoint uncovered. Move the assignment up rather than adding a second one. A test that only checks the 200 case cannot see that gap, because the header still passes on the path it checks — assert the header on a 401 or 429, not only on success.

Every authenticated route follows it: tokens.ts, recovery.ts, sessions.ts, passkey-management.ts, profile-switch.ts, account-erasure.ts, graph.ts, recommendations.ts.

## Background work must reach `waitUntil`

Anything a handler starts and does not wait for — a security notice, a recovery
code, any outbound send — must be dispatched with `forkBackground` from
`osn/api/src/lib/background.ts`, never a bare `Effect.forkDetach`.

> [!warning] A bare `Effect.forkDetach` is dropped on workerd, and only on workerd.
> Once the `Response` is returned and no `waitUntil` promise is pending, the
> request context is torn down. Work queued on a macrotask that then opens an
> outbound subrequest is neither awaited nor cancelled — it is orphaned.
> On the Bun dev server the same fibre completes, so **no unit test, no local
> run and no `wrangler deploy --dry-run` can observe the difference.**

```ts
// Wrong — may never run on the deployed Worker.
yield* Effect.forkDetach(notifyRecovery(email, kind).pipe(Effect.timeout("10 seconds")));

// Right — same fork, plus a promise the entry hands to ctx.waitUntil.
yield* forkBackground(notifyRecovery(email, kind).pipe(Effect.timeout("10 seconds")));
```

### How it fits together

| Where | What happens |
|---|---|
| `index.ts` (Worker entry) | `withBackgroundSink(ctx, () => app.fetch(req))` opens a per-request sink, then hands everything it collected to `ctx.waitUntil`. With no `ctx` it is a pass-through, so `local.ts` and two-argument callers keep today's behaviour. |
| `lib/route-runtime.ts` | `runThroughExit` reads the sink from `AsyncLocalStorage` **once, synchronously, at the `run` boundary** and carries it into the effect. |
| `lib/background.ts` | `forkBackground` reads the sink from the effect's context, forks detached, and registers the fibre's completion with the sink. |

### Three choices worth not re-litigating

**A `Context.Reference`, not a `Context.Service`.** `Reference<S>` is a
`Service<never, S>`, so its identifier is `never` and reading it contributes
nothing to an effect's `R` channel. A plain service would add `BackgroundSink`
to the requirements of every notification site and every test layer that
provides them.

**`AsyncLocalStorage` is read at the boundary, never inside a fiber.** Effect
v4's scheduler batches fiber continuations into one drain, so a continuation
can run under whichever ALS context scheduled the batch. Reading ALS from
inside a fiber happens to work under Bun and is not sound.

**Per-request, not a module-level "current `waitUntil`".** Several requests are
in flight in one isolate, so a single mutable global would attribute one
request's background work to another's context. `cire/api` uses a
`WeakMap<Request, ctx>` instead (`cire/api/src/lib/execution-ctx.ts`); that
works there because its *routes* dispatch background work and hold the
`Request`. osn's sites are deep in services, which have no `Request` in scope.

### Tests

The two halves are pinned separately, because neither tier can see both:

- `osn/api/tests/d1/waituntil.test.ts` (Miniflare/workerd) — that work handed to
  `waitUntil` still runs after the response, and that `?mode=bypass` (a bare
  `Effect.forkDetach`) both reaches `waitUntil` zero times and never completes,
  so the test shows what any send that skips `forkBackground` would do.
- `osn/api/tests/lib/background.test.ts` — that `runThroughExit` performs the
  ALS-to-reference bridge. The workerd fixture cannot import `makeAppRunner`:
  it pulls in `@osn/db` and `@shared/email`, whose bundles carry a dynamic
  `import()` Miniflare refuses with `ERR_MODULE_DYNAMIC_SPEC`.
- `osn/api/tests/services/background-dispatch.test.ts` — a source guard, since
  a new detached send at a seventh site would otherwise be invisible at every
  tier that runs in CI.

## Source Files

- [pulse/api/src/routes/events.ts](../../pulse/api/src/routes/events.ts) — canonical route example
- [pulse/api/src/services/events.ts](../../pulse/api/src/services/events.ts) — canonical service example
- [osn/api/src/routes/auth/index.ts](../../osn/api/src/routes/auth/index.ts) — auth route factory (route-group composition root)
- [osn/api/src/services/auth/index.ts](../../osn/api/src/services/auth/index.ts) — module-directory service composition root
