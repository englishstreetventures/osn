import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@shared/rp-auth/solid", async () => {
  const { rpAuthSolidMock } = await import("../test-support/mocks");
  return rpAuthSolidMock();
});
vi.mock("../../src/lib/api", async () => {
  const { organiserApiMock } = await import("../test-support/mocks");
  return organiserApiMock();
});

import EventDetails from "../../src/components/EventDetails";
import type { EventRow } from "../../src/lib/events-store";
import { cardOf, openEvents, resetEventPage } from "../test-support/event-page";
import { createEventServer, eventRow } from "../test-support/event-server";

const place = { city: "Jaipur", country: "IN" };
const SANGEET = eventRow({ id: "evt_1", name: "Sangeet", place });

afterEach(() => {
  cleanup();
  resetEventPage();
});

describe("an event's city on its card", () => {
  const card = async (event: EventRow) => {
    await openEvents(createEventServer([event]));
    return cardOf("Sangeet").textContent;
  };

  it("follows the address", async () => {
    expect(await card({ ...SANGEET, address: "12 Amer Road" })).toContain(
      "12 Amer Road · Jaipur, India",
    );
  });

  it("stands alone with no address", async () => {
    const said = await card(SANGEET);
    expect(said).toContain("Jaipur, India");
    expect(said).not.toContain("· Jaipur");
  });

  it("is left out where there is none", async () => {
    const said = await card({ ...SANGEET, address: "12 Amer Road", place: null });
    expect(said).toContain("12 Amer Road");
    expect(said).not.toMatch(/12 Amer Road ·|null|India/);
  });
});

describe("an event's city in the details a viewer reads", () => {
  it("is named, and is a detail on its own", () => {
    render(() => <EventDetails event={SANGEET} />);
    expect(screen.getByText("City").nextElementSibling).toHaveTextContent("Jaipur, India");
    expect(screen.queryByText(/No other details yet/)).toBeNull();
  });

  it("has no row where there is none", () => {
    render(() => <EventDetails event={{ ...SANGEET, place: null }} />);
    expect(screen.queryByText("City")).toBeNull();
    expect(screen.getByText(/No other details yet/)).toBeVisible();
  });
});
