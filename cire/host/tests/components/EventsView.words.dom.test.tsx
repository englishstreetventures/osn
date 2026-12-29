import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";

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

import EventDetails from "../../src/components/EventDetails";
import {
  NARROW,
  openEvents,
  openForm,
  openNewForm,
  pressSave,
  resetEventPage,
  type,
} from "../test-support/event-page";
import { CEREMONY, createEventServer, eventRow, json } from "../test-support/event-server";

afterEach(() => {
  cleanup();
  resetEventPage();
});

const DONE = { ...CEREMONY, dressCodeDescription: "Black tie", imageUrl: "/api/photos/c" };

describe("what could not be kept after a reload", () => {
  it("is said in the form, above Save, and goes with the form", async () => {
    const server = createEventServer();
    await openEvents(server);
    const form = await openNewForm();
    type("Name", "Mehndi");
    type("Address", "12 Chapel Street");
    server.coHost((events) => [...events, eventRow({ id: "evt_9", name: "Mehndi" })]);
    server.on.preview = () => json({ error: "State changed", reason: "stale_draft" }, 409);
    fireEvent.click(screen.getByLabelText(/^Date/));
    fireEvent.click(
      within(await waitFor(() => screen.getAllByRole("grid")[0]!)).getByRole("gridcell", {
        name: /14 November 2026/,
      }),
    );
    type(/^Starts/, "12:00");
    pressSave();
    fireEvent.click(await screen.findByRole("button", { name: "Reload and keep my edits" }));
    const note = await screen.findByText(/An event called “Mehndi” was also added elsewhere/);
    expect(form).toContainElement(note);
    expect(note.compareDocumentPosition(screen.getByRole("button", { name: "Save" }))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(note.closest("[role='alert']")).not.toBeNull();
    expect(screen.getAllByText(/also added elsewhere/)).toHaveLength(1);
  });
});

describe("the spreadsheet view", () => {
  it("has one title, which takes focus", async () => {
    await openEvents(createEventServer());
    fireEvent.click(screen.getByRole("button", { name: "Spreadsheet" }));
    await screen.findByRole("button", { name: "Download events template" });
    const title = screen.getByRole("heading", { name: "Events from a spreadsheet" });
    expect(document.activeElement).toBe(title);
    expect(screen.getAllByRole("heading", { name: /spreadsheet/i })).toEqual([title]);
    expect(screen.queryByRole("heading", { level: 2 })).toBeNull();
  });

  it("tells the list to read from the sheet to edit and upload again", async () => {
    await openEvents(createEventServer());
    fireEvent.click(screen.getByRole("button", { name: "Spreadsheet" }));
    await screen.findByRole("button", { name: "Download events template" });
    expect(screen.getByRole("button", { name: "Download events CSV" })).toBeVisible();
    const sheet = screen.getByRole("button", { name: "Download events to edit" });
    expect(sheet).toHaveAccessibleDescription(/upload it straight back/);
    expect(sheet).toHaveAccessibleDescription(/“Download events CSV” is a list to read/);
  });
});

describe("with every detail in", () => {
  it("rests the side column on it", async () => {
    await openEvents(createEventServer([DONE]));
    expect(screen.getByRole("heading", { name: "Every detail is in" })).toBeVisible();
  });

  it("puts no card over the list where there is no column", async () => {
    await openEvents(createEventServer([DONE]), { width: () => NARROW });
    expect(screen.queryByText("Every detail is in")).toBeNull();
  });

  it("still says over the list what is missing", async () => {
    await openEvents(createEventServer(), { width: () => NARROW });
    expect(screen.getByRole("heading", { name: "Still to fill in" })).toBeVisible();
    await openForm("Ceremony");
  });
});

describe("what a viewer reads", () => {
  it("names the dress code's colours as the form does", () => {
    render(() => (
      <EventDetails
        event={{ ...CEREMONY, dressCodePalette: [{ name: "Sage", color: "#9caf88" }] }}
      />
    ));
    const label = screen.getByText("Dress code colours");
    expect(label.tagName).toBe("DT");
    expect(label.parentElement).toHaveTextContent("Sage");
  });
});
