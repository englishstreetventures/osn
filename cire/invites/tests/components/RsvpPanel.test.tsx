import { GUEST_RSVP_CONSENT, PLUS_ONE_RSVP_ATTESTATION } from "@cire/dietary";
import { toast } from "@shared/toast";
import { render, cleanup, fireEvent, screen, waitFor, within } from "@tools/solid-testing";
import { createSignal, flush, Show } from "solid-js";
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";

import { mockViewport } from "../../../ui/tests/test-support/viewport";
import { EventSheet } from "../../src/components/EventSheet";
import { SAVED_DWELL_MIN_MS, SAVED_DWELL_MS } from "../../src/components/rsvp-saved";
import { RsvpPanel } from "../../src/components/RsvpPanel";
import type { EventSummary, FamilyMember, RsvpSummary } from "../../src/components/types";
import { browserCloses } from "../test-support/browser-close";
import { description } from "../test-support/described";

vi.mock("@shared/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const event: EventSummary = {
  id: "event-1",
  name: "Mehndi",
  description: "Henna evening",
  startAt: "2026-09-18T16:00:00+10:00",
  endAt: "2026-09-18T22:00:00+10:00",
  timezone: "Australia/Sydney",
  address: "12 Banksia Lane",
  dressCodeDescription: null,
  dressCodePalette: null,
  pinterestUrl: null,
  mapsUrl: null,
  sortOrder: 0,
  imageUrl: null,
};

const priya: FamilyMember = {
  guestId: "guest-priya",
  firstName: "Priya",
  lastName: "Sharma",
  nickname: null,
  eventIds: ["event-1", "event-2"],
};

const raj: FamilyMember = {
  guestId: "guest-raj",
  firstName: "Raj",
  lastName: "Sharma",
  nickname: null,
  eventIds: ["event-1"],
};

const naina: FamilyMember = {
  guestId: "guest-naina",
  firstName: "Naina",
  lastName: "Sharma",
  nickname: null,
  eventIds: ["event-2"],
};

function fieldsetFor(name: string): HTMLElement {
  const legends = document.querySelectorAll("legend");
  for (const l of legends) {
    if ((l.textContent ?? "").includes(name)) {
      return l.closest("fieldset") as HTMLElement;
    }
  }
  throw new Error(`fieldset for ${name} not found`);
}

const openOtherText = (fs: HTMLElement): HTMLInputElement => {
  const other = within(fs).getByRole("checkbox", { name: /^other$/i }) as HTMLInputElement;
  if (!other.checked) fireEvent.click(other);
  return within(fs).getByPlaceholderText(/onion/i) as HTMLInputElement;
};

const pickPreset = (fs: HTMLElement, label: RegExp) =>
  fireEvent.click(within(fs).getByRole("checkbox", { name: label }));

const CONSENT = { name: /^I (agree|confirm)/ };
const consentBox = () => screen.getByRole("checkbox", CONSENT) as HTMLInputElement;
const queryConsentBox = () => screen.queryByRole("checkbox", CONSENT);

const bo: FamilyMember = {
  guestId: "guest-bo",
  firstName: "Bo",
  lastName: "Lee",
  nickname: null,
  eventIds: ["event-1"],
  plusOneAllowed: true,
  plusOneOf: null,
};

