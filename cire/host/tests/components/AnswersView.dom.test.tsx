import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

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

const saved = vi.hoisted(() => vi.fn());
vi.mock("../../src/lib/download", () => ({ downloadBlob: saved }));

import AnswersView from "../../src/components/AnswersView";
import { __resetEventsCache } from "../../src/lib/events-store";
import type { ReplyRead } from "../../src/lib/record-reply";
import type { RsvpAnswersView as View, RsvpAnswerRow } from "../../src/lib/rsvp-answers-api";
import type { RsvpQuestion } from "../../src/lib/rsvp-questions-api";
import {
  __resetRsvpsCache,
  invalidateRsvps,
  ensureRsvpsLoaded,
  peekCachedRsvps,
  refuseRsvps,
} from "../../src/lib/rsvps-store";
import { deferred } from "../test-support/deferred";
import { authFetchMock, redirectSpy, resetOrganiserMocks, toastError } from "../test-support/mocks";

type Guest = { guestId: string; firstName: string; lastName: string; familyName: string };
const ADA: Guest = { guestId: "g_ada", firstName: "Ada", lastName: "Hale", familyName: "Hale" };
const BO: Guest = { guestId: "g_bo", firstName: "Bo", lastName: "Hale", familyName: "Hale" };
const CY: Guest = { guestId: "g_cy", firstName: "Cy", lastName: "Okoro", familyName: "Okoro" };

const question = (id: string, over: Partial<RsvpQuestion> = {}): RsvpQuestion => ({
  id,
  eventId: "evt_2",
  kind: "text",
  scope: "person",
  prompt: `${id}?`,
  sortOrder: 0,
  rev: 3,
  retired: false,
  answerCount: 0,
  retiredSelections: 0,
  options: [],
  ...over,
});
const option = (id: string, retired = false) => ({
  id,
  label: id,
  sortOrder: 0,
  retired,
  chosen: false,
  shownCount: 0,
});
const DINNER = question("Dinner", { kind: "meal", options: [option("Lamb"), option("Pie")] });
const SONG = question("Song", { answerCount: 7 });

const row = (questionId: string, guest: Guest, over: Partial<RsvpAnswerRow>): RsvpAnswerRow => ({
  ...guest,
  questionId,
  familyId: `fam_${guest.familyName}`,
  optionId: null,
  textValue: null,
  boolValue: null,
  optionRetired: false,
  answeredBy: "guest",
  ...over,
});

const viewOf = (chosen: ReadonlyMap<Guest, string>, coming = [ADA, BO, CY]): View => ({
  answers: [...chosen].map(([guest, optionId]) => row("Dinner", guest, { optionId })),
  complete: true,
  meal: {
    questionId: "Dinner",
    attending: coming.length,
    confirmed: ["Lamb", "Pie"].map((id) => ({
      optionId: id,
      label: id,
      count: [...chosen.values()].filter((dish) => dish === id).length,
    })),
    needsReview: [],
    noChoice: coming.filter((guest) => !chosen.has(guest)),
  },
});
const NOBODY = new Map<Guest, string>();
const WITH_ADA = new Map([[ADA, "Lamb"]]);

const readOf = (guest: Guest, over: Partial<ReplyRead> = {}): ReplyRead => ({
  name: `${guest.firstName} ${guest.lastName}`,
  plusOne: false,
  reply: { status: "attending", dietary: "Nuts", dietaryPresets: [], consentSource: "guest" },
  canAsk: true,
  questions: [
    {
      id: "Dinner",
      kind: "meal",
      scope: "person",
      prompt: "Dinner?",
      rev: 3,
      options: [
        { id: "Lamb", label: "Lamb" },
        { id: "Pie", label: "Pie" },
      ],
    },
  ],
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

type Reply = Response | Promise<Response>;
interface Server {
  view: (eventId: string, nth: number) => Reply | View;
  questions?: (eventId: string, nth: number) => Reply | readonly RsvpQuestion[];
  reply?: (guestId: string) => Reply;
  put?: () => Reply;
  file?: (name: string) => Reply;
}

let sent: string[] = [];
const count = (part: string) => sent.filter((line) => line.includes(part)).length;

function serve(server: Server) {
  const isView = (got: Reply | View): got is View => "answers" in got;
  const isList = (got: Reply | readonly RsvpQuestion[]): got is readonly RsvpQuestion[] =>
    Array.isArray(got);
  authFetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    const { pathname, searchParams } = new URL(url);
    const method = init?.method ?? "GET";
    const path = pathname.replace("/api/organiser/weddings/wed_a", "");
    const event = searchParams.get("event") ?? "";
    sent.push(`${method} ${path}${event && `?${event}`}`);
    if (path === "/events") {
      return json([
        { id: "evt_1", name: "Ceremony" },
        { id: "evt_2", name: "Reception" },
      ]);
    }
    if (path === "/rsvps") return json({ events: [] });
    if (path === "/rsvp-answers") {
      const got = server.view(event, count(`/rsvp-answers?${event}`));
      return isView(got) ? json(got) : got;
    }
    if (path === "/rsvp-questions") {
      const nth = count(`/rsvp-questions?${event}`);
      const got = server.questions?.(event, nth) ?? [DINNER, SONG];
      return isList(got) ? json({ questions: got }) : got;
    }
    if (path.endsWith(".csv")) return server.file?.(path) ?? new Response("a,b");
    if (method === "PUT") return server.put?.() ?? json({ error: "unexpected" }, 500);
    const guestId = path.split("/")[2] ?? "";
    const guest = [ADA, BO, CY].find((each) => each.guestId === guestId);
    return server.reply?.(guestId) ?? (guest ? json(readOf(guest)) : json({}, 404));
  });
}

