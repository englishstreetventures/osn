import { SETUP_PAGES, type SetupPage } from "../components/setup/setup-pages";

/** The module a wedding dashboard can be showing. Order = sidebar order:
 *  land on Overview, then the day (Events), the planning modules and the day's
 *  run sheet → the people (Guests), where they sit (Seating), the invite and the
 *  gifts (Registry) → housekeeping (Settings). */
export const MODULES = [
  "overview",
  "events",
  "checklist",
  "run-sheet",
  "budget",
  "vendors",
  "guests",
  "seating",
  "invite",
  "registry",
  "settings",
] as const;

export type Module = (typeof MODULES)[number];

export const DEFAULT_MODULE: Module = "overview";

export function isModule(value: string): value is Module {
  return (MODULES as readonly string[]).includes(value);
}

/**
 * The invite builder's four views: the design, its type and colours, the
 * guest page's sections, and the codes with the message that carries them.
 * One builder stays mounted across all four.
 */
export const INVITE_VIEWS = ["template", "style", "content", "codes"] as const;

/** One of the Invite module's views. */
export type InviteView = (typeof INVITE_VIEWS)[number];

/**
 * The valid sub-views per module. The FIRST entry is the module's default sub
 * (left implicit in the canonical URL). A module with a single implicit view
 * uses the sentinel `"index"`. Sub-routes that are role-gated (the invite
 * views and `guests/edit` are editor-only) still parse here — the parser can't
 * see the caller's role; the shell resolves the visible sub when it renders.
 * (There is no import sub: a spreadsheet is brought in from inside `guests/edit`
 * and the Events page, not on a route of its own.)
 */
export const MODULE_SUBS = {
  overview: ["index"],
  events: ["index"],
  checklist: ["index"],
  "run-sheet": ["index"],
  budget: ["index"],
  vendors: ["index", "browse", "enquiries"],
  registry: ["list", "gifts", "settings"],
  guests: ["list", "edit", "rsvps", "questions", "answers"],
  seating: ["list", "floor"],
  invite: INVITE_VIEWS,
  settings: ["wedding", "hosts", "export"],
} satisfies Record<Module, readonly string[]>;

export function defaultSub(module: Module): string {
  return MODULE_SUBS[module][0]!;
}

export function isSubOf(module: Module, sub: string): boolean {
  return (MODULE_SUBS[module] as readonly string[]).includes(sub);
}

/**
 * The full parsed route. A discriminated union so callers branch on `view`:
 * - `weddings` with no `weddingId` ⇒ the list
 * - `weddings` with a `weddingId` ⇒ that wedding's dashboard on `module`/`sub`
 * - either with a `setup` ⇒ that page of setup over it: a new wedding's names
 *   over the list, or a wedding's page over its Overview
 * - `security` ⇒ the security panel
 * - `remove-data` ⇒ the "Remove my Cire data" screen, with the code Musubi sent
 *   the person back with, when it did
 */
export type DashboardRoute =
  | { view: "weddings"; weddingId: null; module: Module; sub: string; setup?: SetupPage }
  | {
      view: "weddings";
      weddingId: string;
      module: Module;
      sub: string;
      setup?: SetupPage;
      /** The event the RSVPs, Questions or Answers page shows. Read and written
       *  only on those three; absent, the page shows its first event. */
      pageEvent?: string;
    }
  | { view: "security"; weddingId: null; module: Module; sub: string }
  | {
      view: "remove-data";
      weddingId: null;
      module: Module;
      sub: string;
      /**
       * The code of a step-up request the person confirmed on Musubi. Read once
       * from the address; {@link serializeRoute} leaves it out, so the
       * canonical rewrite on load takes it out of the address and history.
       */
      code?: string;
    };

const EVENT_PAGES: ReadonlySet<string> = new Set(["rsvps", "questions", "answers"]);

/** Whether a module and sub are the RSVPs, Questions or Answers page, the three
 *  whose address names an event. */
export function isEventPage(module: Module, sub: string): boolean {
  return module === "guests" && EVENT_PAGES.has(sub);
}

export const LIST_ROUTE: DashboardRoute = {
  view: "weddings",
  weddingId: null,
  module: DEFAULT_MODULE,
  sub: defaultSub(DEFAULT_MODULE),
};

/** Setup's first page, for a wedding not made yet: `#/weddings/new`. */
export const NEW_WEDDING_ROUTE: DashboardRoute = {
  view: "weddings",
  weddingId: null,
  module: DEFAULT_MODULE,
  sub: defaultSub(DEFAULT_MODULE),
  setup: "names",
};

/** A wedding's Overview, under the `setup` page when there is one. */
export const overviewRoute = (weddingId: string, setup?: SetupPage): DashboardRoute => ({
  view: "weddings",
  weddingId,
  module: DEFAULT_MODULE,
  sub: defaultSub(DEFAULT_MODULE),
  setup,
});

const isSetupPage = (page: string | undefined): page is SetupPage =>
  (SETUP_PAGES as readonly (string | undefined)[]).includes(page);

interface LegacyTabAliases {
  readonly [tab: string]: { module: Module; sub: string };
}

