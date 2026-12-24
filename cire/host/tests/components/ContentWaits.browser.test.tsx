import type { JSX } from "@solidjs/web";
import { cleanup, render, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commands, page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({ authFetch, activeProfileId: () => "usr_me" }),
}));
vi.mock("../../src/lib/touch-feedback", () => ({
  haptic: () => {},
  hapticsAvailable: () => false,
}));
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  apiUrl: (path: string) => `https://api.test${path}`,
  isAuthExpired: () => false,
  redirectToLogin: () => {},
}));

import BudgetVendor from "../../src/components/BudgetVendor";
import ChangeHistory from "../../src/components/ChangeHistory";
import ListingAvailability from "../../src/components/ListingAvailability";
import NotesEditor from "../../src/components/NotesEditor";
import Overview from "../../src/components/Overview";
import PayoutAccountActions from "../../src/components/PayoutAccountActions";
import RemoveCireData from "../../src/components/RemoveCireData";
import RunTimeEditor from "../../src/components/RunTimeEditor";
import TaskHolders from "../../src/components/TaskHolders";
import UpgradeDialog from "../../src/components/UpgradeDialog";
import { __resetBudgetCache } from "../../src/lib/budget-store";
import { __resetEventsCache, ensureEvents } from "../../src/lib/events-store";
import { __resetGuestsCache, ensureGuestsLoaded } from "../../src/lib/guests-store";
import { __resetHostsCache, type HostSeat } from "../../src/lib/hosts-store";
import { ensureReplies } from "../../src/lib/rsvps-store";
import { ensureSettings } from "../../src/lib/settings-store";
import { __resetTasksCache, type TaskRow } from "../../src/lib/tasks-store";
import { invalidateCatalogue } from "../../src/lib/upgrade-store";
import { __resetVendorsCache, type VendorRow } from "../../src/lib/vendors-store";
import { pictureViewport } from "../test-support/picture-each";
import { lineRow, vendorRow } from "../test-support/vendor-budget-server";
import { resetViewCaches } from "../test-support/view-caches";

const W = "wed_1";
const SHOTS = "../../../../e2e-artifacts/cire-host/content-waits";
const SIZES = [
  ["desktop", 1280, 900],
  ["phone", 390, 844],
] as const;

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });

let answers: Record<string, unknown>;
let held: Array<{ path: string; answer: (response: Response) => void }>;

function answer(more: Record<string, unknown>) {
  Object.assign(answers, more);
  held = held.filter(({ path, answer: send }) => {
    const known = Object.keys(answers).find((end) => path.endsWith(end));
    if (known) send(json(answers[known]));
    return !known;
  });
}

const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));

function reset() {
  cleanup();
  resetViewCaches();
  __resetBudgetCache();
  __resetEventsCache();
  __resetGuestsCache();
  __resetTasksCache();
  __resetVendorsCache();
  invalidateCatalogue(W);
  __resetHostsCache();
  answers = {};
  held = [];
}

beforeEach(() => {
  reset();
  authFetch.mockImplementation((input: unknown) => {
    const path = String(input).split("?")[0]!;
    const known = Object.keys(answers).find((end) => path.endsWith(end));
    if (known) return Promise.resolve(json(answers[known]));
    return new Promise<Response>((resolve) => held.push({ path, answer: resolve }));
  });
});

afterEach(async () => {
  reset();
  await commands.emulateMedia({ reducedMotion: "no-preference", colorScheme: "light" });
  await frame();
  await frame();
});

function show(view: () => JSX.Element) {
  render(() => (
    <div class="@container/frame">
      <div class="chrome-scope contents">
        <main class="page-frame @container/page flex flex-col gap-8 py-8">
          <div class="@container/panel">{view()}</div>
        </main>
      </div>
    </div>
  ));
}

