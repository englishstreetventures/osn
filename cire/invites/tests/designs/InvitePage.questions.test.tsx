import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import ClassicInvitePage from "../../src/designs/classic/InvitePage";
import GalaInvitePage from "../../src/designs/gala/InvitePage";
import { mockViewport } from "../test-support/viewport";

vi.mock("@shared/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
  Toaster: () => null,
}));

const EVENT = "evt-1";
const MEAL = "What would you like to eat?";
const SONG = "Which song gets you dancing?";

const person = (guestId: string, firstName: string) => ({
  guestId,
  firstName,
  lastName: "Okafor",
  nickname: null,
  eventIds: [EVENT],
  plusOneAllowed: false,
  plusOneOf: null,
});

const meal = {
  id: "meal",
  kind: "meal",
  scope: "person",
  prompt: MEAL,
  rev: 1,
  options: [
    { id: "lamb", label: "Lamb" },
    { id: "fish", label: "Barramundi" },
  ],
};
const song = { id: "song", kind: "text", scope: "person", prompt: SONG, rev: 1, options: [] };

const adaLamb = {
  questionId: "meal",
  eventId: EVENT,
  guestId: "ada",
  optionId: "lamb",
  textValue: null,
  boolValue: null,
  optionRetired: false,
  asked: true,
};

const adaReply = {
  guestId: "ada",
  eventId: EVENT,
  status: "attending",
  dietary: "",
  dietaryPresets: [],
  consentCurrent: true,
};

const invite = (over: object = {}, questions: unknown = [meal, song]) => ({
  publicId: "OKAFOR-OAK-AB12",
  familyName: "Okafor",
  member: { guestId: "ada" },
  members: [person("ada", "Ada"), person("bo", "Bo")],
  events: [
    {
      id: EVENT,
      name: "Dinner",
      description: "",
      startAt: "2027-09-18T16:00:00+10:00",
      endAt: "2027-09-18T22:00:00+10:00",
      timezone: "Australia/Sydney",
      address: null,
      dressCodeDescription: null,
      dressCodePalette: null,
      pinterestUrl: null,
      mapsUrl: null,
      sortOrder: 0,
      imageUrl: null,
      questions,
    },
  ],
  rsvps: [adaReply],
  answers: [adaLamb],
  ...over,
});

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

type Reply = Response | Promise<Response>;

function serve(sessions: Reply[], saves: Reply[]) {
  const calls = { sessions: 0, saves: [] as Record<string, unknown>[] };
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("/api/claim/session")) {
      calls.sessions += 1;
      return Promise.resolve(sessions.shift() ?? json(500, {}));
    }
    if (url.endsWith("/api/rsvp")) {
      calls.saves.push(JSON.parse(init!.body as string) as Record<string, unknown>);
      return Promise.resolve(saves.shift() ?? json(500, {}));
    }
    return Promise.resolve(json(404, {}));
  });
  return calls;
}

function card(name: string): HTMLElement {
  const dialog = document.querySelector("dialog") as HTMLElement;
  const legend = [...dialog.querySelectorAll("legend")].find((l) =>
    (l.textContent ?? "").includes(name),
  );
  return legend!.closest("fieldset") as HTMLElement;
}
const radio = (name: string, option: string) =>
  within(card(name)).getByRole("radio", { name: option, hidden: true }) as HTMLInputElement;
const says = (name: string, words: string) =>
  fireEvent.click(within(card(name)).getByRole("button", { name: words, hidden: true }));
const tick = () =>
  screen.getByRole("checkbox", { name: /^I agree/, hidden: true }) as HTMLInputElement;
const save = () => fireEvent.click(document.querySelector("dialog button[type='submit']")!);
const alertText = () =>
  document.querySelector("dialog [role='alert']")?.textContent?.replace(/^Error: /, "");

