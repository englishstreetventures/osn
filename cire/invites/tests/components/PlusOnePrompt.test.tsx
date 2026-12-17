import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import { createSignal } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PlusOnePrompt } from "../../src/components/PlusOnePrompt";
import type { ClaimResult, FamilyMember, RsvpSummary } from "../../src/components/types";
import { description } from "../test-support/described";

const API = "https://api.test";

const bo: FamilyMember = {
  guestId: "g-bo",
  firstName: "Bo",
  lastName: "Lee",
  nickname: null,
  eventIds: ["e1", "e2"],
  plusOneAllowed: true,
  plusOneOf: null,
};
const cleo: FamilyMember = {
  guestId: "g-cleo",
  firstName: "Cleo",
  lastName: "Lee",
  nickname: null,
  eventIds: ["e1"],
  plusOneAllowed: false,
  plusOneOf: null,
};
const sam: FamilyMember = {
  guestId: "g-sam",
  firstName: "Sam",
  lastName: "Park",
  nickname: null,
  eventIds: ["e1", "e2"],
  plusOneAllowed: false,
  plusOneOf: "g-bo",
};

const reply = (
  guestId: string,
  eventId: string,
  extra: Partial<RsvpSummary> = {},
): RsvpSummary => ({
  guestId,
  eventId,
  status: "attending",
  dietary: "",
  dietaryPresets: [],
  consentCurrent: false,
  ...extra,
});

const samLamb = {
  questionId: "meal",
  eventId: "e1",
  guestId: "g-sam",
  optionId: "lamb",
  textValue: null,
  boolValue: null,
  optionRetired: false,
  asked: true,
};

function household(members: FamilyMember[], rsvps: RsvpSummary[] = []): ClaimResult {
  return { publicId: "LEE-OAK-AB12", familyName: "Lee", members, events: [], rsvps };
}

