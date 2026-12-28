import "@testing-library/jest-dom/vitest";
import { ORGANISER_RSVP_ATTESTATION } from "@cire/dietary";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@shared/rp-auth/solid", async () => {
  const { rpAuthSolidMock } = await import("../test-support/mocks");
  return rpAuthSolidMock();
});

vi.mock("../../src/lib/api", async () => {
  const { organiserApiMock } = await import("../test-support/mocks");
  return organiserApiMock();
});

vi.mock("@shared/toast", async () => {
  const { toastMock } = await import("../test-support/mocks");
  return toastMock();
});

vi.mock("../../src/lib/rsvp-changes", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/rsvp-changes")>()),
  fetchRsvpChangeRows: async () => null,
  markRsvpChangesSeen: async () => {},
}));

import RsvpView from "../../src/components/RsvpView";
import type { AskedQuestion, HeldAnswer, ReplyRead } from "../../src/lib/record-reply";
import { deferred } from "../test-support/deferred";
import { authFetchMock, redirectSpy, resetOrganiserMocks, toastError } from "../test-support/mocks";
import { mockViewport } from "../test-support/viewport";

const MEAL: AskedQuestion = {
  id: "rqu_meal",
  kind: "meal",
  scope: "person",
  prompt: "Dinner?",
  rev: 4,
  options: [
    { id: "rqo_beef", label: "Beef" },
    { id: "rqo_fish", label: "Fish" },
  ],
};
const SONG: AskedQuestion = {
  id: "rqu_song",
  kind: "text",
  scope: "person",
  prompt: "A song?",
  rev: 2,
  options: [],
};
const BUS: AskedQuestion = {
  id: "rqu_bus",
  kind: "yes_no",
  scope: "household",
  prompt: "Bus?",
  rev: 1,
  options: [],
};
const held = (questionId: string, value: Partial<HeldAnswer>): HeldAnswer => ({
  questionId,
  guestId: questionId === BUS.id ? null : "g1",
  optionId: null,
  textValue: null,
  boolValue: null,
  optionRetired: false,
  asked: true,
  ...value,
});
const BEEF = held(MEAL.id, { optionId: "rqo_beef" });
const BY_BUS = held(BUS.id, { boolValue: true });

const ADA = {
  guestId: "g1",
  firstName: "Ada",
  lastName: "Sharma",
  familyName: "Sharma",
  familyCode: "SHARMA-WIDGET-AB3K9",
};
const PAT = {
  ...ADA,
  guestId: "g2",
  firstName: "Pat",
  lastName: "Lee",
  plusOneOf: "g1",
  plusOneOfName: "Ada Sharma",
};
const reply = (status: "attending" | "declined" | "maybe", dietary = "") => ({
  status,
  dietary,
  dietaryPresets: [] as string[],
  consentSource: "guest" as const,
});

const view = (over: object = {}) => ({
  events: [
    {
      id: "evt_1",
      name: "Reception",
      invited: 2,
      attending: 2,
      declined: 0,
      maybe: 0,
      responded: 2,
      noResponse: 0,
      guests: [
        { ...ADA, ...reply("attending") },
        { ...PAT, ...reply("attending") },
      ],
      unresponded: [],
      ...over,
    },
  ],
});

const read = (over: Partial<ReplyRead> = {}): ReplyRead => ({
  name: "Ada Sharma",
  plusOne: false,
  reply: reply("attending"),
  canAsk: true,
  questions: [MEAL, SONG, BUS],
  answers: [],
  hidden: [],
  removedBy: { declined: [], maybe: [] },
  basis: "basis-1",
  ...over,
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

type Answer = () => Response | Promise<Response>;
const ok =
  (body: unknown): Answer =>
  () =>
    json(body);
const refuse =
  (status: number, body: object): Answer =>
  () =>
    json(body, status);

const puts: { url: string; body: Record<string, unknown> }[] = [];
let lists = 0;

function serve(route: { list?: () => object; reads?: Answer[]; saves?: Answer[] }) {
  const reads = [...(route.reads ?? [ok(read())])];
  const saves = [...(route.saves ?? [])];
  const next = (queue: Answer[]) => (queue.length > 1 ? queue.shift()! : queue[0]!)();
  authFetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url.endsWith("/rsvps")) {
      lists += 1;
      return json(route.list?.() ?? view());
    }
    if (init?.method !== "PUT") return next(reads);
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    puts.push({ url, body });
    const saved = { guestId: url.split("/guests/")[1]!.split("/")[0], ...reply("attending") };
    return saves.length > 0 ? next(saves) : json({ rsvp: { ...saved, status: body.status } });
  });
}

