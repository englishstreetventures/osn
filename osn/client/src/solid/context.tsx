import { Effect } from "effect";
import {
  createComputed,
  createContext,
  createEffect,
  createMemo,
  createResource,
  createSignal,
  on,
  onCleanup,
  untrack,
  useContext,
  type Accessor,
  type ParentProps,
  type Resource,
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

interface AuthContextValue {
  session: Resource<Session | null>;
  /**
   * The account's profiles. A list that fails to load never throws when read:
   * it keeps the last list it had (null before the first) and sets
   * {@link AuthContextValue.profilesError}.
   */
  profiles: Resource<PublicProfile[] | null>;
  /**
   * The most profiles the account may hold, as the list now in `profiles`
   * came with it from osn-api: null while there is no list, and when the
   * answer named no cap. It goes and stays with that list, so the two never
   * disagree.
   */
  maxProfiles: () => number | null;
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
   * and refetches the session resource so the UI updates.
   */
  adoptSession: (session: Session) => Promise<void>;
  /**
   * Redeems the refresh cookie for a fresh token set and returns it **without**
   * adopting it — the session resource is not refetched and nothing is stored.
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

export const AuthContext = createContext<AuthContextValue>();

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
  // Read once: the runtime lives as long as the page.
  const runtime = props.auth;
  const listsProfiles = props.listProfiles !== false;
  const run = runtime.run;

  // On mount this calls loadSession (not getSession): when there is no stored
  // account it bootstraps from the HttpOnly refresh cookie via /token before
  // concluding "logged out", so a post-login full-page navigation re-establishes
  // the session instead of bouncing RequireAuth back to /login.
  const [session, { refetch: refetchSession, mutate: mutateSession }] =
    createResource<Session | null>(() =>
      run(Effect.flatMap(OsnAuth, (auth) => auth.loadSession())),
    );

  // Gate profiles on whether a session exists — not on the session object,
  // which is new after every refetch: a profile switch or reset changes the
  // active profile, not the account's list. SolidJS fires the fetcher only
  // when the source turns truthy, so a signed-out page lists nothing. The
  // calls that change the list (adopt, create, delete) refetch it themselves.
  // A session that failed to load counts as none: reading the resource then
  // would rethrow its error here, outside any boundary.
  //
  // A failed list keeps the one it had, so a shell drawn from it stays drawn,
  // and says why in `profilesError`. Losing the session, however it goes, moves
  // `profilesEpoch` on, and a list call that settles after that counts for
  // nothing: the runtime tells this provider a renewal was refused *before*
  // the call that asked for it rejects, so without the epoch the old account's
  // list, or an error about it, would land after the session was cleared.
  const [profilesError, setProfilesError] = createSignal<unknown>(undefined);
  let profilesEpoch = 0;
  // Set by `renewSession({ pending: true })` until its renewal lands.
  const [pendingSoon, setPendingSoon] = createSignal(false);
  const pendingDeletion = createMemo(() => {
    if (pendingSoon()) return true;
    const current = session.error ? null : session();
    return current ? isPendingDeletionToken(current.accessToken) : false;
  });
  // A pending-deletion session lists no profiles: `/profiles/list` does not
  // serve it.
  const hasSession = createMemo(() =>
    !session.error && session() && !pendingDeletion() ? true : null,
  );
  const listable = createMemo(() => (listsProfiles ? hasSession() : null));
  // Each list's cap, held against that very list: whichever list the resource
  // shows — the newest, the one kept after a failure, or none — the cap read
  // is the one it came with.
  const capOf = new WeakMap<PublicProfile[], number>();
  // Moves on with every rename this provider writes into the list. A list
  // that was out when one landed may carry the old name, so it is read again
  // rather than shown over the rename.
  let listGeneration = 0;
  const listFresh = async (): Promise<ProfileList> => {
    const generation = listGeneration;
    const answer = await run(Effect.flatMap(OsnAuth, (auth) => auth.listProfiles()));
    return generation === listGeneration ? answer : listFresh();
  };
  const [profiles, { mutate: mutateProfiles, refetch: refetchProfileList }] = createResource<
    PublicProfile[] | null,
    true
  >(listable, async (): Promise<PublicProfile[] | null> => {
    const epoch = profilesEpoch;
    try {
      const { profiles: list, maxProfiles } = await listFresh();
      if (epoch !== profilesEpoch) return null;
      setProfilesError(undefined);
      if (maxProfiles !== null) capOf.set(list, maxProfiles);
      return list;
    } catch (err) {
      if (epoch !== profilesEpoch || isAuthExpiredError(err)) return null;
      setProfilesError(err);
      // The list as it stands now, not as it stood when this one left: a
      // rename may have written into it meanwhile.
      return untrack(() => profiles.latest) ?? null;
    }
  });

  /** Signed out: no list, no error, and nothing in flight may set either. */
  const clearProfiles = () => {
    profilesEpoch += 1;
    mutateProfiles(null);
    setProfilesError(undefined);
  };

  // A list belongs to the session it was listed for. Whatever takes the
  // session away — `ended`, a log out, a session reload that finds none or
  // fails — takes the list and its error too, so the next account's first
  // list, if it fails, has no earlier list to keep.
  createComputed(
    on(
      hasSession,
      (has, had) => {
        if (!has && had) clearProfiles();
      },
      { defer: true },
    ),
  );

  const refetchProfiles = async () => {
    await refetchProfileList();
  };

  // Read where it is called, as `profiles()` is: the provider never reads the
  // list itself.
  const maxProfiles = () => {
    const list = profiles();
    return list ? (capOf.get(list) ?? null) : null;
  };

  const [activeProfileId, setActiveProfileId] = createSignal<string | null>(null);

  // The runtime changes the session on its own when a renewal is refused or
  // the active profile has to fall back to the default one. An ended session
  // is set to null, not refetched: a refetch would spend a `/token` grant the
  // issuer has just refused. A reset refetches the session from the runtime's
  // cache, which already holds the default profile's fresh token, so it sends
  // nothing; the profile list is keyed on a session existing, so it is not
  // listed again.
  //
  // A renewal that brought a token on the other audience (a deletion asked for
  // or cancelled, here or elsewhere) refetches the session from the cache,
  // which sends nothing, so `pendingDeletion` follows the token.
  onCleanup(
    runtime.onSessionChange((change) => {
      switch (change.kind) {
        case "ended":
          setPendingSoon(false);
          mutateSession(null);
          clearProfiles();
          setActiveProfileId(null);
          return;
        case "profile-reset":
          setActiveProfileId(change.profileId);
          void refetchSession();
          return;
        case "pending-deletion":
          // The token now says which, whatever this page assumed — once the
          // refetch holds it. Cleared before, the old token would read as
          // ordinary for that moment and the profile list would go out on a
          // session its route refuses.
          void Promise.resolve(refetchSession()).finally(() => setPendingSoon(false));
          return;
      }
    }),
  );

  // Derive activeProfileId reactively from session state instead of
  // a fire-and-forget initialisation call.
  createEffect(() => {
    const sess = session.error ? null : session();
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
    // A first session turns the list's source on, so the list loads by
    // itself; listing here as well would send the same request twice. A
    // session that replaces another leaves the source on, so list again.
    const replacing = !session.error && session.latest != null;
    await run(Effect.flatMap(OsnAuth, (auth) => auth.setSession(next)));
    // The old account's list goes with its session, and nothing still in
    // flight for it may land, so a failed list for the new one shows none.
    if (replacing) clearProfiles();
    await refetchSession();
    if (replacing) await refetchProfiles();
  };

  const renewSession = async (options?: { readonly pending?: boolean }) => {
    if (options?.pending) setPendingSoon(true);
    try {
      await run(Effect.flatMap(OsnAuth, (auth) => auth.refreshSession())).catch((err: unknown) => {
        // A pending account renews to its default profile: the runtime has
        // made it active and told this provider, which refetched.
        if (err instanceof ActiveProfileResetError) return;
        throw err;
      });
      await refetchSession();
      setPendingSoon(false);
    } catch (err) {
      // Asked after a deletion was scheduled, the page stays pending however
      // the renewal went: the deletion stands, and the screen that offers its
      // way back renews by its own requests. Otherwise the token decides.
      if (!options?.pending) setPendingSoon(false);
      throw err;
    }
  };

  // No `refetchSession`, deliberately: adopting is the caller's decision and
  // this is the path for the flows that have decided not to.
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
    // Only into a list that holds the profile: once the session has gone, or
    // another account's list has replaced this one, there is none to write.
    const list = profiles.latest;
    if (list?.some((p) => p.id === profile.id)) {
      const next = list.map((p) => (p.id === profile.id ? profile : p));
      const cap = capOf.get(list);
      if (cap !== undefined) capOf.set(next, cap);
      mutateProfiles(next);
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
    <AuthContext.Provider
      value={{
        session,
        profiles,
        maxProfiles,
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
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within <AuthProvider>");
  return ctx;
}
