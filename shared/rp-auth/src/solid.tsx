import {
  action,
  createContext,
  createMemo,
  createOptimistic,
  createSignal,
  onCleanup,
  refresh as reask,
  useContext,
  type Accessor,
  type ParentProps,
} from "solid-js";

import {
  createAuthFetch,
  onAuthExpired,
  probeSession,
  signOut,
  startSignIn,
  wantsAccountSelection,
  type AuthFetch,
  type RpAuthConfig,
  type RpSession,
  type SessionFailureReason,
  type SignInOptions,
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
   * `undefined` while the first probe runs or when the first probe could not
   * reach the API (`sessionError()` is non-null then), `null` when genuinely
   * signed out. Never suspends: a reader outside any `<Loading>` draws its
   * signed-out state until the probe lands.
   */
  session: Accessor<RpSession | null | undefined>;
  /**
   * Non-null when the latest session probe failed due to a transient network,
   * rate-limit, or server error rather than a genuine signed-out response.
   */
  sessionError: Accessor<SessionFailureReason | null>;
  /** The `usr_*` profile id, or `null`. Convenience over `session()`. */
  activeProfileId: Accessor<string | null>;
  /** `fetch` with the session cookie; throws `AuthExpiredError` on 401 and drops `session()`. */
  authFetch: AuthFetch;
  /** Leave for the issuer. Full-page navigation — nothing after it runs. */
  signIn: (returnTo?: string, options?: SignInOptions) => void;
  logout: (options?: SignOutOptions) => Promise<void>;
  /** Re-read the session, e.g. after an action that may have ended it or after an outage. */
  refresh: () => Promise<RpSession | null | undefined>;
}

/** `null` outside an `AuthProvider`; `useAuth` refuses to run there. */
export const AuthContext = createContext<RpAuthContextValue | null>(null);

interface AuthProviderProps extends ParentProps {
  config: RpAuthConfig;
}

interface ProbeState {
  readonly session: RpSession | null | undefined;
  readonly error: SessionFailureReason | null;
}

export function AuthProvider(props: AuthProviderProps) {
  const config = props.config;
  const authFetch = createAuthFetch(config);

  let lastKnown: RpSession | null | undefined = undefined;
  let probeEpoch = 0;
  let expirySeq = 0;
  const [expired, setExpired] = createSignal(false);

  const unsubscribe = onAuthExpired(config, () => {
    probeEpoch += 1;
    expirySeq += 1;
    lastKnown = null;
    setExpired(true);
  });
  onCleanup(unsubscribe);

  const [probeState, guessProbe] = createOptimistic<ProbeState>(
    async () => {
      const epoch = ++probeEpoch;
      const result = await probeSession(config);
      if (epoch !== probeEpoch) return { session: lastKnown, error: null };
      if (result.status === "signed_in") {
        lastKnown = result.session;
        return { session: result.session, error: null };
      }
      if (result.status === "signed_out") {
        lastKnown = null;
        return { session: null, error: null };
      }
      return { session: lastKnown, error: result.reason };
    },
    { loadingValue: { session: undefined, error: null } },
  );

  const session = createMemo(() => (expired() ? null : probeState().session));
  const sessionError = createMemo(() => (expired() ? null : probeState().error));
  const activeProfileId = createMemo(() => session()?.osnProfileId ?? null);

  const signIn = (returnTo?: string, options?: SignInOptions) => {
    const resolved =
      options?.prompt || !wantsAccountSelection()
        ? options
        : { ...options, prompt: "select_account" as const };
    startSignIn(config, returnTo, resolved);
  };

  const logout = action(async function* (options?: SignOutOptions) {
    await signOut(config, options);
    yield;
    probeEpoch += 1;
    lastKnown = null;
    setExpired(false);
    guessProbe({ session: null, error: null });
    yield reask(probeState);
  });

  const refresh = async (): Promise<RpSession | null | undefined> => {
    const seen = expirySeq;
    const next = await reask(probeState);
    if (expirySeq === seen) setExpired(false);
    return next?.session;
  };

  return (
    <AuthContext
      value={{ session, sessionError, activeProfileId, authFetch, signIn, logout, refresh }}
    >
      {props.children}
    </AuthContext>
  );
}

export function useAuth(): RpAuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within <AuthProvider>");
  return ctx;
}