const TASK: TaskRow = {
  id: "task_1",
  weddingId: W,
  title: "Doors open",
  notes: null,
  timeframeBucket: "day_of",
  dueAt: null,
  status: "open",
  sortOrder: 0,
  createdAt: 0,
  completedAt: null,
  assigneeHostIds: [],
};
const tasks = (open: number, done: number) => ({
  tasks: Array.from({ length: open + done }, (_, i) => ({
    ...TASK,
    id: `task_${i}`,
    status: i < open ? "open" : "done",
  })),
});
const OVERVIEW_READS = {
  "/settings": {
    wedding: { weddingMonth: null, currency: "AUD", budgetTotalMinor: 3_000_000 },
  },
  "/rsvps": { events: [] },
  "/events": [{ id: "e_1", slug: "day", name: "The day", sortOrder: 0, startAt: null }],
  "/guests": [{ id: "g_1", familyId: "f_1", firstName: "Ada", lastName: "Alpha", events: [] }],
};
const CARD_READS = {
  "/tasks": tasks(12, 8),
  "/vendors": {
    vendors: [{ id: "v1", weddingId: W, name: "Florist", category: "florals", status: "booked" }],
  },
  "/budget": { items: [], payments: [], budgetTotalMinor: 3_000_000, currency: "AUD" },
};
const seat = (id: string): HostSeat => ({
  hostId: `h_${id}`,
  osnProfileId: `usr_${id}`,
  handle: id,
  role: "owner",
});

function Notes(props: { seats: HostSeat[] | null }) {
  return (
    <NotesEditor
      weddingId={W}
      task={TASK}
      seats={props.seats}
      seatsFailed={false}
      seatOf={() => undefined}
      viewerHostId={null}
      drafts={new Map()}
      onOpen={() => {}}
    />
  );
}

function LineVendor(props: { vendors: VendorRow[] | null }) {
  return (
    <BudgetVendor
      item={lineRow()}
      vendors={props.vendors}
      vendorsFailed={false}
      linkedTo={null}
      picked={null}
      onPick={() => {}}
      busy={false}
      saving={false}
      refusal={null}
      onSave={() => {}}
      onCancel={() => {}}
    />
  );
}

function Assign(props: { seats: HostSeat[] | null }) {
  return (
    <TaskHolders
      title="Doors open"
      open
      holders={[]}
      canAssign
      seats={props.seats}
      seatsFailed={false}
      viewerHostId={null}
      holds={() => false}
      busy={false}
      onOpen={() => {}}
      onToggle={() => {}}
    />
  );
}

interface Wait {
  name: string;
  said: string;
  open: () => Promise<unknown>;
  land: () => Promise<unknown>;
}

