import { EVENT_NAMES_CONSENT } from "@cire/dietary/enquiry-details";
import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import EnquireDialog from "../../src/components/EnquireDialog";

const authFetch = vi.fn();
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
const { failure } = vi.hoisted(() => ({ failure: vi.fn() }));
vi.mock("@shared/toast", () => ({ toast: { success: vi.fn(), error: failure } }));

const event = (id: string, name: string) => ({ id, name, date: "2027-03-06", canSendName: true });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

const posted: Record<string, unknown>[] = [];
let answer: () => Response;

beforeEach(() => {
  posted.length = 0;
  answer = () => json({ enquiry: { id: "enq_1", routing: "thread" }, created: true }, 201);
  authFetch.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url.endsWith("/reach")) {
      return json({
        listing: { id: "dv_1", repliesByEmail: false, canReceive: true },
        sharing: {
          enquired: null,
          events: [
            event("evt_1", "Nikah"),
            event("evt_2", "Walima"),
            { ...event("evt_3", "Lunch at The Mill"), canSendName: false },
          ],
          guestCountEstimate: null,
        },
      });
    }
    posted.push(JSON.parse(String(init!.body)) as Record<string, unknown>);
    return answer();
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const box = (name: string | RegExp) => screen.findByRole("checkbox", { name });

async function open() {
  render(() => (
    <EnquireDialog
      open
      weddingId="wed_1"
      directoryVendorId="dv_1"
      category="florals"
      vendorName="Blue Roses"
      onClose={() => {}}
    />
  ));
  fireEvent.input(screen.getByRole("textbox", { name: "Your message" }), {
    target: { value: "Hello" },
  });
  fireEvent.click(await box(/Nikah/));
}

async function send() {
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() => expect(posted).toHaveLength(1));
  return posted[0]!;
}

it("shows the versioned words at the tick, and sends their version with a name", async () => {
  await open();
  expect(await box(EVENT_NAMES_CONSENT.label(1))).toHaveAccessibleDescription(
    EVENT_NAMES_CONSENT.text,
  );
  fireEvent.click(await box(/Walima/));
  fireEvent.click(await box(EVENT_NAMES_CONSENT.label(2)));
  expect((await send()).nameConsentVersion).toBe(EVENT_NAMES_CONSENT.version);
});

it("sends no version when no name goes", async () => {
  await open();
  const body = await send();
  expect(body.details).toEqual({ events: [{ id: "evt_1", date: "2027-03-06" }] });
  expect(Object.hasOwn(body, "nameConsentVersion")).toBe(false);
});

it("asks for a reload when the API does not know the words this page showed", async () => {
  answer = () => json({ error: "event_names_consent_outdated" }, 422);
  await open();
  fireEvent.click(await box(EVENT_NAMES_CONSENT.label(1)));
  await send();
  await waitFor(() =>
    expect(failure).toHaveBeenCalledWith(
      "Nothing was sent: this page is out of date. Reload it and try again.",
    ),
  );
  expect(screen.getByRole("textbox", { name: "Your message" })).toHaveValue("Hello");
});

it("sends the version when only some of the events can be named", async () => {
  await open();
  fireEvent.click(await box(/Lunch at The Mill/));
  fireEvent.click(await box(EVENT_NAMES_CONSENT.label(1)));
  const body = await send();
  expect(body.details).toEqual({
    events: [
      { id: "evt_1", date: "2027-03-06", name: "Nikah" },
      { id: "evt_3", date: "2027-03-06" },
    ],
  });
  expect(body.nameConsentVersion).toBe(EVENT_NAMES_CONSENT.version);
});
