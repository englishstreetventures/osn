import { Effect } from "effect";
import {
  affects,
  createContext,
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  refresh,
  useContext,
  type Accessor,
  type ParentProps,
} from "solid-js";

import { ActiveProfileResetError, isAuthExpiredError } from "../errors";
import type { AuthFetch, OsnAuthRuntime } from "../runtime";
import { OsnAuth } from "../service";
import {
  isPendingDeletionToken,
  type HeldSession,
  type ProfileList,
  type PublicProfile,
  type Session,
} from "../tokens";

type Loaded =
  | { readonly session: Session | null }
  | { readonly failed: true; readonly error: unknown };

interface AuthContextValue {
  /**
   * The session: `undefined` until the first load answers, `null` when signed
   * out. Never suspends, so a reader outside any `<Loading>` draws its
   * signed-out state while the first load runs. A reload keeps the session it
   * had until it answers. Read after a load that failed, it throws that
   * failure; {@link AuthContextValue.sessionError} says so without throwing.
   */
  session: Accessor<Session | null | undefined>;
  /** Why the last session load failed; undefined while none has. */
  sessionError: Accessor<unknown>;
  /**
   * The account's profiles. A list that fails to load never throws when read:
   * it keeps the last list it had (null before the first) and sets
   * {@link AuthContextValue.profilesError}. While `refetchProfiles` is out,
   * `isPending(profiles)` is true.
   */
  profiles: Accessor<PublicProfile[] | null>;
  /**
   * The most profiles the account may hold, as the list now in `profiles`
   * came with it from osn-api: null while there is no list, and when the
   * answer named no cap. It goes and stays with that list, so the two never
   * disagree.
   */
  maxProfiles: () => number | null;
  /**
   * The id of the account's main profile, its oldest, as the list now in
   * `profiles` came with it from osn-api: null while there is no list, and
   * when the answer named none. It goes and stays with that list.
   */
  mainProfileId: () => string | null;
  /**
   * Why the last profile list failed, for `describeAuthError`; undefined once
   * a list loads, while signed out, and when the session ended on the way —
   * the end itself is the news then, not the list.
   */
  profilesError: Accessor<unknown>;
  /** Lists the account's profiles again: the retry for a failed list. */
  refetchProfiles: () => Promise<void>;
  activeProfileId: Accessor<string | null>;
  /**
   * True while the session belongs to an account whose deletion is pending:
   * it reaches only the deletion status, the data download and the restore,
   * so the page shows the one screen that offers them and lists nothing else.
   */
  pendingDeletion: Accessor<boolean>;
  /**
   * Renews the session's token now and shows the page what it is: after a
   * deletion is asked for, the token moves to the pending audience; after it
   * is cancelled, back to the ordinary one. With `pending: true` the page
   * reads as pending at once, before the renewal answers, so nothing it shows
   * sends an ordinary request in between, and stays pending if the renewal
   * fails: the deletion stands, and the next renewal of a request settles it.
   */
  renewSession: (options?: { readonly pending?: boolean }) => Promise<void>;
  /**
   * Signs out: resolves `true` once osn-api answered and cleared its cookies,
   * `false` when it could not be reached or failed. The page is signed out
   * either way, but after `false` a reload can sign this browser back in.
   */
  logout: () => Promise<boolean>;
  /**
   * Persists a Session obtained out of band — a sign-in, or the ordinary
   * session a new account's cookie renews into once its first passkey is in —
   * and loads the session again so the UI updates. Other tabs of the same
   * account stay signed in, whichever of its profiles they are on; a sign-in
   * as another account ends them.
   */
  adoptSession: (session: Session) => Promise<void>;
  /**
   * Redeems the refresh cookie for a fresh token set and returns it **without**
   * adopting it — the session is not loaded again and nothing is stored.
   *
   * The counterpart to {@link AuthContextValue.adoptSession} for a flow that
   * holds a session rather than publishing one, and the only refresh path such
   * a flow has: holding the token keeps it outside `authFetch`, so the silent
   * refresh every other screen relies on never runs. Passkey enrolment on a
   * restricted session — after a recovery, or a sign-up before its first
   * passkey — is the caller. Rejects when the issuer refuses the grant, which
   * for a restricted session means its absolute deadline has passed.
   *
   * Resolves to a `HeldSession`, not a `Session` — `adoptSession` doesn't
   * accept one, so `adoptSession(await refreshHeldSession())` is a compile
   * error rather than a way to publish a restricted `osn-recovery` token.
   */
  refreshHeldSession: () => Promise<HeldSession>;
  switchProfile: (profileId: string) => Promise<{ session: Session; profile: PublicProfile }>;
  /**
   * Makes a profile, then lists the profiles again. A create osn-api refuses at
   * the account's cap (`profile_limit_reached`) lists them again too before it
   * rejects, so a list read before the account reached its cap (in another tab
   * or on another device) gives way to one that carries the cap; any other
   * refusal lists nothing.
   */
  createProfile: (handle: string, displayName?: string) => Promise<PublicProfile>;
  /**
   * Changes a profile's display name and writes osn-api's answer into
   * `profiles` in place, the cap kept, so every view of the list shows the new
   * name with nothing listed again; a list that holds no such profile (the
   * session gone, another account's) is left alone. A rename that gets no
   * answer or a server error lists the profiles again before it rejects, since
   * the write may have landed; a refusal changes nothing.
   */
  updateProfile: (
    profileId: string,
    patch: { readonly displayName: string },
  ) => Promise<PublicProfile>;
  deleteProfile: (profileId: string) => Promise<void>;
  /**
   * The runtime's `authFetch`: sends the active profile's access token and
   * renews it. Build authenticated clients with it. When it rejects with
   * `AuthExpiredError` the session the request was made for is gone: this
   * provider has already gone to the signed-out state, or holds the session
   * that replaced it.
   */
  authFetch: AuthFetch;
}