const WAITS: readonly Wait[] = [
  {
    name: "overview-cards",
    said: "Loading the rest of your overview…",
    open: async () => {
      Object.assign(answers, OVERVIEW_READS);
      await Promise.all([
        ensureSettings(W, authFetch),
        ensureReplies(W, authFetch),
        ensureEvents(W, authFetch),
        ensureGuestsLoaded(W, async () => (await authFetch("/guests")).json()),
      ]);
      show(() => <Overview weddingId={W} tier="crimson" canManage onNavigate={() => {}} />);
      await screen.findByText("Checklist", undefined, { timeout: 10_000 });
    },
    land: async () => {
      answer(CARD_READS);
      await screen.findByText("8 of 20 done");
    },
  },
  {
    name: "remove-data",
    said: "Checking your weddings…",
    open: async () => {
      show(() => (
        <RemoveCireData
          canOpen={() => true}
          onOpen={() => {}}
          onCancel={() => {}}
          onDone={() => {}}
        />
      ));
    },
    land: async () => {
      answer({
        "/account/removal/preview": { weddings: [], more: 0, openActions: [], confirmed: false },
        "/account/guest-removal/preview": { weddings: [], more: 0, confirmed: false },
      });
      await screen.findByText("No weddings");
    },
  },
  {
    name: "change-history",
    said: "Loading…",
    open: async () => {
      show(() => <ChangeHistory weddingId={W} />);
      await userEvent.click(screen.getByText("Change history"));
    },
    land: async () => {
      answer({ "/changes/list": { imports: [], nextCursor: null } });
      await screen.findByText("No changes yet.");
    },
  },
  {
    name: "vendor-calendar",
    said: "Loading calendar…",
    open: async () => {
      show(() => (
        <div class="max-w-md">
          <ListingAvailability weddingId={W} listingId="l_1" name="Acme Venue" events={[]} />
        </div>
      ));
    },
    land: async () => {
      answer({
        "/availability": {
          availability: {
            first: "2026-12-01",
            last: "2027-12-31",
            days: [{ date: "2027-02-05", status: "booked" }],
            events: [],
          },
        },
      });
      await screen.findByRole("grid");
    },
  },
  {
    name: "run-time-event",
    said: "Loading the events…",
    open: async () => {
      show(() => <RunTimeEditor weddingId={W} task={TASK} events={null} />);
      await userEvent.click(screen.getByRole("button"));
      await screen.findByRole("dialog");
    },
    land: async () => {
      cleanup();
      show(() => <RunTimeEditor weddingId={W} task={TASK} events={[]} />);
      await userEvent.click(screen.getByRole("button"));
      await screen.findByRole("combobox", { name: "Event" });
    },
  },
  {
    name: "task-notes",
    said: "Finding your co-hosts…",
    open: async () => {
      show(() => <Notes seats={null} />);
      await userEvent.click(screen.getByRole("button"));
      await screen.findByRole("dialog");
    },
    land: async () => {
      cleanup();
      show(() => <Notes seats={[seat("me")]} />);
      await userEvent.click(screen.getByRole("button"));
      await screen.findByRole("textbox", { name: "Notes" });
    },
  },
  {
    name: "assign-people",
    said: "Finding your co-hosts…",
    open: async () => {
      show(() => <Assign seats={null} />);
      await userEvent.click(screen.getByRole("button"));
      await screen.findByRole("dialog");
    },
    land: async () => {
      cleanup();
      show(() => <Assign seats={[seat("me"), seat("sam")]} />);
      await userEvent.click(screen.getByRole("button"));
      await screen.findByRole("option", { name: /sam/ });
    },
  },
  {
    name: "budget-line-vendor",
    said: "Loading your vendors…",
    open: async () => {
      show(() => <LineVendor vendors={null} />);
    },
    land: async () => {
      cleanup();
      show(() => <LineVendor vendors={[vendorRow()]} />);
      await screen.findByRole("combobox", { name: "Vendor" });
    },
  },
  {
    name: "upgrade-price",
    said: "Checking the price…",
    open: async () => {
      show(() => (
        <UpgradeDialog
          open
          weddingId={W}
          tier="gold"
          module="registry"
          title="Gold"
          blurb="The registry, the run sheet and up to 500 guests."
          onClose={() => {}}
        />
      ));
    },
    land: async () => {
      answer({
        "/upgrade/catalogue": {
          tier: "ivory",
          upgrades: [
            {
              tier: "gold",
              fromTier: "ivory",
              title: "Gold",
              blurb: "The registry, the run sheet and up to 500 guests.",
              amountMinor: 2900,
              currency: "aud",
            },
          ],
        },
      });
      await screen.findByText(/29\.00/);
    },
  },
  {
    name: "hand-over-owners",
    said: "Finding the wedding’s owners…",
    open: async () => {
      show(() => (
        <PayoutAccountActions
          weddingId={W}
          mode="holder"
          holderId="usr_me"
          generation={1}
          busy={false}
          onSettings={() => {}}
          onRetired={() => {}}
          onNext={() => {}}
          readSettings={async () => null}
        />
      ));
      await userEvent.click(
        screen.getByRole("button", { name: "Hand money gifts to another owner" }),
      );
    },
    land: async () => {
      answer({ "/hosts": { hosts: [seat("me"), seat("sam")] } });
      await screen.findByText(/They go to @sam/);
    },
  },
];

const placeholder = () =>
  waitFor(
    () => {
      const el = document.querySelector<HTMLElement>(".late-in");
      if (!el) throw new Error("no skeleton stands for what is on its way");
      return el;
    },
    { timeout: 10_000 },
  );

function visibleWaitingWords(): string[] {
  const found: string[] = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const text = walker.currentNode.textContent?.trim() ?? "";
    const parent = walker.currentNode.parentElement;
    if (!/^(loading|checking|finding)\b/i.test(text) || !parent) continue;
    if (parent.closest(".sr-only, [data-skeleton-outline], style, script")) continue;
    found.push(text);
  }
  return found;
}

