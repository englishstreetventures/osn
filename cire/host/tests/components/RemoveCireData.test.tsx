// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@solidjs/testing-library";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The removal screen's answers and its removal loop: what no E2E flow can
 * afford to reach (a host with enough weddings to meet the limiter, or a
 * failure part way), and an answer outliving the plan it answered.
 *
 * 1. A 429 between rounds is waited out, 60 s, and the removal carries on to
 *    the end: `onDone` once, after three calls.
 * 2. A failure after a round says part is done ("Part of your data is removed
 *    already.") and reads the plan again.
 * 3. "Delete every wedding only you own" never applies to a plan that hides
 *    it: kept from an earlier visit, or carried in memory past a failure that
 *    left one such wedding, it is dropped, and that wedding's box is the
 *    person's to tick.
 * 4. A removal cire-api could not record (503 `deletion_not_recorded`, nothing
 *    erased) asks the person to try again; it is not Musubi out of reach. A 503
 *    `unavailable`, osn-api out of reach, still says so.
 */

const { authFetch, haptic, navigateTo, isAuthExpired, redirectToLogin } = vi.hoisted(() => ({
  authFetch: vi.fn(),
  haptic: vi.fn(),
  navigateTo: vi.fn(),
  isAuthExpired: vi.fn(() => false),
  redirectToLogin: vi.fn(),
}));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  apiUrl: (path: string) => `https://api.test${path}`,
  isAuthExpired,
  redirectToLogin,
  navigateTo,
}));
vi.mock("../../src/lib/touch-feedback", () => ({ haptic }));

import RemoveCireData from "../../src/components/RemoveCireData";
import type { RemovalPlan, RemovalWedding } from "../../src/lib/account-removal";
import {
  forgetRemoval,
  keepAnswers,
  keepCode,
  keptAnswers,
  keptCode,
} from "../../src/lib/account-removal";

const sole = (weddingId: string, name: string): RemovalWedding => ({
  weddingId,
  name,
  role: "owner",
  soleOwner: true,
  deleted: false,
});
const MIA: RemovalWedding = {
  weddingId: "wed_mia",
  name: "Mia & Theo",
  role: "owner",
  soleOwner: false,
  deleted: false,
};
const plan = (owned: RemovalWedding[], confirmed: boolean): RemovalPlan => ({
  weddings: [MIA, ...owned],
  more: 0,
  openActions: owned.map((w) => ({ id: `cire:wedding:${w.weddingId}`, weddingId: w.weddingId })),
  confirmed,
});

const ROSA = sole("wed_rosa", "Rosa & Viktor");
const FOUR = [
  ROSA,
  sole("wed_kai", "Kai & Noor"),
  sole("wed_ana", "Ana & Ben"),
  sole("wed_jo", "Jo & Lee"),
];

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

/** Answers the preview from `previews` in turn (the last one again after), and each removal call in turn. */
function serve(previews: RemovalPlan[], removals: Response[]) {
  const calls = { preview: 0, remove: 0 };
  authFetch.mockImplementation(async (input: unknown) => {
    const path = String(input).replace("https://api.test", "");
    if (path === "/api/organiser/account/removal/preview") {
      const next = previews[Math.min(calls.preview, previews.length - 1)]!;
      calls.preview += 1;
      return json(next);
    }
    if (path === "/api/organiser/account") {
      const next = removals[calls.remove];
      calls.remove += 1;
      return next ?? new Promise<Response>(() => {});
    }
    return json({});
  });
  return calls;
}

function show(props: { code?: string; onDone?: () => void } = {}) {
  render(() => (
    <RemoveCireData
      code={props.code}
      canOpen={() => true}
      onOpen={() => {}}
      onCancel={() => {}}
      onDone={props.onDone ?? (() => {})}
    />
  ));
}

/** Lets every answer already given run its course, with the clock held. */
async function settle() {
  for (let i = 0; i < 20; i += 1) await vi.advanceTimersByTimeAsync(0);
}

const everythingBox = () =>
  screen.queryByRole("checkbox", { name: /Delete every wedding only you own/ });
const boxOf = (wedding: RemovalWedding) =>
  screen.getByRole<HTMLInputElement>("checkbox", { name: `Delete this wedding: ${wedding.name}` });

beforeEach(() => {
  forgetRemoval();
  authFetch.mockReset();
  haptic.mockReset();
  navigateTo.mockReset();
  isAuthExpired.mockReset().mockReturnValue(false);
  redirectToLogin.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  forgetRemoval();
});