const landedReply = (guest: Guest) =>
  json({
    rsvp: {
      guestId: guest.guestId,
      status: "attending",
      dietary: "Nuts",
      dietaryPresets: [],
      consentSource: "organiser_attested",
    },
  });

const holdReplies = async () => {
  const guest = (who: Guest) => ({ ...who, familyCode: who.familyName });
  invalidateRsvps("wed_a");
  await ensureRsvpsLoaded("wed_a", async () => ({
    withBadges: false,
    events: [
      {
        id: "evt_2",
        name: "Reception",
        invited: 3,
        attending: 1,
        declined: 0,
        maybe: 0,
        responded: 1,
        noResponse: 2,
        guests: [
          {
            ...guest(ADA),
            status: "attending",
            dietary: "",
            dietaryPresets: [],
            consentSource: "guest",
          },
        ],
        unresponded: [guest(BO), guest(CY)],
      },
    ],
  }));
};

type Props = Parameters<typeof AnswersView>[0];
const show = (over: Partial<Props> = {}) =>
  render(() => (
    <AnswersView
      weddingId="wed_a"
      weddingSlug="ada-bo"
      tier="gold"
      canEdit
      canManage
      event="evt_2"
      onQuestions={() => {}}
      {...over}
    />
  ));

const FIRST_DRAW_MS = 4_000;
const noChoice = () =>
  screen.findByRole("list", { name: "No choice yet" }, { timeout: FIRST_DRAW_MS });
const edit = (name: string) => screen.queryByRole("button", { name: `Edit reply for ${name}` });
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const form = (name: string) => screen.findByRole("group", { name: `Reply for ${name}` });
const openOn = async (name: string) => {
  await noChoice();
  press(`Edit reply for ${name}`);
  return form(name);
};
const dietary = () => screen.findByRole<HTMLTextAreaElement>("textbox", { name: "Anything else" });
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const comeBack = () => {
  vi.spyOn(Date, "now").mockReturnValue(performance.timeOrigin + performance.now() + 60_000);
  document.dispatchEvent(new Event("visibilitychange"));
};