const sam: FamilyMember = {
  guestId: "guest-sam",
  firstName: "Sam",
  lastName: "Park",
  nickname: null,
  eventIds: ["event-1"],
  plusOneAllowed: false,
  plusOneOf: "guest-bo",
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const priyaReply: RsvpSummary = {
  guestId: "guest-priya",
  eventId: "event-1",
  status: "attending",
  dietary: "",
  dietaryPresets: [],
  consentCurrent: false,
};

describe("RsvpPanel", () => {
  let restoreViewport = () => {};
  beforeEach(() => {
    restoreViewport = mockViewport(false);
  });
  afterEach(() => {
    restoreViewport();
    restoreViewport = () => {};
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.mocked(toast.success).mockClear();
  });

  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
  });

  it("renders one fieldset per invited member, filtering out members not invited to this event", () => {
    const { getByText, queryByText } = render(() => (
      <RsvpPanel
        event={event}
        members={[priya, raj, naina]}
        apiUrl="https://api.test"
        onClose={() => {}}
      />
    ));

    expect(getByText("Priya Sharma")).toBeTruthy();
    expect(getByText("Raj Sharma")).toBeTruthy();
    expect(queryByText("Naina Sharma")).toBeNull();
  });

  it("toggling Attending reveals dietary input; toggling Not attending hides it", () => {
    render(() => (
      <RsvpPanel event={event} members={[priya]} apiUrl="https://api.test" onClose={() => {}} />
    ));

    const fs = fieldsetFor("Priya");
    expect(within(fs).queryByRole("group", { name: /dietary requirements/i })).toBeNull();

    fireEvent.click(within(fs).getByText("Attending"));
    expect(within(fs).getByRole("group", { name: /dietary requirements for priya/i })).toBeTruthy();

    fireEvent.click(within(fs).getByText("Not attending"));
    expect(within(fs).queryByRole("group", { name: /dietary requirements/i })).toBeNull();
  });

  it("reveals the free-text box only once Other is picked", () => {
    render(() => (
      <RsvpPanel event={event} members={[priya]} apiUrl="https://api.test" onClose={() => {}} />
    ));

    const fs = fieldsetFor("Priya");
    fireEvent.click(within(fs).getByText("Attending"));
    expect(within(fs).queryByPlaceholderText(/onion/i)).toBeNull();

    pickPreset(fs, /^other$/i);
    expect(within(fs).getByPlaceholderText(/onion/i)).toBeTruthy();
  });

  it("opens a legacy prose-only reply with its text visible", () => {
    render(() => (
      <RsvpPanel
        event={event}
        members={[priya]}
        existingRsvps={[
          {
            guestId: "guest-priya",
            eventId: "event-1",
            status: "attending",
            dietary: "Coeliac — strictly gluten free.",
            dietaryPresets: [],
            consentCurrent: true,
          },
        ]}
        apiUrl="https://api.test"
        onClose={() => {}}
      />
    ));

    const fs = fieldsetFor("Priya");
    expect((within(fs).getByPlaceholderText(/onion/i) as HTMLInputElement).value).toBe(
      "Coeliac — strictly gluten free.",
    );
  });

  it("blocks submit and shows an error when nobody in the party has answered", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const onSubmitted = vi.fn();
    const onClose = vi.fn();

    const { getByText } = render(() => (
      <RsvpPanel
        event={event}
        members={[priya, raj]}
        apiUrl="https://api.test"
        onClose={onClose}
        onSubmitted={onSubmitted}
      />
    ));

    fireEvent.click(getByText("Save"));

    await waitFor(() => {
      expect(getByText("Please respond for at least one person in your party.")).toBeTruthy();
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(onSubmitted).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("allows submit with only some members answered, sending just the answered ones", async () => {
    const updatedRsvps: RsvpSummary[] = [
      {
        guestId: "guest-priya",
        eventId: "event-1",
        status: "attending",
        dietary: "",
        dietaryPresets: [],
        consentCurrent: false,
      },
    ];
    const fetchSpy = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ rsvps: updatedRsvps }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchSpy);
    const onSubmitted = vi.fn();
    const onConfirmed = vi.fn();
    vi.useFakeTimers();

    const { getByText } = render(() => (
      <RsvpPanel
        event={event}
        members={[priya, raj]}
        apiUrl="https://api.test"
        onClose={() => {}}
        onSubmitted={onSubmitted}
        onConfirmed={onConfirmed}
        answeringAs={null}
      />
    ));

    fireEvent.click(within(fieldsetFor("Priya")).getByText("Attending"));
    fireEvent.click(getByText("Save"));

    await vi.advanceTimersByTimeAsync(0);
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(fetchSpy).toHaveBeenCalled();

    const parsed = JSON.parse(fetchSpy.mock.calls[0]![1].body);
    expect(parsed.rsvps).toHaveLength(1);
    expect(parsed.rsvps[0]).toMatchObject({ guestId: "guest-priya", eventId: "event-1" });
    expect(parsed).not.toHaveProperty("memberGuestId");
    expect(onSubmitted).toHaveBeenCalledWith(updatedRsvps, undefined, [priya, raj]);

    expect(vi.mocked(toast.success)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(toast.success)).toHaveBeenCalledWith(
      `Your RSVP for ${event.name} has been saved.`,
      { politeness: "off" },
    );
    await vi.advanceTimersByTimeAsync(SAVED_DWELL_MS);
    expect(onConfirmed).not.toHaveBeenCalled();
  });

  it("keeps rows it cannot vouch for out of the page after a successful save", async () => {
    const fetchSpy = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          rsvps: [
            {
              guestId: "guest-priya",
              eventId: "event-1",
              status: "attending",
              dietary: "",
              dietaryPresets: "nuts",
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", fetchSpy);
    const onSubmitted = vi.fn();
    vi.useFakeTimers();

    const { getByText } = render(() => (
      <RsvpPanel
        event={event}
        members={[priya]}
        apiUrl="https://api.test"
        onClose={() => {}}
        onSubmitted={onSubmitted}
      />
    ));

    fireEvent.click(within(fieldsetFor("Priya")).getByText("Attending"));
    fireEvent.click(getByText("Save"));
    await vi.advanceTimersByTimeAsync(0);

    expect(fetchSpy).toHaveBeenCalled();
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(vi.mocked(toast.success)).toHaveBeenCalledTimes(1);
    expect(onSubmitted).not.toHaveBeenCalled();
  });

  it("submit POSTs the expected JSON shape with credentials include and content-type", async () => {
    const updatedRsvps: RsvpSummary[] = [
      {
        guestId: "guest-priya",
        eventId: "event-1",
        status: "attending",
        dietary: "Vegetarian",
        dietaryPresets: [],
        consentCurrent: true,
      },
      {
        guestId: "guest-raj",
        eventId: "event-1",
        status: "declined",
        dietary: "",
        dietaryPresets: [],
        consentCurrent: false,
      },
    ];
    const fetchSpy = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ rsvps: updatedRsvps }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchSpy);
    const onSubmitted = vi.fn();
    const onClose = vi.fn();
    vi.useFakeTimers();

    const { getByText } = render(() => (
      <RsvpPanel
        event={event}
        members={[priya, raj]}
        apiUrl="https://api.test"
        onClose={onClose}
        onSubmitted={onSubmitted}
      />
    ));

    const priyaFs = fieldsetFor("Priya");
    fireEvent.click(within(priyaFs).getByText("Attending"));
    const dietary = openOtherText(priyaFs);
    fireEvent.input(dietary, { target: { value: "Vegetarian" } });
    fireEvent.click(consentBox());

    fireEvent.click(within(fieldsetFor("Raj")).getByText("Not attending"));

    fireEvent.click(getByText("Save"));

    await vi.advanceTimersByTimeAsync(0);
    expect(fetchSpy).toHaveBeenCalled();

    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe("https://api.test/api/rsvp");
    expect(init.credentials).toBe("include");
    expect(init.method).toBe("POST");
    expect(init.headers["Content-Type"]).toBe("application/json");

    const parsed = JSON.parse(init.body);
    expect(parsed).not.toHaveProperty("familyPublicId");
    expect(parsed).toEqual({
      consentVersion: GUEST_RSVP_CONSENT.version,
      rsvps: [
        {
          guestId: "guest-priya",
          eventId: "event-1",
          status: "attending",
          dietary: "Vegetarian",
          dietaryPresets: ["other"],
          dietaryConsent: true,
        },
        {
          guestId: "guest-raj",
          eventId: "event-1",
          status: "declined",
          dietary: "",
          dietaryPresets: [],
          dietaryConsent: false,
        },
      ],
    });

    expect(onSubmitted).toHaveBeenCalledWith(updatedRsvps, undefined, [priya, raj]);
    expect(vi.mocked(toast.success)).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(SAVED_DWELL_MS);
    expect(onClose).toHaveBeenCalled();
  });

  it("does not fire onConfirmed when EDITING a reply that was already complete — toast only", async () => {
    vi.useFakeTimers();
    const alreadyComplete: RsvpSummary[] = [
      {
        guestId: "guest-priya",
        eventId: "event-1",
        status: "attending",
        dietary: "",
        dietaryPresets: [],
        consentCurrent: false,
      },
      {
        guestId: "guest-raj",
        eventId: "event-1",
        status: "attending",
        dietary: "",
        dietaryPresets: [],
        consentCurrent: false,
      },
    ];
    const [priyaYes] = alreadyComplete;
    const rajNo = { guestId: "guest-raj", status: "declined" };
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ rsvps: [priyaYes, { ...priyaYes, ...rajNo }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );
    const onConfirmed = vi.fn();
    const onClose = vi.fn();
    render(() => (
      <RsvpPanel
        event={event}
        members={[priya, raj]}
        existingRsvps={alreadyComplete}
        apiUrl="https://api.test"
        onClose={onClose}
        onConfirmed={onConfirmed}
      />
    ));

    fireEvent.click(within(fieldsetFor("Raj")).getByText("Not attending"));
    fireEvent.click(document.querySelector("button[type='submit']")!);
    await vi.advanceTimersByTimeAsync(0);

    expect(vi.mocked(toast.success)).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(SAVED_DWELL_MS);
    expect(onClose).toHaveBeenCalled();
    expect(onConfirmed).not.toHaveBeenCalled();
  });

  it("fires onConfirmed on the save that COMPLETES a partly-answered party", async () => {
    vi.useFakeTimers();
    const both: RsvpSummary[] = [
      {
        guestId: "guest-priya",
        eventId: "event-1",
        status: "attending",
        dietary: "",
        dietaryPresets: [],
        consentCurrent: false,
      },
      {
        guestId: "guest-raj",
        eventId: "event-1",
        status: "attending",
        dietary: "",
        dietaryPresets: [],
        consentCurrent: false,
      },
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ rsvps: both }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );
    const onConfirmed = vi.fn();
    render(() => (
      <RsvpPanel
        event={event}
        members={[priya, raj]}
        existingRsvps={[both[0]!]}
        apiUrl="https://api.test"
        onClose={() => {}}
        onConfirmed={onConfirmed}
      />
    ));

    fireEvent.click(within(fieldsetFor("Raj")).getByText("Attending"));
    fireEvent.click(document.querySelector("button[type='submit']")!);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(SAVED_DWELL_MS);

    expect(vi.mocked(toast.success)).toHaveBeenCalledTimes(1);
    expect(onConfirmed).toHaveBeenCalledTimes(1);
  });

  async function submitOnce(): Promise<void> {
    const fs = fieldsetFor("Priya");
    fireEvent.click(within(fs).getByText("Attending"));
    fireEvent.click(document.querySelector("button[type='submit']")!);
  }

  it("shows session-expired message on 401", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}", { status: 401 })));
    const { findByText } = render(() => (
      <RsvpPanel event={event} members={[priya]} apiUrl="https://api.test" onClose={() => {}} />
    ));

    await submitOnce();
    expect(await findByText("Your session expired. Please re-enter your code.")).toBeTruthy();
  });

  it("shows authorisation message on 403", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}", { status: 403 })));
    const { findByText } = render(() => (
      <RsvpPanel event={event} members={[priya]} apiUrl="https://api.test" onClose={() => {}} />
    ));

    await submitOnce();
    expect(await findByText("You're not authorised to RSVP for one of those guests.")).toBeTruthy();
  });

  it("distinguishes a deadline 403 from an authorisation 403", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: "rsvp_closed" }), {
          status: 403,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );
    const { findByText } = render(() => (
      <RsvpPanel event={event} members={[priya]} apiUrl="https://api.test" onClose={() => {}} />
    ));

    await submitOnce();
    expect(
      await findByText("RSVPs have closed for this wedding. Please contact the couple directly."),
    ).toBeTruthy();
  });

  it("shows generic message on 400", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}", { status: 400 })));
    const { findByText } = render(() => (
      <RsvpPanel event={event} members={[priya]} apiUrl="https://api.test" onClose={() => {}} />
    ));

    await submitOnce();
    expect(await findByText("Something went wrong. Please try again.")).toBeTruthy();
  });

  it("shows rate-limit message on 429", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}", { status: 429 })));
    const { findByText } = render(() => (
      <RsvpPanel event={event} members={[priya]} apiUrl="https://api.test" onClose={() => {}} />
    ));

    await submitOnce();
    expect(await findByText("Too many requests. Please try again in a moment.")).toBeTruthy();
  });

  it("shows connection message on network error", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("net")));
    const { findByText } = render(() => (
      <RsvpPanel event={event} members={[priya]} apiUrl="https://api.test" onClose={() => {}} />
    ));

    await submitOnce();
    expect(await findByText("Could not connect. Please check your connection.")).toBeTruthy();
  });

  const rajReply = { ...priyaReply, guestId: "guest-raj", status: "declined" as const };
  it.each([
    [
      "lands",
      () => json(200, { rsvps: [priyaReply] }),
      [priyaReply],
      "success",
      ["Your RSVP for Mehndi has been saved.", { politeness: "off" }],
      0,
    ],
    [
      "lands beside a reply changed elsewhere",
      () => json(200, { rsvps: [priyaReply, rajReply] }),
      [priyaReply, rajReply],
      "error",
      ["Raj's reply was changed to Not attending while this page was open. Please check it."],
      0,
    ],
    [
      "is refused",
      () => json(409, { error: "plus_one_changed" }),
      null,
      "error",
      ["Your guest's name has changed since this page opened. Please reload the page."],
      0,
    ],
    [
      "is refused for want of a member",
      () => json(409, { error: "member_required" }),
      null,
      "error",
      ["Choose who you are under the welcome above, then reply."],
      1,
    ],
  ] as const)(
    "goes on with a save the sheet closed on, and shows one toast when it %s",
    async (_, answer, kept, tone, words, asksWho) => {
      let answerWith!: (response: Response) => void;
      const fetchSpy = vi.fn(
        (_url: string, _init: RequestInit) =>
          new Promise<Response>((resolve) => (answerWith = resolve)),
      );
      vi.stubGlobal("fetch", fetchSpy);
      vi.mocked(toast.error).mockClear();
      const onSubmitted = vi.fn();
      const onClose = vi.fn();
      const onMemberRequired = vi.fn();
      const members = [priya, raj];
      const { unmount } = render(() => (
        <RsvpPanel
          event={event}
          members={members}
          apiUrl="https://api.test"
          onClose={onClose}
          onSubmitted={onSubmitted}
          onMemberRequired={onMemberRequired}
        />
      ));
      vi.useFakeTimers();
      fireEvent.click(within(fieldsetFor("Priya")).getByText("Attending"));
      fireEvent.submit(document.querySelector("form")!);
      unmount();
      expect(fetchSpy.mock.calls[0]![1].signal!.aborted).toBe(false);

      answerWith(answer());
      await vi.advanceTimersByTimeAsync(SAVED_DWELL_MS);
      expect(onSubmitted.mock.calls).toEqual(kept ? [[kept, undefined, members]] : []);
      expect(onClose).not.toHaveBeenCalled();
      const other = tone === "success" ? "error" : "success";
      expect(vi.mocked(toast[tone]).mock.calls).toEqual([words]);
      expect(toast[other]).not.toHaveBeenCalled();
      expect(onMemberRequired).toHaveBeenCalledTimes(asksWho);
    },
  );

  it("prefills attending status and dietary from existingRsvps", () => {
    const existing: RsvpSummary[] = [
      {
        guestId: "guest-priya",
        eventId: "event-1",
        status: "attending",
        dietary: "Vegan",
        dietaryPresets: [],
        consentCurrent: true,
      },
      {
        guestId: "guest-raj",
        eventId: "event-1",
        status: "declined",
        dietary: "",
        dietaryPresets: [],
        consentCurrent: false,
      },
    ];

    render(() => (
      <RsvpPanel
        event={event}
        members={[priya, raj]}
        existingRsvps={existing}
        apiUrl="https://api.test"
        onClose={() => {}}
      />
    ));

    const priyaFs = fieldsetFor("Priya");
    expect(openOtherText(priyaFs).value).toBe("Vegan");
    expect(within(priyaFs).getByText("Attending").getAttribute("aria-pressed")).toBe("true");

    const rajFs = fieldsetFor("Raj");
    expect(within(rajFs).getByText("Not attending").getAttribute("aria-pressed")).toBe("true");
    expect(within(rajFs).queryByPlaceholderText(/onion/i)).toBeNull();
  });

  it("treats existing 'maybe' status as null (binary UX)", () => {
    const existing: RsvpSummary[] = [
      {
        guestId: "guest-priya",
        eventId: "event-1",
        status: "maybe",
        dietary: "",
        dietaryPresets: [],
        consentCurrent: false,
      },
    ];

    render(() => (
      <RsvpPanel
        event={event}
        members={[priya]}
        existingRsvps={existing}
        apiUrl="https://api.test"
        onClose={() => {}}
      />
    ));

    const fs = fieldsetFor("Priya");
    expect(within(fs).queryByPlaceholderText(/onion/i)).toBeNull();
    expect(within(fs).getByText("Attending").getAttribute("aria-pressed")).toBe("false");
    expect(within(fs).getByText("Not attending").getAttribute("aria-pressed")).toBe("false");
  });

  it("hides the consent checkbox until there is dietary data to authorise", () => {
    render(() => (
      <RsvpPanel event={event} members={[priya]} apiUrl="https://api.test" onClose={() => {}} />
    ));

    const fs = fieldsetFor("Priya");
    fireEvent.click(within(fs).getByText("Attending"));
    expect(queryConsentBox()).toBeNull();

    pickPreset(fs, /^vegan$/i);
    const checkbox = consentBox();
    expect(checkbox.checked).toBe(false);
    const privacyLink = screen.getByRole("link", {
      name: /^privacy notice ?\(opens in a new tab\)$/,
    });
    expect(privacyLink.getAttribute("href")).toBe("/privacy/");
  });

  it("asks for consent ONCE and names everyone it covers", () => {
    render(() => (
      <RsvpPanel
        event={event}
        members={[priya, raj]}
        apiUrl="https://api.test"
        onClose={() => {}}
      />
    ));

    const priyaFs = fieldsetFor("Priya");
    const rajFs = fieldsetFor("Raj");
    fireEvent.click(within(priyaFs).getByText("Attending"));
    fireEvent.click(within(rajFs).getByText("Attending"));
    pickPreset(priyaFs, /^vegan$/i);
    pickPreset(rajFs, /^nuts$/i);

    expect(screen.getAllByRole("checkbox", CONSENT)).toHaveLength(1);
    expect(consentBox().closest("label")?.textContent).toContain(
      GUEST_RSVP_CONSENT.text("Priya and Raj"),
    );
  });

  it("never pre-ticks consent on behalf of a member who has never given it", () => {
    render(() => (
      <RsvpPanel
        event={event}
        members={[priya, raj]}
        existingRsvps={[
          {
            guestId: "guest-priya",
            eventId: "event-1",
            status: "attending",
            dietary: "",
            dietaryPresets: ["vegan"],
            consentCurrent: true,
          },
        ]}
        apiUrl="https://api.test"
        onClose={() => {}}
      />
    ));

    expect(consentBox().checked).toBe(true);

    const rajFs = fieldsetFor("Raj");
    fireEvent.click(within(rajFs).getByText("Attending"));
    pickPreset(rajFs, /^nuts$/i);

    expect(consentBox().checked).toBe(false);
  });

  it("lets a pre-ticked consent box be unticked, and then blocks submit", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    const { getByText } = render(() => (
      <RsvpPanel
        event={event}
        members={[priya]}
        existingRsvps={[
          {
            guestId: "guest-priya",
            eventId: "event-1",
            status: "attending",
            dietary: "",
            dietaryPresets: ["vegan"],
            consentCurrent: true,
          },
        ]}
        apiUrl="https://api.test"
        onClose={() => {}}
      />
    ));

    const box = consentBox();
    expect(box.checked).toBe(true);

    fireEvent.click(box);
    expect(consentBox().checked).toBe(false);

    fireEvent.click(getByText("Save"));
    await waitFor(() => expect(getByText(/tick the box/i)).toBeTruthy());
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("re-asks when the stored consent predates the current copy", () => {
    render(() => (
      <RsvpPanel
        event={event}
        members={[priya]}
        existingRsvps={[
          {
            guestId: "guest-priya",
            eventId: "event-1",
            status: "attending",
            dietary: "",
            dietaryPresets: ["vegan"],
            consentCurrent: false,
          },
        ]}
        apiUrl="https://api.test"
        onClose={() => {}}
      />
    ));
    expect(consentBox().checked).toBe(false);
  });

  it("opens a row from an API that sends neither dietary field with nothing picked and no consent", () => {
    render(() => (
      <RsvpPanel
        event={event}
        members={[priya]}
        existingRsvps={[
          { guestId: "guest-priya", eventId: "event-1", status: "attending", dietary: "" },
        ]}
        apiUrl="https://api.test"
        onClose={() => {}}
      />
    ));
    const fs = fieldsetFor("Priya");
    for (const box of within(fs).getAllByRole("checkbox") as HTMLInputElement[]) {
      expect(box.checked).toBe(false);
    }
    pickPreset(fs, /^nuts$/i);
    expect(consentBox().checked).toBe(false);
  });

  it("sends back a preset key this build does not know after the guest edits the picker", async () => {
    const fetchSpy = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ rsvps: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchSpy);

    const { getByText } = render(() => (
      <RsvpPanel
        event={event}
        members={[priya]}
        existingRsvps={[
          {
            guestId: "guest-priya",
            eventId: "event-1",
            status: "attending",
            dietary: "",
            dietaryPresets: ["vegan", "a_future_key"],
            consentCurrent: true,
          },
        ]}
        apiUrl="https://api.test"
        onClose={() => {}}
      />
    ));

    pickPreset(fieldsetFor("Priya"), /^nuts$/i);
    fireEvent.click(consentBox());
    fireEvent.click(getByText("Save"));

    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    const parsed = JSON.parse(fetchSpy.mock.calls[0]![1].body);
    expect(parsed.rsvps[0].dietaryPresets).toEqual(["vegan", "nuts", "a_future_key"]);
    expect(parsed.rsvps[0].dietaryConsent).toBe(true);
  });

  it("shows a stored key this build does not know, and asks for consent over it", async () => {
    const fetchSpy = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ rsvps: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchSpy);

    const { getByText } = render(() => (
      <RsvpPanel
        event={event}
        members={[priya]}
        existingRsvps={[
          {
            guestId: "guest-priya",
            eventId: "event-1",
            status: "attending",
            dietary: "",
            dietaryPresets: ["a_future_key"],
            consentCurrent: false,
          },
        ]}
        apiUrl="https://api.test"
        onClose={() => {}}
      />
    ));

    const pill = within(fieldsetFor("Priya")).getByRole("checkbox", {
      name: "A future key",
    }) as HTMLInputElement;
    expect(pill.checked).toBe(true);

    expect(consentBox().checked).toBe(false);
    fireEvent.click(getByText("Save"));
    await waitFor(() => expect(getByText(/tick the box/i)).toBeTruthy());
    expect(fetchSpy).not.toHaveBeenCalled();

    fireEvent.click(consentBox());
    fireEvent.click(getByText("Save"));
    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    const parsed = JSON.parse(fetchSpy.mock.calls[0]![1].body);
    expect(parsed.rsvps[0].dietaryPresets).toEqual(["a_future_key"]);
    expect(parsed.rsvps[0].dietaryConsent).toBe(true);
  });

  it("lets the guest untick a stored key this build does not know", async () => {
    const fetchSpy = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ rsvps: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchSpy);

    const { getByText } = render(() => (
      <RsvpPanel
        event={event}
        members={[priya]}
        existingRsvps={[
          {
            guestId: "guest-priya",
            eventId: "event-1",
            status: "attending",
            dietary: "",
            dietaryPresets: ["a_future_key"],
            consentCurrent: false,
          },
        ]}
        apiUrl="https://api.test"
        onClose={() => {}}
      />
    ));

    pickPreset(fieldsetFor("Priya"), /^a future key$/i);
    expect(queryConsentBox()).toBeNull();
    fireEvent.click(getByText("Save"));
    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    const parsed = JSON.parse(fetchSpy.mock.calls[0]![1].body);
    expect(parsed.rsvps[0].dietaryPresets).toEqual([]);
    expect(parsed.rsvps[0].dietaryConsent).toBe(false);
  });

  it("blocks submit when a newly-covered member has no prior consent", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    const { getByText } = render(() => (
      <RsvpPanel
        event={event}
        members={[priya, raj]}
        existingRsvps={[
          {
            guestId: "guest-priya",
            eventId: "event-1",
            status: "attending",
            dietary: "",
            dietaryPresets: ["vegan"],
            consentCurrent: true,
          },
        ]}
        apiUrl="https://api.test"
        onClose={() => {}}
      />
    ));

    const rajFs = fieldsetFor("Raj");
    fireEvent.click(within(rajFs).getByText("Attending"));
    pickPreset(rajFs, /^nuts$/i);
    fireEvent.click(getByText("Save"));

    await waitFor(() => {
      expect(getByText(/tick the box/i)).toBeTruthy();
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("blocks submit and shows an error when dietary is entered without consent", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    const { getByText } = render(() => (
      <RsvpPanel event={event} members={[priya]} apiUrl="https://api.test" onClose={() => {}} />
    ));

    const fs = fieldsetFor("Priya");
    fireEvent.click(within(fs).getByText("Attending"));
    pickPreset(fs, /^vegan$/i);
    fireEvent.click(getByText("Save"));

    await waitFor(() => {
      expect(
        getByText("Please tick the box to let us store this for Priya, or clear it."),
      ).toBeTruthy();
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("allows submit with empty dietary and no consent needed", async () => {
    const fetchSpy = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ rsvps: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchSpy);

    const { getByText } = render(() => (
      <RsvpPanel event={event} members={[priya]} apiUrl="https://api.test" onClose={() => {}} />
    ));

    fireEvent.click(within(fieldsetFor("Priya")).getByText("Attending"));
    fireEvent.click(getByText("Save"));

    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    const parsed = JSON.parse(fetchSpy.mock.calls[0][1].body);
    expect(parsed.rsvps[0]).toEqual({
      guestId: "guest-priya",
      eventId: "event-1",
      status: "attending",
      dietary: "",
      dietaryPresets: [],
      dietaryConsent: false,
      unchanged: { dietary: "", dietaryPresets: [] },
    });
  });

  it("prefills the consent box as ticked when an existing RSVP carries dietary", () => {
    const existing: RsvpSummary[] = [
      {
        guestId: "guest-priya",
        eventId: "event-1",
        status: "attending",
        dietary: "Vegan",
        dietaryPresets: [],
        consentCurrent: true,
      },
    ];
    render(() => (
      <RsvpPanel
        event={event}
        members={[priya]}
        existingRsvps={existing}
        apiUrl="https://api.test"
        onClose={() => {}}
      />
    ));

    const checkbox = consentBox();
    expect(checkbox.checked).toBe(true);
  });

  it("does not log dietary input to console (frontend redaction sanity)", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
    const debugSpy = vi.spyOn(console, "debug").mockImplementation(() => {});

    const fetchSpy = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ rsvps: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchSpy);

    const { getByText } = render(() => (
      <RsvpPanel event={event} members={[priya]} apiUrl="https://api.test" onClose={() => {}} />
    ));

    const fs = fieldsetFor("Priya");
    fireEvent.click(within(fs).getByText("Attending"));
    fireEvent.input(openOtherText(fs), {
      target: { value: "peanut allergy" },
    });
    fireEvent.click(consentBox());
    fireEvent.click(getByText("Save"));

    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());

    const allCalls = [
      ...logSpy.mock.calls,
      ...warnSpy.mock.calls,
      ...errorSpy.mock.calls,
      ...infoSpy.mock.calls,
      ...debugSpy.mock.calls,
    ].flat();

    for (const arg of allCalls) {
      const s = typeof arg === "string" ? arg : JSON.stringify(arg);
      expect(s).not.toContain("peanut");
    }
  });

  it("shows the preview banner in preview mode", () => {
    const { getByText } = render(() => (
      <RsvpPanel
        event={event}
        members={[priya]}
        apiUrl="https://api.test"
        preview={true}
        onClose={() => {}}
      />
    ));
    expect(getByText(/Nothing you send here is saved/i)).toBeTruthy();
    expect(getByText(/Nothing you send here is saved/i).closest("[role='status']")).not.toBeNull();
  });

  it("treats a valid submit as a no-op in preview mode: closes, never POSTs", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const onClose = vi.fn();
    const onSubmitted = vi.fn();

    const { getByText } = render(() => (
      <RsvpPanel
        event={event}
        members={[priya]}
        apiUrl="https://api.test"
        preview={true}
        onClose={onClose}
        onSubmitted={onSubmitted}
      />
    ));

    vi.useFakeTimers();
    fireEvent.click(within(fieldsetFor("Priya")).getByText("Attending"));
    fireEvent.click(getByText("Save"));

    await vi.advanceTimersByTimeAsync(SAVED_DWELL_MS);
    expect(onClose).toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(onSubmitted).not.toHaveBeenCalled();
  });

  it("plays the guest's confirmation in preview without claiming anything was stored", async () => {
    const onSubmitted = vi.fn();
    vi.stubGlobal("fetch", vi.fn());

    const { getByRole, findByText } = render(() => (
      <RsvpPanel
        event={event}
        members={[priya]}
        apiUrl="https://api.test"
        preview={true}
        onClose={() => {}}
        onSubmitted={onSubmitted}
      />
    ));

    fireEvent.click(within(fieldsetFor("Priya")).getByText("Attending"));
    fireEvent.click(getByRole("button", { name: "Save" }));

    expect(await findByText("Saved")).toBeTruthy();
    expect(onSubmitted).not.toHaveBeenCalled();
    expect(vi.mocked(toast.success)).toHaveBeenCalledTimes(1);
  });

  it("allows a partial submit in preview mode too, without the celebration cue", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const onClose = vi.fn();
    const onConfirmed = vi.fn();
    vi.useFakeTimers();

    const { getByText } = render(() => (
      <RsvpPanel
        event={event}
        members={[priya, raj]}
        apiUrl="https://api.test"
        preview={true}
        onClose={onClose}
        onConfirmed={onConfirmed}
      />
    ));

    fireEvent.click(within(fieldsetFor("Priya")).getByText("Attending"));
    fireEvent.click(getByText("Save"));

    await vi.advanceTimersByTimeAsync(0);
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(SAVED_DWELL_MS);
    expect(onClose).toHaveBeenCalled();
    expect(onConfirmed).not.toHaveBeenCalled();
  });

  it("still blocks an empty submit in preview mode", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const onClose = vi.fn();

    const { getByText } = render(() => (
      <RsvpPanel
        event={event}
        members={[priya, raj]}
        apiUrl="https://api.test"
        preview={true}
        onClose={onClose}
      />
    ));

    fireEvent.click(getByText("Save"));

    await waitFor(() =>
      expect(getByText("Please respond for at least one person in your party.")).toBeTruthy(),
    );
    expect(onClose).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("becomes a read-only view once RSVPs are closed", () => {
    const { getByText, queryByText } = render(() => (
      <RsvpPanel
        event={event}
        members={[priya]}
        existingRsvps={[
          {
            guestId: "guest-priya",
            eventId: "event-1",
            status: "attending",
            dietary: "Vegan",
            dietaryPresets: [],
            consentCurrent: true,
          },
        ]}
        apiUrl="https://api.test"
        closed
        closedOn="Tuesday 1 September 2026"
        onClose={() => {}}
      />
    ));

    expect(getByText(/RSVPs closed on Tuesday 1 September 2026/)).toBeTruthy();
    expect(
      getByText(/RSVPs closed on Tuesday 1 September 2026/).closest("[role='status']"),
    ).not.toBeNull();

    expect(queryByText("Save")).toBeNull();
    expect(document.querySelector("button[type='submit']")).toBeNull();
    expect(getByText("Close")).toBeTruthy();
    expect(queryByText("Cancel")).toBeNull();

    const fs = fieldsetFor("Priya");
    expect(within(fs).getByText("Attending").tagName).toBe("P");
    expect(within(fs).queryByRole("button", { name: /attending/i })).toBeNull();
    expect(openOtherText(fs).disabled).toBe(true);
  });

  it("states what is stored in place of the consent box once closed", () => {
    render(() => (
      <RsvpPanel
        event={event}
        members={[bo, sam]}
        existingRsvps={[
          {
            guestId: "guest-bo",
            eventId: "event-1",
            status: "attending",
            dietary: "No nuts",
            dietaryPresets: [],
            consentCurrent: false,
          },
          {
            guestId: "guest-sam",
            eventId: "event-1",
            status: "attending",
            dietary: "",
            dietaryPresets: ["vegan"],
            consentCurrent: false,
          },
        ]}
        apiUrl="https://api.test"
        closed
        onClose={() => {}}
      />
    ));

    expect(queryConsentBox()).toBeNull();
    const line = screen.getByText(/Dietary requirements on file are shared/);
    expect(line.textContent).toBe(
      "Dietary requirements on file are shared with the couple, their caterers and the venue. To change or remove any of it, ask the couple, or ask us: see our privacy notice (opens in a new tab).",
    );
    expect(
      within(line)
        .getByRole("link", { name: /^privacy notice ?\(opens in a new tab\)$/ })
        .getAttribute("href"),
    ).toBe("/privacy/");
  });

  it.each([
    ["only the household's own members", "guest-bo", "guest-sam"],
    ["only a plus-one", "guest-sam", "guest-bo"],
  ])("states it once closed when %s have dietary data on file", (_, withData, without) => {
    const row = (guestId: string, dietary: string) => ({
      guestId,
      eventId: "event-1",
      status: "attending" as const,
      dietary,
      dietaryPresets: [],
      consentCurrent: true,
    });
    render(() => (
      <RsvpPanel
        event={event}
        members={[bo, sam]}
        existingRsvps={[row(withData, "No nuts"), row(without, "")]}
        apiUrl="https://api.test"
        closed
        onClose={() => {}}
      />
    ));
    expect(screen.getByText(/Dietary requirements on file are shared/)).toBeTruthy();
    expect(queryConsentBox()).toBeNull();
  });

  it("says nothing about dietary data once closed when none is on file", () => {
    render(() => (
      <RsvpPanel
        event={event}
        members={[priya]}
        existingRsvps={[
          {
            guestId: "guest-priya",
            eventId: "event-1",
            status: "attending",
            dietary: "",
            dietaryPresets: [],
            consentCurrent: false,
          },
        ]}
        apiUrl="https://api.test"
        closed
        onClose={() => {}}
      />
    ));
    expect(screen.queryByText(/Dietary requirements on file/)).toBeNull();
  });

  it("shows a plus-one's reply and both households' dietary answers read-only once closed", () => {
    render(() => (
      <RsvpPanel
        event={event}
        members={[bo, sam]}
        existingRsvps={[
          {
            guestId: "guest-bo",
            eventId: "event-1",
            status: "attending",
            dietary: "",
            dietaryPresets: ["vegan"],
            consentCurrent: true,
          },
          {
            guestId: "guest-sam",
            eventId: "event-1",
            status: "attending",
            dietary: "No shellfish",
            dietaryPresets: ["other"],
            consentCurrent: true,
          },
        ]}
        apiUrl="https://api.test"
        closed
        onClose={() => {}}
      />
    ));

    for (const name of ["Bo", "Sam"]) {
      const fs = fieldsetFor(name);
      expect({ name, answer: within(fs).queryByText("Attending")?.tagName }).toEqual({
        name,
        answer: "P",
      });
      const boxes = within(fs).getAllByRole("checkbox") as HTMLInputElement[];
      expect({ name, enabled: boxes.filter((b) => !b.disabled).map((b) => b.value) }).toEqual({
        name,
        enabled: [],
      });
    }
    expect(
      (within(fieldsetFor("Bo")).getByRole("checkbox", { name: /vegan/i }) as HTMLInputElement)
        .checked,
    ).toBe(true);
    const samText = within(fieldsetFor("Sam")).getByPlaceholderText(/onion/i) as HTMLInputElement;
    expect(samText.value).toBe("No shellfish");
    expect(samText.disabled).toBe(true);
    expect(document.querySelector("button[type='submit']")).toBeNull();
  });

  it("says “Not decided” for a member whose reply on file is maybe, once closed", () => {
    render(() => (
      <RsvpPanel
        event={event}
        members={[priya, raj]}
        existingRsvps={[
          {
            guestId: "guest-priya",
            eventId: "event-1",
            status: "maybe",
            dietary: "",
            dietaryPresets: [],
            consentCurrent: false,
          },
          {
            guestId: "guest-raj",
            eventId: "event-1",
            status: "declined",
            dietary: "",
            dietaryPresets: [],
            consentCurrent: false,
          },
        ]}
        apiUrl="https://api.test"
        closed
        onClose={() => {}}
      />
    ));

    const priyaSet = fieldsetFor("Priya");
    expect(within(priyaSet).getByText("Not decided")).toBeTruthy();
    expect(within(priyaSet).queryByRole("button", { name: "Attending" })).toBeNull();
    expect(within(fieldsetFor("Raj")).getByText("Not attending")).toBeTruthy();
    expect(within(fieldsetFor("Raj")).queryByText("Not decided")).toBeNull();
  });

  it("shows a maybe member's dietary data on file once closed, and says it is shared", () => {
    render(() => (
      <RsvpPanel
        event={event}
        members={[priya]}
        existingRsvps={[
          {
            guestId: "guest-priya",
            eventId: "event-1",
            status: "maybe",
            dietary: "",
            dietaryPresets: ["vegan"],
            consentCurrent: true,
          },
        ]}
        apiUrl="https://api.test"
        closed
        onClose={() => {}}
      />
    ));

    const vegan = within(fieldsetFor("Priya")).getByRole("checkbox", {
      name: /vegan/i,
    }) as HTMLInputElement;
    expect({ checked: vegan.checked, disabled: vegan.disabled }).toEqual({
      checked: true,
      disabled: true,
    });
    expect(screen.getByText(/Dietary requirements on file are shared/)).toBeTruthy();
  });

  it("shows only what is on file when the deadline passes over unsaved edits", async () => {
    const [closed, setClosed] = createSignal(false);
    render(() => (
      <RsvpPanel
        event={event}
        members={[priya, raj]}
        existingRsvps={[
          {
            guestId: "guest-raj",
            eventId: "event-1",
            status: "declined",
            dietary: "",
            dietaryPresets: [],
            consentCurrent: false,
          },
        ]}
        apiUrl="https://api.test"
        closed={closed()}
        onClose={() => {}}
      />
    ));
    for (const name of ["Priya", "Raj"]) {
      const fs = fieldsetFor(name);
      fireEvent.click(within(fs).getByRole("button", { name: "Attending" }));
      pickPreset(fs, /vegan/i);
    }

    setClosed(true);

    await waitFor(() => expect(within(fieldsetFor("Priya")).getByText("No reply")).toBeTruthy());
    expect(within(fieldsetFor("Raj")).getByText("Not attending")).toBeTruthy();
    for (const name of ["Priya", "Raj"]) {
      expect({ name, boxes: within(fieldsetFor(name)).queryAllByRole("checkbox").length }).toEqual({
        name,
        boxes: 0,
      });
    }
    expect(screen.queryByText(/Dietary requirements on file/)).toBeNull();
  });

  it("starts a form the deadline reopens from what is on file", () => {
    const [closed, setClosed] = createSignal(false);
    render(() => (
      <RsvpPanel
        event={event}
        members={[priya]}
        existingRsvps={[]}
        apiUrl="https://api.test"
        closed={closed()}
        onClose={() => {}}
      />
    ));
    const attending = () => within(fieldsetFor("Priya")).getByRole("button", { name: "Attending" });
    fireEvent.click(attending());
    expect(attending().getAttribute("aria-pressed")).toBe("true");

    setClosed(true);
    flush();
    setClosed(false);
    flush();

    expect(attending().getAttribute("aria-pressed")).toBe("false");
  });

  it("moves no focus when it opens on an event already closed", () => {
    (document.activeElement as HTMLElement | null)?.blur();
    render(() => (
      <RsvpPanel
        event={event}
        members={[priya]}
        existingRsvps={[]}
        apiUrl="https://api.test"
        closed
        onClose={() => {}}
      />
    ));
    flush();
    expect(document.activeElement).toBe(document.body);
  });

  it("puts focus on Close when the deadline passes with focus nowhere", () => {
    const [closed, setClosed] = createSignal<boolean | undefined>(undefined);
    render(() => (
      <RsvpPanel
        event={event}
        members={[priya]}
        existingRsvps={[]}
        apiUrl="https://api.test"
        closed={closed()}
        onClose={() => {}}
      />
    ));
    flush();
    (document.activeElement as HTMLElement | null)?.blur();

    setClosed(true);
    flush();

    expect(document.activeElement?.textContent).toBe("Close");
  });

  it("says “Not decided” only for that member's own maybe on this event", () => {
    render(() => (
      <RsvpPanel
        event={event}
        members={[priya, raj]}
        existingRsvps={[
          {
            guestId: "guest-priya",
            eventId: "event-1",
            status: "maybe",
            dietary: "",
            dietaryPresets: [],
            consentCurrent: false,
          },
          {
            guestId: "guest-raj",
            eventId: "event-2",
            status: "maybe",
            dietary: "",
            dietaryPresets: [],
            consentCurrent: false,
          },
        ]}
        apiUrl="https://api.test"
        closed
        onClose={() => {}}
      />
    ));

    const rajSet = fieldsetFor("Raj");
    expect(within(rajSet).queryByText("Not decided")).toBeNull();
    expect(within(rajSet).getByText("No reply")).toBeTruthy();
  });

  it("never POSTs from a closed sheet, even on a form-level submit", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const onClose = vi.fn();

    render(() => (
      <RsvpPanel
        event={event}
        members={[priya]}
        existingRsvps={[
          {
            guestId: "guest-priya",
            eventId: "event-1",
            status: "attending",
            dietary: "",
            dietaryPresets: [],
            consentCurrent: false,
          },
        ]}
        apiUrl="https://api.test"
        closed
        onClose={onClose}
      />
    ));

    fireEvent.submit(document.querySelector("form")!);

    await waitFor(() => expect(fetchSpy).not.toHaveBeenCalled());
    expect(onClose).not.toHaveBeenCalled();
  });

  it("rescues focus into the sheet when the deadline passes with Save focused", async () => {
    const [closed, setClosed] = createSignal(false);
    render(() => (
      <RsvpPanel
        event={event}
        members={[priya]}
        existingRsvps={[
          {
            guestId: "guest-priya",
            eventId: "event-1",
            status: "attending",
            dietary: "",
            dietaryPresets: [],
            consentCurrent: false,
          },
        ]}
        apiUrl="https://api.test"
        closed={closed()}
        onClose={() => {}}
      />
    ));

    const save = document.querySelector("button[type='submit']") as HTMLButtonElement;
    save.focus();
    expect(document.activeElement).toBe(save);

    setClosed(true);

    await waitFor(() => expect(document.querySelector("button[type='submit']")).toBeNull());
    expect(document.activeElement).not.toBe(document.body);
    expect((document.activeElement as HTMLElement).textContent).toContain("Close");
  });

  it("rescues focus the same way when the deadline passes with an answer button focused", async () => {
    const [closed, setClosed] = createSignal(false);
    render(() => (
      <RsvpPanel
        event={event}
        members={[priya]}
        apiUrl="https://api.test"
        closed={closed()}
        onClose={() => {}}
      />
    ));
    within(fieldsetFor("Priya")).getByRole("button", { name: "Attending" }).focus();

    setClosed(true);

    await waitFor(() => expect(within(fieldsetFor("Priya")).getByText("No reply")).toBeTruthy());
    expect((document.activeElement as HTMLElement).textContent).toContain("Close");
  });

  it("rescues nothing while it is hidden behind the details", async () => {
    const [closed, setClosed] = createSignal(false);
    render(() => (
      <RsvpPanel
        event={event}
        members={[priya]}
        apiUrl="https://api.test"
        closed={closed()}
        active={false}
        onClose={() => {}}
      />
    ));
    const save = document.querySelector("button[type='submit']") as HTMLButtonElement;
    save.focus();

    setClosed(true);

    await waitFor(() => expect(document.querySelector("button[type='submit']")).toBeNull());
    expect(document.activeElement).toBe(document.body);
  });

  it("leaves focus alone when it was never inside the sheet", async () => {
    const [closed, setClosed] = createSignal(false);
    const outside = document.createElement("button");
    outside.textContent = "elsewhere";
    document.body.append(outside);

    render(() => (
      <RsvpPanel
        event={event}
        members={[priya]}
        apiUrl="https://api.test"
        closed={closed()}
        onClose={() => {}}
      />
    ));

    outside.focus();
    setClosed(true);

    await waitFor(() => expect(document.querySelector("button[type='submit']")).toBeNull());
    expect(document.activeElement).toBe(outside);
    outside.remove();
  });

  it("still shows the closed banner when the deadline day is unknown", () => {
    const { getByText } = render(() => (
      <RsvpPanel
        event={event}
        members={[priya]}
        apiUrl="https://api.test"
        closed
        onClose={() => {}}
      />
    ));
    expect(getByText(/RSVPs have closed/)).toBeTruthy();
  });

  describe("confirmed state", () => {
    async function confirmOnce(props: Partial<{ onClose: () => void; withDietary: boolean }> = {}) {
      const rsvps: RsvpSummary[] = [
        {
          guestId: "guest-priya",
          eventId: "event-1",
          status: "attending",
          dietary: props.withDietary ? "Vegetarian" : "",
          dietaryPresets: [],
          consentCurrent: props.withDietary === true,
        },
      ];
      const fetchSpy = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ rsvps }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
      vi.stubGlobal("fetch", fetchSpy);

      const view = render(() => (
        <RsvpPanel
          event={event}
          members={[priya]}
          apiUrl="https://api.test"
          onClose={props.onClose ?? (() => {})}
        />
      ));

      fireEvent.click(within(fieldsetFor("Priya")).getByText("Attending"));
      if (props.withDietary) {
        const fs = fieldsetFor("Priya");
        fireEvent.input(openOtherText(fs), {
          target: { value: "Vegetarian" },
        });
        fireEvent.click(consentBox());
      }
      const save = view.getByRole("button", { name: "Save" });
      save.focus();
      fireEvent.click(save);

      await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
      await view.findByText("Saved");
      return { ...view, fetchSpy };
    }

    it("swaps the Save button's label for the recorded-reply wording", async () => {
      const { getByRole } = await confirmOnce();
      expect(getByRole("button", { name: "Saved" })).toBeTruthy();
    });

    it("carries no fill sweep or tick — that confirmation now plays on the Respond button", async () => {
      await confirmOnce();
      const submit = document.querySelector("button[type='submit']") as HTMLElement;
      expect(submit.querySelector("span[aria-hidden='true']")).toBeNull();
      expect(submit.querySelector("svg")).toBeNull();
    });

    it("holds onConfirmed until the sheet actually closes, so the celebration is not spent behind it", async () => {
      const onConfirmed = vi.fn();
      const onClose = vi.fn();
      const rsvps: RsvpSummary[] = [
        {
          guestId: "guest-priya",
          eventId: "event-1",
          status: "attending",
          dietary: "",
          dietaryPresets: [],
          consentCurrent: false,
        },
      ];
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(
          new Response(JSON.stringify({ rsvps }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        ),
      );
      vi.useFakeTimers();
      render(() => (
        <RsvpPanel
          event={event}
          members={[priya]}
          apiUrl="https://api.test"
          onClose={onClose}
          onConfirmed={onConfirmed}
        />
      ));
      fireEvent.click(within(fieldsetFor("Priya")).getByText("Attending"));
      fireEvent.click(document.querySelector("button[type='submit']") as HTMLElement);

      await vi.advanceTimersByTimeAsync(0);
      expect(document.querySelector("button[type='submit']")!.textContent).toContain("Saved");
      expect(onConfirmed).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(SAVED_DWELL_MS);
      expect(onConfirmed).toHaveBeenCalledTimes(1);
      expect(onClose).toHaveBeenCalledTimes(1);

      expect(onConfirmed.mock.invocationCallOrder[0]!).toBeLessThan(
        onClose.mock.invocationCallOrder[0]!,
      );
    });

    function submitWithPendingReply(onClose: () => void) {
      let land!: (r: Response) => void;
      vi.stubGlobal(
        "fetch",
        vi.fn(
          () =>
            new Promise<Response>((resolve) => {
              land = resolve;
            }),
        ),
      );
      vi.useFakeTimers();
      render(() => (
        <RsvpPanel event={event} members={[priya]} apiUrl="https://api.test" onClose={onClose} />
      ));
      fireEvent.click(within(fieldsetFor("Priya")).getByText("Attending"));
      fireEvent.click(document.querySelector("button[type='submit']") as HTMLElement);
      const rsvps: RsvpSummary[] = [
        {
          guestId: "guest-priya",
          eventId: "event-1",
          status: "attending",
          dietary: "",
          dietaryPresets: [],
          consentCurrent: false,
        },
      ];
      return () =>
        land(
          new Response(JSON.stringify({ rsvps }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        );
    }

    it("charges a slow reply against the dwell instead of stacking on top of it", async () => {
      const onClose = vi.fn();
      const land = submitWithPendingReply(onClose);

      await vi.advanceTimersByTimeAsync(SAVED_DWELL_MS + 400);
      expect(onClose).not.toHaveBeenCalled();
      land();
      await vi.advanceTimersByTimeAsync(0);
      expect(document.querySelector("button[type='submit']")!.textContent).toContain("Saved");

      await vi.advanceTimersByTimeAsync(SAVED_DWELL_MIN_MS - 1);
      expect(onClose).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("closes a fast reply out at the budget, not the budget plus the round-trip", async () => {
      const onClose = vi.fn();
      const land = submitWithPendingReply(onClose);

      const requestMs = Math.floor((SAVED_DWELL_MS - SAVED_DWELL_MIN_MS) / 2);
      await vi.advanceTimersByTimeAsync(requestMs);
      land();
      await vi.advanceTimersByTimeAsync(0);

      await vi.advanceTimersByTimeAsync(SAVED_DWELL_MS - requestMs - 1);
      expect(onClose).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("times the round-trip from the send, however long the page has been open", async () => {
      vi.useFakeTimers();
      await vi.advanceTimersByTimeAsync(SAVED_DWELL_MS * 10);
      let land!: (r: Response) => void;
      vi.stubGlobal(
        "fetch",
        vi.fn(
          () =>
            new Promise<Response>((resolve) => {
              land = resolve;
            }),
        ),
      );
      const onClose = vi.fn();
      render(() => (
        <RsvpPanel event={event} members={[priya]} apiUrl="https://api.test" onClose={onClose} />
      ));
      fireEvent.click(within(fieldsetFor("Priya")).getByText("Attending"));
      fireEvent.click(document.querySelector("button[type='submit']") as HTMLElement);
      land(
        new Response(
          JSON.stringify({
            rsvps: [
              {
                guestId: "guest-priya",
                eventId: "event-1",
                status: "attending",
                dietary: "",
                dietaryPresets: [],
                consentCurrent: false,
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
      await vi.advanceTimersByTimeAsync(0);

      await vi.advanceTimersByTimeAsync(SAVED_DWELL_MS - 1);
      expect(onClose).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("skips the celebration when the guest dismisses the sheet mid-dwell", async () => {
      const onConfirmed = vi.fn();
      const rsvps: RsvpSummary[] = [
        {
          guestId: "guest-priya",
          eventId: "event-1",
          status: "attending",
          dietary: "",
          dietaryPresets: [],
          consentCurrent: false,
        },
      ];
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(
          new Response(JSON.stringify({ rsvps }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        ),
      );
      vi.useFakeTimers();
      const [open, setOpen] = createSignal(true);
      render(() => (
        <Show when={open()}>
          <EventSheet
            event={event}
            panel="rsvp"
            siteUrl="https://invite.example.com/abc"
            members={[priya]}
            apiUrl="https://api.test"
            onClose={() => setOpen(false)}
            onConfirmed={onConfirmed}
          />
        </Show>
      ));
      fireEvent.click(within(fieldsetFor("Priya")).getByText("Attending"));
      fireEvent.click(document.querySelector("button[type='submit']") as HTMLElement);
      await vi.advanceTimersByTimeAsync(0);
      expect(onConfirmed).not.toHaveBeenCalled();

      browserCloses(document.querySelector("dialog")!);
      await vi.advanceTimersByTimeAsync(SAVED_DWELL_MS * 3);
      expect(open()).toBe(false);
      expect(onConfirmed).not.toHaveBeenCalled();
    });

    it("fires onConfirmed for a host preview too, without ever calling onSubmitted", async () => {
      const onConfirmed = vi.fn();
      const onSubmitted = vi.fn();
      const onClose = vi.fn();
      const fetchSpy = vi.fn();
      vi.stubGlobal("fetch", fetchSpy);
      vi.useFakeTimers();
      render(() => (
        <RsvpPanel
          event={event}
          members={[priya]}
          apiUrl="https://api.test"
          preview
          onClose={onClose}
          onConfirmed={onConfirmed}
          onSubmitted={onSubmitted}
        />
      ));
      fireEvent.click(within(fieldsetFor("Priya")).getByText("Attending"));
      fireEvent.click(document.querySelector("button[type='submit']") as HTMLElement);

      await vi.advanceTimersByTimeAsync(SAVED_DWELL_MS - 1);
      expect(onClose).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(onClose).toHaveBeenCalledTimes(1);

      expect(onConfirmed).toHaveBeenCalledTimes(1);
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(onSubmitted).not.toHaveBeenCalled();
    });

    it("keeps focus on the Save button through the confirmation", async () => {
      const { getByRole } = await confirmOnce();
      const save = getByRole("button", { name: "Saved" });
      expect(document.activeElement).toBe(save);
      expect(save.hasAttribute("disabled")).toBe(false);
      expect(save.getAttribute("aria-disabled")).toBe("true");
    });

    it("refuses a second submit while the confirmation is on screen", async () => {
      const { getByRole, fetchSpy } = await confirmOnce();
      fireEvent.click(getByRole("button", { name: "Saved" }));
      fireEvent.submit(document.querySelector("form")!);
      await Promise.resolve();
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });

    it("locks the party's controls once the reply is recorded", async () => {
      const { getByRole, fetchSpy } = await confirmOnce();
      const fs = fieldsetFor("Priya");
      const attending = within(fs).getByRole("button", { name: "Attending" });
      const declined = within(fs).getByRole("button", { name: "Not attending" });
      expect(attending.getAttribute("aria-disabled")).toBe("true");
      expect(declined.getAttribute("aria-disabled")).toBe("true");
      fireEvent.click(declined);
      fireEvent.submit(document.querySelector("form")!);
      await Promise.resolve();
      expect(attending.getAttribute("aria-pressed")).toBe("true");
      expect(declined.getAttribute("aria-pressed")).toBe("false");
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect((getByRole("button", { name: "Cancel" }) as HTMLButtonElement).disabled).toBe(true);
    });

    it("locks the dietary field and the consent box too, disabling neither", async () => {
      await confirmOnce({ withDietary: true });
      const text = openOtherText(fieldsetFor("Priya"));
      expect([text.readOnly, text.disabled]).toEqual([true, false]);
      fireEvent.click(consentBox());
      expect([consentBox().checked, consentBox().disabled]).toEqual([true, false]);
    });

    it("still rescues focus if the deadline passes DURING the confirmation", async () => {
      const [closed, setClosed] = createSignal(false);
      const rsvps: RsvpSummary[] = [
        {
          guestId: "guest-priya",
          eventId: "event-1",
          status: "attending",
          dietary: "",
          dietaryPresets: [],
          consentCurrent: false,
        },
      ];
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(
          new Response(JSON.stringify({ rsvps }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        ),
      );

      const { getByRole, findByText } = render(() => (
        <RsvpPanel
          event={event}
          members={[priya]}
          apiUrl="https://api.test"
          closed={closed()}
          onClose={() => {}}
        />
      ));

      fireEvent.click(within(fieldsetFor("Priya")).getByText("Attending"));
      const save = getByRole("button", { name: "Save" });
      save.focus();
      fireEvent.click(save);
      await findByText("Saved");
      expect(document.activeElement).toBe(save);

      setClosed(true);

      await waitFor(() => expect(document.querySelector("button[type='submit']")).toBeNull());
      expect(document.activeElement).not.toBe(document.body);
      expect((document.activeElement as HTMLElement).textContent).toContain("Close");
    });

    it("leaves the sheet fully re-submittable when the server refuses", async () => {
      const fetchSpy = vi
        .fn()
        .mockResolvedValueOnce(new Response("{}", { status: 500 }))
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              rsvps: [
                {
                  guestId: "guest-priya",
                  eventId: "event-1",
                  status: "attending",
                  dietary: "",
                  dietaryPresets: [],
                  consentCurrent: false,
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        );
      vi.stubGlobal("fetch", fetchSpy);
      const onClose = vi.fn();

      const { getByRole, findByText } = render(() => (
        <RsvpPanel event={event} members={[priya]} apiUrl="https://api.test" onClose={onClose} />
      ));

      fireEvent.click(within(fieldsetFor("Priya")).getByText("Attending"));
      fireEvent.click(getByRole("button", { name: "Save" }));
      await findByText("Something went wrong. Please try again.");

      const save = getByRole("button", { name: "Save" });
      expect(save.getAttribute("aria-disabled")).toBeNull();
      const fs = fieldsetFor("Priya");
      const attending = within(fs).getByRole("button", { name: "Attending" });
      expect(attending.getAttribute("aria-disabled")).toBeNull();
      fireEvent.click(within(fs).getByRole("button", { name: "Not attending" }));
      expect(attending.getAttribute("aria-pressed")).toBe("false");
      fireEvent.click(attending);
      expect(attending.getAttribute("aria-pressed")).toBe("true");
      expect((getByRole("button", { name: "Cancel" }) as HTMLButtonElement).disabled).toBe(false);
      expect(onClose).not.toHaveBeenCalled();

      fireEvent.click(getByRole("button", { name: "Save" }));
      await findByText("Saved");
      expect(fetchSpy).toHaveBeenCalledTimes(2);
    });

    it("is undisturbed when the parent feeds the fresh rows back mid-confirmation", async () => {
      const [rsvps, setRsvps] = createSignal<RsvpSummary[]>([]);
      const updated: RsvpSummary[] = [
        {
          guestId: "guest-priya",
          eventId: "event-1",
          status: "attending",
          dietary: "",
          dietaryPresets: [],
          consentCurrent: false,
        },
      ];
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(
          new Response(JSON.stringify({ rsvps: updated }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        ),
      );
      const onClose = vi.fn();

      const { getByRole, findByText } = render(() => (
        <RsvpPanel
          event={event}
          members={[priya]}
          existingRsvps={rsvps()}
          apiUrl="https://api.test"
          onClose={onClose}
          onSubmitted={setRsvps}
        />
      ));

      fireEvent.click(within(fieldsetFor("Priya")).getByText("Attending"));
      fireEvent.click(getByRole("button", { name: "Save" }));
      await findByText("Saved");

      expect(rsvps()).toEqual(updated);
      const save = getByRole("button", { name: "Saved" });
      expect(save.getAttribute("aria-disabled")).toBe("true");
      expect(within(fieldsetFor("Priya")).getByText("Attending").getAttribute("aria-pressed")).toBe(
        "true",
      );
    });
  });

  it("seats the action bar on the sheet's bottom edge and balances the card insets", () => {
    const { getByRole } = render(() => (
      <EventSheet
        event={event}
        panel="rsvp"
        siteUrl="https://invite.example.com/abc"
        members={[priya]}
        apiUrl="https://api.test"
        onClose={() => {}}
      />
    ));

    const panel = document.querySelector("dialog")!;
    const scroller = panel.lastElementChild as HTMLElement;
    expect(scroller.className).toContain("pb-0");
    const wrapper = document.querySelector('[data-panel="rsvp"]')!.parentElement as HTMLElement;
    expect(wrapper.parentElement).toBe(scroller);
    expect(wrapper.className).toContain("-mx-6");
    expect(wrapper.className).toContain("px-6");

    const bar = getByRole("button", { name: "Save" }).parentElement as HTMLElement;
    expect(bar.className).toContain("sticky");
    expect(bar.className).not.toMatch(/-mb-/);
    expect(bar.className).toContain("pb-[max(1rem,env(safe-area-inset-bottom))]");
    expect(bar.className).toContain("-mx-6");
    expect(scroller.className).toContain("px-6");

    const card = fieldsetFor("Priya");
    expect(card.className).toContain("pt-0");
    expect(card.className).toContain("pb-5");
    expect(card.className).toContain("px-5");
    expect(card.querySelector("legend")!.className).toContain("mb-3");
  });

  describe("a plus-one", () => {
    const okResponse = () =>
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ rsvps: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );

    it("says whose guest they are", () => {
      render(() => (
        <RsvpPanel event={event} members={[bo, sam]} apiUrl="https://api.test" onClose={() => {}} />
      ));
      const legend = fieldsetFor("Sam").querySelector("legend");
      expect(legend?.textContent).toContain("Sam Park");
      expect(legend?.textContent).toContain("Bo's guest");
      expect(fieldsetFor("Bo").querySelector("legend")?.textContent).not.toContain("guest");
    });

    it("asks the household to confirm the plus-one agreed, in the same tick as its own consent", () => {
      render(() => (
        <RsvpPanel event={event} members={[bo, sam]} apiUrl="https://api.test" onClose={() => {}} />
      ));
      fireEvent.click(within(fieldsetFor("Bo")).getByText("Attending"));
      fireEvent.click(within(fieldsetFor("Sam")).getByText("Attending"));
      pickPreset(fieldsetFor("Bo"), /^vegan$/i);
      pickPreset(fieldsetFor("Sam"), /^nuts$/i);

      expect(screen.getAllByRole("checkbox", CONSENT)).toHaveLength(1);
      expect(consentBox().checked).toBe(false);
      expect(consentBox().closest("label")?.textContent).toBe(
        `${GUEST_RSVP_CONSENT.text("Bo")} ${PLUS_ONE_RSVP_ATTESTATION.added("Sam")} See our privacy notice (opens in a new tab).`,
      );
    });

    it("shows only the attestation when only the plus-one gives dietary data", () => {
      render(() => (
        <RsvpPanel event={event} members={[bo, sam]} apiUrl="https://api.test" onClose={() => {}} />
      ));
      fireEvent.click(within(fieldsetFor("Sam")).getByText("Attending"));
      pickPreset(fieldsetFor("Sam"), /^nuts$/i);
      expect(consentBox().closest("label")?.textContent).toContain(
        `${PLUS_ONE_RSVP_ATTESTATION.text("Sam")} See our privacy notice`,
      );
      expect(consentBox().closest("label")?.textContent).not.toContain("I agree");
    });

    it("unticks a box ticked for the household alone when the plus-one joins it, and blocks submit", async () => {
      const fetchSpy = vi.fn();
      vi.stubGlobal("fetch", fetchSpy);
      render(() => (
        <RsvpPanel event={event} members={[bo, sam]} apiUrl="https://api.test" onClose={() => {}} />
      ));
      fireEvent.click(within(fieldsetFor("Bo")).getByText("Attending"));
      fireEvent.click(within(fieldsetFor("Sam")).getByText("Attending"));
      pickPreset(fieldsetFor("Bo"), /^vegan$/i);
      fireEvent.click(consentBox());
      pickPreset(fieldsetFor("Sam"), /^nuts$/i);
      expect(consentBox().checked).toBe(false);

      fireEvent.click(screen.getByText("Save"));
      await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/Sam agreed/));
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it("names the box by its refusal, and not by a later error", async () => {
      vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
      render(() => (
        <RsvpPanel event={event} members={[bo, sam]} apiUrl="https://api.test" onClose={() => {}} />
      ));
      fireEvent.click(within(fieldsetFor("Bo")).getByText("Attending"));
      fireEvent.click(within(fieldsetFor("Sam")).getByText("Attending"));
      pickPreset(fieldsetFor("Bo"), /^vegan$/i);
      pickPreset(fieldsetFor("Sam"), /^nuts$/i);
      const box = consentBox();
      const save = screen.getByText("Save");
      const linked = () => [
        consentBox().hasAttribute("aria-describedby"),
        consentBox().hasAttribute("aria-invalid"),
      ];
      expect(linked()).toEqual([false, false]);

      fireEvent.click(save);
      await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/tick the box/));
      expect(description(box)).toContain(
        "Please tick the box to let us store this for Bo and to confirm that Sam agreed, or clear it.",
      );
      expect(box.getAttribute("aria-invalid")).toBe("true");

      fireEvent.click(box);
      fireEvent.click(save);
      await waitFor(() =>
        expect(screen.getByRole("alert").textContent).toMatch(/Could not connect/),
      );
      expect(consentBox()).toBe(box);
      expect(linked()).toEqual([false, false]);
    });

    it("sends the attestation's version on the plus-one's reply, and only there", async () => {
      const fetchSpy = okResponse();
      vi.stubGlobal("fetch", fetchSpy);
      render(() => (
        <RsvpPanel event={event} members={[bo, sam]} apiUrl="https://api.test" onClose={() => {}} />
      ));
      fireEvent.click(within(fieldsetFor("Bo")).getByText("Attending"));
      fireEvent.click(within(fieldsetFor("Sam")).getByText("Attending"));
      pickPreset(fieldsetFor("Bo"), /^vegan$/i);
      pickPreset(fieldsetFor("Sam"), /^nuts$/i);
      fireEvent.click(consentBox());

      fireEvent.click(screen.getByText("Save"));
      await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
      const body = JSON.parse(fetchSpy.mock.calls[0]![1].body) as { rsvps: unknown[] };
      expect(body.rsvps).toEqual([
        {
          guestId: "guest-bo",
          eventId: "event-1",
          status: "attending",
          dietary: "",
          dietaryPresets: ["vegan"],
          dietaryConsent: true,
          unchanged: { dietary: "" },
        },
        {
          guestId: "guest-sam",
          eventId: "event-1",
          status: "attending",
          dietary: "",
          dietaryPresets: ["nuts"],
          dietaryConsent: true,
          dietaryAttestation: PLUS_ONE_RSVP_ATTESTATION.version,
          dietaryAttestedName: "Sam Park",
          unchanged: { dietary: "" },
        },
      ]);
    });

    it("sends a plus-one's no with no attestation, under the name on the page", async () => {
      const fetchSpy = okResponse();
      vi.stubGlobal("fetch", fetchSpy);
      render(() => (
        <RsvpPanel event={event} members={[bo, sam]} apiUrl="https://api.test" onClose={() => {}} />
      ));
      fireEvent.click(within(fieldsetFor("Sam")).getByText("Not attending"));
      fireEvent.click(screen.getByText("Save"));
      await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
      const body = JSON.parse(fetchSpy.mock.calls[0]![1].body) as { rsvps: unknown[] };
      expect(body.rsvps).toEqual([
        {
          guestId: "guest-sam",
          eventId: "event-1",
          status: "declined",
          dietary: "",
          dietaryPresets: [],
          dietaryConsent: false,
          dietaryAttestation: "",
          dietaryAttestedName: "Sam Park",
        },
      ]);
    });

    it.each([
      ["both records are current", true, true, true],
      ["only the household's is", true, false, false],
      ["only the plus-one's is", false, true, false],
    ])("opens the box ticked only when %s", (_, boCurrent, samCurrent, checked) => {
      const row = (guestId: string, consentCurrent: boolean): RsvpSummary => ({
        guestId,
        eventId: "event-1",
        status: "attending",
        dietary: "",
        dietaryPresets: ["vegan"],
        consentCurrent,
      });
      render(() => (
        <RsvpPanel
          event={event}
          members={[bo, sam]}
          existingRsvps={[row("guest-bo", boCurrent), row("guest-sam", samCurrent)]}
          apiUrl="https://api.test"
          onClose={() => {}}
        />
      ));
      expect(consentBox().checked).toBe(checked);
    });

    it("lets a pre-ticked attestation be unticked, and then blocks submit", async () => {
      const fetchSpy = vi.fn();
      vi.stubGlobal("fetch", fetchSpy);
      render(() => (
        <RsvpPanel
          event={event}
          members={[bo, sam]}
          existingRsvps={[
            {
              guestId: "guest-sam",
              eventId: "event-1",
              status: "attending",
              dietary: "",
              dietaryPresets: ["nuts"],
              consentCurrent: true,
            },
          ]}
          apiUrl="https://api.test"
          onClose={() => {}}
        />
      ));
      expect(consentBox().checked).toBe(true);
      fireEvent.click(consentBox());
      expect(consentBox().checked).toBe(false);
      fireEvent.click(screen.getByText("Save"));
      await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it("explains a refusal of the plus-one's dietary data", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(
          new Response(JSON.stringify({ error: "plus_one_dietary_unavailable" }), {
            status: 422,
            headers: { "Content-Type": "application/json" },
          }),
        ),
      );
      render(() => (
        <RsvpPanel event={event} members={[bo, sam]} apiUrl="https://api.test" onClose={() => {}} />
      ));
      fireEvent.click(within(fieldsetFor("Sam")).getByText("Attending"));
      pickPreset(fieldsetFor("Sam"), /^nuts$/i);
      fireEvent.click(consentBox());
      fireEvent.click(screen.getByText("Save"));
      await waitFor(() =>
        expect(screen.getByRole("alert").textContent).toMatch(/guest's dietary requirements/),
      );
    });

    it.each([
      { error: "consent_required", says: /Your reply couldn't be saved\. Please reload the page/ },
      {
        error: "plus_one_dietary_unavailable",
        says: /Your guest's dietary requirements couldn't be saved\. Please reload the page/,
      },
    ])("on a 422 $error keeps what was typed on screen", async ({ error, says }) => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(
          new Response(JSON.stringify({ error }), {
            status: 422,
            headers: { "Content-Type": "application/json" },
          }),
        ),
      );
      render(() => (
        <RsvpPanel event={event} members={[bo, sam]} apiUrl="https://api.test" onClose={() => {}} />
      ));
      fireEvent.click(within(fieldsetFor("Bo")).getByText("Attending"));
      pickPreset(fieldsetFor("Bo"), /^other$/i);
      const note = within(fieldsetFor("Bo")).getByRole<HTMLInputElement>("textbox");
      fireEvent.input(note, { target: { value: "No sesame" } });
      fireEvent.click(consentBox());
      fireEvent.click(screen.getByText("Save"));
      await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(says));
      expect(within(fieldsetFor("Bo")).getByRole<HTMLInputElement>("textbox").value).toBe(
        "No sesame",
      );
      expect(consentBox().checked).toBe(true);
    });

    it("asks for a reload when the plus-one was renamed since the page opened", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(
          new Response(JSON.stringify({ error: "plus_one_changed" }), {
            status: 409,
            headers: { "Content-Type": "application/json" },
          }),
        ),
      );
      render(() => (
        <RsvpPanel event={event} members={[bo, sam]} apiUrl="https://api.test" onClose={() => {}} />
      ));
      fireEvent.click(within(fieldsetFor("Sam")).getByText("Attending"));
      pickPreset(fieldsetFor("Sam"), /^nuts$/i);
      fireEvent.click(consentBox());
      fireEvent.click(screen.getByText("Save"));
      await waitFor(() =>
        expect(screen.getByRole("alert").textContent).toMatch(/name has changed.*reload/),
      );
    });

    it("does not celebrate a save that answers only for the plus-one", async () => {
      vi.stubGlobal("fetch", okResponse());
      vi.useFakeTimers();
      const onConfirmed = vi.fn();
      render(() => (
        <RsvpPanel
          event={event}
          members={[bo, sam]}
          apiUrl="https://api.test"
          onClose={() => {}}
          onConfirmed={onConfirmed}
        />
      ));
      fireEvent.click(within(fieldsetFor("Sam")).getByText("Attending"));
      fireEvent.click(screen.getByText("Save"));
      await vi.advanceTimersByTimeAsync(SAVED_DWELL_MS);
      expect(onConfirmed).not.toHaveBeenCalled();
    });

    it("celebrates the save that completes the household's own answers", async () => {
      vi.stubGlobal("fetch", okResponse());
      vi.useFakeTimers();
      const onConfirmed = vi.fn();
      render(() => (
        <RsvpPanel
          event={event}
          members={[bo, sam]}
          apiUrl="https://api.test"
          onClose={() => {}}
          onConfirmed={onConfirmed}
        />
      ));
      fireEvent.click(within(fieldsetFor("Bo")).getByText("Attending"));
      fireEvent.click(screen.getByText("Save"));
      await vi.advanceTimersByTimeAsync(SAVED_DWELL_MS);
      expect(onConfirmed).toHaveBeenCalledTimes(1);
    });
  });
});

describe("RsvpPanel — the way to the details", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("tells the sheet it is busy while a save is in flight and once the reply has saved", async () => {
    let resolve!: (r: Response) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>((r) => (resolve = r))),
    );
    const busy: boolean[] = [];
    const { getByRole } = render(() => (
      <RsvpPanel
        event={event}
        members={[priya]}
        apiUrl="https://api.test"
        onClose={() => {}}
        onBusyChange={(b) => busy.push(b)}
      />
    ));
    expect(busy.at(-1)).toBe(false);

    fireEvent.click(within(fieldsetFor("Priya")).getByText("Attending"));
    fireEvent.click(document.querySelector("button[type='submit']") as HTMLElement);
    await waitFor(() => expect(busy.at(-1)).toBe(true));

    resolve(
      new Response(JSON.stringify({ rsvps: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    await waitFor(() => expect(getByRole("button", { name: "Saved" })).toBeTruthy());
    expect(busy.at(-1)).toBe(true);
  });

  it.each([
    ["the connection drops", () => Promise.reject(new TypeError("Failed to fetch"))],
    [
      "the server fails",
      () => Promise.resolve(new Response(JSON.stringify({ error: "boom" }), { status: 500 })),
    ],
  ])("is no longer busy once a save fails because %s", async (_why, reply) => {
    vi.stubGlobal("fetch", vi.fn(reply));
    const busy: boolean[] = [];
    const { getByRole } = render(() => (
      <RsvpPanel
        event={event}
        members={[priya]}
        apiUrl="https://api.test"
        onClose={() => {}}
        onBusyChange={(b) => busy.push(b)}
      />
    ));

    fireEvent.click(within(fieldsetFor("Priya")).getByText("Attending"));
    fireEvent.click(document.querySelector("button[type='submit']") as HTMLElement);
    await waitFor(() => expect(getByRole("alert")).toBeTruthy());

    expect(busy).toContain(true);
    expect(busy.at(-1)).toBe(false);
  });
});
