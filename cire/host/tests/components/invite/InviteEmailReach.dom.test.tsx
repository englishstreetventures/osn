import { cleanup, fireEvent, render, screen, within } from "@tools/solid-testing";
import { createSignal, flush, Show } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const writeText = vi.fn<(t: string) => Promise<void>>();

vi.mock("@shared/rp-auth/solid", async () => {
  const { rpAuthSolidMock } = await import("../../test-support/mocks");
  return rpAuthSolidMock();
});

vi.mock("@shared/toast", async () => {
  const { toastMock } = await import("../../test-support/mocks");
  return toastMock();
});

vi.mock("../../../src/lib/api", async () => {
  const { organiserApiMock } = await import("../../test-support/mocks");
  return organiserApiMock();
});

vi.mock("../../../src/lib/osn", () => ({ CIRE_WEB_URL: "https://guests.test" }));

import InviteEmailReach from "../../../src/components/invite/InviteEmailReach";
import InviteMessageCopy from "../../../src/components/invite/InviteMessageCopy";
import type { OrganiserHouseholdRow } from "../../../src/lib/households-store";
import { __resetHouseholdsCache, invalidateHouseholds } from "../../../src/lib/households-store";
import type { InviteEmailPreview, PreviewedHousehold } from "../../../src/lib/invite-reach";
import { CODE_CHANGED_MESSAGE } from "../../../src/lib/mark-shared";
import {
  authFetchMock,
  redirectSpy,
  resetOrganiserMocks,
  toastError,
  toastSuccess,
} from "../../test-support/mocks";

const WEDDING = "https://api.test/api/organiser/weddings/wed_1";
const LONG_ENOUGH = 1500;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function home(
  familyId: string,
  familyName: string,
  over: Partial<OrganiserHouseholdRow> = {},
): OrganiserHouseholdRow {
  return {
    familyId,
    familyName,
    publicId: `${familyName.toUpperCase()}-KITE-${familyId}`,
    guestCount: 2,
    codeSharedAt: null,
    firstOpenedAt: null,
    deactivatedAt: null,
    ...over,
  };
}

const SHARMA = home("a", "Sharma");
const JONES = home("b", "Jones");
const PATEL = home("c", "Patel", { codeSharedAt: 1_700_000_000_000 });
const HOMES = [SHARMA, JONES, PATEL];

const NOTHING_SKIPPED = {
  suppressed: 0,
  unconfirmed: 0,
  same_address: 0,
  repeat: 0,
  withdrawn: 0,
} as const;

const said = (
  familyId: string,
  state: PreviewedHousehold["state"] = "reached",
  codeReplaced = false,
): PreviewedHousehold => ({ familyId, state, codeReplaced });

const preview = (over: Partial<InviteEmailPreview> = {}): InviteEmailPreview => ({
  delivery: "on",
  addresses: 3,
  linkedAccounts: 0,
  skipped: NOTHING_SKIPPED,
  households: [said("a"), said("b"), said("c", "no_address")],
  ...over,
});

interface Server {
  homes: OrganiserHouseholdRow[] | (() => Promise<Response>);
  answer: (households: "all" | string[]) => Response | Promise<Response>;
  mark: () => Response;
}

let server: Server;
let asked: ("all" | string[])[];
let signals: (AbortSignal | null | undefined)[];

const listReads = () =>
  authFetchMock.mock.calls.filter(([url]) => url === `${WEDDING}/households`).length;
const marks = () =>
  authFetchMock.mock.calls.filter(([url]) => String(url).endsWith("/mark-shared"));

async function pass(ms: number) {
  await vi.advanceTimersByTimeAsync(ms);
  flush();
}

interface Setup {
  savedLine?: string | null;
  draftLine?: string;
  withCopy?: boolean;
}