async function open(name = "Ada Sharma") {
  render(() => <RsvpView weddingId="wed_a" canEdit />);
  const label = `Edit reply for ${name}`;
  fireEvent.click(await screen.findByRole("button", { name: label }));
}
const choose = (status: string) =>
  fireEvent.change(screen.getByLabelText("Status"), { target: { value: status } });
const save = () => fireEvent.click(screen.getByRole("button", { name: "Save reply" }));
const box = () => screen.queryByRole("checkbox", { name: /^I confirm the (guest|plus-one)/ });
const meal = () => screen.findByRole("radiogroup", { name: "Dinner?" });
const other = () => screen.getByLabelText<HTMLTextAreaElement>("Anything else");
const isChecked = (group: HTMLElement, name: string) =>
  within(group).getByRole<HTMLInputElement>("radio", { name }).checked;
const tickAndSave = () => {
  fireEvent.click(box()!);
  save();
};

let restoreViewport = () => {};

describe("recording a reply with its answers", () => {
  beforeEach(() => {
    restoreViewport = mockViewport(false);
  });
  afterEach(() => {
    vi.useRealTimers();
    cleanup();
    resetOrganiserMocks();
    restoreViewport();
    puts.length = 0;
    lists = 0;
  });

  it("takes back the ask for consent once nothing is left to consent to", async () => {
    serve({});
    await open();
    fireEvent.click(within(await meal()).getByRole("radio", { name: "Fish" }));
    save();
    await screen.findByRole("alert");
    choose("maybe");
    await waitFor(() => expect(box()).toBeNull());
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("records a meal and a household answer under one tick, which it asks for", async () => {
    serve({});
    await open();
    fireEvent.click(within(await meal()).getByRole("radio", { name: "Fish" }));
    expect(box()).not.toBeChecked();
    fireEvent.click(
      within(screen.getByRole("radiogroup", { name: "Bus?" })).getByRole("radio", { name: "No" }),
    );
    save();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Confirm the guest consented before storing dietary requirements or answers.",
    );
    expect(puts).toEqual([]);

    tickAndSave();
    await waitFor(() => expect(screen.queryByLabelText("Status")).toBeNull());
    expect(puts).toEqual([
      {
        url: "https://api.test/api/organiser/weddings/wed_a/guests/g1/rsvps/evt_1",
        body: {
          status: "attending",
          basis: "basis-1",
          answers: [
            { questionId: MEAL.id, rev: 4, optionId: "rqo_fish" },
            { questionId: BUS.id, rev: 1, boolValue: false },
          ],
          dietaryConsent: true,
          dietaryAttestation: ORGANISER_RSVP_ATTESTATION.version,
        },
      },
    ]);
  });

  it("clears an answer with no tick, and puts a cleared answer that cannot be given again back", async () => {
    const old = {
      ...BEEF,
      questionId: "rqu_old",
      asked: false,
      prompt: "Lunch?",
      retiredLabel: "Pie",
    };
    serve({ reads: [ok(read({ answers: [BEEF, old] }))] });
    await open();
    expect(isChecked(await meal(), "Beef")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Clear the answer: Dinner?" }));
    expect(isChecked(await meal(), "Beef")).toBe(false);
    expect(screen.getByText("Pie")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Clear the answer: Lunch?" }));
    fireEvent.click(screen.getByRole("button", { name: "Undo: Lunch?" }));
    expect(box()).toBeNull();
    save();
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]?.body.answers).toEqual([{ questionId: MEAL.id, clear: true }]);
  });

  it("says a stored choice is no longer on offer, and keeps it unless another is made", async () => {
    const pie = held(MEAL.id, { optionId: "rqo_pie", optionRetired: true, retiredLabel: "Pie" });
    serve({ reads: [ok(read({ answers: [pie] }))] });
    await open();
    expect(await screen.findByText(/Pie.* is no longer on offer/)).toBeVisible();
    save();
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]?.body).toEqual({ status: "attending", basis: "basis-1" });
  });

  it("keeps what was typed before the read landed, and takes the newer status under it", async () => {
    const reading = deferred<Response>();
    serve({ reads: [() => reading.promise] });
    await open();
    fireEvent.input(other(), { target: { value: "No nuts" } });
    save();
    fireEvent.click(box()!);
    expect(puts).toEqual([]);
    save();
    reading.resolve(json(read({ reply: reply("maybe", "Coeliac") })));
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]?.body).toMatchObject({ status: "maybe", dietary: "No nuts", basis: "basis-1" });
  });

  it("confirms what a no deletes before sending it, and keeps the form when told not to", async () => {
    const removedBy = { declined: ["dietary", "meal"] as const, maybe: [] };
    serve({ reads: [ok(read({ answers: [BEEF], removedBy }))] });
    await open();
    await meal();
    choose("declined");
    expect(screen.queryByLabelText("Anything else")).toBeNull();
    expect(screen.queryByRole("radiogroup", { name: "Dinner?" })).toBeNull();
    save();
    const dialog = await screen.findByRole("dialog", { name: "Record a no for Ada?" });
    expect(dialog).toHaveTextContent(
      "Recording a no for Ada deletes their dietary requirements and meal choice for Reception. This cannot be undone.",
    );
    expect(puts).toEqual([]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByLabelText<HTMLSelectElement>("Status").value).toBe("declined");
    expect(puts).toEqual([]);

    save();
    const again = await screen.findByRole("dialog");
    fireEvent.click(within(again).getByRole("button", { name: "Record the no" }));
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]?.body).toEqual({
      status: "declined",
      basis: "basis-1",
      confirmedRemoval: ["dietary", "meal"],
    });
  });

  it("shows the list a refusal carries, and confirms that one", async () => {
    serve({
      reads: [ok(read({ removedBy: { declined: ["dietary"], maybe: [] } }))],
      saves: [
        refuse(409, { error: "removal_unconfirmed", removes: ["dietary", "household_answers"] }),
        ok({ rsvp: { guestId: "g1", ...reply("declined") } }),
      ],
    });
    await open();
    await meal();
    choose("declined");
    save();
    fireEvent.click(await screen.findByRole("button", { name: "Record the no" }));
    await waitFor(() =>
      expect(screen.getByRole("dialog")).toHaveTextContent(
        "deletes their dietary requirements for Reception, and the household's answers.",
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "Record the no" }));
    await waitFor(() => expect(puts).toHaveLength(2));
    expect(puts[1]?.body.confirmedRemoval).toEqual(["dietary", "household_answers"]);
  });

  it("records a no that deletes nothing without asking", async () => {
    serve({});
    await open();
    await meal();
    choose("declined");
    save();
    await waitFor(() => expect(screen.queryByLabelText("Status")).toBeNull());
    expect(puts[0]?.body).toEqual({ status: "declined", basis: "basis-1" });
  });

  it("still saves a member's yes or maybe when the read fails, holds a no, and reads again", async () => {
    serve({ reads: [refuse(500, { error: "Internal error" }), ok(read())] });
    await open();
    expect(await screen.findByText(/^The questions could not be loaded/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Save reply" })).not.toHaveAttribute("aria-disabled");
    choose("declined");
    expect(screen.getByRole("button", { name: "Save reply" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    save();
    expect(screen.getByText(/A no can only be saved once the questions have loaded/)).toBeVisible();
    choose("maybe");
    save();
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]?.body).toEqual({ status: "maybe" });
    cleanup();

    serve({ reads: [refuse(500, {}), ok(read())] });
    await open();
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await meal()).toBeVisible();
    expect(screen.queryByText(/could not be loaded/)).toBeNull();
  });

  it("gives up on a read after eight seconds, and takes it late unless the host tried again", async () => {
    const slow = deferred<Response>();
    const second = deferred<Response>();
    serve({ reads: [() => slow.promise, () => second.promise] });
    render(() => <RsvpView weddingId="wed_a" canEdit />);
    const edit = await screen.findByRole("button", { name: "Edit reply for Ada Sharma" });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    fireEvent.click(edit);
    const failed = () => screen.queryByText(/^The questions could not be loaded/);
    await vi.advanceTimersByTimeAsync(7_900);
    flush();
    expect(failed()).toBeNull();
    await vi.advanceTimersByTimeAsync(200);
    flush();
    expect(failed()).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    vi.useRealTimers();
    slow.resolve(json(read({ questions: [SONG] })));
    second.resolve(json(read({ questions: [MEAL] })));
    expect(await meal()).toBeVisible();
    expect(screen.queryByLabelText("A song?")).toBeNull();
  });

  it("uses a read that lands late when the host has not tried again", async () => {
    const slow = deferred<Response>();
    serve({ reads: [() => slow.promise] });
    render(() => <RsvpView weddingId="wed_a" canEdit />);
    const edit = await screen.findByRole("button", { name: "Edit reply for Ada Sharma" });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    fireEvent.click(edit);
    await vi.advanceTimersByTimeAsync(8_100);
    vi.useRealTimers();
    slow.resolve(json(read()));
    expect(await meal()).toBeVisible();
    expect(screen.queryByText(/could not be loaded/)).toBeNull();
  });

  it.each([
    [402, { error: "payment_required" }, /^Your plan no longer includes questions/],
    [403, { error: "read_only_role" }, /^You don't have permission to record RSVPs/],
    [409, { error: "plus_one_changed" }, /^This plus-one's name has changed. Reload the page/],
    [422, { error: "consent_required" }, /^Confirm the guest consented/],
    [429, { error: "Too many requests" }, /^Too many requests. Wait a minute/],
    [500, { error: "Internal error" }, /^Could not save this RSVP/],
    [409, { error: "question_changed" }, /^The questions have changed since you opened this/],
    [422, { error: "answer_invalid" }, /^The questions have changed since you opened this/],
  ])("keeps the drafts and says why when a save is refused: %i %o", async (status, body, words) => {
    serve({ saves: [refuse(status, body)] });
    await open();
    fireEvent.click(within(await meal()).getByRole("radio", { name: "Fish" }));
    fireEvent.input(other(), { target: { value: "No nuts" } });
    tickAndSave();
    expect(await screen.findByText(words)).toBeVisible();
    expect(isChecked(await meal(), "Fish")).toBe(true);
    expect(other().value).toBe("No nuts");
    expect(screen.getByRole("button", { name: "Save reply" })).not.toHaveAttribute("aria-disabled");
  });

  it("takes the replies off the screen when a reply and the check after it are both refused", async () => {
    serve({ reads: [refuse(403, { error: "forbidden" })] });
    await open();
    expect(await screen.findByText(/^You can no longer see these replies/)).toBeVisible();
    expect(screen.queryByText(/Sharma/)).toBeNull();
  });

  it("reads again when the reply moved, names what did, and saves over it next time", async () => {
    serve({
      reads: [ok(read({ answers: [BEEF] })), ok(read({ answers: [], basis: "basis-2" }))],
      saves: [
        refuse(409, { error: "reply_changed" }),
        ok({ rsvp: { guestId: "g1", ...reply("maybe") } }),
      ],
    });
    await open();
    await meal();
    choose("maybe");
    save();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /The answer to “⁨Dinner\?⁩” changed since you opened this/,
    );
    save();
    await waitFor(() => expect(puts).toHaveLength(2));
    expect(puts[1]?.body).toEqual({ status: "maybe", basis: "basis-2" });
  });

  it("counts a save as landed when the reply moved to just what it sent", async () => {
    serve({
      reads: [ok(read()), ok(read({ reply: reply("maybe"), basis: "basis-2" }))],
      saves: [refuse(409, { error: "reply_changed" })],
    });
    await open();
    await meal();
    choose("maybe");
    save();
    await waitFor(() => expect(screen.queryByLabelText("Status")).toBeNull());
    expect(puts).toHaveLength(1);
    await waitFor(() => expect(lists).toBe(2));
  });

  it("says the guest is no longer invited, and loads the list again", async () => {
    let gone = false;
    serve({
      list: () => (gone ? view({ guests: [{ ...PAT, ...reply("attending") }] }) : view()),
      reads: [
        () => {
          gone = true;
          return json({ error: "guest_not_invited_to_event" }, 409);
        },
      ],
    });
    await open();
    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith("This guest is no longer invited to Reception."),
    );
    await waitFor(() => expect(screen.queryByText("Ada Sharma")).toBeNull());
    expect(screen.queryByLabelText("Status")).toBeNull();
    expect(screen.getByText("Pat Lee")).toBeVisible();
  });

  it("signs a host out of a read that finds no session", async () => {
    serve({ reads: [refuse(401, { error: "Unauthorized" })] });
    await open();
    await waitFor(() => expect(redirectSpy).toHaveBeenCalled());
  });

  it("stops when the plus-one is somebody else now, and loads the list again", async () => {
    const renamed = () => view({ guests: [{ ...PAT, firstName: "Kim", ...reply("attending") }] });
    serve({
      list: () => (lists > 1 ? renamed() : view()),
      reads: [ok(read({ name: "Kim Lee", plusOne: true }))],
    });
    await open("Pat Lee");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This plus-one is now Kim Lee. Close this and open their reply again.",
    );
    expect(screen.queryByRole("button", { name: "Save reply" })).toBeNull();
    expect(await screen.findByRole("button", { name: "Edit reply for Kim Lee" })).toBeVisible();
    const form = screen.getByRole("alert").closest("form")!;
    fireEvent.click(within(form).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });

  it("shows a member's new name and goes on", async () => {
    serve({ reads: [ok(read({ name: "Adaeze Sharma" }))] });
    await open();
    expect(await screen.findByText("Adaeze Sharma")).toBeVisible();
    expect(await meal()).toBeVisible();
  });

  describe("a reply that lands once another guest's form is open", () => {
    const openPat = async () => {
      fireEvent.click(screen.getByRole("button", { name: "Edit reply for Pat Lee" }));
      expect(await screen.findByRole("heading", { name: "Pat Lee" })).toBeVisible();
      await screen.findByLabelText("A song?");
      fireEvent.input(other(), { target: { value: "No nuts" } });
      other().focus();
    };
    const patKept = () => {
      expect(screen.getByRole("heading", { name: "Pat Lee" })).toBeVisible();
      expect(other().value).toBe("No nuts");
      expect(other()).toHaveFocus();
    };
    const PAT_READ = ok(read({ name: "Pat Lee", plusOne: true, questions: [SONG] }));

    const saveAda = async (answer: Promise<Response>, ...reads: Answer[]) => {
      serve({ reads: [ok(read()), PAT_READ, ...reads], saves: [() => answer] });
      await open();
      await meal();
      choose("maybe");
      save();
      await waitFor(() => expect(puts).toHaveLength(1));
      await openPat();
    };

    it("folds a save into its own row, and leaves the open form alone", async () => {
      const slow = deferred<Response>();
      await saveAda(slow.promise);
      slow.resolve(json({ rsvp: { guestId: "g1", ...reply("maybe") } }));
      await waitFor(() =>
        expect(screen.getByText("Ada Sharma").closest("tr")).toHaveTextContent("Maybe"),
      );
      patKept();
      expect(toastError).not.toHaveBeenCalled();
    });

    it.each([
      [429, { error: "Too many requests" }, /^Ada Sharma's reply was not saved\. Too many req/],
      [500, {}, /^Ada Sharma's reply was not saved\. Open it and record it again\.$/],
      [
        409,
        { error: "removal_unconfirmed", removes: ["meal"] },
        /^Ada Sharma's reply was not saved\. Open it and record it again\.$/,
      ],
      [
        404,
        { error: "guest_not_found" },
        /^Ada Sharma's reply was not saved\. This guest is no longer invited to Reception\.$/,
      ],
    ])("says whose save was refused, and why: %i %o", async (status, body, words) => {
      const slow = deferred<Response>();
      await saveAda(slow.promise);
      slow.resolve(json(body, status));
      await waitFor(() => expect(toastError).toHaveBeenCalledOnce());
      expect(toastError).toHaveBeenCalledWith(expect.stringMatching(words));
      patKept();
    });

    it("says a save may not have landed when the connection goes before its answer", async () => {
      const slow = deferred<Response>();
      await saveAda(slow.promise);
      slow.reject(new TypeError("Failed to fetch"));
      await waitFor(() => expect(toastError).toHaveBeenCalledOnce());
      expect(toastError).toHaveBeenCalledWith(
        "Ada Sharma's reply may not have been saved. Open it to check.",
      );
      patKept();
    });

    it("says whose save was lost once the page is left, when the guest is gone", async () => {
      const slow = deferred<Response>();
      serve({ reads: [ok(read())], saves: [() => slow.promise] });
      await open();
      await meal();
      choose("maybe");
      save();
      await waitFor(() => expect(puts).toHaveLength(1));
      cleanup();
      slow.resolve(json({ error: "guest_not_found" }, 404));
      await waitFor(() => expect(toastError).toHaveBeenCalledOnce());
      expect(toastError).toHaveBeenCalledWith(
        "Ada Sharma's reply was not saved. This guest is no longer invited to Reception.",
      );
    });

    it("says nothing of a read that finds the first guest gone", async () => {
      const slow = deferred<Response>();
      serve({ reads: [() => slow.promise, PAT_READ] });
      await open();
      await openPat();
      slow.resolve(json({ error: "guest_not_found" }, 404));
      await slow.promise;
      await new Promise(requestAnimationFrame);
      flush();
      patKept();
      expect(toastError).not.toHaveBeenCalled();
    });
  });

  it("says which answers are on file out of sight, whatever status is chosen", async () => {
    const maybe = read({ reply: reply("maybe"), hidden: ["meal"], answers: [BY_BUS] });
    serve({ reads: [ok(maybe)] });
    await open();
    expect(await screen.findByText(/^Ada's own meal choice stays on file/)).toBeVisible();
    expect(screen.queryByText(/The household's answers go out of sight too/)).toBeNull();
    expect(screen.getByText("Yes")).toBeVisible();
    expect(screen.queryByRole("radiogroup", { name: /^(Dinner|Bus)\?$/ })).toBeNull();
    choose("attending");
    expect(
      screen.getByText(
        "Ada already has a meal choice on file that is not shown here. Anything you record now replaces it.",
      ),
    ).toBeVisible();
  });

  it("says the household's answers go too when a maybe leaves nobody of it coming", async () => {
    serve({
      list: () =>
        view({
          guests: [
            { ...ADA, ...reply("attending") },
            { ...PAT, familyCode: "LEE-WIDGET-CD4M8", ...reply("attending") },
          ],
        }),
      reads: [ok(read({ answers: [BEEF, BY_BUS] }))],
    });
    await open();
    await meal();
    choose("maybe");
    expect(screen.getByText(/The household's answers go out of sight too\.$/)).toBeVisible();
  });

  it("offers no question below Gold, and still clears an answer on file", async () => {
    const old = { ...BEEF, asked: false, prompt: "Dinner?", retiredLabel: "Beef" };
    serve({ reads: [ok(read({ canAsk: false, questions: [], answers: [old] }))] });
    await open();
    fireEvent.click(await screen.findByRole("button", { name: "Clear the answer: Dinner?" }));
    expect(screen.queryByRole("radiogroup", { name: "Dinner?" })).toBeNull();
    save();
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]?.body.answers).toEqual([{ questionId: MEAL.id, clear: true }]);
  });
});

describe("a reply form whose ground has gone", () => {
  beforeEach(() => {
    restoreViewport = mockViewport(false);
  });
  afterEach(() => {
    cleanup();
    resetOrganiserMocks();
    restoreViewport();
    puts.length = 0;
    lists = 0;
  });

  const twoEvents = () => {
    const [reception] = view().events;
    return { events: [reception!, { ...reception!, id: "evt_2", name: "Brunch" }] };
  };

  it("asks about a deletion only while its event is on screen", async () => {
    const slow = deferred<Response>();
    serve({ list: twoEvents, reads: [() => slow.promise] });
    await open();
    choose("declined");
    save();
    fireEvent.click(screen.getByRole("tab", { name: /^Brunch/ }));
    slow.resolve(
      json(read({ answers: [BEEF], removedBy: { declined: ["meal"], maybe: ["meal"] } })),
    );
    await new Promise((done) => setTimeout(done, 50));
    flush();
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: /^Reception/ }));
    expect(await screen.findByRole("dialog", { name: "Record a no for Ada?" })).toBeVisible();
    expect(puts).toEqual([]);
  });

  it.each([
    ["in the column", false],
    ["in the guest's row", true],
  ])("closes for good, %s, once the host may no longer edit", async (_where, compact) => {
    serve({});
    const [canEdit, setCanEdit] = createSignal(true);
    render(() => <RsvpView weddingId="wed_a" canEdit={canEdit()} compact={compact} />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit reply for Ada Sharma" }));
    await meal();
    other().focus();
    fireEvent.input(other(), { target: { value: "No nuts" } });
    setCanEdit(false);
    flush();
    expect(toastError).toHaveBeenCalledWith(
      "Ada Sharma's reply was not saved. You don't have permission to record RSVPs.",
    );
    expect(screen.queryByRole("button", { name: "Save reply" })).toBeNull();
    expect(screen.queryByText("Dinner?")).toBeNull();
    await waitFor(() => expect(screen.getByRole("searchbox")).toHaveFocus());
    setCanEdit(true);
    flush();
    expect(screen.queryByRole("button", { name: "Save reply" })).toBeNull();
    expect(puts).toEqual([]);
  });

  it.each([
    ["nothing when it lands", 200, []],
    [
      "why, once, when it is refused",
      403,
      ["Ada Sharma's reply was not saved. You don't have permission to record RSVPs."],
    ],
  ])("says of a save already out %s", async (_what, status, said) => {
    const slow = deferred<Response>();
    serve({ saves: [() => slow.promise] });
    const [canEdit, setCanEdit] = createSignal(true);
    render(() => <RsvpView weddingId="wed_a" canEdit={canEdit()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit reply for Ada Sharma" }));
    await meal();
    choose("maybe");
    save();
    await waitFor(() => expect(puts).toHaveLength(1));
    setCanEdit(false);
    flush();
    expect(screen.queryByRole("button", { name: "Save reply" })).toBeNull();
    slow.resolve(json({ rsvp: { guestId: "g1", ...reply("maybe") } }, status));
    await new Promise((done) => setTimeout(done, 50));
    expect(toastError.mock.calls.map(([words]) => words)).toEqual(said);
  });
});

describe("a declined guest's dietary requirements", () => {
  afterEach(() => {
    cleanup();
    resetOrganiserMocks();
  });

  it.each([false, true])("are not drawn in the list (stacked: %s)", async (compact) => {
    const gone = { ...reply("declined", "Coeliac"), dietaryPresets: ["nuts"] };
    serve({
      list: () =>
        view({
          guests: [
            { ...ADA, ...gone },
            { ...PAT, ...reply("attending", "Vegan") },
          ],
        }),
    });
    render(() => <RsvpView weddingId="wed_a" compact={compact} />);
    const list = await screen.findByRole(compact ? "list" : "table", {
      name: compact ? /^Replies/ : undefined,
    });
    expect(within(list).getByText("Vegan")).toBeVisible();
    expect(screen.queryByText(/Coeliac|[Nn]ut/)).toBeNull();
  });
});
