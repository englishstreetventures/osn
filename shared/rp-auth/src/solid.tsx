import {
  action,
  createContext,
  createMemo,
  createOptimistic,
  refresh as reask,
  useContext,
  type Accessor,
  type ParentProps,
} from "solid-js";

import {
  createAuthFetch,
  fetchSession,
  signOut,
  startSignIn,
  type AuthFetch,
  type RpAuthConfig,
  type RpSession,
  type SignOutOptions,
} from "./index";

/**
 * SolidJS binding for `@shared/rp-auth`.
 *
 * Deliberately the same member names `@osn/client/solid` exposes — `session`,
 * `activeProfileId`, `authFetch`, `logout` — so a relying party that used to
 * run the passkey ceremony itself swaps the import path and leaves its
 * components alone. What is gone is everything the app's own API cannot
 * answer: profile lists, profile switching, session adoption. Those belong to
 * the identity app now, and stubbing them here would only hide that.
 */

export interface RpAuthContextValue {
  /**
   * `undefined` while the first probe runs, `null` when signed out. Never
   * suspends: a reader outside any `<Loading>` draws its signed-out state
   * until the probe lands.
   */
  session: Accessor<RpSession | null | undefined>;
  /** The `usr_*` profile id, or `null`. Convenience over `session()`. */
  activeProfileId: Accessor<string | null>;
  /** `fetch` with the session cookie; throws `AuthExpiredError` on 401. */
  authFetch: AuthFetch;
  /** Leave for the issuer. Full-page navigation — nothing after it runs. */
  signIn: (returnTo?: string) => void;
  logout: (options?: SignOutOptions) => Promise<void>;
  /** Re-read the session, e.g. after an action that may have ended it. */
  refresh: () => Promise<RpSession | null | undefined>;
}

/** `null` outside an `AuthProvider`; `useAuth` refuses to run there. */
export const AuthContext = createContext<RpAuthContextValue | null>(null);

interface AuthProviderProps extends ParentProps {
  config: RpAuthConfig;
}

export function AuthProvider(props: AuthProviderProps) {
  const authFetch = createAuthFetch(props.config);

  // The session probe runs on mount for every visitor, signed in or not. It is
  // one request against the app's own API and it is the only way to know: the
  // cookie is HttpOnly, so the browser cannot read it. `undefined` is its
  // answer until the first one lands, so nothing waits on it to draw.
  const config = props.config;
  const [session, guessSession] = createOptimistic<RpSession | null | undefined>(
    () => fetchSession(config),
    { loadingValue: undefined },
  );

  const activeProfileId = createMemo(() => session()?.osnProfileId ?? null);

  const signIn = (returnTo?: string) => startSignIn(props.config, returnTo);

  const logout = action(async function* (options?: SignOutOptions) {
    await signOut(config, options);
    // Back in the action before writing: an `await` leaves it.
    yield;
    // Signed out at once rather than holding the stale session for the
    // re-probe's round trip. The guess gives way to the re-probe's answer.
    guessSession(null);
    yield reask(session);
  });

  const refresh = () => reask(session);

  return (
    <AuthContext value={{ session, activeProfileId, authFetch, signIn, logout, refresh }}>
      {props.children}
    </AuthContext>
  );
}

export function useAuth(): RpAuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within <AuthProvider>");
  return ctx;
}