function mount(setup: Setup = {}) {
  const [revision, setRevision] = createSignal(0);
  const [draftLine, setDraftLine] = createSignal(setup.draftLine ?? setup.savedLine ?? "");
  const submitted = vi.fn((e: Event) => e.preventDefault());
  render(() => (
    <form onSubmit={submitted}>
      <Show when={setup.withCopy}>
        <InviteMessageCopy
          weddingId="wed_1"
          weddingName="Nadia & Sam"
          weddingSlug="nadia-sam"
          canEdit
          savedLine={setup.savedLine ?? null}
          draftLine={draftLine()}
          codesRevision={revision()}
        />
      </Show>
      <InviteEmailReach
        weddingId="wed_1"
        weddingName="Nadia & Sam"
        weddingSlug="nadia-sam"
        savedLine={setup.savedLine ?? null}
        draftLine={draftLine()}
        codesRevision={revision()}
      />
    </form>
  ));
  return {
    submitted,
    remint: () => {
      invalidateHouseholds("wed_1");
      setRevision((n) => n + 1);
      flush();
    },
    type: (line: string) => {
      setDraftLine(line);
      flush();
    },
  };
}

const answer = () => screen.getByRole("region", { name: "The email would reach" });
const answerText = () => {
  const drawn = answer().cloneNode(true) as HTMLElement;
  for (const placeholder of drawn.querySelectorAll("[inert]")) placeholder.remove();
  return drawn.textContent?.replace(/\s+/g, " ") ?? "";
};
const figure = (label: string) => within(answer()).getByText(label).previousElementSibling;
const some = () => screen.getByRole("radio", { name: "Some households" });
const every = () => screen.getByRole("radio", { name: /^Every household/ });
const tick = (name: string) => screen.getByRole("checkbox", { name: new RegExp(`^${name}`) });
const click = (el: HTMLElement) => {
  fireEvent.click(el);
  flush();
};
const noAddress = () => screen.queryByRole("list", { name: /no email address$/ });
const namesIn = (list: HTMLElement | null) =>
  list
    ? within(list)
        .getAllByRole("listitem")
        .map((li) => li.querySelector("[data-household]")?.textContent)
    : [];

beforeEach(() => {
  vi.useFakeTimers();
  asked = [];
  signals = [];
  server = {
    homes: HOMES,
    answer: () => json(preview()),
    mark: () => json({ codeSharedAt: 1_800_000_000_000 }),
  };
  authFetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url === `${WEDDING}/households`) {
      return typeof server.homes === "function" ? server.homes() : json(server.homes);
    }
    if (url === `${WEDDING}/invite-email/preview` && init?.method === "POST") {
      const { households } = JSON.parse(String(init?.body)) as { households: "all" | string[] };
      asked.push(households);
      signals.push(init?.signal);
      return server.answer(households);
    }
    if (url.endsWith("/mark-shared")) return server.mark();
    throw new Error(`unexpected request to ${url}`);
  });
  writeText.mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  resetOrganiserMocks();
  __resetHouseholdsCache();
  writeText.mockReset();
});

