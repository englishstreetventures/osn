import { render, screen, waitFor } from "@tools/solid-testing";
import { expect } from "vitest";

import OrganiserApp from "../../src/components/OrganiserApp";
import { ONBOARDING_STEPS, type OnboardingStep } from "../../src/components/setup/setup-pages";
import { __resetHostsCache } from "../../src/lib/hosts-store";
import type { WeddingSettings } from "../../src/lib/settings-store";
import type { PaidTier } from "../../src/lib/tiers";
import { type CatalogueEntry } from "../../src/lib/upgrade-api";
import { __resetUpgradeStore } from "../../src/lib/upgrade-store";
import { __resetWeddingScope } from "../../src/lib/wedding-scope";
import type { DeletedWeddingSummary, WeddingSummary } from "../../src/lib/wedding-summary";
import { resetViewCaches } from "./view-caches";

export interface Asked {
  method: string;
  /** From `/api/organiser` on, with the query. */
  path: string;
  body: unknown;
}

type Answer = () => Response | Promise<Response>;

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

export const wedding = (over: Partial<WeddingSummary> = {}): WeddingSummary => ({
  id: "wed_a",
  slug: "mia-sam",
  displayName: "Mia & Sam",
  role: "owner",
  tier: "ivory",
  entitlements: [],
  guestCap: 100,
  ...over,
});

export const inSetup = (step: OnboardingStep, over: Partial<WeddingSummary> = {}) =>
  wedding({ setup: { step }, ...over });

export const profile = (over: Partial<WeddingSettings> = {}): WeddingSettings => ({
  id: "wed_a",
  slug: "mia-sam",
  displayName: "Mia & Sam",
  country: null,
  weddingMonth: null,
  weddingDate: null,
  guestCountEstimate: null,
  currency: "AUD",
  budgetTotalMinor: null,
  rsvpDeadline: null,
  rsvpDeadlineTimezone: null,
  ...over,
});

export const offer = (tier: PaidTier, amountMinor: number): CatalogueEntry => ({
  tier,
  fromTier: "ivory",
  title: tier,
  blurb: "",
  amountMinor,
  currency: "AUD",
});

export const BOTH_PLANS = [offer("gold", 2900), offer("crimson", 5900)];

interface World {
  weddings: WeddingSummary[];
  deleted: DeletedWeddingSummary[];
  profile: WeddingSettings;
  hosts: { osnProfileId: string; handle: string; role: string }[];
  /** What is for sale; empty answers 404, as a deployment that sells nothing does. */
  upgrades: CatalogueEntry[];
  purchase: { status: string; tier: PaidTier };
}

/** cire's API as setup sees it: it keeps what it is sent, and can be told to answer once otherwise. */
export class FakeApi {
  readonly asked: Asked[] = [];
  readonly world: World;
  private readonly once: { method: string; path: RegExp; answer: Answer }[] = [];

  constructor(world: Partial<World>) {
    this.world = {
      weddings: [],
      deleted: [],
      profile: profile(),
      hosts: [{ osnProfileId: "usr_owner", handle: "mia", role: "owner" }],
      upgrades: [],
      purchase: { status: "pending", tier: "gold" },
      ...world,
    };
  }

  /** The next request that matches is answered with this, and changes nothing. */
  next(method: string, path: RegExp, answer: Answer): void {
    this.once.push({ method, path, answer });
  }

  writes(): string[] {
    return this.asked
      .filter(({ method }) => method !== "GET")
      .map(({ method, path, body }) => `${method} ${path} ${JSON.stringify(body)}`);
  }

  count(method: string, path: RegExp): number {
    return this.asked.filter((one) => one.method === method && path.test(one.path)).length;
  }

  readonly fetch = async (url: string, init?: RequestInit): Promise<Response> => {
    const method = init?.method ?? "GET";
    const path = url.slice(url.indexOf("/api/organiser") + "/api/organiser".length);
    const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    this.asked.push({ method, path, body });
    const at = this.once.findIndex((one) => one.method === method && one.path.test(path));
    if (at !== -1) return this.once.splice(at, 1)[0]!.answer();
    return this.answer(method, path, body as Record<string, unknown>);
  };

