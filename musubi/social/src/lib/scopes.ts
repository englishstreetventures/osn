interface ScopeCopy {
  label: string;
  detail?: string;
  name: string;
}

const SCOPE_COPY = {
  openid: { label: "Confirm who you are", name: "identity" },
  profile: { label: "See your profile", detail: "Name, handle and picture.", name: "profile" },
  email: {
    label: "See your email address",
    detail:
      "Your email belongs to your account, not this profile — every app you allow sees the same one.",
    name: "email address",
  },
} satisfies Record<string, ScopeCopy>;

const isKnownScope = (scope: string): scope is keyof typeof SCOPE_COPY =>
  Object.hasOwn(SCOPE_COPY, scope);

const scopeCopy = (scope: string): ScopeCopy | undefined =>
  isKnownScope(scope) ? SCOPE_COPY[scope] : undefined;

/** What `/authorize` says `scope` lets an app do, or the scope itself when it is not one we name. */
export const scopeLabel = (scope: string): string => scopeCopy(scope)?.label ?? scope;

/** The line under that label, or null for none. */
export const scopeDetail = (scope: string): string | null => scopeCopy(scope)?.detail ?? null;

/** The scope as one word or two in a list, or the scope itself when it is not one we name. */
export const scopeName = (scope: string): string => scopeCopy(scope)?.name ?? scope;
