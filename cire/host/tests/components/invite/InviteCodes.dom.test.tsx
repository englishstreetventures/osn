import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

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

import InviteMessageCopy from "../../../src/components/invite/InviteMessageCopy";
import RemintPanel from "../../../src/components/RemintPanel";
import {
  __resetHouseholdsCache,
  hasCachedHouseholds,
  type OrganiserHouseholdRow,
} from "../../../src/lib/households-store";
import {
  authFetchMock,
  resetOrganiserMocks,
  toastError,
  toastSuccess,
} from "../../test-support/mocks";

const WEDDING_URL = "https://api.test/api/organiser/weddings/wed_1";
const SENT = 1_700_000_000_000;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const household = (
  familyId: string,
  over: Partial<OrganiserHouseholdRow> = {},
): OrganiserHouseholdRow => ({
  familyId,
  publicId: `${familyId.toUpperCase()}-OLD`,
  familyName: familyId,
  guestCount: 2,
  codeSharedAt: null,
  firstOpenedAt: null,
  deactivatedAt: null,
  ...over,
});

const HOUSEHOLDS = [
  household("sharma"),
  household("jones", { codeSharedAt: SENT }),
  household("okafor", { firstOpenedAt: SENT }),
  household("gone", { codeSharedAt: SENT, deactivatedAt: SENT }),
  household("empty", { codeSharedAt: SENT, guestCount: 0 }),
];

const reads = () =>
  authFetchMock.mock.calls
    .filter(([, init]) => (init?.method ?? "GET") === "GET")
    .map(([url]) => String(url).replace(WEDDING_URL, ""));

function serve(answers: {
  households: OrganiserHouseholdRow[] | Response | Promise<Response>;
  remint?: () => Response | Promise<Response>;
  mark?: Promise<Response>;
}) {
  authFetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url === `${WEDDING_URL}/remint`) {
      if (answers.remint) return answers.remint();
      const rows = answers.households;
      return json({ codeStyle: "simple", reminted: Array.isArray(rows) ? rows.length : 0 });
    }
    if (init?.method === "POST" && answers.mark) return answers.mark;
    if (init?.method === "POST") return json({ familyId: "sharma", codeSharedAt: SENT });
    if (url !== `${WEDDING_URL}/households`) return json([], 404);
    const rows = await answers.households;
    return rows instanceof Response ? rows.clone() : json(rows);
  });
}

function Codes(props: { panel?: boolean }) {
  const [revision, setRevision] = createSignal(0);
  const [isUnread, setUnread] = createSignal(false);
  return (
    <>
      {props.panel === false ? null : (
        <RemintPanel
          weddingId="wed_1"
          onReminted={() => setRevision((n) => n + 1)}
          isUnreadBelow={isUnread()}
        />
      )}
      <InviteMessageCopy
        weddingId="wed_1"
        weddingName="Nadia & Sam"
        weddingSlug="nadia-sam"
        canEdit
        savedLine={null}
        draftLine=""
        codesRevision={revision()}
        onUnread={setUnread}
      />
    </>
  );
}

const codes = () =>
  Array.from((screen.getByLabelText("Household") as HTMLSelectElement).options)
    .slice(1)
    .map((option) => option.textContent);
const remint = () => screen.getByRole<HTMLButtonElement>("button", { name: "Re-mint all codes" });

afterEach(() => {
  cleanup();
  resetOrganiserMocks();
  __resetHouseholdsCache();
});

const UNREAD = "Couldn't load your households. Refresh to try again.";
const REFUSED = "Could not re-mint the codes. Please try again.";
const UNSURE = "Some codes may have changed. Check them under “Invite message”, or re-mint again.";
const NEW_CODES = [household("sharma", { publicId: "SHARMA-NEW" })];
const later = () => {
  let answer!: (res: Response) => void;
  const response = new Promise<Response>((resolve) => (answer = resolve));
  return { answer, response };
};
const withClipboard = () =>
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText: async () => {} },
    configurable: true,
  });
const confirm = async () => {
  await waitFor(() => expect(remint().disabled).toBe(false));
  fireEvent.click(remint());
};
const yes = () => fireEvent.click(screen.getByRole("button", { name: "Yes, re-mint" }));

