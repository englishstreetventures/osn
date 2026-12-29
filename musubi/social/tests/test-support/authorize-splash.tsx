import type { AuthorizeContext, PublicProfile } from "@osn/client";
import { AuthContext } from "@osn/client/solid";
import { fireEvent, screen } from "@tools/solid-testing";
import { renderAt } from "@tools/solid-testing/router";

import { AuthorizePage } from "../../src/pages/AuthorizePage";

export const SIGNING_IN = "Signing you in…";
export const CHECKING = "Checking this request…";
export const TAKING_BACK = "Taking you back…";

const alice: PublicProfile = {
  id: "usr_alice",
  handle: "alice",
  email: "alice@example.com",
  displayName: "Alice",
  avatarUrl: null,
};

/** An account with one profile, read for one of our own apps unless told otherwise. */
export const signedIn = (overrides: Partial<AuthorizeContext> = {}): AuthorizeContext => ({
  client: {
    clientId: "cli_abc",
    name: "Kite",
    logoUrl: null,
    firstParty: true,
    redirectDomain: "kite.example",
  },
  scopes: ["openid", "profile"],
  signedIn: true,
  pendingDeletion: false,
  profiles: [alice],
  linkedProfileIds: [],
  mainProfileId: alice.id,
  chooseProfile: false,
  readyProfileIds: [alice.id],
  ...overrides,
});

export const signedOut = (firstParty = true): AuthorizeContext => {
  const read = signedIn({
    signedIn: false,
    profiles: [],
    mainProfileId: null,
    readyProfileIds: [],
  });
  return { ...read, client: { ...read.client, firstParty } };
};

export const never = <T,>(): Promise<T> => new Promise<T>(() => {});

export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((ok, no) => {
    resolve = ok;
    reject = no;
  });
  return { promise, resolve, reject };
}

export function open(reason = "login") {
  const auth = {
    sessionError: () => undefined,
    session: () => null,
    profiles: () => null,
    profilesError: () => undefined,
    activeProfileId: () => null,
  };
  renderAt(
    `/authorize?request=oar_0123456789ab&reason=${reason}`,
    [{ path: "/authorize", component: AuthorizePage }],
    {
      wrapper: (props) => (
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the slice of AuthContext the page reads
        <AuthContext value={auth as any}>{props.children}</AuthContext>
      ),
    },
  );
}

export const press = async (name: string) =>
  fireEvent.click(await screen.findByRole("button", { name }));

/** What the splash holding `words` is made of, top to bottom. */
export const parts = (words: HTMLElement) =>
  [...words.parentElement!.children].map((child) => child.tagName);

export const WITH_ORB = ["DIV", "H1", "P"];
export const NAME_AND_WORDS = ["H1", "P"];
export const WORDS_ALONE = ["P"];

export const orb = () => document.querySelector("main canvas");

export const appName = () => screen.getByRole("heading", { level: 1, name: "Kite" });

/** Puts back the address an answer's `#` target left on the test's own page. */
export const clearHash = () =>
  history.replaceState(history.state, "", location.pathname + location.search);
