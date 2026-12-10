import type { RpSession } from "@shared/rp-auth";
import { cleanup, waitFor } from "@tools/solid-testing";
import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderRouted } from "../helpers/router";

const route = vi.hoisted(() => ({
  setId: (_id: string) => {},
  setSession: (_session: RpSession | null | undefined) => {},
}));

const mockSearchParams: Record<string, string | undefined> = {};
vi.mock("@solidjs/router", async () => {
  const actual = await vi.importActual<typeof import("@solidjs/router")>("@solidjs/router");
  const { createSignal } = await import("solid-js");
  const [id, setId] = createSignal("evt_1");
  route.setId = setId;
  return {
    ...actual,
    useParams: () => ({
      get id() {
        return id();
      },
    }),
    useSearchParams: () => [mockSearchParams, vi.fn()],
  };
});

import { authState } from "../helpers/auth";

vi.mock("@shared/rp-auth/solid", async () => {
  const { rpAuthSolidMock } = await import("../helpers/auth");
  const { createSignal } = await import("solid-js");
  const [session, setSession] = createSignal<RpSession | null | undefined>(null);
  route.setSession = setSession;
  const base = rpAuthSolidMock();
  return { ...base, useAuth: () => ({ ...base.useAuth(), session }) };
});

vi.mock("../../src/components/AddToCalendarButton", () => ({
  AddToCalendarButton: () => <div data-testid="cal-stub" />,
}));
vi.mock("../../src/components/CommsSummary", () => ({
  CommsSummary: () => <div data-testid="comms-stub" />,
}));
vi.mock("../../src/components/EventChatPlaceholder", () => ({
  EventChatPlaceholder: () => <div data-testid="chat-stub" />,
}));
vi.mock("../../src/components/MapPreview", () => ({
  MapPreview: () => <div data-testid="map-stub" />,
}));
const rsvpSectionProps = vi.fn();
vi.mock("../../src/components/RsvpSection", () => ({
  RsvpSection: (props: unknown) => {
    rsvpSectionProps(props);
    return <div data-testid="rsvp-stub" />;
  },
}));
vi.mock("../../src/components/ShareEventButton", () => ({
  ShareEventButton: () => <div data-testid="share-stub" />,
}));
const mockRecordShareExposure = vi.fn((..._args: unknown[]) => Promise.resolve());
vi.mock("../../src/lib/rsvps", () => ({
  apiBaseUrl: "http://localhost:3001",
  recordShareExposure: (...args: unknown[]) => mockRecordShareExposure(...args),
}));

type EventShape = {
  id: string;
  title: string;
  status: "upcoming" | "ongoing" | "finished" | "cancelled";
  startTime: string;
  priceAmount: number | null;
  priceCurrency: string | null;
  visibility?: "public" | "private";
  category?: string | null;
};

const mockGet = vi.fn();
vi.mock("../../src/lib/api", () => ({
  api: {
    events: (_params: { id: string }) => ({
      get: (...args: unknown[]) => mockGet(...args),
    }),
  },
}));

import { EventDetailPage } from "../../src/routes/events/[id]";

const render = renderRouted;

function makeEvent(overrides: Partial<EventShape>): EventShape {
  return {
    id: "evt_1",
    title: "Event",
    status: "upcoming",
    startTime: "2030-06-01T10:00:00.000Z",
    priceAmount: null,
    priceCurrency: null,
    ...overrides,
  };
}

describe("EventDetailPage price badge", () => {
  beforeEach(() => {
    authState.session = null;
    mockGet.mockReset();
  });

  afterEach(() => {
    cleanup();
  });

  it("renders formatted USD price from minor units", async () => {
    mockGet.mockResolvedValue({
      data: { event: makeEvent({ priceAmount: 1850, priceCurrency: "USD" }) },
      error: null,
    });
    const { findByText } = render(() => <EventDetailPage />);
    expect(await findByText(/\$18\.50/)).toBeTruthy();
  });
});