/** `null` outside an `AuthProvider`; `useAuth` refuses to run there. */
export const AuthContext = createContext<AuthContextValue | null>(null);

interface AuthProviderProps extends ParentProps {
  /**
   * The page's auth runtime, from `createOsnAuthRuntime`. Pass the same one to
   * every provider on the page and build every authenticated client with its
   * `authFetch`: one runtime is one session cache and one set of single-flight
   * guards, so two providers never race each other for a `/token` grant.
   * Read once, at mount.
   */
  auth: OsnAuthRuntime;
  /**
   * Whether this provider lists the account's profiles. Defaults to true.
   * False for a screen that shows no profile, so it sends no `/profiles/list`
   * whatever its session does: `profiles` stays null. Read once, at mount.
   */
  listProfiles?: boolean;
}

export function AuthProvider(props: AuthProviderProps) {
  const runtime = props.auth;
  const listsProfiles = props.listProfiles !== false;
  const run = runtime.run;
  const runOutside: typeof run = (effect) => Promise.resolve().then(() => run(effect));

  const [loaded, setLoaded] = createSignal<Loaded | undefined>(
    () =>
      runOutside(Effect.flatMap(OsnAuth, (auth) => auth.loadSession())).then(
        (value): Loaded => ({ session: value }),
        (error: unknown): Loaded => ({ failed: true, error }),
      ),
    { loadingValue: undefined },
  );
  const session = (): Session | null | undefined => {
    const answer = loaded();
    if (answer && "failed" in answer) throw answer.error;
    return answer?.session;
  };
  const sessionError = createMemo<unknown>(() => {
    const answer = loaded();
    return answer && "failed" in answer ? answer.error : undefined;
  });
  const current = createMemo(() => {
    const answer = loaded();
    return answer && "failed" in answer ? null : answer?.session;
  });
  const refetchSession = async () => {
    await refresh(loaded);
  };

  const [profilesError, setProfilesError] = createSignal<unknown>(undefined);
  let profilesEpoch = 0;
  const [pendingSoon, setPendingSoon] = createSignal(false);
  const pendingDeletion = createMemo(() => {
    if (pendingSoon()) return true;
    const now = current();
    return now ? isPendingDeletionToken(now.accessToken) : false;
  });
  const hasSession = createMemo(() => (current() && !pendingDeletion() ? true : null));
  const listable = createMemo(() => (listsProfiles ? hasSession() : null));
  const capOf = new WeakMap<PublicProfile[], number>();
  const mainOf = new WeakMap<PublicProfile[], string>();
  let listGeneration = 0;
  const listFresh = async (ask: typeof run): Promise<ProfileList> => {
    const generation = listGeneration;
    const answer = await ask(Effect.flatMap(OsnAuth, (auth) => auth.listProfiles()));
    return generation === listGeneration ? answer : listFresh(run);
  };
  let shown: PublicProfile[] | null = null;
  const show = (list: PublicProfile[] | null) => (shown = list);
  const listNow = async (): Promise<PublicProfile[] | null> => {
    const epoch = profilesEpoch;
    try {
      const { profiles: list, maxProfiles, mainProfileId } = await listFresh(runOutside);
      if (epoch !== profilesEpoch) return show(null);
      setProfilesError(undefined);
      if (maxProfiles !== null) capOf.set(list, maxProfiles);
      if (mainProfileId !== null) mainOf.set(list, mainProfileId);
      return show(list);
    } catch (err) {
      if (epoch !== profilesEpoch || isAuthExpiredError(err)) return show(null);
      setProfilesError(err);
      return shown;
    }
  };
  const [profiles, setProfiles] = createSignal<PublicProfile[] | null>(
    () => (listable() ? listNow() : shown),
    { loadingValue: null },
  );

  const clearProfiles = () => {
    profilesEpoch += 1;
    setProfiles(show(null));
    setProfilesError(undefined);
  };

  createEffect(hasSession, (has, had) => {
    if (!has && had) clearProfiles();
  });

  const refetchProfiles = async () => {
    affects(profiles);
    await refresh(profiles);
  };

  const maxProfiles = () => {
    const list = profiles();
    return list ? (capOf.get(list) ?? null) : null;
  };
  const mainProfileId = () => {
    const list = profiles();
    return list ? (mainOf.get(list) ?? null) : null;
  };

  const [activeProfileId, setActiveProfileId] = createSignal<string | null>(null);

  onCleanup(
    runtime.onSessionChange((change) => {
      switch (change.kind) {
        case "ended":
          setPendingSoon(false);
          setLoaded({ session: null });
          clearProfiles();
          setActiveProfileId(null);
          return;
        case "profile-reset":
          setActiveProfileId(change.profileId);
          void refetchSession();
          return;
        case "pending-deletion":
          void refetchSession().finally(() => setPendingSoon(false));
          return;
      }
    }),
  );

  createEffect(current, (sess) => {
    if (sess) {
      run(Effect.flatMap(OsnAuth, (auth) => auth.getActiveProfile())).then(setActiveProfileId, () =>
        setActiveProfileId(null),
      );
    } else if (sess === null) {
      setActiveProfileId(null);
    }
  });

  const logout = async () => {
    const reached = await run(Effect.flatMap(OsnAuth, (auth) => auth.logout()));
    await refetchSession();
    clearProfiles();
    setActiveProfileId(null);
    return reached;
  };

  const adoptSession = async (next: Session) => {
    const replacing = current() != null;
    await run(Effect.flatMap(OsnAuth, (auth) => auth.adoptSession(next)));
    if (replacing) clearProfiles();
    await refetchSession();
    if (replacing) await refetchProfiles();
  };

  const renewSession = async (options?: { readonly pending?: boolean }) => {
    if (options?.pending) setPendingSoon(true);
    try {
      await run(Effect.flatMap(OsnAuth, (auth) => auth.refreshSession())).catch((err: unknown) => {
        if (err instanceof ActiveProfileResetError) return;
        throw err;
      });
      await refetchSession();
      setPendingSoon(false);
    } catch (err) {
      if (!options?.pending) setPendingSoon(false);
      throw err;
    }
  };

  const refreshHeldSession = () =>
    run(Effect.flatMap(OsnAuth, (auth) => auth.refreshHeldSession()));

  const switchProfile = async (profileId: string) => {
    const result = await run(Effect.flatMap(OsnAuth, (auth) => auth.switchProfile(profileId)));
    await refetchSession();
    setActiveProfileId(result.profile.id);
    return result;
  };

  const createProfile = async (handle: string, displayName?: string) => {
    let profile: PublicProfile;
    try {
      profile = await run(
        Effect.flatMap(OsnAuth, (auth) => auth.createProfile(handle, displayName)),
      );
    } catch (err) {
      const code = (err as { code?: unknown } | null)?.code;
      if (code === "profile_limit_reached") await refetchProfiles();
      throw err;
    }
    await refetchProfiles();
    return profile;
  };

  const updateProfile = async (profileId: string, patch: { readonly displayName: string }) => {
    let profile: PublicProfile;
    try {
      profile = await run(Effect.flatMap(OsnAuth, (auth) => auth.updateProfile(profileId, patch)));
    } catch (err) {
      const status = (err as { status?: unknown } | null)?.status;
      if (typeof status === "number" && (status === 0 || status >= 500)) await refetchProfiles();
      throw err;
    }
    listGeneration += 1;
    const list = shown;
    if (list?.some((p) => p.id === profile.id)) {
      const next = list.map((p) => (p.id === profile.id ? profile : p));
      const cap = capOf.get(list);
      if (cap !== undefined) capOf.set(next, cap);
      const main = mainOf.get(list);
      if (main !== undefined) mainOf.set(next, main);
      setProfiles(show(next));
    }
    return profile;
  };

  const deleteProfile = async (profileId: string) => {
    await run(Effect.flatMap(OsnAuth, (auth) => auth.deleteProfile(profileId)));
    await refetchSession();
    await refetchProfiles();
  };

  const authFetch = runtime.authFetch;

  return (
    <AuthContext
      value={{
        session,
        sessionError,
        profiles,
        maxProfiles,
        mainProfileId,
        profilesError,
        refetchProfiles,
        activeProfileId,
        pendingDeletion,
        renewSession,
        logout,
        adoptSession,
        refreshHeldSession,
        switchProfile,
        createProfile,
        updateProfile,
        deleteProfile,
        authFetch,
      }}
    >
      {props.children}
    </AuthContext>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within <AuthProvider>");
  return ctx;
}