describe("what is asked", () => {
  it("asks for every household first, in one word and once", async () => {
    mount();
    await pass(LONG_ENOUGH);

    expect(every()).toHaveProperty("checked", true);
    expect(screen.getByRole("radio", { name: "Every household (3)" })).toBeTruthy();
    expect(asked).toEqual(["all"]);
    await pass(60_000);
    expect(asked).toHaveLength(1);
  });

  it("asks nothing while no household is picked, and says to pick one", async () => {
    mount();
    await pass(LONG_ENOUGH);
    click(some());
    await pass(LONG_ENOUGH);

    expect(asked).toEqual(["all"]);
    expect(answerText()).toContain("Pick at least one household");
    expect(answerText()).not.toMatch(/\d/);
  });

  it("asks for the households ticked, and for no other", async () => {
    mount();
    await pass(LONG_ENOUGH);
    click(some());
    click(tick("Jones"));
    click(tick("Patel"));
    await pass(LONG_ENOUGH);
    expect(asked.at(-1)).toEqual(["b", "c"]);
    expect(screen.getByText("2 of 3 picked")).toBeTruthy();

    click(tick("Jones"));
    await pass(LONG_ENOUGH);
    expect(asked.at(-1)).toEqual(["c"]);

    click(every());
    await pass(LONG_ENOUGH);
    expect(asked.at(-1)).toBe("all");
    click(some());
    expect(tick("Patel")).toHaveProperty("checked", true);
  });

  it("picks all but the one unticked while every household is picked", async () => {
    mount();
    await pass(LONG_ENOUGH);
    expect(tick("Jones")).toHaveProperty("checked", true);
    expect(screen.getByText("3 of 3 picked")).toBeTruthy();

    click(tick("Jones"));
    expect(some()).toHaveProperty("checked", true);
    expect(tick("Jones")).toHaveProperty("checked", false);
    expect(screen.getByText("2 of 3 picked")).toBeTruthy();
    await pass(LONG_ENOUGH);
    expect(asked).toEqual(["all", ["a", "c"]]);
  });

  it("keeps a pick that a search hides, and picks or clears only what the search shows", async () => {
    mount();
    await pass(LONG_ENOUGH);
    click(some());
    click(tick("Jones"));
    const search = screen.getByRole("searchbox", { name: "Search households" });
    fireEvent.input(search, { target: { value: "sharma-kite" } });
    flush();
    expect(screen.queryByRole("checkbox", { name: /^Jones/ })).toBeNull();

    click(screen.getByRole("button", { name: "Pick all shown" }));
    await pass(LONG_ENOUGH);
    expect(asked.at(-1)).toEqual(["a", "b"]);

    click(screen.getByRole("button", { name: "Clear all shown" }));
    await pass(LONG_ENOUGH);
    expect(asked.at(-1)).toEqual(["b"]);

    fireEvent.input(search, { target: { value: "zzz" } });
    flush();
    expect(screen.getByText("No household matches “zzz”.")).toBeTruthy();
    fireEvent.input(search, { target: { value: "" } });
    flush();
    click(screen.getByRole("button", { name: "Pick all" }));
    expect(screen.getByText("3 of 3 picked")).toBeTruthy();
    click(screen.getByRole("button", { name: "Clear all" }));
    expect(screen.getByText("0 of 3 picked")).toBeTruthy();
  });

  it("asks nothing of a wedding with no households", async () => {
    server.homes = [];
    mount();
    await pass(LONG_ENOUGH);

    expect(asked).toEqual([]);
    expect(screen.getByText("No households to check yet.")).toBeTruthy();
    expect(screen.queryByRole("radio")).toBeNull();
  });

  it("asks nothing when the households could not be read, and says so", async () => {
    server.homes = async () => json({ error: "Internal error" }, 500);
    mount();
    await pass(LONG_ENOUGH);

    expect(asked).toEqual([]);
    expect(screen.getByText("Could not load the households. Refresh to try again.")).toBeTruthy();
  });

  it("sends one request for ticks made together", async () => {
    mount();
    await pass(LONG_ENOUGH);
    click(some());
    for (const name of ["Sharma", "Jones", "Patel"]) {
      click(tick(name));
      await pass(100);
    }
    await pass(LONG_ENOUGH);
    expect(asked).toEqual(["all", ["a", "b", "c"]]);
  });

  it("never asks more than 60 times in a minute of steady ticking", async () => {
    mount();
    await pass(LONG_ENOUGH);
    click(some());
    const before = asked.length;
    for (let i = 0; i < 120; i++) {
      click(tick("Sharma"));
      if (i === 0) click(tick("Jones"));
      await pass(500);
    }
    const inAMinute = asked.length - before;
    expect(inAMinute).toBeLessThan(60);
    expect(inAMinute).toBeGreaterThan(10);
  });
});

