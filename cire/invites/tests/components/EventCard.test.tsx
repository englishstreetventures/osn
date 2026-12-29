import { render, cleanup, fireEvent } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
import { describe, it, expect, afterEach, vi } from "vitest";

import { EventCard } from "../../src/components/EventCard";
import { HOLD_MS, TICK_DELAY_MS, TOTAL_DURATION_MS } from "../../src/components/rsvp-responded";
import type { EventSummary } from "../../src/components/types";
import { readAspectRatio, readBackgroundSize } from "../test-support/crop-styles";

function respondButton(container: HTMLElement) {
  return [...container.querySelectorAll("button")].find(
    (b) => b.textContent === "Respond" || b.textContent === "RSVP given",
  ) as HTMLButtonElement;
}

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

const withImage: EventSummary = {
  ...baseEvent,
  imageUrl: "/api/invite/cire-wedding/event/9f7a2c14-1b3d-4e5f-8a01-000000000001/image?v=abc123",
};

const noop = () => {};

describe("EventCard", () => {
  afterEach(() => cleanup());

  it("renders the event name, day (from startAt), venue (from address), description and BOTH buttons (Event details first)", () => {
    const { getByRole, container } = render(() => (
      <EventCard event={baseEvent} onRespond={noop} onDetails={noop} />
    ));
    expect(getByRole("heading", { name: "Mehndi" })).toBeTruthy();
    expect(container.textContent).toContain("18 September 2026");
    expect(container.textContent).toContain("12 Banksia Lane, Strathfield");
    expect(container.textContent).toContain("An evening of henna");
    const buttons = [...container.querySelectorAll("button")];
    expect(buttons.map((b) => b.textContent)).toEqual(["Event details", "Respond"]);
  });

  it("paints the date in the prose gold, not the metal (WCAG 1.4.3)", () => {
    const { getByText } = render(() => (
      <EventCard event={baseEvent} onRespond={noop} onDetails={noop} />
    ));
    const classes = getByText(/18 September 2026/).className.split(/\s+/);
    expect(classes).toContain("text-gold-ink");
    expect(classes).not.toContain("text-gold");
  });

  it("names the venue on its line when there is a venue name, and the address otherwise", () => {
    const named = render(() => (
      <EventCard
        event={{ ...baseEvent, venueName: "The Glasshouse" }}
        onRespond={noop}
        onDetails={noop}
      />
    ));
    expect(named.container.textContent).toContain("The Glasshouse");
    expect(named.container.textContent).not.toContain("12 Banksia Lane");
    cleanup();

    const nameOnly = render(() => (
      <EventCard
        event={{ ...baseEvent, venueName: "The Glasshouse", address: null }}
        onRespond={noop}
        onDetails={noop}
      />
    ));
    expect(nameOnly.container.textContent).toContain("The Glasshouse");
  });

  it("omits the venue line entirely when the event has no address", () => {
    const noAddress: EventSummary = { ...baseEvent, address: null };
    const { container } = render(() => (
      <EventCard event={noAddress} onRespond={noop} onDetails={noop} />
    ));
    expect(container.textContent).toContain("18 September 2026");
    expect(container.textContent).not.toContain("12 Banksia Lane");
  });

  it("collapses to a single text-only column when there is no image", () => {
    const { container } = render(() => (
      <EventCard event={baseEvent} apiUrl="https://api.test" onRespond={noop} onDetails={noop} />
    ));
    expect(container.querySelector("img")).toBeNull();
    const grid = container.querySelector("[data-has-image]") as HTMLElement;
    expect(grid.dataset.hasImage).toBe("false");
  });

  it("renders the image (prepended with the API origin + responsive srcset) when present", () => {
    const { container } = render(() => (
      <EventCard
        event={withImage}
        apiUrl="https://api.test"
        orientation="norm"
        onRespond={noop}
        onDetails={noop}
      />
    ));
    const img = container.querySelector("img") as HTMLImageElement;
    expect(img).not.toBeNull();
    expect(img.getAttribute("src")).toBe(`https://api.test${withImage.imageUrl}`);
    const srcset = img.getAttribute("srcset") ?? "";
    expect(srcset).toContain("variant=thumb 320w");
    expect(srcset).toContain("variant=card 800w");
  });

  it("treats the image as absent when no API origin is provided (text-only)", () => {
    const { container } = render(() => (
      <EventCard event={withImage} orientation="norm" onRespond={noop} onDetails={noop} />
    ));
    expect(container.querySelector("img")).toBeNull();
  });

  it("orders text-left / image-right for the `norm` orientation", () => {
    const { container } = render(() => (
      <EventCard
        event={withImage}
        apiUrl="https://api.test"
        orientation="norm"
        onRespond={noop}
        onDetails={noop}
      />
    ));
    const grid = container.querySelector("[data-orientation]") as HTMLElement;
    expect(grid.dataset.orientation).toBe("norm");
    const textCol = grid.firstElementChild as HTMLElement;
    expect(textCol.className).toContain("md:order-1");
    const img = container.querySelector("img") as HTMLImageElement;
    expect(img.className).toContain("md:order-2");
  });

  it("renders the cropped region as a UNIFORMLY-scaled background div when a crop is set", () => {
    const cropped: EventSummary = { ...withImage, imageCrop: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 } };
    const { container } = render(() => (
      <EventCard
        event={cropped}
        apiUrl="https://api.test"
        orientation="norm"
        onRespond={noop}
        onDetails={noop}
      />
    ));
    expect(container.querySelector("img:not([data-image-probe])")).toBeNull();
    const region = container.querySelector('[role="img"]') as HTMLElement;
    expect(region).not.toBeNull();
    expect(readBackgroundSize(region.style.backgroundSize)).toEqual({ width: 200, height: "auto" });
    expect(region.style.backgroundPosition.replace(/\.0+%/g, "%")).toBe("50% 50%");
    expect(region.className).toContain("md:order-2");
  });

  it("gives the cropped box the crop's true pixel aspect (no distortion, no letterbox)", () => {
    const cropped: EventSummary = {
      ...withImage,
      imageCrop: { x: 0.25, y: 0.25, w: 0.5, h: 0.5, natW: 4000, natH: 2000 },
    };
    const { container } = render(() => (
      <EventCard event={cropped} apiUrl="https://api.test" onRespond={noop} onDetails={noop} />
    ));
    const region = container.querySelector('[role="img"]') as HTMLElement;
    expect(region).not.toBeNull();
    expect(readAspectRatio(region.style.aspectRatio).ratio).toBeCloseTo(2, 4);
  });

  it("falls back to the default 4:3 box for a legacy crop without source dims", () => {
    const cropped: EventSummary = {
      ...withImage,
      imageCrop: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 },
    };
    const { container } = render(() => (
      <EventCard event={cropped} apiUrl="https://api.test" onRespond={noop} onDetails={noop} />
    ));
    const region = container.querySelector('[role="img"]') as HTMLElement;
    expect(readAspectRatio(region.style.aspectRatio).ratio).toBeCloseTo(4 / 3, 4);
  });

  it("falls back to the plain <img> when the crop is the identity (full frame)", () => {
    const full: EventSummary = { ...withImage, imageCrop: { x: 0, y: 0, w: 1, h: 1 } };
    const { container } = render(() => (
      <EventCard event={full} apiUrl="https://api.test" onRespond={noop} onDetails={noop} />
    ));
    expect(container.querySelector("img")).not.toBeNull();
    expect(container.querySelector('[role="img"]')).toBeNull();
  });

  it("drops the image and its frame when the image fails to load", () => {
    const { container } = render(() => (
      <EventCard event={withImage} apiUrl="https://api.test" onRespond={noop} onDetails={noop} />
    ));
    fireEvent.error(container.querySelector("img") as HTMLImageElement);
    expect(container.querySelector("img")).toBeNull();
    const grid = container.querySelector("[data-has-image]") as HTMLElement;
    expect(grid.dataset.hasImage).toBe("false");
  });

  it("drops a cropped image's frame when the image fails to load", () => {
    const cropped: EventSummary = { ...withImage, imageCrop: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 } };
    const { container } = render(() => (
      <EventCard event={cropped} apiUrl="https://api.test" onRespond={noop} onDetails={noop} />
    ));
    const probe = container.querySelector("img[data-image-probe]") as HTMLImageElement;
    expect(probe.getAttribute("src")).toBe(`https://api.test${withImage.imageUrl}&variant=card`);
    fireEvent.error(probe);
    expect(container.querySelector('[role="img"]')).toBeNull();
    const grid = container.querySelector("[data-has-image]") as HTMLElement;
    expect(grid.dataset.hasImage).toBe("false");
  });

  it("tries a new image after the last one failed to load", () => {
    const [event, setEvent] = createSignal<EventSummary>({
      ...withImage,
      imageCrop: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 },
    });
    const { container } = render(() => (
      <EventCard event={event()} apiUrl="https://api.test" onRespond={noop} onDetails={noop} />
    ));
    fireEvent.error(container.querySelector("img[data-image-probe]") as HTMLImageElement);
    expect(container.querySelector('[role="img"]')).toBeNull();

    setEvent({ ...event(), imageUrl: `${withImage.imageUrl}-2` });
    flush();
    expect(container.querySelector('[role="img"]')).not.toBeNull();
    const probe = container.querySelector("img[data-image-probe]") as HTMLImageElement;
    expect(probe.getAttribute("src")).toBe(`https://api.test${withImage.imageUrl}-2&variant=card`);
  });

  it("flips to image-left / text-right for the `alt` orientation (DOM order unchanged)", () => {
    const { container } = render(() => (
      <EventCard
        event={withImage}
        apiUrl="https://api.test"
        orientation="alt"
        onRespond={noop}
        onDetails={noop}
      />
    ));
    const grid = container.querySelector("[data-orientation]") as HTMLElement;
    expect(grid.dataset.orientation).toBe("alt");
    const textCol = grid.firstElementChild as HTMLElement;
    expect(textCol.querySelector("h3")?.textContent).toBe("Mehndi");
    expect(textCol.className).toContain("md:order-2");
    const img = container.querySelector("img") as HTMLImageElement;
    expect(img.className).toContain("md:order-1");
  });

  describe("after the RSVP deadline", () => {
    it("turns an answered event's button into an enabled “RSVP given” that opens the sheet", () => {
      const onRespond = vi.fn();
      const { getByRole } = render(() => (
        <EventCard
          event={baseEvent}
          rsvpClosed
          responded
          rsvpClosedNoticeId="rsvp-deadline-notice"
          onRespond={onRespond}
          onDetails={noop}
        />
      ));
      const given = getByRole("button", { name: "RSVP given" }) as HTMLButtonElement;
      expect(given.disabled).toBe(false);
      expect(given.hasAttribute("aria-disabled")).toBe(false);
      expect(given.className).not.toContain("text-text-muted");
      expect(given.className).not.toContain("cursor-not-allowed");
      expect(given.getAttribute("aria-describedby")).toBe("rsvp-deadline-notice");

      fireEvent.click(given);
      expect(onRespond).toHaveBeenCalledWith(baseEvent);
    });

    it("keeps “Respond” for a part-answered household while RSVPs are open", () => {
      const { getByRole, queryByRole } = render(() => (
        <EventCard event={baseEvent} replied onRespond={noop} onDetails={noop} />
      ));
      expect(getByRole("button", { name: "Respond" })).toBeTruthy();
      expect(queryByRole("button", { name: "RSVP given" })).toBeNull();
    });

    it("shows the badge only once RSVPs have closed", () => {
      const { queryByText, unmount } = render(() => (
        <EventCard
          event={baseEvent}
          rsvpClosedNoticeId="rsvp-deadline-notice"
          onRespond={noop}
          onDetails={noop}
        />
      ));
      expect(queryByText("RSVPs closed")).toBeNull();
      unmount();
      const { queryByText: closedQuery } = render(() => (
        <EventCard event={baseEvent} rsvpClosed={false} onRespond={noop} onDetails={noop} />
      ));
      expect(closedQuery("RSVPs closed")).toBeNull();
    });

    it("sets the badge beside the heading, never inside it", () => {
      const { getByRole, getByText } = render(() => (
        <EventCard event={baseEvent} rsvpClosed responded onRespond={noop} onDetails={noop} />
      ));
      const heading = getByRole("heading", { level: 3 });
      expect(heading.textContent).toBe("Mehndi");
      expect(getByRole("heading", { name: "Mehndi" })).toBe(heading);
      const badge = getByText("RSVPs closed");
      expect(heading.contains(badge)).toBe(false);
      expect(badge.closest("button")).toBeNull();
      expect(badge.parentElement).toBe(heading.parentElement);
    });

    it("moves focus to Event details when the deadline removes a focused answer button", () => {
      const [closed, setClosed] = createSignal(false);
      const { getByRole } = render(() => (
        <EventCard event={baseEvent} rsvpClosed={closed()} onRespond={noop} onDetails={noop} />
      ));
      getByRole("button", { name: "Respond" }).focus();

      setClosed(true);
      flush();

      expect(document.activeElement).toBe(getByRole("button", { name: "Event details" }));
    });

    it("rescues focus when the sheet closes after the deadline removed the button behind it", () => {
      const [closed, setClosed] = createSignal(false);
      const [covered, setCovered] = createSignal(true);
      const dialogStandIn = document.createElement("button");
      document.body.append(dialogStandIn);
      try {
        const { getByRole } = render(() => (
          <EventCard
            event={baseEvent}
            rsvpClosed={closed()}
            covered={covered()}
            onRespond={noop}
            onDetails={noop}
          />
        ));
        dialogStandIn.focus();

        setClosed(true);
        flush();
        expect(document.activeElement).toBe(dialogStandIn);

        dialogStandIn.remove();
        expect(document.activeElement).toBe(document.body);
        setCovered(false);
        flush();

        expect(document.activeElement).toBe(getByRole("button", { name: "Event details" }));
      } finally {
        dialogStandIn.remove();
      }
    });

    it("takes no focus when a closed, unanswered card first renders", () => {
      const before = document.activeElement;
      render(() => <EventCard event={baseEvent} rsvpClosed onRespond={noop} onDetails={noop} />);
      expect(document.activeElement).toBe(before);
    });

    it("leaves focus to the sheet when it closes over an answer button that is still there", () => {
      const [covered, setCovered] = createSignal(true);
      render(() => (
        <EventCard event={baseEvent} covered={covered()} onRespond={noop} onDetails={noop} />
      ));
      expect(document.activeElement).toBe(document.body);
      setCovered(false);
      expect(document.activeElement).toBe(document.body);
    });

    it("leaves focus alone when the guest is somewhere else on the page", () => {
      const [closed, setClosed] = createSignal(false);
      const elsewhere = document.createElement("button");
      document.body.append(elsewhere);
      try {
        render(() => (
          <EventCard event={baseEvent} rsvpClosed={closed()} onRespond={noop} onDetails={noop} />
        ));
        elsewhere.focus();
        setClosed(true);
        expect(document.activeElement).toBe(elsewhere);
      } finally {
        elsewhere.remove();
      }
    });
  });

  it("carries no aria-disabled or describedby while RSVPs are open", () => {
    const { getByRole } = render(() => (
      <EventCard
        event={baseEvent}
        rsvpClosedNoticeId="rsvp-deadline-notice"
        onRespond={noop}
        onDetails={noop}
      />
    ));
    const respond = getByRole("button", { name: "Respond" });
    expect(respond.hasAttribute("aria-disabled")).toBe(false);
    expect(respond.hasAttribute("aria-describedby")).toBe(false);
  });

  it("clips the answer button without making it a scroll container", () => {
    const { getByRole } = render(() => (
      <EventCard event={baseEvent} onRespond={noop} onDetails={noop} />
    ));
    const respond = getByRole("button", { name: "Respond" });
    expect(respond.className).toContain("overflow-clip");
    expect(respond.className).not.toContain("overflow-hidden");
    expect(respond.className.split(/\s+/).filter((c) => c.startsWith("rounded-"))).toEqual([
      "rounded-ui-control",
    ]);
  });

  it("keeps Event details reachable after the deadline (only the answer locks)", () => {
    const onDetails = vi.fn();
    const { getByRole } = render(() => (
      <EventCard event={baseEvent} rsvpClosed onRespond={noop} onDetails={onDetails} />
    ));
    fireEvent.click(getByRole("button", { name: "Event details" }));
    expect(onDetails).toHaveBeenCalledWith(baseEvent);
  });

  describe("recorded-reply confirmation", () => {
    it("shows no tick at all before any reply is recorded", () => {
      const { container } = render(() => (
        <EventCard event={baseEvent} onRespond={noop} onDetails={noop} />
      ));
      expect(respondButton(container).querySelector("svg")).toBeNull();
    });

    it("shows a permanent bloom fill and tick when responded, with no draw animation", () => {
      const { container } = render(() => (
        <EventCard event={baseEvent} responded onRespond={noop} onDetails={noop} />
      ));
      const button = respondButton(container);
      const fill = button.querySelector("span[aria-hidden='true']") as HTMLElement;
      expect(fill.className).toContain("scale-x-100");
      const path = button.querySelector("svg path") as SVGPathElement;
      expect(path).toBeTruthy();
      expect(path.hasAttribute("stroke-dasharray")).toBe(false);
      expect(path.getAttribute("class") ?? "").not.toContain("animate-tick-draw");
    });

    it("renders the tick after the RSVP given label, not before it", () => {
      const { container } = render(() => (
        <EventCard event={baseEvent} responded onRespond={noop} onDetails={noop} />
      ));
      const button = respondButton(container);
      const label = button.querySelector("span.relative") as HTMLElement;
      const svg = label.querySelector("svg") as SVGElement;
      const textNode = [...label.childNodes].find(
        (n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim() === "RSVP given",
      );
      expect(textNode).toBeTruthy();
      expect(
        Boolean(textNode!.compareDocumentPosition(svg) & Node.DOCUMENT_POSITION_FOLLOWING),
      ).toBe(true);
    });

    it("mounts the fill collapsed from the start, so the sweep has a frame to travel from", () => {
      const { container } = render(() => (
        <EventCard event={baseEvent} onRespond={noop} onDetails={noop} />
      ));
      const button = respondButton(container);
      const fill = button.querySelector("span[aria-hidden='true']") as HTMLElement;
      expect(fill).toBeTruthy();
      expect(fill.className).toContain("scale-x-0");
      expect(fill.className).toContain("bg-bloom");
      expect(fill.className).toContain("transition-transform");
      expect(button.className).toContain("bg-gold");
      expect(button.className).not.toContain("bg-bloom");
    });

    it("never carries both scale utilities, so the fill never depends on stylesheet order", () => {
      for (const responded of [false, true]) {
        const { container, unmount } = render(() => (
          <EventCard event={baseEvent} responded={responded} onRespond={noop} onDetails={noop} />
        ));
        const fill = respondButton(container).querySelector(
          "span[aria-hidden='true']",
        ) as HTMLElement;
        expect(fill.classList.contains("scale-x-0")).toBe(!responded);
        expect(fill.classList.contains("scale-x-100")).toBe(responded);
        unmount();
      }
    });

    it("reports the confirmation on the button as data-rsvp-confirmed", () => {
      const { container: plain } = render(() => (
        <EventCard event={baseEvent} onRespond={noop} onDetails={noop} />
      ));
      expect(respondButton(plain).hasAttribute("data-rsvp-confirmed")).toBe(false);
      cleanup();

      const { container: marked } = render(() => (
        <EventCard event={baseEvent} responded onRespond={noop} onDetails={noop} />
      ));
      expect(respondButton(marked).getAttribute("data-rsvp-confirmed")).toBe("true");
    });

    it("holds the mark back while the sheet covers the button, then puts it up when the sheet leaves", () => {
      const [covered, setCovered] = createSignal(true);
      const { container } = render(() => (
        <EventCard
          event={baseEvent}
          responded
          covered={covered()}
          onRespond={noop}
          onDetails={noop}
        />
      ));
      const button = respondButton(container);
      const fill = button.querySelector("span[aria-hidden='true']") as HTMLElement;

      expect(fill.className).toContain("scale-x-0");
      expect(button.querySelector("svg")).toBeNull();

      setCovered(false);
      flush();
      expect(fill.className).toContain("scale-x-100");
      expect(button.querySelector("svg")).toBeTruthy();
    });

    it("keeps a card that mounts already answered marked, even while its sheet is open", () => {
      const [covered, setCovered] = createSignal(false);
      const { container } = render(() => (
        <EventCard
          event={baseEvent}
          responded
          covered={covered()}
          onRespond={noop}
          onDetails={noop}
        />
      ));
      const fill = respondButton(container).querySelector(
        "span[aria-hidden='true']",
      ) as HTMLElement;
      expect(fill.className).toContain("scale-x-100");
      setCovered(true);
      flush();
      expect(fill.className).toContain("scale-x-100");
    });

    it("celebrates when cued even though the sheet still reports covering the button", () => {
      const [justResponded, setJustResponded] = createSignal(false);
      const { container } = render(() => (
        <EventCard
          event={baseEvent}
          covered
          justResponded={justResponded()}
          onRespond={noop}
          onDetails={noop}
        />
      ));
      const button = respondButton(container);
      const fill = button.querySelector("span[aria-hidden='true']") as HTMLElement;
      expect(fill.className).toContain("scale-x-0");

      setJustResponded(true);
      flush();

      expect(button.getAttribute("data-rsvp-confirmed")).toBe("true");
      expect(fill.className).toContain("scale-x-100");
      const path = button.querySelector("svg path") as SVGPathElement;
      expect(path.getAttribute("class")).toContain("animate-tick-draw");
    });

    it("settles the host-preview flourish permanently, with nothing recorded", async () => {
      vi.useFakeTimers();
      try {
        const [justResponded, setJustResponded] = createSignal(false);
        const { container } = render(() => (
          <EventCard
            event={baseEvent}
            justResponded={justResponded()}
            onRespond={noop}
            onDetails={noop}
          />
        ));
        const button = respondButton(container);
        const fill = button.querySelector("span[aria-hidden='true']") as HTMLElement;
        expect(button.textContent).toBe("Respond");

        setJustResponded(true);
        flush();
        expect(fill.className).toContain("scale-x-100");
        expect(button.textContent).toBe("RSVP given");

        await vi.advanceTimersByTimeAsync(TOTAL_DURATION_MS * 5);
        expect(fill.className).toContain("scale-x-100");
        expect(fill.className).not.toContain("scale-x-0");
        expect(button.querySelector("svg")).toBeTruthy();
      } finally {
        vi.useRealTimers();
      }
    });

    it("shows the tick only together with the fill, never one without the other", async () => {
      vi.useFakeTimers();
      try {
        const [justResponded, setJustResponded] = createSignal(false);
        const { container } = render(() => (
          <EventCard
            event={baseEvent}
            justResponded={justResponded()}
            onRespond={noop}
            onDetails={noop}
          />
        ));
        const button = respondButton(container);
        const fill = button.querySelector("span[aria-hidden='true']") as HTMLElement;
        const agree = () =>
          fill.classList.contains("scale-x-100") === (button.querySelector("svg") !== null);

        expect(agree()).toBe(true);
        setJustResponded(true);
        expect(agree()).toBe(true);
        for (const step of [TICK_DELAY_MS, HOLD_MS, TOTAL_DURATION_MS * 3]) {
          await vi.advanceTimersByTimeAsync(step);
          expect(agree()).toBe(true);
        }
      } finally {
        vi.useRealTimers();
      }
    });

    it("does not celebrate on mount even if justResponded starts true", () => {
      const { container } = render(() => (
        <EventCard event={baseEvent} justResponded onRespond={noop} onDetails={noop} />
      ));
      expect(respondButton(container).querySelector("svg")).toBeNull();
    });

    it("plays the sweep-in/hold choreography once justResponded flips true, settling on a permanent fill and tick", async () => {
      vi.useFakeTimers();
      try {
        const onCelebrated = vi.fn();
        const [responded, setResponded] = createSignal(false);
        const [justResponded, setJustResponded] = createSignal(false);
        const { container } = render(() => (
          <EventCard
            event={baseEvent}
            responded={responded()}
            justResponded={justResponded()}
            onCelebrated={onCelebrated}
            onRespond={noop}
            onDetails={noop}
          />
        ));
        const button = respondButton(container);

        setResponded(true);
        setJustResponded(true);
        flush();

        const fill = button.querySelector("span[aria-hidden='true']") as HTMLElement;
        expect(fill.className).toContain("scale-x-100");
        let path = button.querySelector("svg path") as SVGPathElement;
        expect(path.getAttribute("stroke-dasharray")).toBe("20");
        expect(path.getAttribute("class")).toContain("animate-tick-draw");

        await vi.advanceTimersByTimeAsync(TICK_DELAY_MS);
        expect(fill.className).toContain("scale-x-100");

        await vi.advanceTimersByTimeAsync(HOLD_MS - TICK_DELAY_MS);
        expect(fill.className).toContain("scale-x-100");
        expect(onCelebrated).toHaveBeenCalledTimes(1);

        path = button.querySelector("svg path") as SVGPathElement;
        expect(path).toBeTruthy();
        expect(path.hasAttribute("stroke-dasharray")).toBe(false);
        expect(fill.className).toContain("scale-x-100");
      } finally {
        vi.useRealTimers();
      }
    });

    it("stretches the hold with --motion-scale, as the stylesheet stretches the tick", async () => {
      vi.useFakeTimers();
      document.documentElement.style.setProperty("--motion-scale", "3");
      try {
        const onCelebrated = vi.fn();
        const [justResponded, setJustResponded] = createSignal(false);
        const { container } = render(() => (
          <EventCard
            event={baseEvent}
            responded
            justResponded={justResponded()}
            onCelebrated={onCelebrated}
            onRespond={noop}
            onDetails={noop}
          />
        ));
        const drawing = () =>
          respondButton(container)
            .querySelector("svg path")
            ?.getAttribute("class")
            ?.includes("animate-tick-draw") === true;

        setJustResponded(true);
        await vi.advanceTimersByTimeAsync(3 * TOTAL_DURATION_MS - 10);
        expect(drawing()).toBe(true);
        expect(onCelebrated).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(20);
        expect(drawing()).toBe(false);
        expect(onCelebrated).toHaveBeenCalledTimes(1);
      } finally {
        document.documentElement.style.removeProperty("--motion-scale");
        vi.useRealTimers();
      }
    });

    it("restarts the choreography from the top when a re-submit lands mid-celebration", async () => {
      vi.useFakeTimers();
      try {
        const onCelebrated = vi.fn();
        const [justResponded, setJustResponded] = createSignal(false);
        const { container } = render(() => (
          <EventCard
            event={baseEvent}
            responded
            justResponded={justResponded()}
            onCelebrated={onCelebrated}
            onRespond={noop}
            onDetails={noop}
          />
        ));
        const button = respondButton(container);
        const fill = () => button.querySelector("span[aria-hidden='true']") as HTMLElement;

        setJustResponded(true);
        expect(fill().className).toContain("scale-x-100");

        await vi.advanceTimersByTimeAsync(HOLD_MS / 2);
        expect(fill().className).toContain("scale-x-100");

        setJustResponded(false);
        setJustResponded(true);
        expect(fill().className).toContain("scale-x-100");

        await vi.advanceTimersByTimeAsync(HOLD_MS / 2);
        expect(fill().className).toContain("scale-x-100");

        await vi.advanceTimersByTimeAsync(TOTAL_DURATION_MS - HOLD_MS / 2);
        expect(onCelebrated).toHaveBeenCalledTimes(1);
      } finally {
        vi.useRealTimers();
      }
    });

    it("keeps the permanent fill and tick on “RSVP given” after RSVPs close", () => {
      const { container } = render(() => (
        <EventCard event={baseEvent} rsvpClosed responded onRespond={noop} onDetails={noop} />
      ));
      const button = respondButton(container);
      expect(button.textContent).toBe("RSVP given");
      expect(button.className).not.toContain("border-border");
      expect(button.className).not.toContain("text-text-muted");
      const fill = button.querySelector("span[aria-hidden='true']") as HTMLElement;
      expect(fill.className).toContain("scale-x-100");
      expect(button.querySelector("svg path")).toBeTruthy();
    });

    it("clears its timers on unmount mid-celebration", async () => {
      vi.useFakeTimers();
      try {
        const onCelebrated = vi.fn();
        const [justResponded, setJustResponded] = createSignal(false);
        const { unmount } = render(() => (
          <EventCard
            event={baseEvent}
            justResponded={justResponded()}
            onCelebrated={onCelebrated}
            onRespond={noop}
            onDetails={noop}
          />
        ));
        setJustResponded(true);
        unmount();
        await vi.advanceTimersByTimeAsync(TOTAL_DURATION_MS * 2);
        expect(onCelebrated).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    });
  });
});