describe.each([
  ["classic", ClassicInvitePage],
  ["gala", GalaInvitePage],
] as const)("the couple's questions on the %s invite", (_pack, InvitePage) => {
  let restoreViewport = () => {};
  beforeEach(() => {
    restoreViewport = mockViewport(false);
    document.cookie = "cire_claimed=1; Path=/";
  });
  afterEach(() => {
    cleanup();
    restoreViewport();
    vi.unstubAllGlobals();
    document.cookie = "cire_claimed=; Path=/; Max-Age=0";
  });

  async function openForm() {
    render(() => <InvitePage apiUrl="https://api.test" siteUrl="https://i.test" slug="okafor" />);
    const respond = await screen.findByRole("button", { name: /^(Respond|RSVP given)/ });
    fireEvent.click(respond);
    await waitFor(() => expect(card("Ada")).toBeTruthy());
  }

  it("keeps what was typed through a refresh, and drops the choice that has gone", async () => {
    const changed = { ...meal, rev: 2, options: [meal.options[0]] };
    const calls = serve(
      [json(200, invite()), json(200, invite({}, [changed, { ...song, rev: 4 }]))],
      [json(409, { error: "question_changed" }), json(200, { rsvps: [adaReply], answers: [] })],
    );
    await openForm();
    const form = document.querySelector("dialog form");
    fireEvent.click(radio("Ada", "Barramundi"));
    const field = within(card("Ada")).getByRole("textbox", { hidden: true }) as HTMLInputElement;
    fireEvent.input(field, { target: { value: "Vogue" } });
    says("Bo", "Attending");
    save();
    await waitFor(() =>
      expect(alertText()).toBe(
        "The questions have changed since you opened this. Please check your answers and save again.",
      ),
    );

    expect(document.querySelector("dialog form")).toBe(form);
    expect(within(card("Ada")).getByRole("textbox", { hidden: true })).toBe(field);
    expect(field.value).toBe("Vogue");
    expect(
      within(card("Ada")).queryByRole("radio", { name: "Barramundi", hidden: true }),
    ).toBeNull();
    expect(
      within(card("Bo"))
        .getByRole("button", { name: "Attending", hidden: true })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    save();
    await waitFor(() => expect(calls.saves).toHaveLength(2));
    expect(calls.saves[1]).toMatchObject({
      memberGuestId: "ada",
      answers: [
        { questionId: "meal", guestId: "ada", rev: 2, optionId: "lamb" },
        { questionId: "song", guestId: "ada", rev: 4, textValue: "Vogue" },
      ],
    });
    expect(calls.sessions).toBe(2);
  });

  it("takes only the questions, the answers and who still agrees from the invite it reads again", async () => {
    const boReply = { ...adaReply, guestId: "bo" };
    const byBo = { ...adaReply, submittedBy: { guestId: "bo", firstName: "Bo" } };
    const fresh = invite({
      member: { guestId: "bo" },
      members: [person("ada", "Adaeze"), person("bo", "Bo")],
      rsvps: [
        { ...adaReply, eventId: "evt-2" },
        boReply,
        { ...adaReply, status: "declined", consentCurrent: false },
      ],
    });
    const calls = serve(
      [json(200, invite({ rsvps: [byBo, boReply] })), json(200, fresh)],
      [json(409, { error: "question_changed" }), json(200, { rsvps: [adaReply], answers: [] })],
    );
    await openForm();
    const eventCard = document.querySelector("[data-event-card]")!.firstElementChild;
    expect(tick().checked).toBe(true);
    save();
    await waitFor(() => expect(alertText()).toMatch(/The questions have changed/));

    expect(tick().checked).toBe(false);
    expect(card("Ada").querySelector("legend")?.textContent).not.toContain("Adaeze");
    expect(card("Ada").querySelector("legend")?.textContent).toContain("Answered by Bo");
    expect(document.querySelector("[data-event-card]")!.firstElementChild).toBe(eventCard);
    expect(
      within(eventCard as HTMLElement).getByRole("button", { name: /^RSVP given/ }),
    ).toBeTruthy();
    save();
    await waitFor(() => expect(alertText()).toMatch(/Please tick the box/));
    fireEvent.click(tick());
    save();
    await waitFor(() => expect(calls.saves).toHaveLength(2));
    expect(calls.saves[1]).toMatchObject({
      memberGuestId: "ada",
      rsvps: [
        { guestId: "ada", status: "attending", dietaryConsent: true },
        { guestId: "bo", status: "attending", dietaryConsent: false },
      ],
    });
  });

  it.each([
    ["another household's comes back", () => json(200, invite({ publicId: "LEE-ELM-CD34" }))],
    ["the household is signed out", () => json(401, {})],
  ])("asks for a reload when %s as the invite is read again", async (_, again) => {
    serve([json(200, invite()), again()], [json(409, { error: "question_changed" })]);
    await openForm();
    save();
    await waitFor(() =>
      expect(alertText()).toBe(
        "The questions have changed since you opened this. Please reload the page.",
      ),
    );
  });

  it("reads the invite again after a save whose answers it cannot place, and shows the next form right", async () => {
    const late = { ...adaLamb, questionId: "band", optionId: null, textValue: "The Band" };
    const band = { ...song, id: "band", prompt: "Any requests for the band?" };
    const calls = serve(
      [json(200, invite()), json(200, invite({ answers: [adaLamb, late] }, [meal, band]))],
      [json(200, { rsvps: [adaReply], answers: [adaLamb, late] })],
    );
    await openForm();
    save();
    await waitFor(() => expect(calls.sessions).toBe(2));
    await waitFor(() => expect(document.querySelector("dialog")).toBeNull(), { timeout: 4000 });

    fireEvent.click(screen.getByRole("button", { name: /^(Respond|RSVP given)/ }));
    await waitFor(() => expect(card("Ada")).toBeTruthy());
    const field = within(card("Ada")).getByRole("textbox", {
      name: band.prompt,
      hidden: true,
    }) as HTMLInputElement;
    expect(field.value).toBe("The Band");
    expect(within(card("Ada")).queryByText(SONG)).toBeNull();
  });

  it("lets a save that lands first win over a refresh asked for before it", async () => {
    const late = { ...adaLamb, questionId: "band", optionId: null, textValue: "The Band" };
    let sessionLands!: (response: Response) => void;
    const slow = new Promise<Response>((resolve) => (sessionLands = resolve));
    const adaFish = { ...adaLamb, optionId: "fish" };
    const calls = serve(
      [json(200, invite()), slow],
      [
        json(200, { rsvps: [adaReply], answers: [adaLamb, late] }),
        json(200, { rsvps: [adaReply], answers: [adaFish] }),
      ],
    );
    await openForm();
    save();
    await waitFor(() => expect(document.querySelector("dialog")).toBeNull(), { timeout: 4000 });
    const reopen = async () => {
      fireEvent.click(screen.getByRole("button", { name: /^(Respond|RSVP given)/ }));
      await waitFor(() => expect(card("Ada")).toBeTruthy());
    };
    await reopen();
    fireEvent.click(radio("Ada", "Barramundi"));
    save();
    await waitFor(() => expect(document.querySelector("dialog")).toBeNull(), { timeout: 4000 });
    expect(calls.saves).toHaveLength(2);

    const stale = json(200, invite());
    const read = vi.spyOn(stale, "json");
    sessionLands(stale);
    await waitFor(() => expect(read).toHaveBeenCalled());
    await read.mock.results[0]!.value;
    await reopen();
    expect(radio("Ada", "Barramundi").checked).toBe(true);
  });
});
