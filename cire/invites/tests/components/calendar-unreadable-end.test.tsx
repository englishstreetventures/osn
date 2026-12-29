import { cleanup, fireEvent, render, screen } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AddToCalendar } from "../../src/components/AddToCalendar";
import type { EventSummary } from "../../src/components/types";

const event: EventSummary = {
  id: "9f7a2c14-1b3d-4e5f-8a01-000000000001",
  name: "Mehndi",
  description: "An evening of henna",
  startAt: "2026-09-18T16:00:00+10:00",
  endAt: "late",
  timezone: "Australia/Sydney",
  address: null,
  dressCodeDescription: null,
  dressCodePalette: null,
  pinterestUrl: null,
  mapsUrl: null,
  sortOrder: 0,
  imageUrl: null,
};

const files: Blob[] = [];

beforeEach(() => {
  files.length = 0;
  vi.stubGlobal(
    "URL",
    class extends URL {
      static override createObjectURL(file: Blob) {
        files.push(file);
        return `blob:file-${files.length}`;
      }
      static override revokeObjectURL() {}
    },
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const textOf = (file: Blob) =>
  new Promise<string>((done, fail) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => done(String(reader.result)));
    reader.addEventListener("error", () => fail(reader.error));
    reader.readAsText(file);
  });

describe("AddToCalendar for an event whose end cannot be read", () => {
  it("opens, with both calendars on the event's start", async () => {
    render(() => <AddToCalendar event={event} siteUrl="https://invite.example.com/abc" />);
    fireEvent.click(screen.getByRole("button", { name: /add to calendar/i }));

    const google = screen.getByText("Google Calendar") as HTMLAnchorElement;
    expect(new URL(google.href).searchParams.get("dates")).toBe(
      "20260918T060000Z/20260918T060000Z",
    );
    const ics = (await textOf(files[0]!)).split("\r\n");
    expect(ics).toContain("DTSTART;TZID=Australia/Sydney:20260918T160000");
    expect(ics).toContain("DTEND;TZID=Australia/Sydney:20260918T160000");
  });
});