describe("RemoveCireData's removal loop", () => {
  it("waits out a 429 between rounds, then finishes", async () => {
    const onDone = vi.fn();
    const calls = serve(
      [plan(FOUR, true)],
      [
        json({ status: "not_finished" }, 202),
        json({ error: "Too many requests" }, 429),
        json({ status: "done" }),
      ],
    );
    show({ code: "code_ok", onDone });
    expect(await screen.findByText(ROSA.name)).toBeTruthy();
    fireEvent.click(everythingBox()!);

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    fireEvent.click(screen.getByRole("button", { name: "Remove my Cire data" }));
    await settle();
    expect(calls.remove).toBe(2);
    expect(screen.getByText("Waiting a minute before the next part…")).toBeTruthy();
    expect(onDone).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(59_000);
    expect(calls.remove).toBe(2);

    await vi.advanceTimersByTimeAsync(1_000);
    await settle();
    expect(calls.remove).toBe(3);
    expect(onDone).toHaveBeenCalledOnce();
  });

  it("says part is done after a failure past a round, and reads the plan again", async () => {
    // The first round took three weddings; one is left, so the plan read
    // again no longer offers "Delete every wedding only you own".
    const calls = serve(
      [plan(FOUR, true), plan([ROSA], true)],
      [json({ status: "not_finished" }, 202), json({ error: "Internal error" }, 500)],
    );
    show({ code: "code_ok" });
    expect(await screen.findByText(ROSA.name)).toBeTruthy();
    fireEvent.click(everythingBox()!);

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    fireEvent.click(screen.getByRole("button", { name: "Remove my Cire data" }));
    await settle();
    expect(calls.remove).toBe(2);
    expect(calls.preview).toBe(2);
    // The line starts with it, after the notice's hidden "Error".
    expect(screen.getByText(/^Part of your data is removed already\./)).toBeTruthy();

    expect(everythingBox()).toBeNull();
    expect(boxOf(ROSA).checked).toBe(false);
    expect(boxOf(ROSA).disabled).toBe(false);
    expect(keptAnswers()?.deleteEverything).toBe(false);
  });

  it("asks to try again when the removal could not be recorded, not that Musubi is unreachable", async () => {
    serve([plan([ROSA], true)], [json({ error: "deletion_not_recorded" }, 503)]);
    show({ code: "code_ok" });
    expect(await screen.findByText(ROSA.name)).toBeTruthy();
    fireEvent.click(boxOf(ROSA));
    fireEvent.click(screen.getByRole("button", { name: "Remove my Cire data" }));
    expect(await screen.findByText(/Cire couldn't finish this\. Try again\./)).toBeTruthy();
    expect(screen.queryByText(/Cire can't reach Musubi/)).toBeNull();
  });

  it("says Musubi is out of reach when the removal answers 503 unavailable", async () => {
    serve([plan([ROSA], true)], [json({ error: "unavailable" }, 503)]);
    show({ code: "code_ok" });
    expect(await screen.findByText(ROSA.name)).toBeTruthy();
    fireEvent.click(boxOf(ROSA));
    fireEvent.click(screen.getByRole("button", { name: "Remove my Cire data" }));
    expect(await screen.findByText(/Cire can't reach Musubi right now\./)).toBeTruthy();
  });
});

describe("RemoveCireData and a wedding's payout account", () => {
  /** Mia & Theo, which the person owns with someone else, and whose Stripe account they hold. */
  const HELD: RemovalWedding = { ...MIA, payoutHolder: true };
  const heldPlan = (confirmed: boolean): RemovalPlan => ({
    weddings: [HELD],
    more: 0,
    openActions: [],
    confirmed,
  });
  const note = /You connected the Stripe account money gifts are paid into/;

  it("still removes on a confirmed list naming a payout account the person holds when the API agrees", async () => {
    // The list's mark can be stale: the removal is sent, and the API decides.
    const onDone = vi.fn();
    const calls = serve([heldPlan(true)], [json({ status: "done" })]);
    show({ code: "code_ok", onDone });
    expect(await screen.findByText(note)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Remove my Cire data" }));
    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
    expect(calls.remove).toBe(1);
    expect(screen.queryByText("Hand this over before you remove your data.")).toBeNull();
  });

  it("lets the person go on to Musubi from the first step, whose list holds only one profile", async () => {
    // Before confirmation the list is the signed-in profile's alone, and
    // another profile of the same account may be the other owner.
    serve([heldPlan(false)], []);
    show();
    expect(await screen.findByText(note)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Confirm on Musubi" }));
    await waitFor(() =>
      expect(
        authFetch.mock.calls.some(([url]) =>
          String(url).endsWith("/api/organiser/account/removal/confirmation"),
        ),
      ).toBe(true),
    );
    expect(screen.queryByText("Hand this over before you remove your data.")).toBeNull();
  });

  it("shows the refusal's own words when the removal finds a payout account the list did not", async () => {
    const message =
      "You connected the Stripe account that money gifts are paid into on the weddings listed. Hand it over, then remove your data again.";
    serve(
      [plan([], true), heldPlan(true)],
      [
        json(
          {
            error: "holds_payout_account",
            message,
            weddings: [{ weddingId: MIA.weddingId, name: MIA.name }],
          },
          409,
        ),
      ],
    );
    show({ code: "code_ok" });
    expect(await screen.findByText(MIA.name)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove my Cire data" }));
    expect(await screen.findByText(message)).toBeTruthy();
    // The list is read again, and the wedding says why, is marked, and its
    // way to Money gifts takes focus.
    expect(await screen.findByText(note)).toBeTruthy();
    expect(await screen.findByText("Hand this over before you remove your data.")).toBeTruthy();
    await waitFor(() => expect(document.activeElement?.textContent).toBe("Money gifts"));
  });

  it("says part is done when the refusal comes after a round", async () => {
    const message = "Hand money gifts over first, then remove your data again.";
    serve(
      [plan(FOUR, true), heldPlan(true)],
      [
        json({ status: "not_finished" }, 202),
        json({ error: "holds_payout_account", message, weddings: [] }, 409),
      ],
    );
    show({ code: "code_ok" });
    expect(await screen.findByText(ROSA.name)).toBeTruthy();
    fireEvent.click(everythingBox()!);
    fireEvent.click(screen.getByRole("button", { name: "Remove my Cire data" }));
    expect(
      await screen.findByText(`Part of your data is removed already. ${message}`),
    ).toBeTruthy();
  });

  it("links the wedding's Money gifts through the dashboard, where its tier opens them", async () => {
    serve([heldPlan(true)], []);
    const onOpen = vi.fn();
    const { unmount } = render(() => (
      <RemoveCireData
        code="code_ok"
        canOpen={() => true}
        onOpen={onOpen}
        onCancel={() => {}}
        onDone={() => {}}
      />
    ));
    const link = await screen.findByRole("link", { name: "Money gifts" });
    expect(link.getAttribute("href")).toBe(`#/w/${MIA.weddingId}/registry/settings`);
    fireEvent.click(link);
    expect(onOpen).toHaveBeenCalledWith(MIA.weddingId, "money");
    unmount();

    // Below the tier that opens the registry, the words stand alone.
    serve([heldPlan(true)], []);
    render(() => (
      <RemoveCireData
        code="code_ok"
        canOpen={() => true}
        canOpenMoney={() => false}
        onOpen={onOpen}
        onCancel={() => {}}
        onDone={() => {}}
      />
    ));
    expect(await screen.findByText(note)).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Money gifts" })).toBeNull();
  });

  it("sends the person to the profile that holds a seat this session cannot open", async () => {
    serve([heldPlan(true)], []);
    render(() => (
      <RemoveCireData
        code="code_ok"
        canOpen={() => false}
        onOpen={() => {}}
        onCancel={() => {}}
        onDone={() => {}}
      />
    ));
    expect(
      await screen.findByText(
        /To hand it over, sign in to Cire with the profile that holds this seat\./,
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Money gifts" })).toBeNull();
  });

  it("says where to hand the account over when the refusal brings no words of its own", async () => {
    serve([plan([], true), heldPlan(true)], [json({ error: "holds_payout_account" }, 409)]);
    show({ code: "code_ok" });
    expect(await screen.findByText(MIA.name)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove my Cire data" }));
    expect(
      await screen.findByText(
        /disconnect it in that wedding's Money gifts, then remove your data again\.$/,
      ),
    ).toBeTruthy();
  });
});

describe("RemoveCireData's answers", () => {
  it("drops a kept 'delete every wedding' answer on a plan that does not offer it", async () => {
    keepAnswers({ answered: [], deleteEverything: true });
    serve([plan([ROSA], false)], []);
    show();
    expect(await screen.findByText(ROSA.name)).toBeTruthy();

    expect(everythingBox()).toBeNull();
    expect(boxOf(ROSA).checked).toBe(false);
    expect(boxOf(ROSA).disabled).toBe(false);
    expect(keptAnswers()?.deleteEverything).toBe(false);
  });
});

// A guest's part of the screen: the links between their Musubi account and
// the invitations they replied to signed in. Each case names the failure it
// guards in NEW-FEAT.md (F26…F32).
describe("RemoveCireData's guest part", () => {
  const LAKE = { name: "Lake & Jun", seats: 1 };
  const SKY = { name: "Sky & Ola", seats: 2 };
  const guestPlan = (weddings: (typeof LAKE)[], confirmed: boolean) => ({
    weddings,
    more: 0,
    confirmed,
  });

  interface Call {
    readonly method: string;
    readonly path: string;
    readonly body: unknown;
  }

  /**
   * Answers by path: the host preview from `host`, the guest preview from
   * `guest` (confirmed when asked with a code), the confirmation with a
   * request id, and the guest removal from `removal` in turn.
   */
  function route(opts: {
    host: RemovalPlan;
    guest: (typeof LAKE)[];
    removal?: Response[];
    /** Answers the guest preview instead of a list. */
    guestPreview?: Response;
    /** Answers the confirmation call instead of a request id. */
    confirmation?: Response;
    /** Answers each confirmation call in turn, then a request id. */
    confirmations?: Promise<Response>[];
    /** Answers each host preview in turn, then `host`. */
    hostPreviews?: Promise<Response>[];
    /** Answers the host removal; it never answers when absent. */
    hostRemoval?: Promise<Response>;
  }) {
    const calls: Call[] = [];
    let removals = 0;
    let confirmations = 0;
    let hostPreviews = 0;
    authFetch.mockImplementation(async (input: unknown, init?: RequestInit) => {
      const path = String(input).replace("https://api.test", "");
      const body: unknown = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method: init?.method ?? "GET", path, body });
      const code = (body as { code?: string } | undefined)?.code;
      if (path === "/api/organiser/account/removal/preview") {
        const next = opts.hostPreviews?.[hostPreviews];
        hostPreviews += 1;
        return next ?? json(opts.host);
      }
      if (path === "/api/organiser/account/guest-removal/preview") {
        return opts.guestPreview ?? json(guestPlan(opts.guest, code !== undefined));
      }
      if (path === "/api/organiser/account/removal/confirmation") {
        const next = opts.confirmations?.[confirmations];
        confirmations += 1;
        return next ?? opts.confirmation ?? json({ requestId: "req_0123456789abcdef" });
      }
      if (path === "/api/organiser/account" && init?.method === "DELETE") {
        return opts.hostRemoval ?? new Promise<Response>(() => {});
      }
      if (path === "/api/organiser/account/guest-links") {
        const next = opts.removal?.[removals];
        removals += 1;
        return next ?? new Promise<Response>(() => {});
      }
      return json({ error: "not this test's" }, 500);
    });
    return calls;
  }

  const guestHeading = () => screen.queryByRole("heading", { name: "Your guest invitations" });
  const sent = (calls: Call[], method: string, path: string) =>
    calls.filter((c) => c.method === method && c.path === path);
  /** The guest part's alert, and the host part's: each is the line its own press writes. */
  const guestAlert = () =>
    within(document.querySelector<HTMLElement>("[data-guest-removal]")!).queryByRole("alert");
  const hostAlert = () =>
    within(screen.getByRole("region", { name: /^(Confirm|Remove)$/ })).queryByRole("alert");
  const UNAVAILABLE = "Cire can't reach Musubi right now. Try again in a few minutes.";
  const BOTH_FIRST =
    "Keep your Musubi account and remove your Cire data as a guest, as a host, or both. Each part says what goes. Confirm on Musubi before either removes anything.";
  const BOTH_CONFIRMED =
    "Confirmed on Musubi, so both lists cover every profile of your account. Remove your data as a guest, as a host, or both, within 5 minutes of confirming.";
  const HOST_FIRST =
    "Leave Cire as a host and keep your Musubi account. Check what happens to each wedding, answer for any that only you own, then confirm on Musubi.";
  const HINT_FIRST =
    "The invitations linked to the profile you're signed in with. Once you confirm on Musubi, this lists every profile of your account.";
  const HINT_CONFIRMED = "Every invitation linked to a profile of your Musubi account.";
  const GUEST_CONFIRM = "Confirm on Musubi to remove your guest links";
  const disabled = (name: string) =>
    screen.getByRole("button", { name }).getAttribute("aria-disabled");
  const never = () => new Promise<Response>(() => {});
  /** Lets a press's request go out, if the press sends one, before a test says none went. */
  const flush = async () => {
    for (let i = 0; i < 5; i += 1) await new Promise<void>((resolve) => setTimeout(resolve, 0));
  };
  const CONFIRMATION = "/api/organiser/account/removal/confirmation";

  it("F26: hides the guest part for a person with no guest links", async () => {
    route({ host: plan([], false), guest: [] });
    show();
    expect(await screen.findByText(MIA.name)).toBeTruthy();
    expect(guestHeading()).toBeNull();
    expect(screen.queryByRole("button", { name: /remove your guest links/ })).toBeNull();
    // The screen speaks of the host part alone.
    expect(screen.getByText(HOST_FIRST)).toBeTruthy();
    expect(screen.getByRole("heading", { name: "What happens" })).toBeTruthy();
    expect(
      screen.getByText(
        "Your Musubi account stays. So do the guest invitations linked to it and any vendor listing you claimed.",
      ),
    ).toBeTruthy();
  });

  it("F27: lists the invitations linked to the account by wedding name, with their seats", async () => {
    route({ host: plan([], false), guest: [LAKE, SKY] });
    show();
    expect(await screen.findByText(LAKE.name)).toBeTruthy();
    expect(guestHeading()).toBeTruthy();
    expect(screen.getByText(SKY.name)).toBeTruthy();
    expect(
      screen.getByText(
        (_, el) => el?.tagName === "P" && el.textContent === "Linked to 2 guests here",
      ),
    ).toBeTruthy();
    // The host part says its removal keeps them, and where to remove them.
    expect(screen.getByText(/remove those links under Your guest invitations/)).toBeTruthy();
    expect(
      screen.getByText(
        (_, el) => el?.tagName === "P" && el.textContent === "Linked to 1 guest here",
      ),
    ).toBeTruthy();
    // The heading line speaks of both parts, and nothing is left unlisted.
    expect(screen.getByText(BOTH_FIRST)).toBeTruthy();
    expect(screen.queryByText(/more invitations/)).toBeNull();
    // The part is a named region whose heading takes focus from code alone,
    // says whose links it lists, and shows its Confirm's own words.
    expect(screen.getByRole("region", { name: "Your guest invitations" })).toBeTruthy();
    expect(guestHeading()!.tabIndex).toBe(-1);
    expect(screen.getByText(HINT_FIRST)).toBeTruthy();
    expect(screen.getByRole("button", { name: GUEST_CONFIRM }).textContent).toBe(
      "Confirm on Musubi",
    );
    expect(screen.getByRole("region", { name: "What happens as a host" })).toBeTruthy();
  });

  it("F27: offers the guest removal only once the guest list itself is confirmed", async () => {
    keepCode("code_ok");
    route({
      host: plan([], true),
      guest: [LAKE],
      guestPreview: json(guestPlan([LAKE], false)),
    });
    show({ code: "code_ok" });
    expect(await screen.findByText(LAKE.name)).toBeTruthy();
    expect(screen.getByRole("button", { name: GUEST_CONFIRM })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Remove my guest links" })).toBeNull();
  });

  it("F27: a guest list in another shape lists nothing and is not confirmed", async () => {
    keepCode("code_ok");
    route({
      host: plan([], true),
      guest: [],
      guestPreview: json({ weddings: "Lake & Jun", more: "3", confirmed: "yes" }),
    });
    show({ code: "code_ok" });
    expect(await screen.findByText(MIA.name)).toBeTruthy();
    expect(guestHeading()).toBeNull();
    // Confirmed, with the host part alone.
    expect(
      screen.getByText(
        "Leave Cire as a host and keep your Musubi account. Check the list once more, now that it covers every profile of your account, then remove your data.",
      ),
    ).toBeTruthy();
  });

  it("F29: goes to Musubi from the guest part without the host's answers", async () => {
    // Four weddings only the person owns, none answered: the host's Confirm
    // would stop on them.
    const calls = route({ host: plan(FOUR, false), guest: [LAKE] });
    show();
    expect(await screen.findByText(LAKE.name)).toBeTruthy();
    // One answer given: it comes back with the person.
    fireEvent.click(boxOf(ROSA));
    // Ticking keeps the answer as it goes; empty the store so only the
    // press's own keep can put it back.
    keepAnswers({ answered: [], deleteEverything: false });
    fireEvent.click(
      screen.getByRole("button", { name: "Confirm on Musubi to remove your guest links" }),
    );
    await waitFor(() =>
      expect(navigateTo).toHaveBeenCalledWith(
        expect.stringMatching(/\/confirm\/req_0123456789abcdef$/),
      ),
    );
    expect(sent(calls, "POST", "/api/organiser/account/removal/confirmation")).toHaveLength(1);
    expect(screen.queryByText("Answer for each wedding marked above.")).toBeNull();
    expect(keptAnswers()?.answered).toEqual(["cire:wedding:wed_rosa"]);
  });

  it("F29: the host's Confirm on Musubi keeps the answers too", async () => {
    route({ host: plan(FOUR, false), guest: [LAKE] });
    show();
    expect(await screen.findByText(LAKE.name)).toBeTruthy();
    fireEvent.click(boxOf(ROSA));
    fireEvent.click(boxOf(FOUR[1]!));
    fireEvent.click(boxOf(FOUR[2]!));
    fireEvent.click(boxOf(FOUR[3]!));
    // Ticking keeps the answers as it goes; empty the store so only the
    // press's own keep can put them back.
    keepAnswers({ answered: [], deleteEverything: false });
    fireEvent.click(screen.getByRole("button", { name: "Confirm on Musubi" }));
    await waitFor(() =>
      expect(navigateTo).toHaveBeenCalledWith(
        expect.stringMatching(/\/confirm\/req_0123456789abcdef$/),
      ),
    );
    expect(keptAnswers()?.answered.toSorted()).toEqual([
      "cire:wedding:wed_ana",
      "cire:wedding:wed_jo",
      "cire:wedding:wed_kai",
      "cire:wedding:wed_rosa",
    ]);
  });

  it("F28, F30: back from Musubi, the guest Remove sends the guest removal alone, then forgets the code and stays", async () => {
    const onDone = vi.fn();
    keepAnswers({ answered: ["cire:wedding:wed_rosa"], deleteEverything: false });
    // Kept as the portal keeps it on arrival (`lib/removal-code.ts`).
    keepCode("code_ok");
    const calls = route({
      host: plan([ROSA], true),
      guest: [LAKE],
      removal: [json({ removedLinks: 1, clearedReplies: 1 })],
    });
    show({ code: "code_ok", onDone });
    expect(await screen.findByText(LAKE.name)).toBeTruthy();
    // A host who is also a guest: each part has its own Remove.
    expect(screen.getByRole("button", { name: "Remove my Cire data" })).toBeTruthy();
    expect(screen.getByText(BOTH_CONFIRMED)).toBeTruthy();
    expect(screen.getByText(HINT_CONFIRMED)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Remove my guest links" }));

    expect(await screen.findByText(/Your guest links are removed\./)).toBeTruthy();
    // Focus moves to the heading, where a screen reader reads the note.
    await waitFor(() => expect(document.activeElement).toBe(guestHeading()));
    expect(sent(calls, "DELETE", "/api/organiser/account/guest-links")).toEqual([
      {
        method: "DELETE",
        path: "/api/organiser/account/guest-links",
        body: { code: "code_ok" },
      },
    ]);
    expect(sent(calls, "DELETE", "/api/organiser/account")).toEqual([]);
    expect(onDone).not.toHaveBeenCalled();
    expect(keptCode()).toBeNull();
    // The host's answers wait for its own confirmation.
    expect(keptAnswers()?.answered).toEqual(["cire:wedding:wed_rosa"]);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Confirm on Musubi" })).toBeTruthy(),
    );
    expect(screen.queryByText(LAKE.name)).toBeNull();
    // The host part no longer speaks of guest links: none are left.
    expect(
      screen.getByText("Your Musubi account stays, and so does any vendor listing you claimed."),
    ).toBeTruthy();
    expect(screen.queryByText(/guest invitations linked to it/)).toBeNull();
    // Back at the first step, the lines speak of the host part alone.
    expect(screen.getByText(HOST_FIRST)).toBeTruthy();
    expect(screen.queryByText(HINT_CONFIRMED)).toBeNull();
    // The host part reads its plan again; the guest list, just emptied,
    // is not asked for again.
    expect(sent(calls, "POST", "/api/organiser/account/removal/preview")).toHaveLength(2);
    expect(sent(calls, "POST", "/api/organiser/account/guest-removal/preview")).toHaveLength(1);
  });

  it("F31: a failed guest removal shows its words and keeps the list", async () => {
    const calls = route({
      host: plan([], true),
      guest: [LAKE],
      removal: [json({ error: "Internal error" }, 500)],
    });
    keepCode("code_ok");
    show({ code: "code_ok" });
    expect(await screen.findByText(LAKE.name)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove my guest links" }));
    expect(await screen.findByText("Cire couldn't finish this. Try again.")).toBeTruthy();
    expect(guestAlert()?.textContent).toMatch(/^Error: /);
    expect(screen.getByText(LAKE.name)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Remove my guest links" })).toBeTruthy();
    expect(keptCode()).toBe("code_ok");
    // The confirmation still holds, so neither list is read again.
    expect(sent(calls, "POST", "/api/organiser/account/removal/preview")).toHaveLength(1);
    expect(sent(calls, "POST", "/api/organiser/account/guest-removal/preview")).toHaveLength(1);
    // Pressed again, the old line goes while the removal runs.
    fireEvent.click(screen.getByRole("button", { name: "Remove my guest links" }));
    expect(await screen.findByRole("button", { name: "Removing…" })).toBeTruthy();
    expect(guestAlert()).toBeNull();
  });

  it("F34: a confirmation refused for a lapsed sign-in goes to sign-in, with no line", async () => {
    isAuthExpired.mockReturnValue(true);
    route({
      host: plan([], false),
      guest: [LAKE],
      confirmations: [Promise.resolve(json({ error: "Unauthorized" }, 401))],
    });
    show();
    expect(await screen.findByText(LAKE.name)).toBeTruthy();
    isAuthExpired.mockClear();
    fireEvent.click(screen.getByRole("button", { name: GUEST_CONFIRM }));
    await waitFor(() => expect(redirectToLogin).toHaveBeenCalledTimes(1));
    expect(guestAlert()).toBeNull();
    expect(navigateTo).not.toHaveBeenCalled();
  });

  it("F32: a confirmation the guest removal no longer takes is dropped, back to the first step", async () => {
    const calls = route({
      host: plan([], true),
      guest: [LAKE],
      removal: [json({ error: "confirmation_required" }, 403)],
    });
    keepCode("code_ok");
    show({ code: "code_ok" });
    expect(await screen.findByText(LAKE.name)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove my guest links" }));
    expect(await screen.findByText(/Your confirmation from Musubi has run out/)).toBeTruthy();
    expect(guestAlert()?.textContent).toMatch(/^Warning: /);
    expect(keptCode()).toBeNull();
    expect(
      await screen.findByRole("button", { name: "Confirm on Musubi to remove your guest links" }),
    ).toBeTruthy();
    // The list is read again without the dropped code.
    expect(
      sent(calls, "POST", "/api/organiser/account/guest-removal/preview").at(-1)?.body,
    ).toEqual({});
  });

  it("F33: a guest preview that cannot load fails the whole screen, host part included", async () => {
    route({
      host: plan([], false),
      guest: [],
      guestPreview: json({ error: "unavailable" }, 503),
    });
    show();
    expect(
      await screen.findByText(
        "Cire can't reach Musubi right now, so it can't check your weddings. Try again in a few minutes.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText(MIA.name)).toBeNull();
    expect(guestHeading()).toBeNull();
  });

  it("F34: a refused confirmation from the guest part stays on the screen, in the guest part alone", async () => {
    route({
      host: plan([], false),
      guest: [LAKE],
      confirmation: json({ error: "unavailable" }, 503),
    });
    show();
    expect(await screen.findByText(LAKE.name)).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "Confirm on Musubi to remove your guest links" }),
    );
    expect(await screen.findByText(UNAVAILABLE)).toBeTruthy();
    expect(guestAlert()?.textContent).toBe(`Error: ${UNAVAILABLE}`);
    expect(hostAlert()).toBeNull();
    expect(navigateTo).not.toHaveBeenCalled();
    // Nothing is left busy: both parts' Confirm buttons take a press.
    expect(
      screen
        .getByRole("button", { name: "Confirm on Musubi to remove your guest links" })
        .getAttribute("aria-disabled"),
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: "Confirm on Musubi" }).getAttribute("aria-disabled"),
    ).toBeNull();
  });

  it("F34: a refused confirmation from the host part stays on the screen, in the host part alone", async () => {
    route({
      host: plan([], false),
      guest: [LAKE],
      confirmation: json({ error: "unavailable" }, 503),
    });
    show();
    expect(await screen.findByText(LAKE.name)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Confirm on Musubi" }));
    expect(await screen.findByText(UNAVAILABLE)).toBeTruthy();
    expect(hostAlert()?.textContent).toBe(`Error: ${UNAVAILABLE}`);
    expect(guestAlert()).toBeNull();
    expect(navigateTo).not.toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: "Confirm on Musubi" }).getAttribute("aria-disabled"),
    ).toBeNull();
  });

  it("F35: while the guest removal is pending, a second press on either part sends nothing", async () => {
    keepCode("code_ok");
    // The guest removal never answers, and the host list asks for no answer,
    // so nothing but the screen's own state stands between a press and a request.
    const calls = route({ host: plan([], true), guest: [LAKE] });
    show({ code: "code_ok" });
    expect(await screen.findByText(LAKE.name)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Remove my guest links" }));
    await waitFor(() =>
      expect(sent(calls, "DELETE", "/api/organiser/account/guest-links")).toHaveLength(1),
    );
    const hostRemove = screen.getByRole("button", { name: "Remove my Cire data" });
    fireEvent.click(hostRemove);
    // The pressed button now reads "Removing…".
    fireEvent.click(screen.getByRole("button", { name: "Removing…" }));
    await flush();

    expect(sent(calls, "DELETE", "/api/organiser/account")).toEqual([]);
    expect(sent(calls, "DELETE", "/api/organiser/account/guest-links")).toHaveLength(1);
    expect(hostRemove.getAttribute("aria-disabled")).toBe("true");
  });

  it("F35: while either part is on its way to Musubi, the other part's Confirm takes no press", async () => {
    const first = route({
      host: plan([], false),
      guest: [LAKE],
      confirmations: [never(), never()],
    });
    show();
    expect(await screen.findByText(LAKE.name)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: GUEST_CONFIRM }));
    expect(await screen.findByRole("button", { name: "Going to Musubi…" })).toBeTruthy();
    expect(disabled("Confirm on Musubi")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Confirm on Musubi" }));
    await flush();
    expect(sent(first, "POST", CONFIRMATION)).toHaveLength(1);
    cleanup();

    const second = route({
      host: plan([], false),
      guest: [LAKE],
      confirmations: [never(), never()],
    });
    show();
    expect(await screen.findByText(LAKE.name)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Confirm on Musubi" }));
    await waitFor(() => expect(disabled(GUEST_CONFIRM)).toBe("true"));
    fireEvent.click(screen.getByRole("button", { name: GUEST_CONFIRM }));
    await flush();
    expect(sent(second, "POST", CONFIRMATION)).toHaveLength(1);
  });

  it("F35: while the host removal is pending, the guest Remove takes no press", async () => {
    keepCode("code_ok");
    const calls = route({ host: plan([], true), guest: [LAKE], hostRemoval: never() });
    show({ code: "code_ok" });
    expect(await screen.findByText(LAKE.name)).toBeTruthy();
    expect(disabled("Remove my guest links")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Remove my Cire data" }));
    await waitFor(() => expect(disabled("Remove my guest links")).toBe("true"));
    fireEvent.click(screen.getByRole("button", { name: "Remove my guest links" }));
    await flush();
    expect(sent(calls, "DELETE", "/api/organiser/account/guest-links")).toEqual([]);
  });

  it("F35: while the lists load again after a host refusal, neither Remove takes a press", async () => {
    keepCode("code_ok");
    const calls = route({
      host: plan([], true),
      guest: [LAKE],
      hostRemoval: Promise.resolve(
        json(
          { error: "holds_payout_account", message: "Hand over the payout account.", weddings: [] },
          409,
        ),
      ),
      // The first load answers; the one after the refusal does not.
      hostPreviews: [Promise.resolve(json(plan([], true))), never()],
    });
    show({ code: "code_ok" });
    expect(await screen.findByText(LAKE.name)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove my Cire data" }));
    expect(await screen.findByText(/Hand over the payout account\./)).toBeTruthy();
    // The host removal has stopped, so only the reload holds either Remove.
    expect(disabled("Remove my Cire data")).toBe("true");
    expect(disabled("Remove my guest links")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Remove my guest links" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove my Cire data" }));
    await flush();
    expect(sent(calls, "DELETE", "/api/organiser/account/guest-links")).toEqual([]);
    expect(sent(calls, "DELETE", "/api/organiser/account")).toHaveLength(1);
  });

  it("F35: while the lists load again, neither part's Confirm takes a press", async () => {
    keepCode("code_ok");
    const calls = route({
      host: plan([], true),
      guest: [LAKE],
      removal: [json({ error: "confirmation_required" }, 403)],
      // The first load answers; the one after the refusal does not.
      hostPreviews: [Promise.resolve(json(plan([], true))), never()],
    });
    show({ code: "code_ok" });
    expect(await screen.findByText(LAKE.name)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove my guest links" }));
    expect(await screen.findByRole("button", { name: GUEST_CONFIRM })).toBeTruthy();
    expect(disabled(GUEST_CONFIRM)).toBe("true");
    expect(disabled("Confirm on Musubi")).toBe("true");
    // The card stays while the lists load again.
    expect(screen.getByRole("heading", { name: "What happens as a host" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: GUEST_CONFIRM }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm on Musubi" }));
    await flush();
    expect(sent(calls, "POST", CONFIRMATION)).toEqual([]);
  });

  it("F34: after a refused confirmation, a second press asks again and the old line goes", async () => {
    for (const [press, alert] of [
      [GUEST_CONFIRM, guestAlert],
      ["Confirm on Musubi", hostAlert],
    ] as const) {
      navigateTo.mockReset();
      const calls = route({
        host: plan([], false),
        guest: [LAKE],
        confirmations: [Promise.resolve(json({ error: "unavailable" }, 503))],
      });
      show();
      expect(await screen.findByText(LAKE.name)).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: press }));
      expect(await screen.findByText(UNAVAILABLE)).toBeTruthy();

      fireEvent.click(screen.getByRole("button", { name: press }));

      await waitFor(() => expect(navigateTo).toHaveBeenCalledTimes(1));
      expect(sent(calls, "POST", "/api/organiser/account/removal/confirmation")).toHaveLength(2);
      expect(alert()).toBeNull();
      // Gone to Musubi: the pressed button stays busy, with no line under it.
      expect(screen.getByRole("button", { name: "Going to Musubi…" })).toBeTruthy();
      cleanup();
    }
  });
});