describe("RemintPanel beside InviteMessageCopy, over one list of households", () => {
  it("fills the picker and counts every household the API re-mints from one read", async () => {
    serve({ households: HOUSEHOLDS });
    render(() => <Codes />);
    await waitFor(() => expect(remint().disabled).toBe(false));
    expect(codes()).toHaveLength(3);
    expect(reads()).toEqual(["/households"]);

    fireEvent.click(remint());
    expect(screen.getByText(/4 households have already been sent their codes/)).toBeTruthy();
    expect(screen.getByText(/Re-mint all 5 household codes/)).toBeTruthy();
    yes();
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Re-minted 5 household codes"));
  });

  it("can re-mint, and warns, when every household is deactivated or has no guests", async () => {
    serve({ households: HOUSEHOLDS.slice(3) });
    render(() => <Codes />);
    await confirm();
    expect(screen.getByText(/2 households have already been sent their codes/)).toBeTruthy();
    expect(codes()).toEqual([]);
  });

  it("reads the households once more after a re-mint, for the counts and the picker", async () => {
    const answers = { households: HOUSEHOLDS };
    serve(answers);
    render(() => <Codes />);
    await confirm();
    await waitFor(() => expect(reads()).toHaveLength(2));
    answers.households = [
      household("sharma", { publicId: "SHARMA-NEW" }),
      household("jones", { publicId: "JONES-NEW", firstOpenedAt: SENT }),
    ];
    yes();

    await waitFor(() => expect(codes()).toEqual(["sharma · SHARMA-NEW", "jones · JONES-NEW"]));
    expect(reads()).toHaveLength(3);
    await confirm();
    expect(screen.getByText(/1 household has already been sent its code/)).toBeTruthy();
    expect(screen.getByText(/Re-mint all 2 household codes/)).toBeTruthy();
  });

  it("counts and marks a code sent since the households were last read", async () => {
    const answers = { households: [household("sharma")] };
    serve(answers);
    render(() => <Codes panel={false} />);
    await waitFor(() => expect(codes()).toHaveLength(1));
    cleanup();

    answers.households = [household("sharma", { codeSharedAt: SENT })];
    render(() => <Codes />);
    await confirm();
    expect(screen.getByText(/1 household has already been sent its code/)).toBeTruthy();
    await waitFor(() => expect(codes()).toEqual(["sharma · SHARMA-OLD · sent"]));
  });

  it("warns of a code copied from the message beside it, before any read answers", async () => {
    withClipboard();
    const answers: Parameters<typeof serve>[0] = { households: [household("sharma")] };
    serve(answers);
    render(() => <Codes />);
    await waitFor(() => expect(codes()).toHaveLength(1));
    fireEvent.change(screen.getByLabelText("Household"), { target: { value: "sharma" } });
    fireEvent.click(screen.getByRole("button", { name: "Copy message" }));
    await waitFor(() => expect(codes()).toEqual(["sharma · SHARMA-OLD · sent"]));

    answers.households = new Promise<Response>(() => {});
    await confirm();
    expect(screen.getByText(/1 household has already been sent its code/)).toBeTruthy();
  });

  it("reads the households again as the confirmation opens, showing the counts it has meanwhile", async () => {
    const answers: Parameters<typeof serve>[0] = { households: [household("sharma")] };
    serve(answers);
    render(() => <Codes />);
    await waitFor(() => expect(remint().disabled).toBe(false));
    let answer!: (res: Response) => void;
    answers.households = new Promise<Response>((resolve) => (answer = resolve));
    fireEvent.click(remint());
    await waitFor(() => expect(reads()).toHaveLength(2));
    expect(screen.getByText(/Re-mint 1 household code in/)).toBeTruthy();
    expect(screen.queryByText(/already been sent/)).toBeNull();

    answer(json([household("sharma", { firstOpenedAt: SENT }), household("jones")]));
    expect(await screen.findByText(/1 household has already been sent its code/)).toBeTruthy();
    expect(screen.getByText(/Re-mint all 2 household codes/)).toBeTruthy();
  });

  it.each([
    ["is refused because other codes landed", () => json({ error: "code_changed" }, 409)],
    ["breaks part way", () => json({ error: "Could not re-mint codes" }, 500)],
  ])("reads the codes again when a re-mint %s", async (_how, remintAnswer) => {
    const answers = { households: HOUSEHOLDS, remint: remintAnswer };
    serve(answers);
    render(() => <Codes />);
    await confirm();
    await waitFor(() => expect(reads()).toHaveLength(2));
    answers.households = [household("sharma", { publicId: "SHARMA-NEW" })];
    yes();

    await waitFor(() => expect(codes()).toEqual(["sharma · SHARMA-NEW"]));
    expect(toastError).toHaveBeenCalledWith(UNSURE);
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(reads()).toHaveLength(3);
  });

  it.each([400, 403, 404, 429])(
    "keeps the codes it has when a re-mint answers %i",
    async (status) => {
      serve({ households: HOUSEHOLDS, remint: () => json({ error: "refused" }, status) });
      render(() => <Codes />);
      await confirm();
      await waitFor(() => expect(reads()).toHaveLength(2));
      yes();
      await waitFor(() => expect(toastError).toHaveBeenCalledWith(REFUSED));
      await waitFor(() => expect(codes()).toHaveLength(3));
      expect(reads()).toHaveLength(2);
    },
  );

  it("offers no code when the read after a re-mint fails, and lists them once one lands", async () => {
    const answers: Parameters<typeof serve>[0] = { households: HOUSEHOLDS };
    serve(answers);
    render(() => <Codes />);
    await confirm();
    await waitFor(() => expect(reads()).toHaveLength(2));
    fireEvent.change(screen.getByLabelText("Household"), { target: { value: "sharma" } });
    answers.remint = () => json({ codeStyle: "simple", reminted: 5 });
    answers.households = json({}, 500);
    yes();

    await waitFor(() => expect(codes()).toEqual([]));
    expect(screen.getAllByText(UNREAD)).toHaveLength(1);
    expect(screen.getByTestId("invite-message-preview").textContent).toContain("[household code]");

    answers.households = [household("sharma", { publicId: "SHARMA-NEW" })];
    await confirm();
    await waitFor(() => expect(codes()).toEqual(["sharma · SHARMA-NEW"]));
    expect(screen.queryByText(UNREAD)).toBeNull();
    expect(screen.getByTestId("invite-message-preview").textContent).toContain("[household code]");
  });

  it("says why under the button when its own read fails, and still offers the codes read before", async () => {
    serve({ households: HOUSEHOLDS });
    render(() => <Codes />);
    await waitFor(() => expect(remint().disabled).toBe(false));
    expect(screen.queryByText(UNREAD)).toBeNull();
    cleanup();

    serve({ households: json({}, 500) });
    render(() => <Codes />);
    const why = await screen.findByText(UNREAD);
    expect(why.closest('[role="alert"]')).toBeTruthy();
    expect(remint().disabled).toBe(true);
    expect(codes()).toEqual([
      "sharma · SHARMA-OLD",
      "jones · JONES-OLD · sent",
      "okafor · OKAFOR-OLD",
    ]);
  });

  it("says once that the households cannot be read, on a first visit", async () => {
    serve({ households: json({}, 500) });
    render(() => <Codes />);
    const why = await screen.findByText(UNREAD);
    expect(screen.getAllByText(UNREAD)).toHaveLength(1);
    expect(screen.getByLabelText("Household").getAttribute("aria-describedby")).toBe(why.id);
    expect(remint().disabled).toBe(true);
  });

  it("warns of a code marked sent while an older read of the households was out", async () => {
    withClipboard();
    const mark = later();
    const read = later();
    const answers: Parameters<typeof serve>[0] = {
      households: [household("sharma")],
      mark: mark.response,
    };
    serve(answers);
    render(() => <Codes />);
    await waitFor(() => expect(codes()).toHaveLength(1));
    fireEvent.change(screen.getByLabelText("Household"), { target: { value: "sharma" } });
    fireEvent.click(screen.getByRole("button", { name: "Copy message" }));
    answers.households = read.response;
    await confirm();
    await waitFor(() => expect(reads()).toHaveLength(2));

    mark.answer(json({ familyId: "sharma", codeSharedAt: SENT }));
    await waitFor(() => expect(codes()).toEqual(["sharma · SHARMA-OLD · sent"]));
    read.answer(json([household("sharma"), household("jones")]));
    expect(await screen.findByText(/Re-mint all 2 household codes/)).toBeTruthy();
    expect(screen.getByText(/1 household has already been sent its code/)).toBeTruthy();
    expect(reads()).toHaveLength(2);
  });

  it("counts one code in the singular", async () => {
    serve({ households: [household("sharma")] });
    render(() => <Codes />);
    await confirm();
    expect(screen.getByText(/Re-mint 1 household code in/)).toBeTruthy();
    yes();
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Re-minted 1 household code"));
  });
});

