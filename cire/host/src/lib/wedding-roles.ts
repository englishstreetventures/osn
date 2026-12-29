const ROLE_RANK = {
  helper: 0,
  viewer: 1,
  editor: 2,
  owner: 3,
} as const;

/** The role the signed-in organiser holds on one wedding. */
export type WeddingRole = keyof typeof ROLE_RANK;

/** A role a seat can be given. Every role is one — `owner` included, which is
 *  how a second owner joins a wedding — but who may give which is
 *  {@link assignableRolesFor}'s to say. */
export type AssignableRole = WeddingRole;

const ASSIGNABLE = {
  owner: true,
  editor: true,
  viewer: true,
  helper: true,
} satisfies Record<AssignableRole, true>;

/** Every role a seat can be given, most privilege first — the order the
 *  dropdown and the card of roles on Co-hosts read in. */
export const ASSIGNABLE_ROLES: readonly AssignableRole[] = (
  Object.keys(ASSIGNABLE) as AssignableRole[]
).toSorted((a, b) => ROLE_RANK[b] - ROLE_RANK[a]);

/** What an unrecognised role degrades to: the narrowest there is, derived from
 *  the rank map rather than written out. */
export const LEAST_PRIVILEGE_ROLE: WeddingRole = (Object.keys(ROLE_RANK) as WeddingRole[]).reduce(
  (lowest, role) => (ROLE_RANK[role] < ROLE_RANK[lowest] ? role : lowest),
);

/**
 * The roles someone holding `role` may give a seat — on someone they add, and
 * through a role change. Mirrors the API, where every route that writes a role
 * is `weddingOwner()`: an owner grants every role, `owner` included, and no
 * one else grants anything. Exhaustive over {@link WeddingRole} with no
 * `default`; the tail grants nothing.
 */
export function assignableRolesFor(role: WeddingRole): readonly AssignableRole[] {
  switch (role) {
    case "owner":
      return ASSIGNABLE_ROLES;
    case "editor":
    case "viewer":
    case "helper":
      return [];
  }
  const _exhaustive: never = role;
  return [];
}

/**
 * The role a co-host seat is created at.
 *
 * Someone is added able to read the wedding and change nothing, and is raised
 * afterwards by its owner. Adding and granting are then two separate acts, and
 * the one that hands over write access is the one that gets asked about — which
 * is not true when the role is chosen in the same gesture as the handle.
 */
export const NEW_SEAT_ROLE: AssignableRole = "viewer";

/**
 * Map a role string from the API onto the vocabulary, degrading anything the
 * portal does not know to {@link LEAST_PRIVILEGE_ROLE}.
 *
 * `Object.hasOwn`, never `key in map`: `in` walks the prototype chain, so
 * `constructor` and `toString` would pass and be asserted as real roles.
 */
export function normaliseWeddingRole(role: string): WeddingRole {
  if (!Object.hasOwn(ROLE_RANK, role)) return LEAST_PRIVILEGE_ROLE;
  switch (role as WeddingRole) {
    case "owner":
      return "owner";
    case "editor":
      return "editor";
    case "viewer":
      return "viewer";
    case "helper":
      return "helper";
  }
  return LEAST_PRIVILEGE_ROLE;
}

/** The surfaces the portal offers a role — one field per API gate. */
interface RoleSurfaces {
  /** The wedding's push socket, which tells the tab its rows may have
   *  changed — `GET /realtime/:topic`, which admits every seat that reads the
   *  run sheet (`weddingRunSheet()`). */
  canListen: boolean;
  /** The wedding dashboard and everything it reads — `weddingMember()`. */
  canOpenDashboard: boolean;
  /** The module write surfaces — `weddingEditor()`. */
  canEdit: boolean;
  /** Claim codes, the wedding's own settings, billing, the CSV downloads, and
   *  adding, changing or removing a seat, an owner's included —
   *  `weddingOwner()`. Every owner has it. */
  canManage: boolean;
}

const NO_SURFACES: RoleSurfaces = {
  canListen: false,
  canOpenDashboard: false,
  canEdit: false,
  canManage: false,
};

/**
 * What `role` is offered in the portal.
 *
 * Exhaustive over {@link WeddingRole} with no `default`; the tail returns
 * {@link NO_SURFACES}, so a value that reached here without passing
 * {@link normaliseWeddingRole} is offered nothing rather than everything.
 */
export function surfacesFor(role: WeddingRole): RoleSurfaces {
  switch (role) {
    case "owner":
      return { canListen: true, canOpenDashboard: true, canEdit: true, canManage: true };
    case "editor":
      return { canListen: true, canOpenDashboard: true, canEdit: true, canManage: false };
    case "viewer":
      return { canListen: true, canOpenDashboard: true, canEdit: false, canManage: false };
    case "helper":
      return { ...NO_SURFACES, canListen: true };
  }
  const _exhaustive: never = role;
  return NO_SURFACES;
}

/** How the portal words a role. */
interface RoleCopy {
  /** The label on a badge, a dropdown option or an explainer. */
  label: string;
  /** What the role carries, said ABOUT someone — the card of roles on Co-hosts,
   *  and the questions asked before a seat changes. */
  summary: string;
  /** The same fact said TO the person holding it, for the chip in the top bar.
   *  Two strings rather than one: the chip is worn and the explainer is read
   *  about a third party, and one sentence cannot be both without reading like
   *  a translation. */
  badgeTitle: string;
}

/**
 * The one place a stored role becomes a word on screen.
 *
 * The label is the portal's to choose and the stored value is the API's, so
 * keeping the mapping here is what stops the two drifting across a badge, a
 * dropdown, a toast and an explainer.
 */
export const ROLE_COPY = {
  owner: {
    label: "Owner",
    summary:
      "Runs the wedding, as an equal of any other owner: who helps, claim codes, settings, billing, downloads, and deleting it.",
    badgeTitle: "You own this wedding and manage who helps with it",
  },
  editor: {
    label: "Editor",
    summary: "Can change guests, events, the invite, the gift list and the planning tools.",
    badgeTitle: "You can view and edit this wedding",
  },
  viewer: {
    label: "Viewer",
    summary: "Can see the whole dashboard and change nothing.",
    badgeTitle: "You can view this wedding — ask an owner for editor access to make changes",
  },
  helper: {
    label: "Helper",
    summary: "Sees the run sheet for the day — not the guest list, the budget or the replies.",
    badgeTitle: "You have the run sheet for the day; the rest of this wedding isn't yours to open",
  },
} satisfies Record<WeddingRole, RoleCopy>;

const CONFIRM_ON_GRANT = {
  owner: true,
  editor: true,
  viewer: false,
  helper: false,
} satisfies Record<AssignableRole, boolean>;

/** Does moving a seat from `from` to `to` need confirming? Only a promotion
 *  does: a demotion takes away nothing an owner cannot hand straight back. */
export function needsPromotionConfirmation(from: WeddingRole, to: AssignableRole): boolean {
  return CONFIRM_ON_GRANT[to] && ROLE_RANK[to] > ROLE_RANK[from];
}

/**
 * Does a role change need confirming, given whose seat it is? An owner moving
 * their OWN seat is stepping down: they give up the owner surface and need
 * another owner to hand it back, so any change to their own seat is asked
 * about. Anyone else's seat confirms on a promotion only.
 */
export function needsRoleChangeConfirmation(
  from: WeddingRole,
  to: AssignableRole,
  ownSeat: boolean,
): boolean {
  if (from === to) return false;
  return ownSeat || needsPromotionConfirmation(from, to);
}
