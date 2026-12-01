---
"@cire/api": patch
"@cire/build-tools": patch
"@cire/db": patch
"@cire/envelope": patch
"@cire/host": patch
"@cire/infra": patch
"@cire/invite-designs": patch
"@cire/invites": patch
"@cire/landing": patch
"@cire/ui": patch
"@cire/vendor": patch
"@cire/waves": patch
"@tools/e2e": patch
"@tools/oxlint-house": patch
---

Dependency bumps past their waiting period: `effect` and the `@effect/*`
packages 4.1.7, `astro` 7.4.12, `@astrojs/cloudflare` 14.4.9,
`@astrojs/solid-js` 7.1.6, `vite` 8.3.8, `vitest` and the `@vitest/*` packages 5.1.0, `wrangler` 4.160.0,
`@cloudflare/vite-plugin` 1.69.1, `@cloudflare/workers-types` 5.20261128.1,
`oxlint` and `@oxlint/plugins` 1.94.0, `@growthbook/growthbook` 2.0.0,
`@shadcn/lint` 0.2.5, `lefthook` 2.2.4, `turbo` 2.11.13, `lucide-solid` 1.73.0, `portless` 0.18.0 and `jose` 6.2.18.

`vite`, `@cloudflare/vite-plugin`, `@cloudflare/workers-types`,
`@effect/platform-node-shared` and `@effect/sql-d1` are now declared by the
workspaces that use them, not pinned by root `overrides`. Each still resolves
to a single copy.

`@solidjs/start` stays on 2.1.0. 2.2 depends on `seroval ^1.8.0`, while
`solid-js` 1.9 depends on `~1.6.11`, so the root `seroval` override still keeps
one copy.

`astro` stops at 7.4.12: 7.4.13's dev toolbar calls
`performance.addEventListener` as it loads, which throws under Playwright's
fake clock in the E2E flows. `playwright` and `@playwright/test` stay on
1.64.1: the Chromium 159 that 1.65 drives loses the page in the `cire/host`
profile-menu cross-fade browser test.

`mime` stays on 4.0.7 in `@shared/infra`: the asset-upload patch must type
files exactly as the `mime` 4.0.7 bundled into Wrangler does.

`cire/api`'s boot test stubs the `Span`, `Tracing` and `ExecutionContext` members that the new `@cloudflare/workers-types` require.

`cross-spawn` moves to 7.1.0 in the lockfile, which fixes a critical command
injection advisory on Windows. It is reached only through Stryker (`execa`),
and `execa`'s `^7.0.6` range already admits 7.1.0.
