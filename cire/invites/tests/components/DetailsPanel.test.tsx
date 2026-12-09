import { render, cleanup } from "@solidjs/testing-library";
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";

import { DetailsPanel } from "../../src/components/DetailsPanel";
import type { EventSummary, FamilyMember } from "../../src/components/types";
import { resetConsentForTest, seedConsentForTest } from "../test-support/consent";
import { pinGuestTimeZone } from "../test-support/time-zone";

const SITE_URL = "https://invite.example.com/abc-123";

const baseEvent: EventSummary = {
  id: "9f7a2c14-1b3d-4e5f-8a01-000000000001",
  name: "Mehndi",
  description: "An evening of henna",
  startAt: "2026-09-18T16:00:00+10:00",
  endAt: "2026-09-18T22:00:00+10:00",
  timezone: "Australia/Sydney",
  address: "12 Banksia Lane, Strathfield",
  dressCodeDescription: null,
  dressCodePalette: null,
  pinterestUrl: null,
  mapsUrl: null,
  sortOrder: 0,
  imageUrl: null,
};

const renderPanel = (event: EventSummary) =>
  render(() => <DetailsPanel event={event} siteUrl={SITE_URL} />);

const swatch = (getAllByRole: (role: "listitem") => HTMLElement[], name: string) =>
  getAllByRole("listitem").find((item) => item.textContent === name);

let unpinZone: () => void = () => {};
beforeEach(() => {
  unpinZone = pinGuestTimeZone("Australia/Sydney");
});
afterEach(() => unpinZone());

