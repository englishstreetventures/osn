import type { Db } from "@osn/db/service";
import { Effect } from "effect";

import type { createAuthService } from "../services/auth";
import { buildSessionCookies, readSessionCookie, type CookieSessionConfig } from "./cookie-session";

const END_FAILED_MESSAGE = "Sign-in could not end the session its cookie named";

export function createSessionReplacer(deps: {
  readonly auth: Pick<ReturnType<typeof createAuthService>, "endReplacedSession">;
  readonly run: <A, E>(effect: Effect.Effect<A, E, Db>) => Promise<A>;
  readonly cookieConfig: CookieSessionConfig;
}) {
  const { auth, run, cookieConfig } = deps;

  async function replaceSession(
    cookieHeader: string | undefined,
    refreshToken: string,
  ): Promise<string[]> {
    const incoming = readSessionCookie(cookieHeader, cookieConfig);
    if (incoming !== null) {
      const end = auth
        .endReplacedSession(incoming)
        .pipe(Effect.catchCause(() => Effect.logError(END_FAILED_MESSAGE)));
      try {
        await run(end);
      } catch {}
    }
    return buildSessionCookies(refreshToken, cookieConfig);
  }

  return { replaceSession };
}