const LEGACY_TAB_ALIAS: LegacyTabAliases = {
  events: { module: "events", sub: "index" },
  guests: { module: "guests", sub: "list" },
  rsvps: { module: "guests", sub: "rsvps" },
  invite: { module: "invite", sub: "template" },
  codes: { module: "invite", sub: "codes" },
  hosts: { module: "settings", sub: "hosts" },
  settings: { module: "settings", sub: "wedding" },
};

function segments(hash: string): string[] {
  const raw = hash.replace(/^#/, "").replace(/^\/+|\/+$/g, "");
  if (raw === "") return [];
  return raw.split("/").map((s) => {
    try {
      return decodeURIComponent(s);
    } catch {
      return s;
    }
  });
}

/**
 * A segment the URL parser would resolve away when it lands in a path.
 * `encodeURIComponent` leaves dots alone, so an id of `..` would turn
 * `/api/organiser/weddings/../x` into `/api/organiser/x`. Checked on the
 * DECODED value: a `%2e` that survives decoding is re-encoded as `%252e`,
 * which is not a dot segment.
 */
export function isDotSegment(segment: string): boolean {
  return segment === "." || segment === "..";
}

function weddingRoute(
  weddingId: string,
  module: Module,
  rawSub: string | undefined,
): DashboardRoute {
  if (isDotSegment(weddingId)) return LIST_ROUTE;
  const sub = rawSub && isSubOf(module, rawSub) ? rawSub : defaultSub(module);
  return { view: "weddings", weddingId, module, sub };
}

const CODE = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * Parse a location hash into a {@link DashboardRoute}. Total + defensive:
 * unknown shapes fall back to the wedding list. Role-gated modules/subs are NOT
 * gated here (the parser doesn't know the caller's role) — the shell resolves
 * the visible module/sub when it renders. Setup's page is not gated either: one
 * that is not a page reads as the last, and setup shows the furthest the wedding
 * has reached. A query after the path (`?…`) is read before the path is split,
 * and only the remove-data view reads one.
 */
export function parseRoute(hash: string): DashboardRoute {
  const queryAt = hash.indexOf("?");
  const path = queryAt === -1 ? hash : hash.slice(0, queryAt);
  const query = queryAt === -1 ? "" : hash.slice(queryAt + 1);
  const parts = segments(path);
  if (parts.length === 0) return LIST_ROUTE;

  if (parts[0] === "remove-data") {
    const route: DashboardRoute = {
      view: "remove-data",
      weddingId: null,
      module: DEFAULT_MODULE,
      sub: defaultSub(DEFAULT_MODULE),
    };
    const code = new URLSearchParams(query).get("code");
    return code !== null && CODE.test(code) ? { ...route, code } : route;
  }

  if (parts[0] === "security") {
    return {
      view: "security",
      weddingId: null,
      module: DEFAULT_MODULE,
      sub: defaultSub(DEFAULT_MODULE),
    };
  }

  if (parts[0] === "w") {
    const weddingId = parts[1];
    if (!weddingId) return LIST_ROUTE;
    const rawModule = parts[2];
    if (rawModule === "setup" && !isDotSegment(weddingId)) {
      return overviewRoute(weddingId, isSetupPage(parts[3]) ? parts[3] : "plan");
    }
    const module = rawModule && isModule(rawModule) ? rawModule : DEFAULT_MODULE;
    const route = weddingRoute(weddingId, module, parts[3]);
    const pageEvent = parts[4];
    if (
      route.weddingId !== null &&
      isEventPage(route.module, route.sub) &&
      pageEvent &&
      !isDotSegment(pageEvent)
    ) {
      return { ...route, pageEvent };
    }
    return route;
  }

  if (parts[0] === "weddings") {
    const weddingId = parts[1];
    if (!weddingId) return LIST_ROUTE;
    if (weddingId === "new") return NEW_WEDDING_ROUTE;
    const rawTab = parts[2];
    const alias =
      rawTab && Object.hasOwn(LEGACY_TAB_ALIAS, rawTab) ? LEGACY_TAB_ALIAS[rawTab] : undefined;
    if (alias) return weddingRoute(weddingId, alias.module, alias.sub);
    return weddingRoute(weddingId, DEFAULT_MODULE, undefined);
  }

  return LIST_ROUTE;
}

/** Serialize a route back to a hash string (always leading `#/`). The inverse of
 *  {@link parseRoute} for every CANONICAL route it produces (the legacy
 *  `#/weddings/<id>/<tab>` shape is parse-only — it always serialises to the new
 *  `#/w/…` form so bookmarks migrate forward on first navigation). */
export function serializeRoute(route: DashboardRoute): string {
  if (route.view === "security") return "#/security";
  if (route.view === "remove-data") return "#/remove-data";
  if (route.weddingId === null) return route.setup ? "#/weddings/new" : "#/weddings";
  const id = encodeURIComponent(route.weddingId);
  if (route.setup) return `#/w/${id}/setup/${route.setup}`;
  const onDefaultSub = route.sub === defaultSub(route.module);
  if (route.module === DEFAULT_MODULE && onDefaultSub) return `#/w/${id}`;
  if (onDefaultSub) return `#/w/${id}/${route.module}`;
  const page = `#/w/${id}/${route.module}/${route.sub}`;
  if (route.pageEvent !== undefined && isEventPage(route.module, route.sub)) {
    return `${page}/${encodeURIComponent(route.pageEvent)}`;
  }
  return page;
}
