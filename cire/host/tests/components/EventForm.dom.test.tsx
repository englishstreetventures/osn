import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

vi.mock("@shared/rp-auth/solid", async () => {
  const { rpAuthSolidMock } = await import("../test-support/mocks");
  return rpAuthSolidMock();
});
vi.mock("@shared/toast", async () => {
  const { toastMock } = await import("../test-support/mocks");
  return toastMock();
});
vi.mock("../../src/lib/api", async () => {
  const { organiserApiMock } = await import("../test-support/mocks");
  return organiserApiMock();
});

import {
  eventForm,
  formGone,
  openEvents,
  openForm,
  openNewForm,
  pickDay,
  pressSave,
  resetEventPage,
  type,
} from "../test-support/event-page";
import { CEREMONY, createEventServer, RECEPTION } from "../test-support/event-server";

const field = (label: string | RegExp) =>
  screen.getByLabelText<HTMLInputElement | HTMLSelectElement>(label);
const describedText = (label: string | RegExp) =>
  (field(label).getAttribute("aria-describedby") ?? "")
    .split(" ")
    .map((id) => document.getElementById(id)?.textContent ?? "")
    .join(" ");
const setZone = (zone: string) => fireEvent.change(field("Time zone"), { target: { value: zone } });

afterEach(() => {
  cleanup();
  resetEventPage();
});

async function openCeremony(over: Partial<typeof CEREMONY> = {}) {
  const server = createEventServer([{ ...CEREMONY, ...over }, RECEPTION]);
  await openEvents(server);
  await openForm("Ceremony");
  return server;
}

const lastWire = (server: ReturnType<typeof createEventServer>) =>
  server.previews().at(-1)!.desiredState.events;

describe("the words of an event", () => {
  it("edits the venue name and the description, and sends a cleared venue name as null", async () => {
    const server = await openCeremony({ venueName: "The Glasshouse" });
    expect(field("Venue").value).toBe("The Glasshouse");
    type("Venue", "");
    type("Description", "Doors at 7.");
    pressSave();
    await formGone();
    expect(lastWire(server)[0]).toMatchObject({ venueName: null, description: "Doors at 7." });
  });

  it("adds a new event via Add event, with a place for its name", async () => {
    await openEvents(createEventServer());
    const form = await openNewForm();
    expect(within(form).getByLabelText("Name")).toHaveValue("");
    expect(form.closest("aside")).toHaveTextContent("Add an event");
  });

  it("blocks save with an error under a required field that is blanked, and says nothing before", async () => {
    const server = await openCeremony();
    type("Name", "");
    expect(screen.queryByText("Event name is required.")).toBeNull();
    pressSave();
    await waitFor(() => expect(describedText("Name")).toContain("Event name is required."));
    expect(field("Name")).toHaveAttribute("aria-invalid", "true");
    expect(server.previews()).toEqual([]);
    type("Name", "C");
    await waitFor(() => expect(field("Name")).not.toHaveAttribute("aria-invalid", "true"));
  });

  it("drops the form's red words when another event opens", async () => {
    await openCeremony();
    type("Name", "");
    pressSave();
    await screen.findByText("Event name is required.");
    vi.stubGlobal("confirm", () => true);
    onTestFinished(() => {
      vi.unstubAllGlobals();
    });
    await openForm("Reception");
    await waitFor(() => expect(field("Name")).toHaveValue("Reception"));
    type("Name", "");
    expect(screen.queryByText("Event name is required.")).toBeNull();
  });
});

