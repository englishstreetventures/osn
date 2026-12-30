import { join } from "node:path";

import { DEV_APPS, type DevAppId, devUrl, devUrls } from "@shared/dev-urls";

import { REPO_ROOT } from "./bundle";
import type { SupportVariables } from "./runner";

/** What one run of the local Musubi support Worker is told, read from its environment by {@link readConfig}. */
export interface LocalSupportConfig {
  /** `SUPPORT_LOCAL_PORT`, else the `PORT` portless gives a dev server; else 8792; `0` takes a free port. */
  readonly port: number;
  /** `SUPPORT_LOCAL_STATE`: where the Worker's database is kept between runs. */
  readonly stateDir: string;
  /**
   * The Worker's variables once the bridge listens on `port`: the inbox's own
   * dev URL, which is the one origin its forms are accepted from, and the
   * apps an email links to.
   */
  readonly variablesOn: (port: number) => SupportVariables & {
    readonly SUPPORT_INBOX_ORIGIN: string;
  };
}

/** A setting the command will not start with. The message names the variable, never its value. */
export class ConfigRefused extends Error {
  constructor(variable: string, reason: string) {
    super(`${variable} ${reason}`);
    this.name = "ConfigRefused";
  }
}

const SELF = "@tools/local-support" satisfies DevAppId;

type Env = Readonly<Record<string, string | undefined>>;

const setting = (env: Env, name: string): string | undefined => {
  const value = env[name]?.trim();
  return value === undefined || value === "" ? undefined : value;
};

/** The command's configuration from `env`. */
export function readConfig(env: Env): LocalSupportConfig {
  const name = setting(env, "SUPPORT_LOCAL_PORT") === undefined ? "PORT" : "SUPPORT_LOCAL_PORT";
  const port = setting(env, name) ?? String(DEV_APPS[SELF].port);
  if (!/^\d+$/.test(port) || Number(port) > 65_535) {
    throw new ConfigRefused(name, "must be a port number, or 0 for any free port");
  }
  const urls = devUrls(SELF, env);
  return {
    port: Number(port),
    stateDir: setting(env, "SUPPORT_LOCAL_STATE") ?? join(REPO_ROOT, ".local-support"),
    variablesOn: (listening) => ({
      SUPPORT_INBOX_ORIGIN:
        setting(env, "PORTLESS_URL") === undefined
          ? `http://localhost:${listening}`
          : devUrl(SELF, SELF, env),
      SUPPORT_HOST_ORIGIN: urls["@cire/host"],
      SUPPORT_VENDOR_ORIGIN: urls["@cire/vendor"],
      SUPPORT_ACCOUNT_ORIGIN: urls["@musubi/social"],
    }),
  };
}