describe("an answer stands only for its own pick", () => {
  it("goes as the pick changes, before the next one arrives", async () => {
    mount();
    await pass(LONG_ENOUGH);
    expect(figure("addresses")?.textContent).toBe("3");

    click(some());
    expect(answerText()).not.toContain("addresses");
    click(tick("Sharma"));
    expect(answerText()).not.toMatch(/\d/);
    expect(within(answer()).getByText("Checking who the email would reach")).toBeTruthy();

    server.answer = () => json(preview({ addresses: 1, households: [said("a")] }));
    await pass(LONG_ENOUGH);
    expect(figure("address")?.textContent).toBe("1");
  });

  it("drops an answer that lands after the pick it was for has changed", async () => {
    let answerFirst!: (r: Response) => void;
    server.answer = (households) =>
      households === "all"
        ? new Promise<Response>((resolve) => (answerFirst = resolve))
        : json(preview({ addresses: 1, households: [said("a")] }));
    mount();
    await pass(LONG_ENOUGH);
    click(some());
    click(tick("Sharma"));
    expect(signals[0]?.aborted).toBe(true);
    answerFirst(json(preview({ addresses: 77 })));
    await pass(0);
    expect(answerText()).not.toContain("77");

    await pass(LONG_ENOUGH);
    expect(figure("address")?.textContent).toBe("1");
    expect(answerText()).not.toContain("77");
  });

  it("asks again after the codes are re-minted", async () => {
    const { remint } = mount({ withCopy: true });
    await pass(LONG_ENOUGH);
    server.answer = () =>
      json(preview({ households: [said("a", "reached", true), said("b"), said("c")] }));
    remint();
    expect(answerText()).not.toMatch(/\d/);
    await pass(LONG_ENOUGH);

    expect(asked).toEqual(["all", "all"]);
    expect(answerText()).toContain("1 household has a new code");
  });
});

