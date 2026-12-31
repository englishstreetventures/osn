---
title: Effect v4 API Shapes
aliases:
  - effect v4
  - effect v3 to v4
  - effect renames
tags:
  - architecture
  - effect
  - migration
status: current
related:
  - "[[backend-patterns]]"
  - "[[schema-layers]]"
  - "[[testing-patterns]]"
packages:
  - "@osn/api"
  - "@pulse/api"
  - "@zap/api"
  - "@cire/api"
last-reviewed: 2026-12-31
---

# Effect v4 API Shapes

Every v3 form below will not compile, and the v4 form beside it is what to
write instead. This page exists because the v3 shapes are still what a model
reaches for from memory and what every pre-2026-09 example on the internet
shows — knowing that a rename happened is not enough to write the new name.
`## Changed in 4.1` does the same for the 4.0 forms that the 4.1 release
removed or reshaped.

Every backend package is on v4. Which packages use Effect, and why the pin is
exact rather than caret, is in [[contributing#Technology Choices]] — kept there
rather than repeated here so there is one place for it to be right.

Most of the surface is unchanged. `Effect.gen`, `provide`, `runPromise`,
`tryPromise`, `fail`, `flip`, `withSpan`, `catchTag`, `provideService`,
`annotateLogs`, `Layer.effect`/`succeed`/`merge`, `Option.*`, `Exit.*`,
`it.effect`, `it.layer`, and **`Data.TaggedError`** — this repo's whole error
vocabulary — all needed zero edits.

## Renames

| v3 | v4 |
| --- | --- |
| `Effect.catchAll` / `catchAllDefect` / `catchAllCause` | `Effect.catch` / `catchDefect` / `catchCause` |
| `Effect.either` | `Effect.result` |
| `Effect.zipRight` / `forkDaemon` / `dieMessage` | `Effect.andThen` / `forkDetach` / `die(new Error(…))` |
| `Effect.yieldNow()` | `Effect.yieldNow` — a value, not a call |
| `Layer.scoped` | `Layer.effect` — it supplies and excludes the `Scope` |
| `Either` module | `Result` — tags are `"Success"`/`"Failure"` |
| `Cause.failureOption` | `Cause.findErrorOption` |
| `Context.Tag(id)<Self, Shape>()` | `Context.Service<Self, Shape>()(id)` — argument order flips; `Context.Tag<I, S>` in **type** position is `Context.Key<I, S>` |
| `effect/unstable/<x>` (a 4.0 release-candidate path) | `effect/<x>` in stable 4.x, for every top-level module — `effect/unstable/http` is `effect/http`, `effect/unstable/observability` is `effect/observability`. One renamed: `effect/unstable/httpapi` is `effect/http-api` |

Service **identifier strings** are runtime lookup keys. Preserve them exactly
through any such rewrite — a typo is a service-not-found at request time, not a
compile error.

## Errors, `Cause` and `Runtime`

`FiberFailure` is gone. `runPromise` rejects with `Cause.squash(cause)`, which
for a typed failure is the tagged error itself — so a `catch` that checks
`_tag` now matches. The catch: where v3's `Cause.failureOption` returned `None`
for a **defect**, `squash` hands you the defect object, which can carry an
internal message. Gate on the tag before showing a rejection to anyone.

`Cause` is a flat list of reasons, so there is no `Fail` node:

```ts
// v3: exit.cause._tag === "Fail" && exit.cause.error instanceof NotFound
Option.getOrUndefined(Cause.findErrorOption(exit.cause)) instanceof NotFound
```

`ManagedRuntime` no longer extends `Effect`; `runtimeEffect`/`runtime` are
`contextEffect`/`context`, and `Runtime<R>` is replaced by `Context<R>`.

## Schema

`Schema.decodeUnknown` is `decodeUnknownEffect`, and its failure is tagged
**`SchemaError`**, not `ParseError` — that is what `catchTag` takes. Constraint
combinators are *checks*, applied with a schema's `.check(…)`:

```ts
Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64))
Schema.Number.check(Schema.isInt(), Schema.isBetween({ minimum: 0, maximum: 99 }))
Schema.String.check(Schema.isPattern(/^\d{4}$/))
Schema.String.check(Schema.makeFilter((s) => ok(s) ? undefined : "why not"))
```

`isMinLength`/`isMaxLength` cover collections too (v3's `minItems`/`maxItems`).
A `makeFilter` returns `undefined`/`true` for success and **a string as the
failure message**; a check's `message` annotation is a plain string, not a
thunk. `.check(a, b)` short-circuits on the first failure, so ordering a cheap
bound before an expensive lookup still works.

Five more, and the first three fail quietly:

- **`Schema.Literal` takes one literal, `Schema.Union` takes one array.** Pass
  the v3 variadic shape and the extra members are dropped rather than rejected;
  the mistake surfaces later as `{}` where a real type was expected, or as a
  union that has stopped rejecting one of its cases. Use
  `Schema.Literals([…])` and `Schema.Union([…])`.
- **Decode messages no longer echo the input.** v4 renders a reason line plus
  an `at ["path"]` line where v3 wrote `Expected number, actual "x"`. A test
  pinned to the old text passes vacuously if it only checks something threw.
- **Stable 4.x ignores parse options set as a schema annotation.**
  `.annotate({ parseOptions: { onExcessProperty: "error" } })` still compiles,
  and unknown keys still decode. Pass the option to the decoder instead:
  `Schema.decodeUnknownEffect(MySchema, { onExcessProperty: "error" })`. Most
  backends never decode a request body with Effect Schema, because TypeBox
  validates it ([[schema-layers]]). Cire's JSON-body routes are the exception:
  they read `request.json()` and decode it with Effect Schema
  ([[cire-development]]). `cire/api/src/schemas/plus-one.ts` exports the
  options its two permission routes pass.
- `Schema.optionalWith(S, { default: () => v })` →
  `S.pipe(Schema.withDecodingDefaultType(Effect.succeed(v)))`.
- `Schema.transform(from, to, {decode, encode})` →
  `from.pipe(Schema.decodeTo(to, SchemaTransformation.transform({ decode, encode })))`.
  Often unnecessary: `Schema.Trim.check(…)` covers "trim then bound", and
  `Schema.DateFromString` now rejects a string that parses to an Invalid Date,
  which is what three hand-rolled transforms here existed for.
  `Schema.parseJson(S)` is `Schema.fromJsonString(S)`; `DateFromSelf` is `Date`;
  `Schema.Record({key, value})` is positional, `Schema.Record(key, value)`.

## Changed in 4.1

The repository runs 4.2.2 ([[#Changed in 4.2]]). Nothing here uses an API 4.1
removed or reshaped. These are the ones a model still writes
from 4.0 memory:

- **`effect/Crypto` is gone.** Its services are split under `effect/crypto/*`:
  `SecureRandom` for random bytes and UUIDs, `Digest` for hashing
  (`Digest.sha256`). Neither is in `BunServices.layer` or
  `NodeServices.layer` any more; provide one explicitly, with `BunCrypto` or
  `NodeCrypto` from the platform package or a module's `layerWebCrypto`. An
  import of `effect/Crypto` fails when the module loads, and a type-check with
  `skipLibCheck` does not catch it in a dependency's declarations. Alchemy
  releases before 2.0.0-beta.85 import it and fail to load; the pinned one
  imports `effect/crypto/*`
  ([[infrastructure-as-code#Dependency review]]).
- **HTTP request methods are typed `string`.** An exhaustive `switch` over a
  request's method needs a fallback or a guard with `HttpMethod.isHttpMethod`.
- **A custom `KeyValueStore.make` store must provide `keys`.**
- **`fromFileSystem` lives in `effect/sql/MigratorFileSystem`**, not
  `effect/sql/Migrator`.
- **`HttpClient.withCookiesRef` takes a `Ref<ReadonlyArray<Cookie>>`**, seeded
  with `Cookies.mergeIntoArray`.

Unchanged, and worth knowing because a dependency trips on it: a record whose
values are optional, `Schema.Record(Schema.String, Schema.optional(Schema.String))`,
still throws when it is built. Use `Schema.UndefinedOr` for the value. The
AWS SDK the Alchemy provider installs, `@distilled.cloud/aws`, declares one in
its S3 module and builds each operation's schemas on first use, so only an
operation that reaches it throws.

## Changed in 4.2

The repository's own code needed no edit for 4.2.2. These are the ones a model
still writes from 4.1 memory:

- **`Yaml.parse` returns a `Result`** and no longer throws; a `try` around it
  catches nothing.
- **`Cookies` identifies a cookie by name, domain and path**, and
  `cookies.cookies` is an array. `cookies.cookies[name]` is `undefined` and
  `name in cookies.cookies` is false for every name; use `Cookies.get` or
  `Cookies.toRecord`.
- **`String.*` helpers also take the string first.** Pass one as a callback
  through a unary wrapper, `counts.map((n) => String.repeat(n))`, or the index
  becomes an argument.
- **`@effect/opentelemetry` takes OpenTelemetry 3** and its single
  `@opentelemetry/sdk-trace` package ([[tracing]]).

`effect` is one version across the tree through a root override, for the
packages Alchemy pins that still ask for 4.1
([[infrastructure-as-code#Dependency review]]).

## Logging

`Logger.layer([…])` **replaces the whole active set**, so
`Logger.tracerLogger` must be listed explicitly or log-to-span correlation
disappears with no error and no failing type-check (`@shared/observability`
lists it wrapped in the same redaction as its other loggers, since it copies
each line onto the span). Levels are string literals
(`"Warn"`, not v3's `"Warning"`), the minimum level is
`References.MinimumLogLevel` rather than `Logger.withMinimumLogLevel`,
annotations live on the fiber rather than the logger's `Options`, and **the
JSON severity field is `level`, not `logLevel`** — a Grafana query on the old
name matches nothing. `@shared/observability` owns all of this; see
[[logging]].

## Layer memoization

The `MemoMap` is shared across `Effect.provide` calls **within one run**, not
across separate `runPromise` roots. A per-request `Effect.provide(scopedLayer)`
is a new root every time, so it still **builds and tears the layer down on
every request** — measured, 5 provides → 5 acquires and 5 releases, against a
`ManagedRuntime`'s 1 acquire and 0 releases. So the v3 rebuild-cost argument
for a shared runtime is not weakened at all where it matters. The pattern
itself is in [[backend-patterns]].

*Measured 2026-10-15 on `effect@4.0.3` — a `bun` script, not committed: a
`Layer.effect` whose service is built with `Effect.acquireRelease` and counts
each acquire and release; five separate `Effect.runPromise(eff.pipe(Effect.provide(layer)))`
calls, then five `runtime.runPromise(eff)` calls on one
`ManagedRuntime.make(layer)` (one release after `runtime.dispose()`).*