describe("a re-mint that is never answered", () => {
  const WAIT_MS = 5_000;
  const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

  async function lose(opening?: Promise<Response>) {
    const lost = later();
    const answers: Parameters<typeof serve>[0] = {
      households: HOUSEHOLDS,
      remint: async () => {
        await lost.response;
        throw new TypeError("network down");
      },
    };
    serve(answers);
    const [panel, setPanel] = createSignal(true);
    render(() => <Codes panel={panel()} />);
    await waitFor(() => expect(remint().disabled).toBe(false));
    if (opening) answers.households = opening;
    fireEvent.click(remint());
    await waitFor(() => expect(reads()).toHaveLength(2));
    await waitFor(() => expect(hasCachedHouseholds("wed_1")).toBe(!opening));
    fireEvent.change(screen.getByLabelText("Household"), { target: { value: "sharma" } });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    yes();
    const drop = async () => {
      lost.answer(json({}));
      await pass(0);
    };
    return { answers, drop, leave: () => (setPanel(false), flush()) };
  }

  afterEach(() => void vi.useRealTimers());

  it("offers no code until a read made after a wait, and reads once more as it closes", async () => {
    const { answers, drop } = await lose();
    await drop();
    expect(toastError).toHaveBeenCalledWith(UNSURE);
    expect(codes()).toEqual([]);
    expect(screen.getByText("Checking the codes…")).toBeTruthy();
    expect(screen.getByTestId("invite-message-preview").textContent).toContain("[household code]");

    await pass(WAIT_MS - 1);
    expect(codes()).toEqual([]);
    expect(reads()).toHaveLength(2);
    await pass(1);
    expect(codes()).toHaveLength(3);
    expect(reads()).toHaveLength(3);

    answers.households = NEW_CODES;
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await pass(0);
    expect(codes()).toEqual(["sharma · SHARMA-NEW"]);
    await pass(WAIT_MS * 2);
    expect(reads()).toHaveLength(4);
  });

  it("does not read before the wait ends when it is closed and opened again meanwhile", async () => {
    const { answers, drop } = await lose();
    await drop();
    answers.households = NEW_CODES;
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await pass(0);
    fireEvent.click(remint());
    await pass(WAIT_MS - 1);
    expect(codes()).toEqual([]);
    expect(reads()).toHaveLength(2);
    await pass(1);
    expect(codes()).toEqual(["sharma · SHARMA-NEW"]);
    expect(reads()).toHaveLength(3);
  });

  it("does not make a read that was out again before the wait ends", async () => {
    const opening = later();
    const { answers, drop } = await lose(opening.response);
    await drop();
    answers.households = NEW_CODES;
    opening.answer(json(HOUSEHOLDS));
    await pass(WAIT_MS - 1);
    expect(codes()).toEqual([]);
    expect(reads()).toHaveLength(2);
    await pass(1);
    expect(codes()).toEqual(["sharma · SHARMA-NEW"]);
  });

  it("waits still when a second press is refused for a newer code", async () => {
    const { answers, drop } = await lose();
    await drop();
    answers.remint = () => json({ error: "code_changed" }, 409);
    yes();
    await pass(WAIT_MS - 1);
    expect(codes()).toEqual([]);
    expect(reads()).toHaveLength(2);
    await pass(1);
    expect(reads()).toHaveLength(3);
  });

  it.each(["before", "after"])(
    "leaves nothing running when the panel goes %s the answer is lost",
    async (when) => {
      const { drop, leave } = await lose();
      if (when === "before") leave();
      await drop();
      if (when === "after") leave();
      expect(vi.getTimerCount()).toBe(0);
      await pass(WAIT_MS * 2);
      expect(reads()).toHaveLength(2);
      expect(hasCachedHouseholds("wed_1")).toBe(false);
    },
  );

  it("offers the codes again when the panel is drawn again", async () => {
    const { answers, drop, leave } = await lose();
    await drop();
    leave();
    cleanup();
    answers.households = NEW_CODES;
    render(() => <Codes />);
    await pass(0);
    expect(codes()).toEqual(["sharma · SHARMA-NEW"]);
    expect(reads()).toHaveLength(3);
  });
});