const statuses = () =>
  [...document.querySelectorAll("output.sr-only")].map((el) => el.textContent).filter(Boolean);

describe("what is still on its way inside a view", () => {
  for (const { name, said, open, land } of WAITS) {
    it(`${name}: is drawn hollow, held 300ms, and said once out of sight`, async () => {
      await open();
      const el = await placeholder();
      expect(el.querySelector("[data-skeleton-outline][inert]")).not.toBeNull();
      expect(Number.parseFloat(getComputedStyle(el).animationDelay)).toBeGreaterThan(0);
      expect(el.closest('[aria-busy="true"]')).not.toBeNull();
      expect(visibleWaitingWords()).toEqual([]);
      expect(statuses()).toEqual([said]);
      await land();
      await waitFor(() => expect(document.querySelector(".late-in")).toBeNull());
      expect(statuses()).toEqual([]);
    });
  }

  it("keeps the wait out of the names of the Overview's cards", async () => {
    await WAITS[0]!.open();
    await placeholder();
    for (const name of ["Checklist", "Vendors", "Budget"]) {
      const card = screen.getByRole("button", { name });
      expect(card.querySelector("output")).toBeNull();
      expect(card.querySelector(".late-in")).not.toBeNull();
    }
  });

  for (const [size, width, height] of SIZES) {
    it(`stands as tall as what lands, ${size}`, async () => {
      await page.viewport(width, height);
      const tall = (el: Element) => el.getBoundingClientRect().height;
      const [cards] = WAITS;
      const price = WAITS.find((w) => w.name === "upgrade-price");
      const owners = WAITS.find((w) => w.name === "hand-over-owners");
      const card = (label: string) => tall(screen.getByText(label).closest("button")!);
      await cards!.open();
      await placeholder();
      await document.fonts.ready;
      const waiting = ["Checklist", "Vendors", "Budget"].map(card);
      await cards!.land();
      await waitFor(() => expect(document.querySelector(".late-in")).toBeNull());
      const moved = ["Checklist", "Vendors", "Budget"].filter(
        (label, i) => Math.abs(card(label) - waiting[i]!) > 2,
      );
      expect(moved).toEqual([]);
      for (const dialog of [price!, owners!]) {
        reset();
        await dialog.open();
        await placeholder();
        const box = await screen.findByRole("dialog");
        const before = tall(within(box).getByText(dialog.said).parentElement!);
        await dialog.land();
        const words = within(box).getByText(/29\.00|They go to @sam/);
        expect({ dialog: dialog.name, moved: Math.abs(tall(words) - before) > 2 }).toEqual({
          dialog: dialog.name,
          moved: false,
        });
      }
    });

    it(`holds the room of two people and of the vendor field, ${size}`, async () => {
      await page.viewport(width, height);
      const parts = [
        ["assign-people", () => screen.getByRole("dialog")],
        ["budget-line-vendor", () => screen.getByRole("form")],
      ] as const;
      for (const [name, box] of parts) {
        reset();
        const wait = WAITS.find((w) => w.name === name)!;
        const tall = () => box().offsetHeight;
        await wait.open();
        await placeholder();
        await document.fonts.ready;
        const before = tall();
        await wait.land();
        expect({ name, moved: Math.abs(tall() - before) > 2 }).toEqual({
          name,
          moved: false,
        });
      }
    });

    for (const colorScheme of ["light", "dark"] as const) {
      it(`is pictured, ${size}, ${colorScheme}`, async () => {
        await page.viewport(width, height);
        await commands.emulateMedia({ colorScheme, reducedMotion: "reduce" });
        for (const { name, open } of WAITS) {
          await open();
          await placeholder();
          for (const el of document.querySelectorAll(".late-in")) {
            for (const animation of el.getAnimations()) animation.finish();
          }
          await document.fonts.ready;
          await frame();
          expect(visibleWaitingWords()).toEqual([]);
          await pictureViewport(`${SHOTS}/${name}-${size}-${colorScheme}.png`);
          reset();
        }
      });
    }
  }
});