function renderPrompt(initial: ClaimResult, closed = false) {
  const [result, setResult] = createSignal(initial);
  const view = render(() => (
    <PlusOnePrompt
      apiUrl={API}
      members={result().members}
      rsvps={result().rsvps}
      answers={result().answers}
      closed={closed}
      onChange={(update) => setResult(update(result()))}
    />
  ));
  return { ...view, result };
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const savedSam = (extra: Record<string, unknown> = {}) => ({
  plusOne: {
    guestId: "g-sam",
    firstName: "Sam",
    lastName: "Park",
    plusOneOf: "g-bo",
    eventIds: ["e1", "e2"],
  },
  created: true,
  dietaryCleared: false,
  ...extra,
});

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const firstName = () => screen.getByLabelText("First name") as HTMLInputElement;
const lastName = () => screen.getByLabelText("Last name") as HTMLInputElement;

describe("PlusOnePrompt — who is asked", () => {
  it("renders nothing when nobody may bring a guest and none is named", () => {
    const { container } = renderPrompt(household([cleo]));
    expect(container.innerHTML).toBe("");
  });

  it("takes focus from code at its heading, which Tab skips", () => {
    renderPrompt(household([bo]));
    expect(screen.getByRole("heading", { name: "Bringing a guest" }).tabIndex).toBe(-1);
  });

  it("asks a guest on their own in the second person", () => {
    renderPrompt(household([bo]));
    expect(screen.getByRole("heading", { name: "Bringing a guest" })).toBeTruthy();
    expect(screen.getByText(/You're welcome to bring a guest/)).toBeTruthy();
    expect(screen.queryByText("Bo's guest")).toBeNull();
  });

  it("names who may bring a guest in a household, and labels each of their rows", () => {
    renderPrompt(
      household([bo, cleo, { ...cleo, guestId: "g-dot", firstName: "Dot", plusOneAllowed: true }]),
    );
    expect(screen.getByText(/Bo and Dot are each welcome to bring a guest/)).toBeTruthy();
    expect(screen.getByText("Bo's guest")).toBeTruthy();
    expect(screen.getByText("Dot's guest")).toBeTruthy();
    expect(screen.queryByText("Cleo's guest")).toBeNull();
  });

  it("asks for a name the browser will not fill with the guest's own", () => {
    renderPrompt(household([bo]));
    for (const input of [firstName(), lastName()]) {
      expect(input.getAttribute("autocomplete")).toBe("off");
      expect(input.maxLength).toBe(100);
    }
  });

  it("asks the household to share the privacy notice with their guest", () => {
    renderPrompt(household([bo]));
    const link = screen.getByRole("link", {
      name: /^privacy notice ?\(opens in a new tab\)$/,
    }) as HTMLAnchorElement;
    expect(link.getAttribute("href")).toBe("/privacy/");
    expect(link.closest("p")?.textContent).toMatch(/won't see this invitation/);
  });
});

describe("PlusOnePrompt — naming a guest", () => {
  it("names them, places them on the page and moves focus to their controls", async () => {
    fetchMock.mockResolvedValue(json(200, savedSam()));
    const { result } = renderPrompt(household([bo, cleo]));

    fireEvent.input(firstName(), { target: { value: "  Sam " } });
    fireEvent.input(lastName(), { target: { value: "Park" } });
    fireEvent.click(screen.getByRole("button", { name: "Add guest" }));

    await waitFor(() => expect(screen.getByText("Sam Park")).toBeTruthy());
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(`${API}/api/plus-one/g-bo`);
    expect(init).toMatchObject({ method: "PUT", credentials: "include" });
    expect(JSON.parse(init.body)).toEqual({ firstName: "Sam", lastName: "Park" });
    expect(result().members.map((m) => m.guestId)).toEqual(["g-bo", "g-sam", "g-cleo"]);
    expect(document.activeElement?.textContent).toBe("Change name");
  });

  it("sends nothing without a first name", async () => {
    renderPrompt(household([bo]));
    fireEvent.input(lastName(), { target: { value: "Park" } });
    fireEvent.click(screen.getByRole("button", { name: "Add guest" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/first name/));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("names the first-name box by its refusal, and only by its own", async () => {
    renderPrompt(household([bo]));
    expect(firstName().hasAttribute("aria-describedby")).toBe(false);
    expect(firstName().hasAttribute("aria-invalid")).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Add guest" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/first name/));
    expect(description(firstName())).toMatch(/Please enter your guest's first name\./);
    expect(firstName().getAttribute("aria-invalid")).toBe("true");
    expect(lastName().hasAttribute("aria-describedby")).toBe(false);
    expect(lastName().hasAttribute("aria-invalid")).toBe(false);

    fetchMock.mockResolvedValue(json(409, { error: "guest_capacity" }));
    fireEvent.input(firstName(), { target: { value: "Sam" } });
    fireEvent.click(screen.getByRole("button", { name: "Add guest" }));
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toMatch(/guest list is full/),
    );
    expect(firstName().hasAttribute("aria-describedby")).toBe(false);
    expect(firstName().hasAttribute("aria-invalid")).toBe(false);
  });

  it("says so when another device had already named someone", async () => {
    fetchMock.mockResolvedValue(
      json(
        200,
        savedSam({
          created: false,
          plusOne: { ...savedSam().plusOne, firstName: "Alex", lastName: "" },
        }),
      ),
    );
    renderPrompt(household([bo]));
    fireEvent.input(firstName(), { target: { value: "Sam" } });
    fireEvent.click(screen.getByRole("button", { name: "Add guest" }));
    await waitFor(() => expect(screen.getByText(/already added/)).toBeTruthy());
    expect(screen.getByText("Alex")).toBeTruthy();
  });

  it("says so when adding over another device's guest cleared their dietary answers", async () => {
    fetchMock.mockResolvedValue(json(200, savedSam({ created: false, dietaryCleared: true })));
    renderPrompt(household([bo]));
    fireEvent.input(firstName(), { target: { value: "Sam" } });
    fireEvent.input(lastName(), { target: { value: "Park" } });
    fireEvent.click(screen.getByRole("button", { name: "Add guest" }));
    await waitFor(() => expect(screen.getByText(/already added/)).toBeTruthy());
    const notice = screen.getByText(/already added/).textContent ?? "";
    expect(notice).toMatch(/changed to Sam Park/);
    expect(notice).toMatch(/The dietary requirements given for them were cleared/);
  });

  it("explains a refusal and keeps what was typed", async () => {
    fetchMock.mockResolvedValue(json(409, { error: "guest_capacity" }));
    renderPrompt(household([bo]));
    fireEvent.input(firstName(), { target: { value: "Sam" } });
    fireEvent.click(screen.getByRole("button", { name: "Add guest" }));
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toMatch(/guest list is full/),
    );
    expect(firstName().value).toBe("Sam");
  });

  it("asks for a reload when a saved guest comes back in a shape it cannot place", async () => {
    fetchMock.mockResolvedValue(json(200, { plusOne: null, created: true }));
    const { result } = renderPrompt(household([bo]));
    fireEvent.input(firstName(), { target: { value: "Sam" } });
    fireEvent.click(screen.getByRole("button", { name: "Add guest" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/reload the page/));
    expect(result().members.map((m) => m.guestId)).toEqual(["g-bo"]);
  });

  it("explains a network failure", async () => {
    fetchMock.mockRejectedValue(new TypeError("offline"));
    renderPrompt(household([bo]));
    fireEvent.input(firstName(), { target: { value: "Sam" } });
    fireEvent.click(screen.getByRole("button", { name: "Add guest" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/Could not connect/));
  });
});

describe("PlusOnePrompt — a named guest", () => {
  it("shows them with their controls, and says while they still need an answer", () => {
    renderPrompt(household([bo, sam], [reply("g-sam", "e1")]));
    expect(screen.getByText("Sam Park")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Change name" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Remove" })).toBeTruthy();
    expect(screen.getByText(/Answer for Sam under Respond/)).toBeTruthy();
    expect(screen.queryByLabelText("First name")).toBeNull();
  });

  it("stops reminding once every event has an answer for them", () => {
    renderPrompt(household([bo, sam], [reply("g-sam", "e1"), reply("g-sam", "e2")]));
    expect(screen.queryByText(/Answer for Sam under Respond/)).toBeNull();
  });

  it("renames them in place", async () => {
    fetchMock.mockResolvedValue(
      json(
        200,
        savedSam({ created: false, plusOne: { ...savedSam().plusOne, firstName: "Samuel" } }),
      ),
    );
    const { result } = renderPrompt(household([bo, sam]));

    fireEvent.click(screen.getByRole("button", { name: "Change name" }));
    expect(document.activeElement).toBe(firstName());
    expect(firstName().value).toBe("Sam");
    expect(lastName().value).toBe("Park");
    fireEvent.input(firstName(), { target: { value: "Samuel" } });
    fireEvent.click(screen.getByRole("button", { name: "Save name" }));

    await waitFor(() => expect(screen.getByText("Samuel Park")).toBeTruthy());
    expect(fetchMock.mock.calls[0]![1]).toMatchObject({ method: "PUT" });
    expect(result().members.map((m) => m.firstName)).toEqual(["Bo", "Samuel"]);
    expect(document.activeElement?.textContent).toBe("Change name");
  });

  it("warns that a new name clears their dietary answers, and says when it did", async () => {
    fetchMock.mockResolvedValue(
      json(
        200,
        savedSam({
          created: false,
          dietaryCleared: true,
          plusOne: { ...savedSam().plusOne, firstName: "Alex", lastName: "" },
        }),
      ),
    );
    const { result } = renderPrompt(
      household(
        [bo, sam],
        [reply("g-sam", "e1", { dietaryPresets: ["nuts"], consentCurrent: true })],
      ),
    );

    fireEvent.click(screen.getByRole("button", { name: "Change name" }));
    expect(screen.getByText(/clears the dietary requirements you gave for Sam/)).toBeTruthy();
    fireEvent.input(firstName(), { target: { value: "Alex" } });
    fireEvent.input(lastName(), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save name" }));

    await waitFor(() => expect(screen.getByText(/were cleared/)).toBeTruthy());
    expect(result().rsvps[0]).toMatchObject({ dietaryPresets: [], consentCurrent: false });
  });

  it.each([
    [
      "their meal choice and answers alone",
      [],
      { answersCleared: true },
      "meal choice and answers",
    ],
    [
      "everything on file",
      ["nuts"],
      { answersCleared: true, dietaryCleared: true },
      "dietary requirements, meal choice and answers",
    ],
  ])("warns that a new name clears %s, and says so after", async (_, presets, cleared, what) => {
    fetchMock.mockResolvedValue(
      json(
        200,
        savedSam({
          created: false,
          ...cleared,
          plusOne: { ...savedSam().plusOne, firstName: "Alex", lastName: "" },
        }),
      ),
    );
    const rows = [
      reply("g-sam", "e1", { dietaryPresets: presets }),
      reply("g-bo", "e1", { dietaryPresets: ["vegan"] }),
    ];
    const { result } = renderPrompt({
      ...household([bo, sam], rows),
      answers: [samLamb, { ...samLamb, guestId: "g-bo" }],
    });

    fireEvent.click(screen.getByRole("button", { name: "Change name" }));
    expect(screen.getByText(`Changing the name clears the ${what} you gave for Sam.`)).toBeTruthy();
    fireEvent.input(firstName(), { target: { value: "Alex" } });
    fireEvent.click(screen.getByRole("button", { name: "Save name" }));
    await waitFor(() =>
      expect(
        screen.getByText(`The ${what} given for them were cleared. Add them again under Respond.`),
      ).toBeTruthy(),
    );
    expect(result().answers).toMatchObject([{ guestId: "g-bo" }]);

    fireEvent.click(screen.getByRole("button", { name: "Change name" }));
    expect(screen.queryByText(/Changing the name clears/)).toBeNull();
  });

  it("says what a new name cleared when the answer to an earlier try was lost", async () => {
    fetchMock.mockRejectedValueOnce(new Error("net"));
    const alex = { ...savedSam().plusOne, firstName: "Alex" };
    fetchMock.mockResolvedValueOnce(json(200, savedSam({ plusOne: alex, created: false })));
    const given = { dietary: "No sesame", consentCurrent: true };
    const { result } = renderPrompt({
      ...household([bo, sam], [reply("g-sam", "e1", given)]),
      answers: [samLamb],
    });
    fireEvent.click(screen.getByRole("button", { name: "Change name" }));
    fireEvent.input(firstName(), { target: { value: "Alex" } });
    fireEvent.click(screen.getByRole("button", { name: "Save name" }));
    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Save name" }));
    expect(
      await screen.findByText(
        "The dietary requirements, meal choice and answers given for them were cleared. Add them again under Respond.",
      ),
    ).toBeTruthy();
    expect(result().rsvps).toEqual([reply("g-sam", "e1")]);
    expect(result().answers).toEqual([]);
  });

  it.each([
    ["nothing when nothing went", false, null],
    [
      "what another device had given",
      true,
      "The meal choice and answers given for them were cleared. Add them again under Respond.",
    ],
  ])("says, when the same name is saved again, %s", async (_, answersCleared, words) => {
    fetchMock.mockResolvedValue(json(200, savedSam({ created: false, answersCleared })));
    const rows = [reply("g-sam", "e1", { dietary: "No sesame" })];
    renderPrompt({ ...household([bo, sam], rows), answers: [samLamb] });
    fireEvent.click(screen.getByRole("button", { name: "Change name" }));
    fireEvent.click(screen.getByRole("button", { name: "Save name" }));
    await waitFor(() => expect(document.activeElement?.textContent).toBe("Change name"));
    expect(screen.queryByText(/were cleared/)?.textContent ?? null).toBe(words);
  });

  it("leaves the name alone when the change is cancelled", () => {
    renderPrompt(household([bo, sam]));
    fireEvent.click(screen.getByRole("button", { name: "Change name" }));
    fireEvent.input(firstName(), { target: { value: "Zed" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByText("Sam Park")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(document.activeElement?.textContent).toBe("Change name");
  });

  it("asks before removing them, and keeps them on Keep", () => {
    renderPrompt(household([bo, sam]));
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(screen.getByText(/Remove Sam Park\?/)).toBeTruthy();
    expect(document.activeElement?.textContent).toBe("Keep");
    fireEvent.click(screen.getByRole("button", { name: "Keep" }));
    expect(screen.getByText("Sam Park")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(document.activeElement?.textContent).toBe("Remove");
  });

  it.each([
    ["nobody else is coming", "declined", true],
    ["somebody else is", "attending", false],
  ] as const)("says whether the household's answers go with them when %s", (_, status, goes) => {
    const bus = {
      questionId: "bus",
      eventId: "e1",
      guestId: null,
      optionId: null,
      textValue: null,
      boolValue: true,
      optionRetired: false,
      asked: true,
    };
    const rows = [reply("g-bo", "e1", { status }), reply("g-sam", "e1")];
    const answers = [bus, { ...bus, questionId: "wine", guestId: "g-sam" }];
    renderPrompt({ ...household([bo, sam], rows), answers });
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(screen.getByText(/Remove Sam Park\?/).textContent).toBe(
      `Remove Sam Park? Any replies you've given for them are removed too.${
        goes
          ? " Your household's answers for any event nobody else is coming to are removed as well."
          : ""
      }`,
    );
  });

  it("removes them, with their replies, and offers the form again", async () => {
    fetchMock.mockResolvedValue(json(200, { removed: true }));
    const { result } = renderPrompt(household([bo, sam], [reply("g-sam", "e1")]));

    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    fireEvent.click(screen.getByRole("button", { name: "Yes, remove" }));

    await waitFor(() => expect(screen.getByLabelText("First name")).toBeTruthy());
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(`${API}/api/plus-one/g-bo`);
    expect(init).toMatchObject({ method: "DELETE", credentials: "include" });
    expect(result().members.map((m) => m.guestId)).toEqual(["g-bo"]);
    expect(result().rsvps).toEqual([]);
    expect(document.activeElement).toBe(firstName());
  });

  it("keeps the guest, and says why, when the removal is refused", async () => {
    fetchMock.mockResolvedValue(json(403, { error: "rsvp_closed" }));
    const { result } = renderPrompt(household([bo, sam], [reply("g-sam", "e1")]));

    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    fireEvent.click(screen.getByRole("button", { name: "Yes, remove" }));

    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/RSVPs have closed/));
    expect(result().members.map((m) => m.guestId)).toEqual(["g-bo", "g-sam"]);
    expect(result().rsvps).toHaveLength(1);
  });

  it("keeps focus and says so when a guest the member may no longer bring is removed", async () => {
    fetchMock.mockResolvedValue(json(200, { removed: true }));
    const { result } = renderPrompt(household([{ ...bo, plusOneAllowed: false }, sam]));

    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    fireEvent.click(screen.getByRole("button", { name: "Yes, remove" }));

    await waitFor(() => expect(result().members.map((m) => m.guestId)).toEqual(["g-bo"]));
    expect(screen.getByText("Sam Park removed.")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Bringing a guest" }));
  });

  it("offers removal but not a rename once the member may no longer bring a guest", () => {
    renderPrompt(household([{ ...bo, plusOneAllowed: false }, sam]));
    expect(screen.getByText("Sam Park")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Remove" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Change name" })).toBeNull();
  });
});

describe("PlusOnePrompt — after the RSVP deadline", () => {
  it("shows a named guest without controls", () => {
    const { container } = renderPrompt(household([bo, sam]), true);
    expect(within(container).getByText("Sam Park")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByLabelText("First name")).toBeNull();
    expect(screen.queryByText(/Answer for Sam/)).toBeNull();
  });

  it("offers nothing when no guest was named in time", () => {
    const { container } = renderPrompt(household([bo]), true);
    expect(container.innerHTML).toBe("");
  });
});
