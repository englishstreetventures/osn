import { forgetClaimToken } from "./claim-token";
import { CIRE_API_URL } from "./osn";

export const apiUrl = (path: string) => `${CIRE_API_URL}${path}`;

const LOGIN_PAGE = /^\/login\/*$/;

/**
 * Bounce to the login page on an expired session, remembering where the vendor
 * was so the sign-in can send them back to it (a thread, an organisation)
 * rather than to the dashboard. Only the same-origin path+query+hash is carried
 * (as `returnTo`), never an absolute URL, and the sign-in panel checks it again
 * before following it. The login page itself is never remembered: it would
 * loop. That is `/login/`, where it is served, or `/login`, which the dev
 * server answers too. It is linked as `/login/`: the asset server redirects
 * `/login` there.
 */
export function redirectToLogin(): void {
  if (signingOut) {
    window.location.href = "/login/";
    return;
  }
  const here = window.location.pathname + window.location.search + window.location.hash;
  const target = LOGIN_PAGE.test(window.location.pathname)
    ? "/login/"
    : `/login/?returnTo=${encodeURIComponent(here)}`;
  window.location.href = target;
}

let signingOut = false;

/**
 * Throws away what this tab keeps of the person who was signed in, for the
 * next one to use it: a claim link's token, and the address they were at,
 * which {@link redirectToLogin} carries no more. For a sign-out, here or in
 * another tab, and for a session that is someone else's by now.
 */
export function forgetPerson(): void {
  signingOut = true;
  forgetClaimToken();
}

/**
 * Sign out, then the login page with nothing to resume, so the next person to
 * sign in on this device does not land on the last one's page. Signing out
 * clears the session before the request returns, which sets off the app's
 * own expired-session redirect; while a sign-out runs, that redirect carries
 * nothing either. A claim link's token goes first, so it stays with the person
 * who opened it.
 */
export async function signOutToLogin(logout: () => Promise<void>): Promise<void> {
  forgetPerson();
  try {
    await logout();
  } finally {
    window.location.href = "/login/";
  }
}

interface FriendlyMessages {
  readonly [marker: string]: string;
}

const FRIENDLY: FriendlyMessages = {
  not_org_member: "You don't have access to that organisation.",
  claim_invalid: "This invite link is no longer valid.",
} satisfies Record<string, string>;

export function friendlyError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  return FRIENDLY[msg] ?? "Something went wrong. Please try again.";
}