describe("the day and times", () => {
  it("asks for the date before a time", async () => {
    await openEvents(createEventServer());
    await openNewForm();
    expect(field(/^Starts/)).toBeDisabled();
    expect(field(/^Ends/)).toBeDisabled();
    expect(describedText(/^Starts/)).toMatch(/Pick the date first/);
    pressSave();
    expect(await screen.findByText("Start date & time is required.")).toBeVisible();
    await pickDay(/^Date/, /^.*15.*$/);
    expect(field(/^Starts/)).toBeEnabled();
  });

  it("keeps a start date picked before any time is typed", async () => {
    const server = createEventServer();
    await openEvents(server);
    await openNewForm();
    type("Name", "Mehndi");
    await pickDay(/^Date/, /^.*15.*$/);
    expect(screen.getByLabelText(/^Date: \w+,? 15 /)).toBeVisible();
    pressSave();
    await waitFor(() => expect(describedText(/^Starts/)).toContain("Start time is required."));
    expect(server.previews()).toEqual([]);
  });

  it("carries a new event from picked-date to a full zone-derived timestamp", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(isoToEpochMilliseconds("2026-11-01T09:00:00+11:00"));
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const server = createEventServer();
    await openEvents(server);
    await openNewForm();
    type("Name", "Mehndi");
    setZone("Australia/Sydney");
    await pickDay(/^Date/, /14 November 2026/);
    type(/^Starts/, "11:30");
    pressSave();
    await formGone();
    expect(lastWire(server).find(({ name }) => name === "Mehndi")).toMatchObject({
      startAt: "2026-11-14T11:30:00+11:00",
      endAt: "",
    });
  });

  it("puts an end earlier on the clock on the next day, and names it", async () => {
    const server = await openCeremony();
    expect(describedText(/^Ends/)).toBe("");
    type(/^Ends/, "01:00");
    await waitFor(() =>
      expect(describedText(/^Ends/)).toContain("Ends the next day, Sunday 15 November"),
    );
    pressSave();
    await formGone();
    expect(lastWire(server)[0]!.endAt).toBe("2026-11-15T01:00:00+11:00");
  });

  it("takes an end on another day the host picks, and says when its time is missing", async () => {
    const server = await openCeremony();
    fireEvent.click(screen.getByRole("button", { name: "Ends on another day" }));
    await pickDay(/^End date/, /16 November 2026/);
    type(/^Ends/, "");
    pressSave();
    await waitFor(() => expect(describedText(/^Ends/)).toContain("End time is required."));
    type(/^Ends/, "10:00");
    pressSave();
    await formGone();
    expect(lastWire(server)[0]!.endAt).toBe("2026-11-16T10:00:00+11:00");
    await openForm("Ceremony");
    expect(screen.getByLabelText(/^End date: Monday,? 16 November 2026$/)).toBeVisible();
  });

  it("clears an end by clearing its time, which leaves nothing half filled", async () => {
    const server = await openCeremony();
    type(/^Ends/, "");
    pressSave();
    await formGone();
    expect(lastWire(server)[0]!.endAt).toBe("");
  });

  it("moves the end with the date", async () => {
    const server = await openCeremony();
    await pickDay(/^Date/, /21 November 2026/);
    pressSave();
    await formGone();
    expect(lastWire(server)[0]).toMatchObject({
      startAt: "2026-11-21T15:00:00+11:00",
      endAt: "2026-11-21T17:00:00+11:00",
    });
  });

  it("says under its times that an event ends before it starts, and still saves", async () => {
    const server = await openCeremony({ endAt: "2026-11-13T17:00:00+11:00" });
    expect(describedText(/^Ends/)).toMatch(/ends before it starts/);
    type("Address", "12 Chapel Street");
    pressSave();
    await formGone();
    expect(server.applies()).toHaveLength(1);
  });
});

describe("the time zone", () => {
  it("offers a timezone dropdown seeded with the organiser's own zone, not a UTC offset", async () => {
    await openEvents(createEventServer());
    await openNewForm();
    expect(field("Time zone").tagName).toBe("SELECT");
    expect(field("Time zone").value).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
    expect(screen.queryByLabelText(/UTC offset/i)).toBeNull();
  });

  it("derives the offset from the chosen zone and the event's own date, for BOTH ends", async () => {
    const server = await openCeremony();
    setZone("Australia/Brisbane");
    expect(field(/^Starts/).value).toBe("15:00");
    expect(field(/^Ends/).value).toBe("17:00");
    pressSave();
    await formGone();
    expect(lastWire(server)[0]).toMatchObject({
      startAt: "2026-11-14T15:00:00+10:00",
      endAt: "2026-11-14T17:00:00+10:00",
      timezone: "Australia/Brisbane",
    });
  });

  it("keeps an unresolvable stored zone's wall clock, and asks for a zone once a time is edited", async () => {
    const server = await openCeremony({
      timezone: "AEST",
      startAt: "2026-11-14T15:00:00+10:00",
      endAt: "",
    });
    expect(field("Time zone").value).toBe("AEST");
    expect(describedText("Time zone")).toContain("Times are local to AEST.");
    expect(screen.getByText(/These saved details need fixing/).closest("div")).toHaveTextContent(
      "Choose a timezone from the list.",
    );
    type(/^Starts/, "16:00");
    pressSave();
    await waitFor(() =>
      expect(describedText("Time zone")).toContain("Choose a timezone from the list."),
    );
    expect(screen.queryByText(/These saved details need fixing/)).toBeNull();
    expect(server.previews()).toEqual([]);
    setZone("Australia/Sydney");
    pressSave();
    await formGone();
    expect(lastWire(server)[0]).toMatchObject({
      startAt: "2026-11-14T16:00:00+11:00",
      timezone: "Australia/Sydney",
    });
  });

  it("leaves a stored End it cannot read as it is when the zone changes", async () => {
    const server = await openCeremony({ endAt: "late" });
    setZone("Australia/Brisbane");
    pressSave();
    await formGone();
    expect(lastWire(server)[0]).toMatchObject({
      startAt: "2026-11-14T15:00:00+10:00",
      endAt: "late",
      timezone: "Australia/Brisbane",
    });
  });

  it("shows an empty zone as empty, not as the first zone in the database", async () => {
    await openCeremony({ timezone: "" });
    expect(field("Time zone").value).toBe("");
    expect(screen.getByText("Select a time zone…")).toBeInTheDocument();
    expect(screen.getByText(/Timezone is required/)).toBeInTheDocument();
  });

  it("spells the zone out with its abbreviation, and never with a UTC offset", async () => {
    await openCeremony();
    expect(describedText("Time zone")).toBe("Times are local to Australia/Sydney (AEDT).");
    setZone("Australia/Brisbane");
    await waitFor(() =>
      expect(describedText("Time zone")).toBe("Times are local to Australia/Brisbane (AEST)."),
    );
    expect((await eventForm()).textContent).not.toMatch(/UTC[+-]\d{2}:\d{2}/);
  });
});
