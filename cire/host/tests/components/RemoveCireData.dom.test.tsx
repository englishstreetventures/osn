import { LEGAL_ENTITY } from "@shared/legal";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import { createSignal } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
} from "../../src/lib/removal-storage";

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

function show(
  props: {
    code?: string;
    onDone?: () => void;
    canOpen?: (weddingId: string) => boolean | undefined;
    onRetryList?: () => Promise<void>;
  } = {},
) {
  render(() => (
    <RemoveCireData
      code={props.code}
      canOpen={props.canOpen ?? (() => true)}
      onRetryList={props.onRetryList}
      onOpen={() => {}}
      onCancel={() => {}}
      onDone={props.onDone ?? (() => {})}
    />
  ));
}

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
  const HELD: RemovalWedding = { ...MIA, payoutHolder: true };
  const heldPlan = (confirmed: boolean): RemovalPlan => ({
    weddings: [HELD],
    more: 0,
    openActions: [],
    confirmed,
  });
  const note = /You connected the Stripe account money gifts are paid into/;

  it("still removes on a confirmed list naming a payout account the person holds when the API agrees", async () => {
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

  it.each([
    [
      "a wedding they alone own",
      () => plan([ROSA], true),
      "Another of your Musubi profiles owns this wedding, and Cire opens with your main profile alone. To download it or add another owner, write to us at",
      "before you remove your data, and we'll move it to your main profile.",
    ],
    [
      "a Stripe account they hold",
      () => heldPlan(true),
      "You connected the Stripe account money gifts are paid into. To hand it over, write to us at",
      "before you remove your data.",
    ],
  ])(
    "asks the person to write to us about %s from another profile's seat",
    async (_, served, before, after) => {
      serve([served()], []);
      render(() => (
        <RemoveCireData
          code="code_ok"
          canOpen={() => false}
          onOpen={() => {}}
          onCancel={() => {}}
          onDone={() => {}}
        />
      ));
      const link = await screen.findByRole("link", { name: LEGAL_ENTITY.supportEmail });
      expect(link.getAttribute("href")).toBe(`mailto:${LEGAL_ENTITY.supportEmail}`);
      expect(link.closest("p")?.textContent?.trim()).toBe(
        `${before} ${LEGAL_ENTITY.supportEmail} ${after}`,
      );
      expect(screen.queryByText(/sign in to Cire with/)).toBeNull();
      expect(screen.queryByRole("link", { name: /Money gifts|Download wedding/ })).toBeNull();
    },
  );

  it("puts focus on the support address when the account is held from another profile's seat", async () => {
    serve(
      [plan([], true), heldPlan(true)],
      [json({ error: "holds_payout_account", message: "Hand it over.", weddings: [] }, 409)],
    );
    show({ code: "code_ok", canOpen: () => false });
    expect(await screen.findByText(MIA.name)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove my Cire data" }));
    expect(await screen.findByText("Hand this over before you remove your data.")).toBeTruthy();
    await waitFor(() =>
      expect(document.activeElement?.textContent).toBe(LEGAL_ENTITY.supportEmail),
    );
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

describe("RemoveCireData before it knows which weddings the person can open", () => {
  const UNCHECKED =
    "Cire couldn't check which of these weddings you can open, so their links are missing. Try again.";
  const owned = () => plan([ROSA], true);
  const mail = () => screen.queryByRole("link", { name: LEGAL_ENTITY.supportEmail });
  const download = () => screen.queryByRole("link", { name: "Download wedding" });

  it("draws the wedding's links while the list loads, and asks no one to write to us", async () => {
    serve([owned()], []);
    show({ code: "code_ok", canOpen: () => undefined });
    expect(await screen.findByText(ROSA.name)).toBeTruthy();
    expect(download()).not.toBeNull();
    expect(mail()).toBeNull();
    expect(screen.queryByText(UNCHECKED)).toBeNull();
  });

  it("says the list failed and offers it again, with no links and no word of another profile", async () => {
    serve([owned()], []);
    const [list, setList] = createSignal<"failed" | "read">("failed");
    let answer = () => {};
    const onRetryList = vi.fn(() => new Promise<void>((resolve) => (answer = resolve)));
    render(() => (
      <RemoveCireData
        code="code_ok"
        canOpen={() => (list() === "read" ? true : undefined)}
        onRetryList={list() === "failed" ? onRetryList : undefined}
        onOpen={() => {}}
        onCancel={() => {}}
        onDone={() => {}}
      />
    ));
    expect((await screen.findByText(UNCHECKED)).closest('[role="alert"]')).not.toBeNull();
    expect([mail(), download()]).toEqual([null, null]);
    expect(screen.queryByText(/Another of your Musubi profiles/)).toBeNull();

    const again = screen.getByRole("button", { name: "Try again" });
    fireEvent.click(again);
    expect(again.textContent).toBe("Checking…");
    expect(again.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(again);
    expect(onRetryList).toHaveBeenCalledTimes(1);

    answer();
    await waitFor(() => expect(again.textContent).toBe("Try again"));
    expect(screen.getByText(UNCHECKED)).toBeTruthy();
    expect(document.activeElement).not.toBe(screen.getByRole("heading", { name: "Your weddings" }));

    fireEvent.click(again);
    setList("read");
    answer();
    await waitFor(() => expect(screen.queryByText(UNCHECKED)).toBeNull());
    expect(download()).not.toBeNull();
    expect(mail()).toBeNull();
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Your weddings" })),
    );
  });

  it("says nothing of the list where no row links to a wedding", async () => {
    serve([plan([], true)], []);
    show({ code: "code_ok", canOpen: () => undefined, onRetryList: async () => {} });
    expect(await screen.findByText(MIA.name)).toBeTruthy();
    expect(screen.queryByText(UNCHECKED)).toBeNull();
  });
});

describe("RemoveCireData's answers", () => {
  it("marks 'delete every wedding' invalid while it is the answer left, past 100 weddings", async () => {
    serve(
      [
        {
          weddings: [MIA, ROSA],
          more: 140,
          openActions: [{ id: "cire:weddings:all", weddingId: null }],
          confirmed: false,
        },
      ],
      [],
    );
    show();
    const box = await screen.findByRole("checkbox", { name: /Delete every wedding only you own/ });
    expect(box.getAttribute("aria-invalid")).not.toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "Confirm on Musubi" }));
    expect(await screen.findByText("Tick this to go on, or add another owner first.")).toBeTruthy();
    expect(box.getAttribute("aria-invalid")).toBe("true");

    fireEvent.click(box);
    await waitFor(() => expect(box.getAttribute("aria-invalid")).not.toBe("true"));
  });

  it("marks a wedding's box invalid while its answer is missing, and clears it once ticked", async () => {
    serve([plan([ROSA], false)], []);
    show();
    const box = await waitFor(() => boxOf(ROSA));
    expect(box.getAttribute("aria-invalid")).not.toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "Confirm on Musubi" }));
    expect(await screen.findByText("Tick this to go on, or add another owner first.")).toBeTruthy();
    expect(box.getAttribute("aria-invalid")).toBe("true");

    fireEvent.click(box);
    await waitFor(() => expect(box.getAttribute("aria-invalid")).not.toBe("true"));
  });

  it("says to write to us on an unanswered wedding another profile owns", async () => {
    serve([plan([ROSA, FOUR[1]!], true)], []);
    show({ code: "code_ok", canOpen: (id) => id === ROSA.weddingId });
    await waitFor(() => boxOf(ROSA));
    fireEvent.click(screen.getByRole("button", { name: "Remove my Cire data" }));
    const errorOn = (wedding: RemovalWedding) =>
      within(boxOf(wedding).closest("li")!).getByText(/^Tick this to go on/).textContent;
    await waitFor(() =>
      expect([ROSA, FOUR[1]!].map(errorOn)).toEqual([
        "Tick this to go on, or add another owner first.",
        "Tick this to go on, or write to us first.",
      ]),
    );
  });

  it("keeps each click's answers as the screen shows them, with no trip to Musubi", async () => {
    const ROSA_ACTION = `cire:wedding:${ROSA.weddingId}`;
    serve([plan([ROSA, FOUR[1]!], false)], []);
    show();
    const rosa = await waitFor(() => boxOf(ROSA));
    const all = () => everythingBox() as HTMLInputElement;
    const onScreen = () => [rosa.checked, all().checked];

    fireEvent.click(rosa);
    expect(onScreen()).toEqual([true, false]);
    expect(keptAnswers()).toEqual({ answered: [ROSA_ACTION], deleteEverything: false });

    fireEvent.click(all());
    expect(onScreen()).toEqual([true, true]);
    expect(keptAnswers()).toEqual({ answered: [ROSA_ACTION], deleteEverything: true });

    fireEvent.click(all());
    expect(onScreen()).toEqual([true, false]);
    expect(keptAnswers()).toEqual({ answered: [ROSA_ACTION], deleteEverything: false });

    fireEvent.click(rosa);
    expect(onScreen()).toEqual([false, false]);
    expect(keptAnswers()).toEqual({ answered: [], deleteEverything: false });
  });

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

  function route(opts: {
    host: RemovalPlan;
    guest: (typeof LAKE)[];
    removal?: Response[];
    guestPreview?: Response;
    confirmation?: Response;
    confirmations?: Promise<Response>[];
    hostPreviews?: Promise<Response>[];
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
  const HOST_CONFIRMED =
    "Leave Cire as a host and keep your Musubi account. Check the list once more, now that it covers every profile of your account, then remove your data.";
  const HINT_FIRST =
    "The invitations linked to the profile you're signed in with. Once you confirm on Musubi, this lists every profile of your account.";
  const HINT_CONFIRMED = "Every invitation linked to a profile of your Musubi account.";
  const GUEST_CONFIRM = "Confirm on Musubi to remove your guest links";
  const disabled = (name: string) =>
    screen.getByRole("button", { name }).getAttribute("aria-disabled");
  const never = () => new Promise<Response>(() => {});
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
    expect(screen.getByText(/remove those links under Your guest invitations/)).toBeTruthy();
    expect(
      screen.getByText(
        (_, el) => el?.tagName === "P" && el.textContent === "Linked to 1 guest here",
      ),
    ).toBeTruthy();
    expect(screen.getByText(BOTH_FIRST)).toBeTruthy();
    expect(screen.queryByText(/more invitations/)).toBeNull();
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
    expect(
      screen.getByText(
        "Leave Cire as a host and keep your Musubi account. Check the list once more, now that it covers every profile of your account, then remove your data.",
      ),
    ).toBeTruthy();
  });

  it("F29: goes to Musubi from the guest part without the host's answers", async () => {
    const calls = route({ host: plan(FOUR, false), guest: [LAKE] });
    show();
    expect(await screen.findByText(LAKE.name)).toBeTruthy();
    fireEvent.click(boxOf(ROSA));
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

  it("F28, F30: back from Musubi, the guest Remove sends the guest removal alone, keeps the code armed, and lets host removal follow without re-confirming", async () => {
    const onDone = vi.fn();
    keepAnswers({ answered: ["cire:wedding:wed_rosa"], deleteEverything: false });
    keepCode("code_ok");
    const calls = route({
      host: plan([ROSA], true),
      guest: [LAKE],
      removal: [json({ removedLinks: 1, clearedReplies: 1 })],
      hostRemoval: Promise.resolve(json({ status: "done" })),
    });
    show({ code: "code_ok", onDone });
    expect(await screen.findByText(LAKE.name)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Remove my Cire data" })).toBeTruthy();
    expect(screen.getByText(BOTH_CONFIRMED)).toBeTruthy();
    expect(screen.getByText(HINT_CONFIRMED)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Remove my guest links" }));

    expect(await screen.findByText(/Your guest links are removed\./)).toBeTruthy();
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
    expect(keptCode()).toBe("code_ok");
    expect(keptAnswers()?.answered).toEqual(["cire:wedding:wed_rosa"]);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Remove my Cire data" })).toBeTruthy(),
    );
    expect(screen.queryByText(LAKE.name)).toBeNull();
    expect(
      screen.getByText("Your Musubi account stays, and so does any vendor listing you claimed."),
    ).toBeTruthy();
    expect(screen.queryByText(/guest invitations linked to it/)).toBeNull();
    expect(screen.getByText(HOST_CONFIRMED)).toBeTruthy();
    expect(screen.queryByText(HINT_CONFIRMED)).toBeNull();
    expect(sent(calls, "POST", "/api/organiser/account/removal/preview")).toHaveLength(1);
    expect(sent(calls, "POST", "/api/organiser/account/guest-removal/preview")).toHaveLength(1);

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Remove my Cire data" }).getAttribute("aria-disabled"),
      ).toBeNull(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Remove my Cire data" }));
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(keptCode()).toBeNull();
    expect(sent(calls, "DELETE", "/api/organiser/account")).toEqual([
      {
        method: "DELETE",
        path: "/api/organiser/account",
        body: {
          code: "code_ok",
          choices: { "cire:wedding:wed_rosa": "delete" },
          deleteEverything: false,
        },
      },
    ]);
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
    expect(sent(calls, "POST", "/api/organiser/account/removal/preview")).toHaveLength(1);
    expect(sent(calls, "POST", "/api/organiser/account/guest-removal/preview")).toHaveLength(1);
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
    const calls = route({ host: plan([], true), guest: [LAKE] });
    show({ code: "code_ok" });
    expect(await screen.findByText(LAKE.name)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Remove my guest links" }));
    await waitFor(() =>
      expect(sent(calls, "DELETE", "/api/organiser/account/guest-links")).toHaveLength(1),
    );
    const hostRemove = screen.getByRole("button", { name: "Remove my Cire data" });
    fireEvent.click(hostRemove);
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
      hostPreviews: [Promise.resolve(json(plan([], true))), never()],
    });
    show({ code: "code_ok" });
    expect(await screen.findByText(LAKE.name)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove my Cire data" }));
    expect(await screen.findByText(/Hand over the payout account\./)).toBeTruthy();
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
      hostPreviews: [Promise.resolve(json(plan([], true))), never()],
    });
    show({ code: "code_ok" });
    expect(await screen.findByText(LAKE.name)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove my guest links" }));
    expect(await screen.findByRole("button", { name: GUEST_CONFIRM })).toBeTruthy();
    expect(disabled(GUEST_CONFIRM)).toBe("true");
    expect(disabled("Confirm on Musubi")).toBe("true");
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
      expect(screen.getByRole("button", { name: "Going to Musubi…" })).toBeTruthy();
      cleanup();
    }
  });
});
