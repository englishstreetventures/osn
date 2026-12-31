import { render } from "@tools/solid-testing";
import { createSignal } from "solid-js";
import type { Mock } from "vitest";

import ModuleShell from "../../src/components/ModuleShell";
import { PAGE_MAIN } from "../../src/components/shell-layout";
import TopBar from "../../src/components/TopBar";
import type { Module } from "../../src/lib/dashboard-route";
import type { HostHelpPlace } from "../../src/lib/help";
import type { Tier } from "../../src/lib/tiers";
import type { WeddingSummary } from "../../src/lib/wedding-summary";
import { WithHelp } from "./help";
import { isReplyPath, replyReadOf, type RsvpList } from "./reply-read";
import { NO_BUDGET } from "./vendor-budget-server";

/**
 * The organiser page as the browser tier draws it: the `frame` container, the
 * real `TopBar` and the page measure, both inside `.chrome-scope` as
 * `OrganiserApp` puts them, and the real `ModuleShell`. The top bar is the
 * real one so that every layer measured under it is measured against the bar
 * a host sees, not a copy that takes its height from the same token.
 *
 * The module and sub-tab are signals the shell's own `onModule` and `onSub`
 * write, so a click on a sub-tab navigates as it does in the app. Requests are
 * answered by URL from `routes`; a route may be a function, so a test can hold
 * one back (a deferred promise) and release it by hand, or answer with a
 * `Response` of its own to fail it.
 *
 * The `vi.mock` blocks stay in each test file — a factory there cannot import
 * from here in the browser project — and the file hands its `authFetch` mock
 * in.
 */

type Body = unknown | (() => unknown | Promise<unknown>);

export interface PageRoutes {
  rsvps?: Body;
  /** `GET …/guests/:guestId/rsvps/:eventId`. Left out, it is read off `rsvps`
   *  when that is a plain list, for an event that asks nothing. */
  reply?: Body;
  guests?: Body;
  events?: Body;
  /** `GET …/rsvp-questions`, and the answer to every write under it. */
  questions?: Body;
  /** `GET …/rsvp-answers`. */
  answers?: Body;
  /** `GET …/settings`, which the rail's wedding card and the Overview read. */
  settings?: Body;
  households?: Body;
  /** `GET …/invite` — Households reads the invite message from it. */
  invite?: Body;
  /** `GET …/invite?include=faqs` — the invite builder's customisation. */
  customisation?: Body;
  /** `GET …/changes/head`. */
  head?: string;
  /** `GET …/tasks`, which the shell reads for the rail's count on Gold and up. */
  tasks?: Body;
  /** `GET …/vendors`, which the shell reads for the rail's count on Crimson. */
  vendors?: Body;
  /** `GET …/budget`. Left out, a budget that holds nothing. */
  budget?: Body;
}

const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });

async function answer(body: Body): Promise<Response> {
  const value = typeof body === "function" ? await (body as () => unknown)() : body;
  return value instanceof Response ? value : json(value);
}

/** Answer every request by its path. Anything unrouted gets `{}`. */
export function routeFetch(authFetch: Mock, routes: PageRoutes): void {
  authFetch.mockImplementation(async (input: unknown) => {
    const url = String(input);
    const path = url.split("?")[0]!;
    if (url.includes("/invite?include=faqs")) return answer(routes.customisation ?? {});
    if (path.endsWith("/rsvps")) return answer(routes.rsvps ?? { events: [] });
    if (isReplyPath(path)) {
      return answer(
        routes.reply ?? replyReadOf((routes.rsvps ?? { events: [] }) as RsvpList, path),
      );
    }
    if (path.endsWith("/guests")) return answer(routes.guests ?? []);
    if (path.includes("/rsvp-questions")) return answer(routes.questions ?? { questions: [] });
    if (path.endsWith("/rsvp-answers")) {
      return answer(routes.answers ?? { answers: [], complete: true, meal: null });
    }
    if (path.endsWith("/events")) return answer(routes.events ?? []);
    if (path.endsWith("/settings")) return answer(routes.settings ?? {});
    if (path.endsWith("/households")) return answer(routes.households ?? []);
    if (path.endsWith("/invite")) return answer(routes.invite ?? { inviteMessage: null });
    if (path.endsWith("/changes/head")) return json({ revision: routes.head ?? "rev_1" });
    if (path.endsWith("/tasks")) return answer(routes.tasks ?? { tasks: [], viewerHostId: null });
    if (path.endsWith("/vendors")) return answer(routes.vendors ?? { vendors: [] });
    if (path.endsWith("/budget")) return answer(routes.budget ?? NO_BUDGET);
    return json({});
  });
}