describe("the answer", () => {
  it("counts the households and the addresses reached", async () => {
    mount();
    await pass(LONG_ENOUGH);

    expect(figure("households")?.textContent).toBe("2");
    expect(within(answer()).getByText("of 3")).toBeTruthy();
    expect(figure("addresses")?.textContent).toBe("3");
    expect(answerText()).not.toContain("linked");
    expect(answerText()).not.toContain("left out");
    expect(answerText()).not.toContain("new code");
  });

  it("counts linked accounts, and does not promise them the email", async () => {
    server.answer = () => json(preview({ linkedAccounts: 4 }));
    mount();
    await pass(LONG_ENOUGH);

    expect(figure("linked accounts")?.textContent).toBe("4");
    expect(answerText()).toContain("The email may not get to them");
  });

  it("names the households with no address, and offers a copy only where it opens an invite", async () => {
    server.homes = [
      SHARMA,
      home("d", "Empty", { guestCount: 0 }),
      home("e", "Gone", { deactivatedAt: 1_700_000_000_000 }),
      JONES,
    ];
    server.answer = () =>
      json(
        preview({
          addresses: 1,
          households: [
            said("a", "no_address"),
            said("b"),
            said("d", "no_address"),
            said("e", "withdrawn", true),
          ],
        }),
      );
    mount();
    await pass(LONG_ENOUGH);

    expect(
      screen.getByRole("heading", { name: "2 households have no email address" }),
    ).toBeTruthy();
    expect(namesIn(noAddress())).toEqual(["Sharma", "Empty"]);
    const [sharma, empty] = within(noAddress()!).getAllByRole("listitem");
    expect(within(sharma!).getByRole("button")).toBeTruthy();
    expect(within(empty!).queryByRole("button")).toBeNull();
    expect(empty!.textContent).toContain("No guests");
    const replaced = screen.getByRole("list", { name: "Households with a new code" });
    expect(namesIn(replaced)).toEqual(["Gone"]);
    expect(within(replaced).queryByRole("button")).toBeNull();
    expect(replaced.textContent).toContain("Deactivated");
  });

  it("gives every reason guests are left out, each with its count", async () => {
    server.answer = () =>
      json(
        preview({
          skipped: { suppressed: 1, unconfirmed: 2, same_address: 3, repeat: 4, withdrawn: 5 },
          households: [said("a"), said("b", "withdrawn"), said("c", "withdrawn")],
        }),
      );
    mount();
    await pass(LONG_ENOUGH);

    const list = screen.getByRole("list", { name: "15 guests are left out" });
    expect(
      within(list)
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual([
      "1 opted out: no wedding email goes to them",
      "2 unsubscribed: they must confirm first",
      "3 share an address with someone in their household, so it counts once",
      "4 are in households you sent an invite email in the last 10 minutes",
      "5 are in 2 deactivated households",
    ]);
  });

  it("explains a deactivated household that has no address", async () => {
    server.homes = [home("e", "Gone", { deactivatedAt: 1_700_000_000_000 })];
    server.answer = () => json(preview({ addresses: 0, households: [said("e", "withdrawn")] }));
    mount();
    await pass(LONG_ENOUGH);

    expect(answerText()).toContain("This household would not get an invite email.");
    const list = screen.getByRole("list", { name: "1 household is left out" });
    expect(within(list).getByRole("listitem").textContent).toBe("1 household is deactivated");
  });

  it("says plainly that nobody would be reached, with no figures", async () => {
    server.answer = () =>
      json(
        preview({
          addresses: 0,
          skipped: { ...NOTHING_SKIPPED, unconfirmed: 1 },
          households: [said("a", "skipped"), said("b", "no_address"), said("c", "no_address")],
        }),
      );
    mount();
    await pass(LONG_ENOUGH);

    expect(answerText()).toContain("None of these households would get an invite email.");
    expect(within(answer()).queryByText("addresses")).toBeNull();
    expect(screen.getByRole("list", { name: "1 guest is left out" })).toBeTruthy();
    expect(namesIn(noAddress())).toEqual(["Jones", "Patel"]);
  });

  it("marks the households whose code was replaced, and says nothing of the others' codes", async () => {
    server.answer = () =>
      json(
        preview({
          households: [said("a", "reached", true), said("b", "reached", true), said("c")],
        }),
      );
    mount();
    await pass(LONG_ENOUGH);

    expect(answerText()).toContain(
      "2 households have a new code since you last sent them an invite email. The code in that email no longer opens the invite.",
    );
    expect(namesIn(screen.getByRole("list", { name: "Households with a new code" }))).toEqual([
      "Sharma",
      "Jones",
    ]);
    expect(answerText()).not.toMatch(/current code|received|up to date/i);
  });

  it("says email is not set up, and keeps the counts and the copying", async () => {
    server.answer = () => json(preview({ delivery: "off" }));
    mount();
    await pass(LONG_ENOUGH);

    expect(answerText()).toContain("Email isn't set up yet.");
    expect(figure("addresses")?.textContent).toBe("3");
    expect(within(noAddress()!).getByRole("button")).toBeTruthy();
  });

  it("says nothing of delivery when it is on, and tells a screen reader the counts", async () => {
    server.answer = () => json(preview({ linkedAccounts: 1 }));
    mount();
    await pass(LONG_ENOUGH);

    expect(answerText()).not.toContain("set up");
    const status = within(answer())
      .getAllByRole("status")
      .map((s) => s.textContent)
      .join("");
    expect(status).toBe(
      "2 of 3 households, 3 addresses, 1 linked account. 1 household has no email address.",
    );
  });

  it("offers no send, and never says an email went or arrived", async () => {
    server.answer = () => json(preview({ linkedAccounts: 1 }));
    mount();
    await pass(LONG_ENOUGH);

    const names = screen
      .getAllByRole("button")
      .map((b) => b.getAttribute("aria-label") ?? b.textContent);
    expect(names.filter((name) => /send|email/i.test(name ?? ""))).toEqual([]);
    expect(document.body.textContent).not.toMatch(
      /will (be sent|send|get|receive|arrive)|has been sent|was sent|delivered|soon|not yet available/i,
    );
  });
});

describe("copying from the no-address list", () => {
  const patel = () => screen.getByRole("button", { name: "Copy Patel's invite message" });

  it("copies that household's own message with the saved line, and marks it sent", async () => {
    server.homes = [SHARMA, JONES, home("c", "Patel")];
    mount({ savedLine: "Come to Goa!", withCopy: true });
    await pass(LONG_ENOUGH);
    expect(noAddress()!.textContent).not.toContain("Sent");
    const picker = screen.getByLabelText("Household") as HTMLSelectElement;
    const options = () => Array.from(picker.options).map((o) => o.textContent);
    expect(options()).toContain("Patel · PATEL-KITE-c");

    click(patel());
    await pass(0);

    const text = writeText.mock.calls[0]![0];
    expect(text).toContain("Come to Goa!");
    expect(text).toContain("PATEL-KITE-c");
    expect(text).toContain("https://guests.test/cire/invite?slug=nadia-sam");
    expect(toastSuccess).toHaveBeenCalledWith("Copied Patel's invite message");
    expect(marks().map(([url]) => url)).toEqual([`${WEDDING}/families/c/mark-shared`]);
    expect(noAddress()!.textContent).toContain("Sent");
    expect(options()).toContain("Patel · PATEL-KITE-c · sent");
    await pass(LONG_ENOUGH);
    expect(asked).toEqual(["all"]);
  });

  it("holds the copy while the line is unsaved, and says which line an email would hold", async () => {
    const { type } = mount({ savedLine: "Come to Goa!" });
    await pass(LONG_ENOUGH);
    type("Come to Rome!");

    expect(patel().getAttribute("aria-disabled")).toBe("true");
    const note = document.getElementById(patel().getAttribute("aria-describedby")!);
    expect(note?.textContent).toContain("An invite email would hold the saved line.");
    click(patel());
    await pass(0);
    expect(writeText).not.toHaveBeenCalled();
    expect(figure("addresses")?.textContent).toBe("3");

    type("  Come to Goa! ");
    expect(patel().getAttribute("aria-disabled")).toBeNull();
    expect(answerText()).not.toContain("saved line");
  });

  it("says when the clipboard refuses, and marks nothing", async () => {
    writeText.mockRejectedValue(new Error("denied"));
    mount();
    await pass(LONG_ENOUGH);
    click(patel());
    await pass(0);

    expect(toastError).toHaveBeenCalledWith(
      "Couldn't copy automatically. Choose the household above and copy its message by hand.",
    );
    expect(marks()).toEqual([]);
  });

  it("reads everything again when the copied code had been replaced", async () => {
    server.mark = () => json({ error: "code_changed" }, 409);
    mount();
    await pass(LONG_ENOUGH);
    server.homes = [SHARMA, JONES, { ...PATEL, publicId: "PATEL-NEW-c" }];
    click(patel());
    await pass(LONG_ENOUGH);

    expect(toastError).toHaveBeenCalledWith(CODE_CHANGED_MESSAGE);
    expect(asked).toEqual(["all", "all"]);
    expect(noAddress()!.textContent).toContain("PATEL-NEW-c");
  });
});

describe("what goes wrong", () => {
  it.each([
    [500, "Could not check who an invite email would reach."],
    [429, "Too many tries for now. Wait a minute, then try again."],
  ])("on a %i says why, and asks again when told to", async (status, words) => {
    server.answer = () => json({ error: "no" }, status);
    mount();
    await pass(LONG_ENOUGH);
    expect(within(answer()).getByRole("alert").textContent).toContain(words);
    expect(answerText()).not.toContain("addresses");

    server.answer = () => json(preview());
    click(screen.getByRole("button", { name: "Try again" }));
    expect(within(answer()).queryByRole("alert")).toBeNull();
    await pass(LONG_ENOUGH);
    expect(figure("addresses")?.textContent).toBe("3");
  });

  it("offers a second try when no answer came at all", async () => {
    server.answer = () => Promise.reject(new TypeError("Failed to fetch"));
    mount();
    await pass(LONG_ENOUGH);
    expect(within(answer()).getByRole("alert").textContent).toContain(
      "Could not check who an invite email would reach.",
    );
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("tells someone who is no longer an editor, with nothing to retry", async () => {
    server.answer = () => json({ error: "forbidden" }, 403);
    mount();
    await pass(LONG_ENOUGH);
    expect(within(answer()).getByRole("alert").textContent).toContain(
      "Only an owner or an editor can check this.",
    );
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it.each([
    ["a 401", () => json({ error: "unauthenticated" }, 401)],
    ["an expired session", () => Promise.reject(new Error("AuthExpiredError"))],
  ])("goes to sign-in on %s, with no error drawn", async (_name, respond) => {
    server.answer = respond;
    mount();
    await pass(LONG_ENOUGH);
    expect(redirectSpy).toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("goes to sign-in when the households answer 401", async () => {
    server.homes = async () => json({ error: "unauthenticated" }, 401);
    mount();
    await pass(LONG_ENOUGH);
    expect(redirectSpy).toHaveBeenCalled();
    expect(asked).toEqual([]);
  });

  it("drops a picked household that was deleted meanwhile, and says so", async () => {
    mount();
    await pass(LONG_ENOUGH);
    click(some());
    server.answer = () => json(preview({ addresses: 1, households: [said("a")] }));
    server.homes = [SHARMA, PATEL];
    click(tick("Sharma"));
    click(tick("Jones"));
    await pass(LONG_ENOUGH);
    await pass(LONG_ENOUGH);

    expect(listReads()).toBe(2);
    expect(
      screen.getByText("1 household you picked is no longer on your guest list."),
    ).toBeTruthy();
    expect(screen.queryByRole("checkbox", { name: /^Jones/ })).toBeNull();
    expect(asked.at(-1)).toEqual(["a"]);
    expect(screen.getByText("1 of 2 picked")).toBeTruthy();

    click(tick("Patel"));
    expect(screen.queryByText(/no longer on your guest list/)).toBeNull();
  });

  it("names a household added meanwhile, reading the list again once", async () => {
    server.answer = () => {
      server.homes = [...HOMES, home("d", "Okafor")];
      return json(
        preview({ households: [said("a"), said("b"), said("c"), said("d", "no_address")] }),
      );
    };
    mount();
    await pass(LONG_ENOUGH);
    expect(namesIn(noAddress())).toEqual(["Okafor"]);
    expect(asked).toEqual(["all"]);
    expect(listReads()).toBe(2);
  });

  it("keeps Enter in the search box or on a tick from saving the invite", async () => {
    mount();
    await pass(LONG_ENOUGH);
    click(some());
    const allowed = (el: HTMLElement) => fireEvent.keyDown(el, { key: "Enter" });
    expect(allowed(screen.getByRole("searchbox", { name: "Search households" }))).toBe(false);
    expect(allowed(tick("Jones"))).toBe(false);
    expect(allowed(some())).toBe(false);
    expect(allowed(screen.getByRole("button", { name: "Pick all" }))).toBe(true);
  });

  it("submits nothing from its own buttons", async () => {
    const { submitted } = mount();
    await pass(LONG_ENOUGH);
    click(screen.getByRole("button", { name: "Copy Patel's invite message" }));
    click(some());
    click(screen.getByRole("button", { name: "Pick all" }));
    await pass(LONG_ENOUGH);
    expect(submitted).not.toHaveBeenCalled();
  });
});

describe("one of a kind, and what a second look finds", () => {
  it("shows the new code of a household after a re-mint, and copies it", async () => {
    server.answer = () =>
      json(preview({ households: [said("a", "no_address"), said("b"), said("c")] }));
    const { remint } = mount();
    await pass(LONG_ENOUGH);
    server.homes = [home("a", "Sharma", { publicId: "SHARMA-NEW-77" }), JONES, PATEL];
    remint();
    await pass(LONG_ENOUGH);

    expect(listReads()).toBe(2);
    expect(tick("Sharma").closest("label")?.textContent).toContain("SHARMA-NEW-77");
    click(screen.getByRole("button", { name: "Copy Sharma's invite message" }));
    await pass(0);
    expect(writeText.mock.calls[0]?.[0]).toContain("SHARMA-NEW-77");
  });

  it("marks only the household copied as sent", async () => {
    server.answer = () =>
      json(preview({ households: [said("a", "no_address"), said("b", "no_address")] }));
    mount();
    await pass(LONG_ENOUGH);
    click(screen.getByRole("button", { name: "Copy Sharma's invite message" }));
    await pass(0);

    const rows = within(noAddress()!).getAllByRole("listitem");
    expect(rows.map((row) => row.textContent?.includes("Sent"))).toEqual([true, false]);
  });

  it("speaks of one in the singular", async () => {
    server.answer = () =>
      json(
        preview({
          addresses: 1,
          linkedAccounts: 1,
          skipped: { ...NOTHING_SKIPPED, same_address: 1, withdrawn: 2 },
          households: [said("a", "reached", true), said("b", "no_address"), said("c", "withdrawn")],
        }),
      );
    mount();
    await pass(LONG_ENOUGH);

    expect(figure("household")?.textContent).toBe("1");
    expect(figure("address")?.textContent).toBe("1");
    expect(figure("linked account")?.textContent).toBe("1");
    expect(answerText()).toContain("since you last sent it an invite email");
    expect(answerText()).toContain("1 household has no email address");
    expect(answerText()).toContain("Copy its message by hand.");
    expect(answerText()).toContain("1 shares an address with someone in their household");
    expect(answerText()).toContain("2 are in a deactivated household");
    expect(answer().querySelector("output")?.textContent).toBe(
      "1 of 3 households, 1 address, 1 linked account. 1 household has no email address.",
    );
  });

  it("tells a screen reader nobody is reached, and names no missing address where none is", async () => {
    server.answer = () =>
      json(preview({ addresses: 0, households: [said("a", "skipped"), said("b", "skipped")] }));
    mount();
    await pass(LONG_ENOUGH);

    expect(answer().querySelector("output")?.textContent).toBe(
      "None of these households would get an invite email.",
    );
    expect(noAddress()).toBeNull();
    expect(answerText()).not.toContain("no email address");
  });

  it("asks a host to copy by hand only where a message can be copied", async () => {
    server.answer = () =>
      json(preview({ households: [said("a", "no_address"), said("b", "no_address")] }));
    mount();
    await pass(LONG_ENOUGH);
    expect(answerText()).toContain("Copy each one's message by hand.");

    cleanup();
    __resetHouseholdsCache();
    server.homes = [home("a", "Sharma", { guestCount: 0 }), home("b", "Jones", { guestCount: 0 })];
    mount();
    await pass(LONG_ENOUGH);
    expect(answerText()).toContain("2 households have no email address");
    expect(answerText()).not.toContain("by hand");
  });

  it("tries again as often as it is told to", async () => {
    server.answer = () => json({}, 500);
    mount();
    await pass(LONG_ENOUGH);
    click(screen.getByRole("button", { name: "Try again" }));
    await pass(LONG_ENOUGH);
    server.answer = () => json(preview());
    click(screen.getByRole("button", { name: "Try again" }));
    await pass(LONG_ENOUGH);

    expect(asked).toHaveLength(3);
    expect(figure("households")?.textContent).toBe("2");
  });

  it("refuses an answer it cannot read", async () => {
    server.answer = () => json({ delivery: "on" });
    mount();
    await pass(LONG_ENOUGH);
    expect(answerText()).toContain("Could not check who an invite email would reach.");
  });

  it("sends its pick as JSON", async () => {
    mount();
    await pass(LONG_ENOUGH);
    const [, init] = authFetchMock.mock.calls.find(([url]) => url.endsWith("/preview"))!;
    expect(init?.headers).toEqual({ "Content-Type": "application/json" });
  });

  it("counts several picked households that have gone, until the pick changes", async () => {
    mount();
    await pass(LONG_ENOUGH);
    click(some());
    click(screen.getByRole("button", { name: "Pick all" }));
    server.homes = [SHARMA];
    server.answer = () => json(preview({ households: [said("a")] }));
    await pass(LONG_ENOUGH);
    const line = "2 households you picked are no longer on your guest list.";
    expect(screen.getByText(line)).toBeTruthy();

    click(every());
    expect(screen.queryByText(line)).toBeNull();
  });

  it("speaks of no lost pick while every household is picked", async () => {
    server.answer = () => {
      server.homes = [SHARMA, PATEL];
      return json(preview({ households: [said("a"), said("c")] }));
    };
    mount();
    await pass(LONG_ENOUGH);
    expect(screen.getByText("2 of 2 picked")).toBeTruthy();
    expect(screen.queryByText(/you picked/)).toBeNull();
  });

  it("searches past stray spaces, and offers to pick where nothing matches", async () => {
    mount();
    await pass(LONG_ENOUGH);
    const box = screen.getByRole("searchbox", { name: "Search households" });
    fireEvent.input(box, { target: { value: "  jones " } });
    flush();
    expect(screen.getAllByRole("checkbox")).toHaveLength(1);
    fireEvent.input(box, { target: { value: "nobody" } });
    flush();
    expect(screen.getByRole("button", { name: "Pick all shown" })).toBeTruthy();
    expect(fireEvent.keyDown(box, { key: "a" })).toBe(true);
  });
});
