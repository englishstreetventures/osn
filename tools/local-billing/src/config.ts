import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** The checkout this package sits in: the worktree root, whatever `git rev-parse --show-toplevel` names. */
export const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));

/** What one run of the local billing Worker is told, read from its environment by {@link readConfig}. */
export interface LocalBillingConfig {
  /** The one address the bridge listens on: `127.0.0.1`, `localhost` or `::1`. */
  readonly host: string;
  /** `BILLING_LOCAL_PORT`, else the `PORT` portless gives a dev server; `0` takes a free port. */
  readonly port: number;
  /** Where the Worker's D1 database and the bundle live between runs. */
  readonly stateDir: string;
  /** Whether the Worker's cron runs every 15 minutes; `POST /__local/scheduled` runs it either way. */
  readonly cron: boolean;
  /** A bare loopback origin, or a portless `https://*.localhost` one, each purchase change is POSTed to; `null` keeps them in the outbox alone. */
  readonly eventsUrl: string | null;
  /** The Worker's Stripe key: test mode only, drawn at random when unset. It never leaves the process. */
  readonly secretKey: string;
  /** The `.sql` files the Worker's database is built from. */
  readonly migrationsDir: string;
  /** A bundle a run already built, reused as it stands; `null` builds one into `stateDir`. */
  readonly bundleDir: string | null;
  /** The Worker's `BILLING_RETURN_ORIGINS`: where vendor checkout and the portal return to. */
  readonly returnOrigins: string;
  /** The Worker's `BILLING_PURCHASE_RETURN_ORIGINS`: where a wedding purchase returns to. */
  readonly purchaseReturnOrigins: string;
}

/** A setting the runner will not start with. The message names the variable, never its value. */
export class ConfigRefused extends Error {
  constructor(
    readonly variable: string,
    reason: string,
  ) {
    super(`${variable} ${reason}`);
    this.name = "ConfigRefused";
  }
}

const LISTEN_HOSTS: ReadonlySet<string> = new Set(["127.0.0.1", "localhost", "::1"]);

const LOOPBACK_HOSTNAMES: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "[::1]"]);

const TEST_MODE_KEY = /^(?:sk|rk)_test_./;

const DEFAULT_PORT = 8790;

type Env = Readonly<Record<string, string | undefined>>;

const setting = (env: Env, name: string): string | undefined => {
  const value = env[name]?.trim();
  return value === undefined || value === "" ? undefined : value;
};

const listenHost = (env: Env): string => {
  const host = setting(env, "BILLING_LOCAL_HOST") ?? "127.0.0.1";
  if (!LISTEN_HOSTS.has(host)) {
    throw new ConfigRefused("BILLING_LOCAL_HOST", "must be 127.0.0.1, localhost or ::1");
  }
  return host;
};

const listenPort = (env: Env): number => {
  const name = setting(env, "BILLING_LOCAL_PORT") === undefined ? "PORT" : "BILLING_LOCAL_PORT";
  const raw = setting(env, name);
  if (raw === undefined) return DEFAULT_PORT;
  const port = Number(raw);
  if (!/^\d+$/.test(raw) || port > 65_535) {
    throw new ConfigRefused(name, "must be a port number, or 0 for any free port");
  }
  return port;
};

const stripeKey = (env: Env): string => {
  const key = setting(env, "BILLING_STRIPE_SECRET_KEY");
  if (key === undefined) return `sk_test_local_${randomBytes(32).toString("hex")}`;
  if (!TEST_MODE_KEY.test(key)) {
    throw new ConfigRefused(
      "BILLING_STRIPE_SECRET_KEY",
      "must be a test-mode secret or restricted key (sk_test_ or rk_test_)",
    );
  }
  return key;
};

const eventsOrigin = (env: Env): string | null => {
  const raw = setting(env, "BILLING_EVENTS_URL");
  if (raw === undefined) return null;
  const refused = new ConfigRefused(
    "BILLING_EVENTS_URL",
    "must be a bare loopback origin: http or https on localhost, 127.0.0.1 or [::1], or https on a *.localhost name portless serves; no path or credentials",
  );
  if (!URL.canParse(raw)) throw refused;
  const url = new URL(raw);
  const bare = url.pathname === "/" && url.search === "" && url.hash === "";
  const portless = url.protocol === "https:" && url.hostname.endsWith(".localhost");
  if (
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    !(LOOPBACK_HOSTNAMES.has(url.hostname) || portless) ||
    url.username !== "" ||
    url.password !== "" ||
    !bare
  ) {
    throw refused;
  }
  return url.origin;
};

/**
 * The runner's configuration from `env`, refusing a listen host that is not
 * loopback, a Stripe key that is not test mode, and an events URL that is not
 * a bare loopback origin or a portless `https://*.localhost` one. With no key
 * set, each call draws a new one.
 */
export function readConfig(env: Env): LocalBillingConfig {
  const host = listenHost(env);
  const port = listenPort(env);
  const secretKey = stripeKey(env);
  const eventsUrl = eventsOrigin(env);
  const stateDir = setting(env, "BILLING_LOCAL_STATE") ?? join(REPO_ROOT, ".local-billing");
  return {
    host,
    port,
    stateDir,
    cron: setting(env, "BILLING_LOCAL_CRON") !== "off",
    eventsUrl,
    secretKey,
    migrationsDir:
      setting(env, "BILLING_LOCAL_MIGRATIONS") ??
      join(REPO_ROOT, "shared/billing-worker/migrations"),
    bundleDir: setting(env, "BILLING_LOCAL_BUNDLE_DIR") ?? null,
    returnOrigins: setting(env, "BILLING_RETURN_ORIGINS") ?? "https://vendor.cire.localhost",
    purchaseReturnOrigins:
      setting(env, "BILLING_PURCHASE_RETURN_ORIGINS") ?? "https://host.cire.localhost",
  };
}
