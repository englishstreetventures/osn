import { join } from "node:path";

import { REPO_ROOT } from "./bundle";

/** What one run of the local Musubi AI Worker is told, read from its environment by {@link readConfig}. */
export interface LocalAiConfig {
  /** `AI_LOCAL_PORT`, else the `PORT` portless gives a dev server; else 8791; `0` takes a free port. */
  readonly port: number;
  /** `AI_LOCAL_STATE`: where the Worker's database is kept between runs. */
  readonly stateDir: string;
}

/** A setting the command will not start with. The message names the variable, never its value. */
export class ConfigRefused extends Error {
  constructor(variable: string, reason: string) {
    super(`${variable} ${reason}`);
    this.name = "ConfigRefused";
  }
}

const DEFAULT_PORT = "8791";

type Env = Readonly<Record<string, string | undefined>>;

const setting = (env: Env, name: string): string | undefined => {
  const value = env[name]?.trim();
  return value === undefined || value === "" ? undefined : value;
};

/** The command's configuration from `env`. No provider key is among it: the Worker gets the stand-in's own. */
export function readConfig(env: Env): LocalAiConfig {
  const name = setting(env, "AI_LOCAL_PORT") === undefined ? "PORT" : "AI_LOCAL_PORT";
  const port = setting(env, name) ?? DEFAULT_PORT;
  if (!/^\d+$/.test(port) || Number(port) > 65_535) {
    throw new ConfigRefused(name, "must be a port number, or 0 for any free port");
  }
  return {
    port: Number(port),
    stateDir: setting(env, "AI_LOCAL_STATE") ?? join(REPO_ROOT, ".local-ai"),
  };
}
