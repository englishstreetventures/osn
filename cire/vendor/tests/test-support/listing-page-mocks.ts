import { SESSION, dashboardFetch } from "./dashboard";
import { drawnPhoto } from "./drawn-photos";
import { listingFetch } from "./listing-api";

/** `@shared/rp-auth/solid` with an admin signed in, whose listing is the one in `api`. */
export const signedIn = () => ({
  AuthProvider: (props: { children: unknown }) => props.children,
  useAuth: () => ({
    session: () => SESSION,
    activeProfileId: () => SESSION.osnProfileId,
    authFetch: (input: RequestInfo | URL, init?: RequestInit) =>
      /\/listing(\/|$)/.test(new URL(String(input)).pathname)
        ? listingFetch(input, init)
        : dashboardFetch(input),
    logout: async () => {},
    sessionError: () => null,
    refresh: async () => SESSION,
  }),
});

/** `lib/api` that never leaves the page. */
export const withNoRedirect = (real: object) => ({
  ...real,
  redirectToLogin: () => {},
  signOutToLogin: async () => {},
});

/** `lib/vendor-store` whose photos are drawn, but for `dvp_unread`, which does not load. */
export const withDrawnPhotos = (real: object) => ({
  ...real,
  photoUrl: (id: string) =>
    id === "dvp_unread" ? "data:image/webp,none" : drawnPhoto(Number(/\d+/.exec(id)?.[0] ?? 0)),
});
