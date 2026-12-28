import { cityFiles } from "@cire/places/cities";
import { cleanup, render, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  apiUrl: (path: string) => `https://api.test${path}`,
  isAuthExpired: () => false,
  redirectToLogin: () => {},
}));

import EventsEditor from "../../src/components/EventsEditor";
import { __resetCityFiles } from "../../src/lib/city-search";
import { __resetEventsCache, type EventRow } from "../../src/lib/events-store";
import { pictureEach } from "../test-support/picture-each";

const FILES = cityFiles(
  [
    "Jaipur\tIN\tRajasthan\tAsia/Kolkata",
    "Jaisalmer\tIN\tRajasthan\tAsia/Kolkata",
    "Udaipur\tIN\tRajasthan\tAsia/Kolkata",
    "Udaipur\tIN\tTripura\tAsia/Kolkata",
  ].join("\n"),
);

const OLDER: EventRow = {
  id: "evt_tea",
  name: "Kitchen Tea",
  slug: "kitchen-tea",
  sortOrder: 0,
  startAt: "2026-11-20T16:00:00+11:00",
  endAt: "2026-11-20T18:00:00+11:00",
  timezone: "Australia/Sydney",
  venueName: "The Glasshouse",
  address: "124 Sample Avenue, Exampleville NSW 2001",
  description: "",
  runOfShow: [],
  gettingThere: null,
  childrenPolicy: null,
  plusOnePolicy: null,
  guestPolicyNote: null,
  dressCodeDescription: null,
  dressCodePalette: null,
  pinterestUrl: null,
  mapsUrl: null,
  imageUrl: null,
  imageCrop: null,
};

const REFUSED = "Choose the town from the list, or clear this.";

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });

const files = vi.fn<(key: string) => Response>();
const drawer = () => screen.findByRole("dialog", { name: "Edit event" });
const city = () => screen.getByRole<HTMLInputElement>("combobox", { name: "City (optional)" });
const done = () => userEvent.click(screen.getByRole("button", { name: "Done" }));
const gone = (dialog: HTMLElement) => waitFor(() => expect(dialog.isConnected).toBe(false));

async function openEditor(event: EventRow) {
  authFetch.mockImplementation(async (url: unknown) =>
    json(String(url).endsWith("/changes/head") ? { revision: "rev_1" } : [event]),
  );
  render(() => <EventsEditor weddingId="wed_1" />);
  await screen.findByRole("button", { name: "Edit" });
}

async function openTea(event: EventRow = { ...OLDER, place: null }) {
  await openEditor(event);
  await userEvent.click(screen.getByRole("button", { name: "Edit" }));
  return drawer();
}

const pictures = (name: string) =>
  pictureEach(name, {
    dir: "../../../../test-artifacts/event-city",
    setTheme: (theme) => {
      document.documentElement.dataset.theme = theme;
      city().scrollIntoView({ block: "center" });
    },
  });

describe("the city in the event form", () => {
  beforeEach(async () => {
    await page.viewport(1280, 900);
    __resetEventsCache();
    __resetCityFiles();
    files.mockImplementation((key) => json(JSON.parse(FILES.get(key) ?? '{"z":[],"r":[],"c":[]}')));
    const real = globalThis.fetch;
    vi.stubGlobal("fetch", async (url: RequestInfo | URL, init?: RequestInit) => {
      const key = /^\/cities\/(\w+)\.json$/.exec(String(url))?.[1];
      return key === undefined ? real(url, init) : files(key);
    });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    authFetch.mockReset();
    files.mockReset();
    delete document.documentElement.dataset.theme;
  });

  it("holds Done over text that means no town, and says what to do", async () => {
    const dialog = await openTea();
    await userEvent.fill(city(), "udaipur");
    await done();
    const alert = await within(dialog).findByText(REFUSED);
    expect(alert.closest("[role=alert]")).toBeTruthy();
    expect(dialog.hasAttribute("data-closing")).toBe(false);
    expect(document.activeElement).toBe(city());
    expect(city().getAttribute("aria-invalid")).toBe("true");
    await pictures("event-form-refused");

    await userEvent.clear(city());
    expect(within(dialog).queryByText(REFUSED)).toBeNull();
    await done();
    await gone(dialog);
  });

  it("drops such text when the form is closed with Escape", async () => {
    const dialog = await openTea();
    await userEvent.fill(city(), "udaipur");
    await userEvent.click(within(dialog).getByLabelText("Venue name"));
    await userEvent.keyboard("{Escape}");
    await gone(dialog);
    await userEvent.click(screen.getByRole("button", { name: "Edit" }));
    const again = await drawer();
    expect(city().value).toBe("");
    await done();
    await gone(again);
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
  });

  it("leaves the field out for an API whose events read carries no place", async () => {
    const dialog = await openTea(OLDER);
    expect(within(dialog).getByLabelText("Address")).toBeTruthy();
    expect(within(dialog).queryByRole("combobox", { name: /^City/ })).toBeNull();
  });

  it("offers its towns over the form, in both themes", async () => {
    await openTea();
    await userEvent.fill(city(), "jai");
    const list = await screen.findByRole("listbox");
    await waitFor(() => expect(within(list).getAllByRole("option")).toHaveLength(2));
    await pictures("event-form-list-open");
  });

  it("says when a town moved a new event's clock, in both themes", async () => {
    await openEditor({ ...OLDER, place: null });
    await userEvent.click(screen.getByRole("button", { name: "Add event" }));
    const dialog = await drawer();
    await userEvent.fill(city(), "jaipur");
    await screen.findByRole("option", { name: "Jaipur, Rajasthan, India" });
    await userEvent.keyboard("{Enter}");
    const line = await within(dialog).findByText("Start and end are now in India time (GMT+5:30).");
    expect(line.closest("[aria-live=polite]")).toBeTruthy();
    expect(city().getAttribute("aria-describedby")!.split(" ")).toContain(line.id);
    expect(within(dialog).getByLabelText<HTMLSelectElement>("Timezone").value).toBe("Asia/Kolkata");
    await pictures("event-form-chosen");
  });

  it("says its list did not load, in both themes", async () => {
    files.mockImplementation(() => new Response("Busy", { status: 503 }));
    const dialog = await openTea();
    await userEvent.fill(city(), "jaipur");
    await userEvent.click(within(dialog).getByLabelText("Address"));
    expect(await within(dialog).findByRole("button", { name: "Try again" })).toBeTruthy();
    await pictures("event-form-not-loaded");
  });
});