  private answer(method: string, path: string, body: Record<string, unknown>): Response {
    const { world } = this;
    if (path === "/weddings" && method === "GET") {
      return json({ weddings: world.weddings, deleted: world.deleted });
    }
    if (path === "/weddings" && method === "POST") {
      const made = inSetup("partner", {
        id: "wed_new",
        slug: "new-1",
        displayName: String(body.displayName),
      });
      world.weddings = [...world.weddings, made];
      world.profile = profile({ id: made.id, slug: made.slug, displayName: made.displayName });
      return json({ wedding: made }, 201);
    }
    const [, id, rest] = /^\/weddings\/([^/]+)(\/.*)?$/.exec(path) ?? [];
    const found = world.weddings.find((one) => one.id === id);
    if (!found) return json({ profiles: [] }, path.startsWith("/handle-search") ? 200 : 404);
    switch (`${method} ${rest}`) {
      case "GET /settings":
        return json({ wedding: world.profile });
      case "PUT /settings":
        world.profile = { ...world.profile, ...body };
        this.change(found.id, { displayName: world.profile.displayName });
        return json({ wedding: world.profile });
      case "PUT /onboarding":
        return json({ setup: this.onboard(found, body) });
      case "GET /hosts":
        return json({ hosts: world.hosts });
      case "POST /hosts": {
        const host = {
          osnProfileId: "usr_partner",
          handle: String(body.handle).slice(1),
          role: "owner",
        };
        world.hosts = [...world.hosts, host];
        return json({ host }, 201);
      }
      case "GET /upgrade/catalogue":
        return world.upgrades.length > 0
          ? json({ tier: found.tier, upgrades: world.upgrades })
          : json({}, 404);
      case "GET /upgrade/purchases/upg_1":
        if (world.purchase.status === "succeeded") {
          this.change(found.id, { tier: world.purchase.tier });
        }
        return json({ purchase: world.purchase });
      default:
        return json({}, 404);
    }
  }

  change(id: string, patch: Partial<WeddingSummary>): void {
    this.world.weddings = this.world.weddings.map((one) =>
      // oxlint-disable-next-line oxc/no-map-spread
      one.id === id ? { ...one, ...patch } : one,
    );
  }

  private onboard(found: WeddingSummary, body: Record<string, unknown>) {
    if (!found.setup) return null;
    if (body.completed === true) {
      this.change(found.id, { setup: undefined });
      return null;
    }
    const asked = body.step as OnboardingStep;
    const further = ONBOARDING_STEPS.indexOf(asked) > ONBOARDING_STEPS.indexOf(found.setup.step);
    const setup = further ? { step: asked } : found.setup;
    this.change(found.id, { setup });
    return setup;
  }
}

let current = new FakeApi({});

/** For `vi.mock("@shared/rp-auth/solid", …)`: signed in as Mia, over the open test's API. */
export async function signedInMock() {
  const { createContext, useContext } = await import("solid-js");
  const base = {
    authFetch: (url: string, init?: RequestInit) => current.fetch(url, init),
    logout: async () => {},
    refresh: async () => null,
    session: () => ({
      osnProfileId: "usr_owner",
      displayName: "Mia Chen",
      handle: "mia",
      email: null,
      avatarUrl: null,
      expiresAt: "2099-01-01T00:00:00Z",
    }),
    sessionError: () => null,
    activeProfileId: () => "usr_owner",
  };
  const AuthContext = createContext<typeof base | null>(null);
  return {
    AuthContext,
    AuthProvider: (props: { children: unknown }) => props.children,
    useAuth: () => useContext(AuthContext) ?? base,
  };
}

/** What the portal said in a toast, in order. */
export const said: { tone: string; text: unknown }[] = [];

/** For `vi.mock("@shared/toast", …)`. */
export function toastsMock() {
  const say = (tone: string) => (text: unknown) => void said.push({ tone, text });
  return {
    Toaster: () => null,
    toast: { success: say("success"), error: say("error"), info: say("info"), remove: () => {} },
    toasts: () => [],
  };
}

/** Opens the portal at `address` on a history entry of its own, over `world`. */
export function openPortal(address: string, world: Partial<World> = {}): FakeApi {
  current = new FakeApi(world);
  history.pushState(null, "", address);
  render(() => (
    <div class="@container/frame">
      <OrganiserApp />
    </div>
  ));
  return current;
}

/** Call after `cleanup()`. */
export function resetPortal(): void {
  said.length = 0;
  sessionStorage.clear();
  resetViewCaches();
  __resetHostsCache();
  __resetUpgradeStore();
  __resetWeddingScope();
  history.replaceState(null, "", "/");
}

/** The question setup shows, once it does. */
export const question = (words: string | RegExp): Promise<HTMLElement> =>
  screen.findByRole("heading", { level: 1, name: words });

export const hash = (): string => window.location.hash;

export const button = (name: string | RegExp): HTMLElement => screen.getByRole("button", { name });

export const setupIsGone = (): Promise<void> =>
  waitFor(() => expect(screen.queryByRole("heading", { level: 1 })).toBeNull());
