/** Portless app name + the port that app listens on when portless is off. */
export interface DevApp {
  /** Name registered with the portless proxy (the `"portless"` key in that package's package.json). */
  readonly name: string;
  /** Fixed port used when the devloop runs without portless. */
  readonly port: number;
}

/**
 * Every long-running app in the workspace, keyed by package name.
 *
 * The names mirror production hostnames so a dev URL reads like the real one:
 * `id.musubi` for `id.musubi.social`, `host.cire` for `host.cireweddings.com`.
 * That nesting is also what keeps WebAuthn working — see {@link devRpId}.
 *
 * Keep in step with the `"portless"` key in each app's `package.json`: that is
 * what the proxy reads, this map is what the apps read. `tests/manifest.test.ts`
 * asserts the two agree.
 */
export const DEV_APPS = {
  "@musubi/social": { name: "musubi", port: 1422 },
  "@osn/api": { name: "id.musubi", port: 4000 },
  "@musubi/landing": { name: "www.musubi", port: 4324 },
  "@pulse/web": { name: "pulse", port: 1420 },
  "@pulse/api": { name: "api.pulse", port: 3001 },
  "@pulse/landing": { name: "www.pulse", port: 4325 },
  "@cire/landing": { name: "cire", port: 4323 },
  "@cire/invites": { name: "invite.cire", port: 4321 },
  "@cire/host": { name: "host.cire", port: 4322 },
  "@cire/vendor": { name: "vendor.cire", port: 4326 },
  "@cire/api": { name: "api.cire", port: 8787 },
  "@zap/api": { name: "zap.cire", port: 3002 },
  "@tools/local-billing": { name: "billing.cire", port: 8790 },
  "@tools/local-ai": { name: "ai.musubi", port: 8791 },
  "@tools/local-support": { name: "support.musubi", port: 8792 },
  "@tools/lab": { name: "lab", port: 4400 },
  "@tools/metrics": { name: "metrics", port: 4401 },
} as const satisfies Record<string, DevApp>;

export type DevAppId = keyof typeof DEV_APPS;

/** What this module reads out of `process.env`. Narrowed so callers can pass a plain map. */
export type DevEnv = Readonly<Record<string, string | undefined>>;

interface ProxyAddress {
  readonly protocol: string;
  readonly prefix: string;
  readonly tld: string;
  readonly port: string;
}

function splitHost(url: string, name: string): ProxyAddress | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const host = parsed.hostname;
  const index = host.lastIndexOf(`${name}.`);
  if (index < 0 || (index > 0 && host[index - 1] !== ".")) return null;
  const tld = host.slice(index + name.length + 1);
  if (!tld) return null;
  return { protocol: parsed.protocol, prefix: host.slice(0, index), tld, port: parsed.port };
}

/**
 * Origins for every app in the devloop, as seen from `self`.
 *
 * With portless on, the returned URLs carry `self`'s own worktree prefix, so
 * apps in one worktree never address another worktree's stack. With portless
 * off, they are the historical `http://localhost:<port>` origins.
 */
export function devUrls(self: DevAppId, env: DevEnv = process.env): Record<DevAppId, string> {
  const address = env.PORTLESS_URL ? splitHost(env.PORTLESS_URL, DEV_APPS[self].name) : null;
  const entries = Object.entries(DEV_APPS) as [DevAppId, DevApp][];
  return Object.fromEntries(
    entries.map(([id, app]) => [
      id,
      address
        ? `${address.protocol}//${address.prefix}${app.name}.${address.tld}${address.port ? `:${address.port}` : ""}`
        : `http://localhost:${app.port}`,
    ]),
  ) as Record<DevAppId, string>;
}

/** One app's dev origin, as seen from `self`. */
export function devUrl(target: DevAppId, self: DevAppId, env: DevEnv = process.env): string {
  return devUrls(self, env)[target];
}

/**
 * The WebAuthn Relying Party ID for the local devloop.
 *
 * An rpId has to be the origin's host or a registrable suffix of it, and a
 * passkey created under one rpId is invisible under another. `@musubi/social`
 * (`musubi.localhost`) creates the passkey and `@osn/api` (`id.musubi.localhost`)
 * verifies it, so the rpId must cover both: `musubi.localhost`, the shared
 * parent. This is exactly why the account apps nest under a common `musubi`
 * label instead of sitting side by side as `musubi` and `osn-api`.
 *
 * The worktree prefix is a *leading* label, so it drops out of the suffix and
 * one rpId covers every worktree. Off portless this is plain `localhost`, which
 * is what every app was already using.
 */
export function devRpId(self: DevAppId, env: DevEnv = process.env): string {
  const address = env.PORTLESS_URL ? splitHost(env.PORTLESS_URL, DEV_APPS[self].name) : null;
  if (!address) return "localhost";
  const root = DEV_APPS["@musubi/social"].name.split(".").pop();
  return `${root}.${address.tld}`;
}

/**
 * The port a dev server should listen on: the one portless assigned, or the
 * app's own fixed port when the devloop runs without it.
 *
 * Every `astro.config.mjs` / `vite.config.ts` in the repo calls this, so the
 * coercion lives in one tested place rather than eight copies. A `PORT` that is
 * not a usable port number (empty, `0`, non-numeric, out of range) falls back
 * rather than binding somewhere nobody is proxying to.
 */
export function devPort(fallback: number, env: DevEnv = process.env): number {
  const port = Number(env.PORT);
  return Number.isInteger(port) && port > 0 && port < 65_536 ? port : fallback;
}

/** Comma-joined origins, the format every `*_ORIGIN` / `*_CORS_ORIGIN` var in this repo takes. */
export function devOriginList(
  targets: readonly DevAppId[],
  self: DevAppId,
  env: DevEnv = process.env,
): string {
  const urls = devUrls(self, env);
  return targets.map((id) => urls[id]).join(",");
}
