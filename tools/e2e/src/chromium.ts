import { existsSync } from "node:fs";

export const REMOTE_ENV_CHROMIUM = "/opt/pw-browsers/chromium";

export function resolveChromium(
  env: Readonly<Record<string, string | undefined>>,
  bundledPath: string | undefined,
  exists: (path: string) => boolean = existsSync,
): string | undefined {
  const explicit = env["E2E_CHROMIUM_PATH"];
  if (explicit) return explicit;
  if (bundledPath && exists(bundledPath)) return bundledPath;
  if (exists(REMOTE_ENV_CHROMIUM)) return REMOTE_ENV_CHROMIUM;
  return undefined;
}