describe("EventDetailPage source-attribution wiring", () => {
  beforeEach(() => {
    authState.session = null;
    mockGet.mockReset();
    mockRecordShareExposure.mockClear();
    rsvpSectionProps.mockClear();
    for (const key of Object.keys(mockSearchParams)) delete mockSearchParams[key];
    mockGet.mockResolvedValue({
      data: { event: makeEvent({}) },
      error: null,
    });
  });

  afterEach(() => {
    cleanup();
  });

  it("does not fire an exposure ping when no ?source= is present", async () => {
    const { findByTestId } = render(() => <EventDetailPage />);
    await findByTestId("rsvp-stub");
    expect(mockRecordShareExposure).not.toHaveBeenCalled();
  });

  it("coerces an unknown ?source= value to 'other' so attribution still records", async () => {
    mockSearchParams.source = "myspace";
    const { findByTestId } = render(() => <EventDetailPage />);
    await findByTestId("rsvp-stub");
    await waitFor(() => {
      expect(mockRecordShareExposure).toHaveBeenCalledWith("evt_1", "other");
    });
  });

  it("clears inboundSource on the next render when RsvpSection invokes onSourceConsumed", async () => {
    mockSearchParams.source = "instagram";
    const { findByTestId } = render(() => <EventDetailPage />);
    await findByTestId("rsvp-stub");
    const firstCall = rsvpSectionProps.mock.calls.at(-1)?.[0] as {
      inboundSource?: string | null;
      onSourceConsumed?: () => void;
    };
    expect(firstCall?.inboundSource).toBe("instagram");
    firstCall.onSourceConsumed?.();
    await waitFor(() => {
      const latest = rsvpSectionProps.mock.calls.at(-1)?.[0] as {
        inboundSource?: string | null;
      };
      expect(latest?.inboundSource).toBeNull();
    });
  });
});

describe("EventDetailPage read states", () => {
  beforeEach(() => {
    mockGet.mockReset();
    route.setId("evt_1");
    route.setSession(null);
    flush();
  });

  afterEach(() => {
    cleanup();
  });

  it("says the event could not be loaded when the read throws", async () => {
    mockGet.mockRejectedValue(new Error("offline"));
    const { findByText, queryByText } = render(() => <EventDetailPage />);
    expect(await findByText("Couldn't load this event.")).toBeTruthy();
    expect(queryByText("Event not found.")).toBeNull();
    expect(queryByText("Loading…")).toBeNull();
  });

  it("keeps the event on screen, with no loading line, while the session's answer reads it again", async () => {
    route.setSession(undefined);
    flush();
    mockGet.mockResolvedValueOnce({
      data: { event: makeEvent({ title: "Event One" }) },
      error: null,
    });
    const { findByText, queryByText } = render(() => <EventDetailPage />);
    await findByText("Event One");

    const again = Promise.withResolvers<unknown>();
    mockGet.mockReturnValueOnce(again.promise);
    route.setSession(null);
    flush();
    await waitFor(() => expect(mockGet).toHaveBeenCalledTimes(2));
    expect(queryByText("Event One")).not.toBeNull();
    expect(queryByText("Loading…")).toBeNull();

    again.resolve({ data: { event: makeEvent({ title: "Event One" }) }, error: null });
    await waitFor(() => expect(queryByText("Event One")).not.toBeNull());
    expect(queryByText("Loading…")).toBeNull();
  });

  it("draws no part of the last event while the next one is read", async () => {
    mockGet.mockResolvedValueOnce({
      data: { event: makeEvent({ title: "Event One" }) },
      error: null,
    });
    const { findByText, getByText, queryByText, queryByTestId } = render(() => <EventDetailPage />);
    await findByText("Event One");

    const next = Promise.withResolvers<unknown>();
    mockGet.mockReturnValueOnce(next.promise);
    route.setId("evt_2");
    flush();
    await waitFor(() => expect(getByText("Loading…")).toBeTruthy());
    expect(queryByText("Event One")).toBeNull();
    expect(queryByTestId("rsvp-stub")).toBeNull();

    next.resolve({ data: { event: makeEvent({ id: "evt_2", title: "Event Two" }) }, error: null });
    expect(await findByText("Event Two")).toBeTruthy();
    expect(queryByText("Loading…")).toBeNull();
  });
});