describe("DetailsPanel", () => {
  afterEach(() => cleanup());

  it("shows the timezone-aware date / time range", () => {
    const { getByText } = renderPanel(baseEvent);

    expect(getByText(/Friday\s+18 September 2026/)).toBeTruthy();
    expect(getByText(/4:00\s*pm\s*–\s*10:00\s*pm/i)).toBeTruthy();
  });

  it("renders the description in an About section", () => {
    const { getByText } = renderPanel(baseEvent);
    expect(getByText("About")).toBeTruthy();
    expect(getByText("An evening of henna")).toBeTruthy();
  });

  it("collapses a sparse event to its date, with no empty label or hairline", () => {
    const { container, queryByText, getByText } = renderPanel({
      ...baseEvent,
      description: "",
      endAt: "",
      address: null,
      mapsUrl: null,
    });
    expect(getByText(/Friday\s+18 September 2026/)).toBeTruthy();
    expect(container.querySelector("dt")?.textContent).toBe("When");
    expect([...container.querySelectorAll("dt")].map((dt) => dt.textContent)).toEqual(["When"]);
    expect(queryByText("About")).toBeNull();
    expect(container.querySelector(".border-t")).toBeNull();
  });

  it("shows no run of show, guest policy or getting there when none has content", () => {
    const { container, queryByText } = renderPanel({
      ...baseEvent,
      description: "",
      address: null,
      runOfShow: [
        { time: "6pm", label: "Doors" },
        { time: "18:00", label: " " },
      ],
      gettingThere: "  \n ",
      childrenPolicy: null,
      plusOnePolicy: "welcome",
      guestPolicyNote: " ",
    });
    expect([...container.querySelectorAll("dt")].map((dt) => dt.textContent)).toEqual(["When"]);
    expect(queryByText("Run of show")).toBeNull();
    expect(queryByText("Getting there")).toBeNull();
    expect(container.querySelector(".border-t")).toBeNull();
  });

  it("shows the run of show, guest policy and getting there when each has content", () => {
    const { container, getByText } = renderPanel({
      ...baseEvent,
      runOfShow: [{ time: "18:00", label: "Doors" }],
      gettingThere: "Park on the lane.",
      childrenPolicy: "adults_only",
      plusOnePolicy: null,
      guestPolicyNote: null,
    });
    expect([...container.querySelectorAll("dt")].at(-1)?.textContent).toBe("Guest policy");
    expect(container.textContent).toContain("Adults only");
    expect(getByText("Run of show")).toBeTruthy();
    expect(getByText("Doors")).toBeTruthy();
    expect(getByText("Getting there")).toBeTruthy();
    expect(getByText("Park on the lane.")).toBeTruthy();
  });

  it("shows no About for a description of only spaces", () => {
    const { queryByText } = renderPanel({ ...baseEvent, description: "   \n " });
    expect(queryByText("About")).toBeNull();
  });

  it("shows no Where for a maps link that is not http(s) and no address", () => {
    const { container } = renderPanel({
      ...baseEvent,
      address: "  ",
      mapsUrl: "javascript:alert(1)",
    });
    expect([...container.querySelectorAll("dt")].map((dt) => dt.textContent)).toEqual(["When"]);
    expect(container.querySelector('a[href^="javascript:"]')).toBeNull();
  });

  it("spells the timezone out, and gives a guest elsewhere their own time", () => {
    const sydney = renderPanel(baseEvent);
    expect(sydney.getByText(/AEST \(Sydney time\)/)).toBeTruthy();
    expect(sydney.queryByText(/Your time/)).toBeNull();
    cleanup();
    unpinZone();

    unpinZone = pinGuestTimeZone("Europe/London");
    const london = renderPanel(baseEvent);
    expect(london.getByText("Your time: Fri 7:00 am – 1:00 pm (GMT+1)")).toBeTruthy();
  });

  it("names who is invited when it is not the whole household", () => {
    const member = (firstName: string, eventIds: string[]): FamilyMember => ({
      guestId: `g-${firstName}`,
      firstName,
      lastName: "Sharma",
      nickname: null,
      eventIds,
    });
    const household = [
      member("Alex", [baseEvent.id]),
      member("Sam", [baseEvent.id]),
      member("Priya", []),
    ];
    const some = render(() => (
      <DetailsPanel event={baseEvent} siteUrl={SITE_URL} members={household} />
    ));
    expect(some.getByText("Who's invited")).toBeTruthy();
    expect(some.getByText(/Alex and Sam/)).toBeTruthy();
    cleanup();

    const all = render(() => (
      <DetailsPanel
        event={baseEvent}
        siteUrl={SITE_URL}
        members={["Alex", "Sam", "Priya"].map((name) => member(name, [baseEvent.id]))}
      />
    ));
    expect(all.queryByText("Who's invited")).toBeNull();
  });

  it("renders palette and dress code description when present", () => {
    const { getByText, getAllByRole } = renderPanel({
      ...baseEvent,
      dressCodeDescription: "Bright, festive colours.",
      dressCodePalette: [
        { name: "Marigold", color: "oklch(76.36% 0.1533 75.16)" },
        { name: "Fuchsia", color: "#ff00aa" },
      ],
    });

    expect(getByText("Bright, festive colours.")).toBeTruthy();
    expect(swatch(getAllByRole, "Marigold")).toBeTruthy();
    expect(swatch(getAllByRole, "Fuchsia")).toBeTruthy();
    const circle = swatch(getAllByRole, "Marigold")!.querySelector("span");
    expect(circle?.getAttribute("aria-hidden")).toBe("true");
  });

  it("omits the dress code section entirely when there is no dress code", () => {
    const { queryByText } = renderPanel(baseEvent);
    expect(queryByText("Dress Code")).toBeNull();
  });

  it("omits the inspiration section when there is no pinterest board", () => {
    const { queryByText } = renderPanel(baseEvent);
    expect(queryByText("Inspiration")).toBeNull();
  });

  it("omits the inspiration section for a whitespace-only pinterest URL", () => {
    const { queryByText } = renderPanel({ ...baseEvent, pinterestUrl: "   " });
    expect(queryByText("Inspiration")).toBeNull();
  });

  it("renders the inspiration section for a real pinterest URL", () => {
    const { getByText } = renderPanel({
      ...baseEvent,
      pinterestUrl: "https://pinterest.com/board",
    });
    expect(getByText("Inspiration")).toBeTruthy();
  });

  it("omits the dress code section for a whitespace-only description and empty palette", () => {
    const { queryByText } = renderPanel({
      ...baseEvent,
      dressCodeDescription: "   ",
      dressCodePalette: [],
    });
    expect(queryByText("Dress Code")).toBeNull();
  });

  it("draws no colour list for a dress code that has words and no colours", () => {
    const { getByText, queryByRole } = renderPanel({
      ...baseEvent,
      dressCodeDescription: "Cocktail.",
      dressCodePalette: [],
    });
    expect(getByText("Cocktail.")).toBeTruthy();
    expect(queryByRole("list")).toBeNull();
  });

  it("omits the dress code section when every colour in it is refused", () => {
    const { queryByText } = renderPanel({
      ...baseEvent,
      dressCodeDescription: "  ",
      dressCodePalette: [{ name: "Evil", color: "expression(alert(1))" }],
    });
    expect(queryByText("Dress Code")).toBeNull();
  });

  it("renders only the palette when the dress code description is null", () => {
    const { getAllByRole, queryByText } = renderPanel({
      ...baseEvent,
      dressCodePalette: [{ name: "Sage", color: "oklch(72.88% 0.0585 128.92)" }],
    });

    expect(swatch(getAllByRole, "Sage")).toBeTruthy();
    expect(queryByText("Dress Code")).toBeTruthy();
  });

  it("applies the supplied colour as an inline background-color", () => {
    const { getAllByRole } = renderPanel({
      ...baseEvent,
      dressCodePalette: [{ name: "Gold", color: "#abcdef" }],
    });

    const circle = swatch(getAllByRole, "Gold")!.querySelector<HTMLElement>("span")!;
    expect(circle.style.backgroundColor.replace(/\s+/g, "")).toBe("rgb(171,205,239)");
  });

  it("does not render swatches whose colour fails validation", () => {
    const { getAllByRole, queryByText } = renderPanel({
      ...baseEvent,
      dressCodePalette: [
        { name: "Evil", color: "expression(alert(1))" },
        { name: "Safe", color: "#abcdef" },
      ],
    });

    expect(queryByText("Evil")).toBeNull();
    expect(getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Safe"]);
  });
});

describe("DetailsPanel — the deadline", () => {
  afterEach(() => cleanup());

  it("offers no way to the RSVP form of its own: that is the sheet's", () => {
    const { queryByRole } = renderPanel(baseEvent);
    expect(queryByRole("button", { name: /RSVP/ })).toBeNull();
  });

  it("says the replies have closed without a date when it has none", () => {
    const { getByRole } = render(() => (
      <DetailsPanel event={baseEvent} siteUrl={SITE_URL} rsvpClosed />
    ));
    expect(getByRole("status").textContent).toBe(
      "RSVPs have closed. To reply now, please contact the couple directly.",
    );
  });
});

describe("DetailsPanel — each embed waits for its own switch", () => {
  const MAPS_KEY = "test-embed-key";
  const PINTEREST_URL = "https://www.pinterest.com.au/example/catholic-wedding-guest-moodboard/";

  const richEvent: EventSummary = {
    ...baseEvent,
    pinterestUrl: PINTEREST_URL,
    dressCodeDescription: "Festive Indian",
  };

  const trackerScript = () =>
    document.querySelector<HTMLScriptElement>('script[src*="pinit_main.js"]');

  beforeEach(() => {
    resetConsentForTest();
    vi.stubEnv("PUBLIC_GOOGLE_MAPS_EMBED_KEY", MAPS_KEY);
  });

  afterEach(() => {
    cleanup();
    for (const script of document.querySelectorAll('script[src*="pinit_main.js"]')) {
      script.remove();
    }
    vi.unstubAllEnvs();
    resetConsentForTest();
  });

  it("loads NEITHER the Google map nor the Pinterest board for a guest with no consent cookie", () => {
    const { container, getByText } = renderPanel(richEvent);

    expect(container.querySelector("iframe")).toBeNull();
    expect(container.querySelector("a[data-pin-do]")).toBeNull();
    expect(trackerScript()).toBeNull();
    expect(getByText("12 Banksia Lane, Strathfield")).toBeTruthy();
    expect(container.textContent ?? "").toContain("Show it here");
    expect(
      container.querySelector<HTMLAnchorElement>('a[href="' + PINTEREST_URL + '"]'),
    ).not.toBeNull();
  });

  it("renders BOTH once the guest has allowed both", () => {
    seedConsentForTest({ pinterest: true, maps: true });
    const { container } = renderPanel(richEvent);

    const iframe = container.querySelector("iframe");
    expect(iframe).not.toBeNull();
    expect(iframe!.getAttribute("src") ?? "").toContain(
      "https://www.google.com/maps/embed/v1/place?",
    );

    expect(container.querySelector('a[data-pin-do="embedBoard"]')).not.toBeNull();
    expect(trackerScript()).not.toBeNull();

    expect(container.textContent ?? "").not.toContain("Show it here");
  });

  it("renders only the map when only Google Maps is allowed", () => {
    seedConsentForTest({ maps: true });
    const { container } = renderPanel(richEvent);

    expect(container.querySelector("iframe")).not.toBeNull();
    expect(container.querySelector("a[data-pin-do]")).toBeNull();
    expect(trackerScript()).toBeNull();
  });

  it("renders only the moodboard when only Pinterest is allowed", () => {
    seedConsentForTest({ pinterest: true });
    const { container, getByText } = renderPanel(richEvent);

    expect(container.querySelector("iframe")).toBeNull();
    expect(getByText("12 Banksia Lane, Strathfield")).toBeTruthy();
    expect(container.querySelector('a[data-pin-do="embedBoard"]')).not.toBeNull();
    expect(trackerScript()).not.toBeNull();
  });

  it('blocks BOTH after "Reject all"', () => {
    seedConsentForTest({ pinterest: false, maps: false });
    const { container } = renderPanel(richEvent);

    expect(container.querySelector("iframe")).toBeNull();
    expect(container.querySelector("a[data-pin-do]")).toBeNull();
    expect(trackerScript()).toBeNull();
  });

  it("keeps the venue and the moodboard reachable even when both embeds are off", () => {
    seedConsentForTest({ pinterest: false, maps: false });
    const { container, getByText } = renderPanel(richEvent);

    expect(getByText("12 Banksia Lane, Strathfield")).toBeTruthy();
    const moodboardLink = container.querySelector<HTMLAnchorElement>(
      'a[href="' + PINTEREST_URL + '"]',
    );
    expect(moodboardLink).not.toBeNull();
    expect(moodboardLink!.textContent).toContain("Open on Pinterest");
  });
});