export interface PageOptions {
  module: Module;
  sub: string;
  canEdit?: boolean;
  canManage?: boolean;
  /** The wedding's plan; Crimson, which locks no module, when left out. */
  tier?: Tier;
  pageEvent?: string;
  onPageEvent?: (eventId: string) => void;
  /** Opens the search palette, from the top bar and the phone's More menu. */
  onSearch?: () => void;
  /** Help on, and what a press on it asks about. Left out, Help is closed. */
  onHelp?: (place: HostHelpPlace) => void;
}

const WEDDING: WeddingSummary = {
  id: "wed_1",
  slug: "rosa-and-viktor",
  displayName: "Rosa & Viktor",
  role: "owner",
  tier: "ivory",
  entitlements: [],
  guestCap: 1000,
};

const SESSION = {
  osnProfileId: "usr_1",
  email: "rosa@example.com",
  handle: "rosa",
  displayName: "Rosa Host",
  avatarUrl: null,
  expiresAt: "2099-01-01T00:00:00Z",
};

/** The page's top bar: the real one, the first child of `.chrome-scope`. */
export const topBar = () => document.querySelector<HTMLElement>(".chrome-scope > header")!;

export interface OrganiserPage {
  unmount: () => void;
  container: HTMLElement;
  module: () => Module;
  sub: () => string;
  setModule: (module: Module) => void;
  setSub: (sub: string) => void;
  setTier: (tier: Tier) => void;
}

/** Draw the page. Returns the route, its setters and the unmount. */
export function renderOrganiserPage(opts: PageOptions): OrganiserPage {
  const [module, setModule] = createSignal<Module>(opts.module);
  const [sub, setSub] = createSignal(opts.sub);
  const [tier, setTier] = createSignal<Tier>(opts.tier ?? "crimson");
  const [pageEvent, setPageEvent] = createSignal(opts.pageEvent);
  const wedding: WeddingSummary =
    opts.canManage === false ? { ...WEDDING, role: "editor" } : WEDDING;
  const result = render(() => (
    <div class="@container/frame">
      <div class="chrome-scope contents">
        <TopBar
          session={SESSION}
          wedding={wedding}
          weddings={[wedding]}
          sectionLabel="All weddings"
          onWedding={() => {}}
          onAll={() => {}}
          onSecurity={() => {}}
          onRemoveData={() => {}}
          onSignOut={() => {}}
          onOpenPalette={() => opts.onSearch?.()}
        />
        <main class={PAGE_MAIN}>
          <WithHelp on={opts.onHelp !== undefined} ask={(place) => opts.onHelp?.(place)}>
            <ModuleShell
              weddingId="wed_1"
              weddingName="Rosa & Viktor"
              weddingSlug="rosa-and-viktor"
              callerRole={wedding.role}
              canManage={opts.canManage ?? true}
              canEdit={opts.canEdit ?? true}
              module={module()}
              sub={sub()}
              onModule={(next, nextSub) => {
                setModule(next);
                setSub(nextSub ?? "");
              }}
              onSub={setSub}
              onSearch={() => opts.onSearch?.()}
              pageEvent={pageEvent()}
              onPageEvent={(id) => {
                setPageEvent(id);
                opts.onPageEvent?.(id);
              }}
              tier={tier()}
              entitlements={[]}
              guestCap={1000}
            />
          </WithHelp>
        </main>
      </div>
    </div>
  ));
  return {
    unmount: result.unmount,
    container: result.container,
    module,
    sub,
    setModule: (next) => setModule(next),
    setSub: (next) => setSub(next),
    setTier: (next) => setTier(next),
  };
}
