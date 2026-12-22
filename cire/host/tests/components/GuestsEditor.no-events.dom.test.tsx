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

import GuestsEditor from "../../src/components/GuestsEditor";
import { __resetEventsCache } from "../../src/lib/events-store";
import { __resetGuestsCache } from "../../src/lib/guests-store";
import { __resetHouseholdsCache } from "../../src/lib/households-store";
import { authFetchMock, resetOrganiserMocks } from "../test-support/mocks";

const EVENTS = ["Ceremony", "Reception"].map((name, i) => ({
  id: `evt_${i + 1}`,
  name,
  slug: name.toLowerCase(),
  sortOrder: i,
  startAt: "2026-11-14T15:00+11:00",
  endAt: "",
  timezone: "Australia/Sydney",
  address: null,
  description: "",
  dressCodeDescription: null,
  dressCodePalette: null,
  pinterestUrl: null,
  mapsUrl: null,
  imageUrl: null,
  imageCrop: null,
}));

const guest = (n: number, family: string, firstName: string, events: string[], extra = {}) => ({
  guestId: `g_${n}`,
  familyId: `fam_${family}`,
  publicId: `${family.toUpperCase()}-1`,
  familyName: family,
  firstName,
  lastName: family,
  nickname: null,
  events,
  codeSharedAt: null,
  firstOpenedAt: null,
  deactivatedAt: null,
  ...extra,
});

const GUESTS = [
  guest(1, "Silva", "Ana", ["evt_1"]),
  guest(2, "Silva", "Ben", []),
  guest(3, "Silva", "Pat", [], { plusOneOf: "g_2" }),
  guest(4, "Ito", "Kai", []),
  guest(5, "Ito", "Lou", ["evt_2"]),
];

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });

async function open(events: unknown[] = EVENTS, guests = GUESTS) {
  authFetchMock.mockImplementation(async (url: string) => {
    if (url.endsWith("/events")) return json(events);
    if (url.endsWith("/guests")) return json(guests);
    if (url.endsWith("/households")) {
      return json(
        [...new Map(guests.map((g) => [g.familyId, g])).values()].map((g) => ({
          familyId: g.familyId,
          publicId: g.publicId,
          familyName: g.familyName,
          guestCount: 1,
          codeSharedAt: null,
          firstOpenedAt: null,
          deactivatedAt: null,
        })),
      );
    }
    if (url.endsWith("/changes/head")) return json({ revision: "rev" });
    return json({});
  });
  render(() => <GuestsEditor weddingId="wed_a" />);
  await waitFor(() => expect(screen.getByDisplayValue("Kai")).toBeTruthy());
}

const marked = () =>
  [...document.querySelectorAll("[data-no-event]")].map((row) => {
    const key = row.getAttribute("data-no-event");
    return document.querySelector<HTMLInputElement>(
      `tr[data-guest-key="${key}"] input[aria-label="First name"]`,
    )!.value;
  });
const tick = (name: string, event = "Ceremony") =>
  screen.getByRole<HTMLInputElement>("checkbox", { name: `${name} attends ${event}` });
const counter = () => screen.queryByRole("button", { name: /with no event/ });

afterEach(() => {
  cleanup();
  resetOrganiserMocks();
  __resetGuestsCache();
  __resetHouseholdsCache();
  __resetEventsCache();
});

describe("a guest invited to no event, in the editor", () => {
  it("is marked in words until an event is ticked, and again once none is", async () => {
    await open();
    expect(marked()).toEqual(["Ben", "Kai"]);
    const row = document.querySelector<HTMLElement>("[data-no-event]")!;
    expect(within(row).getByText("No event")).toBeTruthy();
    expect(tick("Ben").getAttribute("aria-describedby")).toBeTruthy();

    fireEvent.click(tick("Ben"));
    await waitFor(() => expect(marked()).toEqual(["Kai"]));
    expect(tick("Ben").getAttribute("aria-describedby")).toBeNull();

    fireEvent.click(tick("Ana"));
    await waitFor(() => expect(marked()).toEqual(["Ana", "Kai"]));
  });

  it("is no error: nothing is invalid and Save stays open", async () => {
    await open();
    fireEvent.input(screen.getByDisplayValue("Kai"), { target: { value: "Kaito" } });
    const save = await screen.findByRole<HTMLButtonElement>("button", { name: "Save changes" });
    expect(save.disabled).toBe(false);
    expect(document.querySelector("[aria-invalid='true']")).toBeNull();
    expect(marked()).toEqual(["Ben", "Kaito"]);
  });

  it("is counted, without the plus-one the editor leaves out", async () => {
    await open();
    expect(counter()?.textContent).toMatch(/^2 with no event/);
    fireEvent.click(tick("Ben"));
    await waitFor(() => expect(counter()?.textContent).toMatch(/^1 with no event/));
    fireEvent.click(tick("Kai"));
    await waitFor(() => expect(counter()).toBeNull());
  });

  it("is where the count goes, one after another and round again", async () => {
    await open();
    fireEvent.click(counter()!);
    await waitFor(() => expect(document.activeElement).toBe(tick("Ben")));
    fireEvent.click(counter()!);
    await waitFor(() => expect(document.activeElement).toBe(tick("Kai")));
    fireEvent.click(counter()!);
    await waitFor(() => expect(document.activeElement).toBe(tick("Ben")));

    fireEvent.click(tick("Ben"));
    await waitFor(() => expect(marked()).toEqual(["Kai"]));
    fireEvent.click(counter()!);
    await waitFor(() => expect(document.activeElement).toBe(tick("Kai")));
  });

  it("is not marked or counted in a wedding with no events", async () => {
    await open([]);
    expect(marked()).toEqual([]);
    expect(counter()).toBeNull();
  });

  it("includes one just added, with nothing ticked for them", async () => {
    await open();
    fireEvent.click(screen.getAllByRole("button", { name: "Add guest" })[0]!);
    await waitFor(() => expect(marked()).toEqual(["Ben", "", "Kai"]));
    expect(counter()?.textContent).toMatch(/^3 with no event/);
    for (const box of screen.getAllByRole<HTMLInputElement>("checkbox", {
      name: /^Guest attends/,
    })) {
      expect(box.checked).toBe(false);
    }
  });
});