describe("the Answers page", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    resetOrganiserMocks();
    __resetEventsCache();
    __resetRsvpsCache();
    saved.mockReset();
    sent = [];
  });

  it.each([
    ["an owner", {}, true, true],
    ["an editor", { canManage: false }, false, true],
    ["a viewer", { canManage: false, canEdit: false }, false, false],
    ["an owner below Gold", { tier: "ivory" }, true, false],
  ] as const)("gives %s what their seat may do", async (_who, over, downloads, edits) => {
    serve({ view: () => viewOf(WITH_ADA) });
    show(over);
    expect(await noChoice()).toHaveTextContent("Bo Hale");
    expect(screen.queryByRole("button", { name: "Download" }) !== null).toBe(downloads);
    expect(edit("Bo Hale") !== null).toBe(edits);
    const asks = "Guests aren't asked these until the wedding is on Gold.";
    expect(screen.queryByText(asks) !== null).toBe("tier" in over);
  });

  it("offers no reply to edit where the meal has no choice left", async () => {
    const none = question("Dinner", { kind: "meal", options: [option("Lamb", true)] });
    const view = viewOf(NOBODY);
    serve({
      view: () => ({ ...view, meal: { ...view.meal!, confirmed: [] } }),
      questions: () => [none],
    });
    show();
    await noChoice();
    expect(edit("Bo Hale")).toBeNull();
  });

  it("never prints a count that takes in answers the couple may not read", async () => {
    serve({ view: () => viewOf(NOBODY) });
    show();
    const song = await screen.findByRole("region", { name: "Song?" });
    expect(song).toHaveTextContent("No answers yet from anyone who is coming.");
    expect(song).not.toHaveTextContent("7");
  });

  it("keeps every count whole while a search hides people", async () => {
    serve({ view: () => viewOf(WITH_ADA) });
    show();
    await noChoice();
    const meal = screen.getByRole("region", { name: "Dinner?" });
    const counts = () => [...meal.querySelectorAll("[data-count]")].map((el) => el.textContent);
    const whole = counts();
    fireEvent.input(screen.getByRole("searchbox"), { target: { value: "okoro" } });
    expect(await noChoice()).toHaveTextContent("Cy Okoro");
    expect(await noChoice()).not.toHaveTextContent("Bo Hale");
    expect(counts()).toEqual(whole);
    expect(screen.getByText("Counts are for everyone.")).toBeVisible();
  });

  it("never lands one event's answers on another", async () => {
    const slow = deferred<Response>();
    serve({
      view: (event) =>
        event === "evt_2" ? slow.promise : { answers: [], complete: true, meal: null },
      questions: (event) =>
        event === "evt_2" ? [DINNER, SONG] : [question("Hymn", { eventId: "evt_1" })],
    });
    show();
    fireEvent.click(await screen.findByRole("tab", { name: "Ceremony" }));
    expect(await screen.findByRole("region", { name: "Hymn?" })).toBeVisible();
    slow.resolve(json(viewOf(NOBODY)));
    await tick();
    expect(screen.queryByRole("region", { name: "Dinner?" })).toBeNull();
  });

  it("lands only the newest read of an event", async () => {
    const older = deferred<Response>();
    serve({
      view: (_event, nth) => {
        if (nth === 1) return viewOf(NOBODY);
        return nth === 2 ? older.promise : viewOf(WITH_ADA);
      },
    });
    show();
    await noChoice();
    document.dispatchEvent(new Event("visibilitychange"));
    await tick();
    expect(count("/rsvp-answers")).toBe(1);
    comeBack();
    await waitFor(() => expect(count("/rsvp-answers")).toBe(2));
    vi.mocked(Date.now).mockReturnValue(performance.timeOrigin + performance.now() + 120_000);
    document.dispatchEvent(new Event("visibilitychange"));
    await waitFor(() => expect(edit("Ada Hale")).toBeNull());
    older.resolve(json(viewOf(NOBODY)));
    await tick();
    expect(edit("Ada Hale")).toBeNull();
  });

  it.each(["/rsvp-answers", "/rsvp-questions"])(
    "shows nothing as whole when %s fails, and tries both again",
    async (failing) => {
      let down = true;
      const fail = () => (down ? json({}, 500) : null);
      serve({
        view: () => (failing === "/rsvp-answers" && fail()) || viewOf(WITH_ADA),
        questions: () => (failing === "/rsvp-questions" && fail()) || [DINNER, SONG],
      });
      show();
      expect(await screen.findByRole("alert")).toHaveTextContent("Could not load");
      expect(screen.queryByRole("region")).toBeNull();
      down = false;
      press("Try again");
      expect(await noChoice()).toHaveTextContent("Bo Hale");
      expect(screen.queryByRole("alert")).toBeNull();
    },
  );

  it("reads once more when the two reads disagree, says so, and stops", async () => {
    serve({ view: () => viewOf(WITH_ADA), questions: () => [SONG] });
    show();
    expect(
      await screen.findByText("Answers are changing as you read. Refresh for the latest."),
    ).toBeVisible();
    await tick();
    expect(count("/rsvp-answers")).toBe(2);
    expect(count("/rsvp-questions")).toBe(2);
  });

  it("takes everyone's names off the screen once access is lost", async () => {
    serve({ view: (_event, nth) => (nth === 1 ? viewOf(WITH_ADA) : json({}, 403)) });
    show();
    await noChoice();
    comeBack();
    expect(await screen.findByRole("alert")).toHaveTextContent("You can no longer see");
    expect(screen.queryByText(/Hale/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("sends an expired session to sign in", async () => {
    serve({ view: () => Promise.reject(new Error("AuthExpiredError")) });
    show();
    await waitFor(() => expect(redirectSpy).toHaveBeenCalled());
  });

  it("sends a refused session to sign in", async () => {
    serve({ view: () => json({}, 401) });
    show();
    await waitFor(() => expect(redirectSpy).toHaveBeenCalled());
  });

  it("sends a session refused by the events to sign in", async () => {
    authFetchMock.mockImplementation(async (url: string) =>
      new URL(url).pathname.endsWith("/events") ? json({}, 401) : new Promise<Response>(() => {}),
    );
    show();
    await waitFor(() => expect(redirectSpy).toHaveBeenCalled());
  });

  it("says nothing of an older read that fails after a newer one landed", async () => {
    const older = deferred<Response>();
    serve({
      view: (_event, nth) => {
        if (nth === 1) return viewOf(NOBODY);
        return nth === 2 ? older.promise : viewOf(WITH_ADA);
      },
    });
    show();
    await noChoice();
    comeBack();
    await waitFor(() => expect(count("/rsvp-answers")).toBe(2));
    comeBack();
    await waitFor(() => expect(edit("Ada Hale")).toBeNull());
    older.resolve(json({}, 500));
    await tick();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("reads an event once while it is fresh, and nothing for a hidden tab", async () => {
    serve({ view: () => viewOf(NOBODY) });
    show();
    await noChoice();
    fireEvent.click(screen.getByRole("tab", { name: "Ceremony" }));
    await waitFor(() => expect(count("/rsvp-answers?evt_1")).toBe(1));
    fireEvent.click(screen.getByRole("tab", { name: "Reception" }));
    await tick();
    expect(count("/rsvp-answers?evt_2")).toBe(1);
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    comeBack();
    await tick();
    expect(count("/rsvp-answers?evt_2")).toBe(1);
  });

  it("follows the address to another event", async () => {
    serve({ view: () => viewOf(NOBODY) });
    const [event, setEvent] = createSignal("evt_2");
    show({
      get event() {
        return event();
      },
    });
    await noChoice();
    setEvent("evt_1");
    flush();
    expect(screen.getByRole("tab", { name: "Ceremony" })).toHaveAttribute("aria-selected", "true");
  });

  it("takes a wedding that is gone for lost access, on the page and in the shared replies", async () => {
    await holdReplies();
    serve({ view: (_event, nth) => (nth === 1 ? viewOf(WITH_ADA) : json({}, 404)) });
    show();
    await noChoice();
    comeBack();
    expect(await screen.findByRole("alert")).toHaveTextContent("You can no longer see");
    expect(screen.queryByText(/Hale/)).toBeNull();
    expect(peekCachedRsvps("wed_a")).toBeNull();
  });

  it("puts nothing back on screen from a read that was out when access was lost", async () => {
    const slow = deferred<Response>();
    serve({
      view: (event) => (event === "evt_2" ? slow.promise : json({}, 403)),
      questions: (event) => (event === "evt_2" ? [DINNER, SONG] : []),
    });
    show();
    fireEvent.click(await screen.findByRole("tab", { name: "Ceremony" }));
    await screen.findByRole("alert");
    slow.resolve(json(viewOf(WITH_ADA)));
    await tick();
    expect(screen.getByRole("alert")).toHaveTextContent("You can no longer see");
    expect(screen.queryByText(/Hale/)).toBeNull();
  });

  it("reads again when the portal drops the shared replies", async () => {
    await holdReplies();
    serve({ view: (_event, nth) => (nth === 1 ? viewOf(WITH_ADA) : json({}, 403)) });
    show();
    await noChoice();
    refuseRsvps("wed_a");
    expect(await screen.findByRole("alert")).toHaveTextContent("You can no longer see");
    expect(screen.queryByText(/Hale/)).toBeNull();
  });

  it("reads again when a reply is refused", async () => {
    serve({
      view: (_event, nth) => (nth === 1 ? viewOf(WITH_ADA) : json({}, 403)),
      reply: () => json({}, 403),
    });
    show();
    await noChoice();
    press("Edit reply for Bo Hale");
    await waitFor(() => expect(screen.queryByText(/Hale/)).toBeNull());
    expect(await screen.findByRole("alert")).toHaveTextContent("You can no longer see");
  });

  it.each([
    [403, "a read"],
    [404, "a read"],
    [403, "a save"],
    [404, "a save"],
  ])("checks its own access when %i refuses %s of a reply", async (status, what) => {
    const refusal = () => json({ error: "wedding_not_found" }, status);
    let refused = false;
    const refuse = () => {
      refused = true;
      return refusal();
    };
    serve({
      view: () => (refused ? refusal() : viewOf(WITH_ADA)),
      reply: () => (what === "a read" ? refuse() : json(readOf(BO))),
      put: refuse,
    });
    show();
    await noChoice();
    press("Edit reply for Bo Hale");
    if (what === "a save") {
      const group = await form("Bo Hale");
      fireEvent.click(await within(group).findByRole("radio", { name: "Lamb" }));
      fireEvent.click(within(group).getByRole("checkbox"));
      fireEvent.click(within(group).getByRole("button", { name: "Save reply" }));
    }
    await waitFor(() => expect(screen.queryByText(/Hale/)).toBeNull());
    expect(await screen.findByRole("alert")).toHaveTextContent("You can no longer see");
  });

  it("says so when a form closes because the host may no longer edit, and keeps focus", async () => {
    serve({ view: () => viewOf(NOBODY) });
    const [canEdit, setCanEdit] = createSignal(true);
    show({
      get canEdit() {
        return canEdit();
      },
    });
    await openOn("Bo Hale");
    (await dietary()).focus();
    setCanEdit(false);
    flush();
    expect(toastError).toHaveBeenCalledWith(
      "Bo Hale's reply was not saved. You don't have permission to record RSVPs.",
    );
    await waitFor(() => expect(screen.getByRole("heading", { name: "Dinner?" })).toHaveFocus());
  });

  it("does not call a save already out lost when the host may no longer edit", async () => {
    const landing = deferred<Response>();
    serve({ view: () => viewOf(NOBODY), put: () => landing.promise });
    const [canEdit, setCanEdit] = createSignal(true);
    show({
      get canEdit() {
        return canEdit();
      },
    });
    const group = await openOn("Bo Hale");
    fireEvent.click(await within(group).findByRole("radio", { name: "Lamb" }));
    fireEvent.click(within(group).getByRole("checkbox"));
    fireEvent.click(within(group).getByRole("button", { name: "Save reply" }));
    await waitFor(() => expect(sent.filter((one) => one.startsWith("PUT"))).toHaveLength(1));
    setCanEdit(false);
    flush();
    expect(screen.queryByRole("group", { name: "Reply for Bo Hale" })).toBeNull();
    landing.resolve(landedReply(BO));
    await tick();
    expect(toastError).not.toHaveBeenCalled();
  });

  it("gives no search result for an event it has not read, or could not", async () => {
    const slow = deferred<Response>();
    serve({ view: (event) => (event === "evt_1" ? slow.promise : viewOf(NOBODY)) });
    show();
    await noChoice();
    fireEvent.input(screen.getByRole("searchbox"), { target: { value: "bo" } });
    expect(await screen.findByText("1 match.", { selector: "span" })).toBeVisible();
    fireEvent.click(screen.getByRole("tab", { name: "Ceremony" }));
    await waitFor(() => expect(count("/rsvp-answers?evt_1")).toBe(1));
    expect(screen.queryByText("Nobody matches.")).toBeNull();
    slow.resolve(json({}, 500));
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(screen.queryByText("Nobody matches.")).toBeNull();
  });

  it.each([
    [true, "These names are still changing."],
    [false, "Too many answers to list these names here."],
  ])("says why a counted dish has no names, the list whole: %s", async (complete, words) => {
    serve({ view: () => ({ ...viewOf(WITH_ADA), answers: [], complete }) });
    show();
    await noChoice();
    fireEvent.click(screen.getByText("Lamb", { selector: "summary *" }));
    expect(await screen.findByText(words)).toBeInTheDocument();
  });

  it("closes an open form for good once the host may no longer edit", async () => {
    serve({ view: () => viewOf(NOBODY) });
    const [canEdit, setCanEdit] = createSignal(true);
    show({
      get canEdit() {
        return canEdit();
      },
    });
    await openOn("Bo Hale");
    await dietary();
    setCanEdit(false);
    flush();
    expect(screen.queryByRole("group", { name: "Reply for Bo Hale" })).toBeNull();
    expect(edit("Bo Hale")).toBeNull();
    setCanEdit(true);
    flush();
    expect(edit("Bo Hale")).toHaveAttribute("aria-expanded", "false");
  });

  it("keeps what is on screen when a later read fails", async () => {
    serve({ view: (_event, nth) => (nth === 1 ? viewOf(WITH_ADA) : json({}, 500)) });
    show();
    await noChoice();
    comeBack();
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load");
    expect(screen.getByRole("button", { name: "Try again" })).toBeVisible();
    expect(await noChoice()).toHaveTextContent("Bo Hale");
  });

  it("says an event is gone, and offers no second try", async () => {
    serve({
      view: (_event, nth) =>
        nth === 1 ? viewOf(WITH_ADA) : json({ error: "event_not_found" }, 404),
    });
    show();
    await noChoice();
    comeBack();
    expect(await screen.findByRole("alert")).not.toHaveTextContent("You can no longer see");
    expect(screen.queryByText(/Hale/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("says so when the list stops short, and when the events cannot be read", async () => {
    serve({ view: () => ({ ...viewOf(WITH_ADA), complete: false }) });
    show();
    expect(await screen.findByText(/more than 4,000 answers/)).toBeVisible();
    cleanup();
    __resetEventsCache();
    const routed = authFetchMock.getMockImplementation()!;
    authFetchMock.mockImplementation(async (url: string, init?: RequestInit) =>
      url.endsWith("/events") ? json({}, 500) : routed(url, init),
    );
    show();
    expect(await screen.findByText("Could not load events. Is the API running?")).toBeVisible();
  });

  describe("editing a reply", () => {
    it("offers no save before the reply is read, nor after that fails, and keeps focus", async () => {
      const reading = deferred<Response>();
      let reads = 0;
      serve({
        view: () => viewOf(WITH_ADA),
        reply: () => {
          reads += 1;
          return reads === 1 ? reading.promise : json(readOf(BO));
        },
      });
      show();
      const group = await openOn("Bo Hale");
      const canSave = () => within(group).queryByRole("button", { name: "Save reply" });
      expect(canSave()).toBeNull();
      expect(group).toHaveFocus();
      reading.resolve(json({}, 500));
      const again = await within(group).findByRole("button", { name: "Try again" });
      expect(canSave()).toBeNull();
      again.focus();
      fireEvent.click(again);
      flush();
      expect(group.contains(document.activeElement)).toBe(true);
      expect(await dietary()).toHaveValue("Nuts");
      expect(within(group).getByLabelText("Status")).toHaveFocus();
    });

    it("keeps a draft through a refresh that moves its guest, a search and another question", async () => {
      serve({ view: (_event, nth) => viewOf(nth === 1 ? NOBODY : new Map([[BO, "Pie"]])) });
      show();
      await openOn("Bo Hale");
      fireEvent.input(await dietary(), { target: { value: "No eggs" } });
      comeBack();
      await waitFor(() => expect(count("/rsvp-answers")).toBe(2));
      await tick();
      expect(await dietary()).toHaveValue("No eggs");
      fireEvent.input(screen.getByRole("searchbox"), { target: { value: "okoro" } });
      expect(await dietary()).toHaveValue("No eggs");
      const only = screen.getByRole("combobox", { name: "Question" });
      fireEvent.change(only, { target: { value: "Song" } });
      flush();
      fireEvent.change(only, { target: { value: "" } });
      expect(await dietary()).toHaveValue("No eggs");
    });

    it("keeps a guest in their place while their form is open", async () => {
      serve({ view: () => viewOf(NOBODY) });
      show();
      await openOn("Bo Hale");
      const names = [...(await noChoice()).children].map((line) =>
        line.textContent?.match(/Ada|Bo|Cy/)?.at(0),
      );
      expect(names).toEqual(["Ada", "Bo", "Cy"]);
    });

    it("takes no focus from the host when a reply's read lands late", async () => {
      const slow = deferred<Response>();
      serve({ view: () => viewOf(NOBODY), reply: () => slow.promise });
      show();
      await openOn("Bo Hale");
      const search = screen.getByRole("searchbox");
      search.focus();
      slow.resolve(json(readOf(BO)));
      await dietary();
      await tick();
      expect(search).toHaveFocus();
    });

    it("drops the shared replies when reading them again is refused", async () => {
      await holdReplies();
      serve({ view: () => viewOf(NOBODY), put: () => json({}) });
      const routed = authFetchMock.getMockImplementation()!;
      authFetchMock.mockImplementation(async (url: string, init?: RequestInit) =>
        url.endsWith("/rsvps") ? json({ error: "forbidden" }, 403) : routed(url, init),
      );
      show();
      await saveMeal(await openOn("Bo Hale"));
      await waitFor(() => expect(peekCachedRsvps("wed_a")).toBeNull());
    });

    it("keeps a draft while another event is on screen", async () => {
      serve({ view: () => viewOf(NOBODY) });
      const [event, setEvent] = createSignal("evt_2");
      show({
        get event() {
          return event();
        },
        onEvent: (id: string) => setEvent(id),
      });
      await openOn("Bo Hale");
      fireEvent.input(await dietary(), { target: { value: "No eggs" } });
      fireEvent.click(screen.getByRole("tab", { name: "Ceremony" }));
      await waitFor(() => expect(count("/rsvp-answers?evt_1")).toBe(1));
      fireEvent.click(screen.getByRole("tab", { name: "Reception" }));
      expect(await dietary()).toHaveValue("No eggs");
    });

    const saveMeal = async (group: HTMLElement) => {
      fireEvent.click(await within(group).findByRole("radio", { name: "Lamb" }));
      fireEvent.click(within(group).getByRole("checkbox"));
      fireEvent.click(within(group).getByRole("button", { name: "Save reply" }));
    };

    it("takes a saved guest off the list and moves focus to the next one", async () => {
      let done = false;
      serve({
        view: () => viewOf(done ? new Map([[BO, "Lamb"]]) : NOBODY, [ADA, BO, CY]),
        put: () => {
          done = true;
          return landedReply(BO);
        },
      });
      show();
      await saveMeal(await openOn("Bo Hale"));
      await waitFor(() => expect(edit("Bo Hale")).toBeNull());
      expect(screen.queryByRole("group", { name: "Reply for Bo Hale" })).toBeNull();
      await waitFor(() => expect(edit("Cy Okoro")).toHaveFocus());
    });

    it("takes a need ticked in the popover to the attestation and the body", async () => {
      serve({ view: () => viewOf(NOBODY), put: () => landedReply(BO) });
      show();
      const group = await openOn("Bo Hale");
      await dietary();
      expect(screen.queryByRole("checkbox", { name: "Halal" })).toBeNull();
      expect(within(group).queryByLabelText(/I confirm the guest consented/i)).toBeNull();

      fireEvent.click(within(group).getByRole("button", { name: /Add dietary requirements/i }));
      const needs = await screen.findByRole("group", {
        name: "Dietary requirements for Bo Hale",
      });
      fireEvent.click(within(needs).getByRole("checkbox", { name: "Halal" }));
      fireEvent.click(await within(group).findByLabelText(/I confirm the guest consented/i));
      fireEvent.click(within(group).getByRole("button", { name: "Save reply" }));

      await waitFor(() => expect(count("PUT")).toBe(1));
      const put = authFetchMock.mock.calls.find(([, init]) => init?.method === "PUT");
      expect(put?.[0]).toContain("/api/organiser/weddings/wed_a/guests/g_bo/rsvps/evt_2");
      expect(JSON.parse(String(put?.[1]?.body))).toMatchObject({
        dietaryPresets: ["halal"],
        dietaryConsent: true,
      });
    });

    it("leaves the open form and the focus alone when an earlier save lands", async () => {
      const landing = deferred<Response>();
      let done = false;
      serve({
        view: () => viewOf(done ? new Map([[BO, "Lamb"]]) : NOBODY),
        put: () => landing.promise,
      });
      show();
      await saveMeal(await openOn("Bo Hale"));
      press("Edit reply for Cy Okoro");
      const typing = await dietary();
      typing.focus();
      fireEvent.input(typing, { target: { value: "No eggs" } });
      done = true;
      landing.resolve(landedReply(BO));
      await waitFor(() => expect(edit("Bo Hale")).toBeNull());
      expect(await dietary()).toHaveValue("No eggs");
      expect(await dietary()).toHaveFocus();
    });

    it("leaves the host where they went while a save was out", async () => {
      const landing = deferred<Response>();
      let done = false;
      serve({
        view: () => viewOf(done ? new Map([[BO, "Lamb"]]) : NOBODY),
        put: () => landing.promise,
      });
      show();
      await saveMeal(await openOn("Bo Hale"));
      const search = screen.getByRole("searchbox");
      fireEvent.keyDown(document.activeElement ?? document.body, { key: "Tab" });
      search.focus();
      done = true;
      landing.resolve(landedReply(BO));
      await waitFor(() => expect(edit("Bo Hale")).toBeNull());
      await tick();
      expect(search).toHaveFocus();
    });

    it.each([
      ["refused", () => json({}, 500), "Bo Hale's reply was not saved."],
      [
        "unheard",
        () => Promise.reject(new Error("offline")),
        "Bo Hale's reply may not have been saved.",
      ],
    ])("names the guest when a save behind another form is %s", async (_how, answer, words) => {
      const landing = deferred<void>();
      serve({ view: () => viewOf(NOBODY), put: () => landing.promise.then(answer) });
      show();
      await saveMeal(await openOn("Bo Hale"));
      await waitFor(() => expect(count("PUT")).toBe(1));
      press("Edit reply for Cy Okoro");
      landing.resolve();
      await waitFor(() => expect(toastError).toHaveBeenCalled());
      expect(toastError.mock.calls[0]?.[0]).toContain(words);
    });

    it.each([
      ["folds a saved reply into the shared ones, with no read", () => landedReply(BO), 0],
      ["reads the shared replies again when the answer holds no reply", () => json({}), 1],
    ])("%s", async (_what, put, reads) => {
      await holdReplies();
      serve({ view: () => viewOf(NOBODY), put });
      show();
      await saveMeal(await openOn("Bo Hale"));
      await waitFor(() =>
        expect(screen.queryByRole("group", { name: "Reply for Bo Hale" })).toBeNull(),
      );
      const kept = () => peekCachedRsvps("wed_a")?.events[0];
      await waitFor(() => expect(kept()?.attending).toBe(reads === 0 ? 2 : undefined));
      expect(sent.filter((line) => line === "GET /rsvps")).toHaveLength(reads);
    });

    it("returns focus to the button on Cancel", async () => {
      serve({ view: () => viewOf(NOBODY) });
      show();
      const group = await openOn("Bo Hale");
      await dietary();
      fireEvent.click(within(group).getByRole("button", { name: "Cancel" }));
      await waitFor(() => expect(edit("Bo Hale")).toHaveFocus());
    });

    it("reads the answers again when the guest is gone", async () => {
      serve({
        view: (_event, nth) => (nth === 1 ? viewOf(NOBODY) : viewOf(NOBODY, [ADA, CY])),
        reply: () => json({ error: "guest_not_found" }, 404),
      });
      show();
      await noChoice();
      press("Edit reply for Bo Hale");
      await waitFor(() => expect(edit("Bo Hale")).toBeNull());
      expect(toastError).toHaveBeenCalledWith("This guest is no longer invited to Reception.");
      expect(count("/rsvp-answers")).toBe(2);
    });

    it("reads the answers again when a plus-one has a new name", async () => {
      const REX = { ...BO, firstName: "Rex" };
      serve({
        view: (_event, nth) => viewOf(NOBODY, nth === 1 ? [ADA, BO] : [ADA, REX]),
        reply: () => json(readOf(REX, { plusOne: true })),
      });
      show();
      const group = await openOn("Bo Hale");
      fireEvent.click(await within(group).findByRole("button", { name: "Close" }));
      await waitFor(() => expect(edit("Rex Hale")).not.toBeNull());
      expect(edit("Bo Hale")).toBeNull();
    });
  });

  describe("the Download menu", () => {
    const open = async () => {
      const button = await screen.findByRole("button", { name: "Download" });
      fireEvent.click(button);
      return screen.findAllByRole("menuitem");
    };

    it.each([
      ["Every answer", "rsvp-answers"],
      ["Catering list", "catering"],
      ["Meal totals", "catering-totals"],
    ])("%s saves its own file", async (label, name) => {
      serve({ view: () => viewOf(NOBODY) });
      show();
      const items = await open();
      expect(items).toHaveLength(3);
      fireEvent.click(items.find((item) => item.textContent?.includes(label))!);
      await waitFor(() => expect(saved).toHaveBeenCalledTimes(1));
      expect(saved.mock.calls[0]?.[0]).toBe(`cire-${name}-ada-bo.csv`);
      expect(sent.filter((line) => line.endsWith(".csv"))).toEqual([`GET /${name}.csv`]);
    });

    it("starts no second file while one is on its way", async () => {
      const file = deferred<Response>();
      serve({ view: () => viewOf(NOBODY), file: () => file.promise });
      show();
      const [first] = await open();
      fireEvent.click(first!);
      const busy = await screen.findByRole("button", { name: "Exporting…" });
      fireEvent.click(busy);
      await tick();
      expect(screen.queryAllByRole("menuitem")).toHaveLength(0);
      expect(count(".csv")).toBe(1);
      file.resolve(new Response("a,b"));
      expect(await screen.findByRole("button", { name: "Download" })).toBeVisible();
    });
  });
});
