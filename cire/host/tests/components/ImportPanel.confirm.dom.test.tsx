import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@shared/rp-auth/solid", async () => {
  const { rpAuthSolidMock } = await import("../test-support/mocks");
  return rpAuthSolidMock();
});

vi.mock("../../src/lib/api", async () => {
  const actual = await vi.importActual<typeof import("../../src/lib/api")>("../../src/lib/api");
  return { ...actual, apiUrl: (path: string) => `https://api.test${path}` };
});

import ImportPanel from "../../src/components/ImportPanel";
import { authFetchMock, resetOrganiserMocks } from "../test-support/mocks";

afterEach(() => {
  cleanup();
  resetOrganiserMocks();
});

const previewOf = (extra: object = {}, plan: object = {}) =>
  Response.json({
    changeId: "chg_1",
    scope: "events",
    warnings: [],
    clears: { events: 1, households: 0 },
    plan: {
      eventCreates: [],
      eventUpdates: [],
      eventRemoves: [{ id: "evt_1", name: "Mehndi" }],
      familyCreates: [],
      familyRemoves: [],
      guestCreates: [],
      guestUpdates: [],
      guestRemoves: [],
      eventLinkCreates: [],
      eventLinkRemoves: [],
      warnings: [],
      ...plan,
    },
    ...extra,
  });

function held() {
  let answer: (response: Response) => void = () => {};
  authFetchMock.mockReturnValueOnce(new Promise<Response>((resolve) => (answer = resolve)));
  return (response: Response) => answer(response);
}

const button = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;

function choose() {
  render(() => <ImportPanel weddingId="wed_a" kind="events" />);
  const input = document.querySelector('input[type="file"]') as HTMLInputElement;
  const file = new File(["x"], "events.csv", { type: "text/csv" });
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  fireEvent.change(input);
}

async function previewed(response: Response) {
  choose();
  authFetchMock.mockResolvedValueOnce(response);
  fireEvent.click(button("Preview"));
  await waitFor(() => expect(button("Apply import")).toBeTruthy());
}

const describedBy = (el: Element) =>
  (el.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .map((id) => document.getElementById(id)?.textContent ?? "")
    .join(" ");

describe("ImportPanel, telling the organiser what Apply waits for", () => {
  it("announces the deletion, with the tick outside what it announces", async () => {
    await previewed(previewOf());
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("This deletes 1 event, with its invitations and RSVPs.");
    expect(alert.contains(screen.getByRole("checkbox"))).toBe(false);
  });

  it("speaks of households alone when no event goes with them", async () => {
    await previewed(previewOf({ clears: { events: 0, households: 2 } }));
    expect(screen.getByRole("alert").textContent).toBe(
      "Warning: This deletes 2 households, with their guests, RSVPs and invite codes.",
    );
  });

  it("says beside the button which tick is missing, and drops the line once ticked", async () => {
    await previewed(previewOf());
    expect(describedBy(button("Apply import"))).toBe("Tick the box above first.");
    fireEvent.click(screen.getByRole("checkbox"));
    await waitFor(() => expect(screen.queryByText(/^Tick /)).toBeNull());
    expect(button("Apply import").hasAttribute("aria-describedby")).toBe(false);
  });

  it("counts the ticks still missing when there are two", async () => {
    await previewed(previewOf({ emailAttestations: 1 }));
    expect(describedBy(button("Apply import"))).toBe("Tick both boxes above first.");
    fireEvent.click(screen.getByRole("checkbox", { name: "Delete 1 event" }));
    await waitFor(() =>
      expect(describedBy(button("Apply import"))).toBe("Tick the box above first."),
    );
  });

  it("says nothing beside the button when no tick is needed", async () => {
    await previewed(previewOf({ clears: null }));
    expect(screen.queryByText(/^Tick /)).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("ImportPanel, while a request is out", () => {
  it("keeps focus on Preview, and sends one preview however often it is pressed", async () => {
    choose();
    const answer = held();
    const preview = button("Preview");
    preview.focus();
    fireEvent.click(preview);
    await waitFor(() => expect(preview.getAttribute("aria-disabled")).toBe("true"));
    expect(preview.disabled).toBe(false);
    fireEvent.click(preview);
    fireEvent.submit(document.querySelector("form")!);
    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(1));

    answer(previewOf());
    await waitFor(() => expect(button("Apply import")).toBeTruthy());
    expect(authFetchMock).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(preview);
    expect(preview.hasAttribute("aria-disabled")).toBe(false);
  });

  it("keeps focus on Apply, and applies once however often it is pressed", async () => {
    await previewed(previewOf());
    fireEvent.click(screen.getByRole("checkbox"));
    const apply = button("Apply import");
    await waitFor(() => expect(apply.disabled).toBe(false));
    const answer = held();
    apply.focus();
    fireEvent.click(apply);
    await waitFor(() => expect(apply.getAttribute("aria-disabled")).toBe("true"));
    expect(apply.disabled).toBe(false);
    fireEvent.click(apply);
    answer(Response.json({ error: "stop here" }, { status: 500 }));
    await waitFor(() => expect(apply.hasAttribute("aria-disabled")).toBe(false));
    expect(authFetchMock).toHaveBeenCalledTimes(2);
    expect(document.activeElement).toBe(apply);
  });
});

describe("ImportPanel, as the import is applied", () => {
  it("says so on the button until the answer comes", async () => {
    await previewed(previewOf({ clears: null }));
    const answer = held();
    const apply = button("Apply import");
    fireEvent.click(apply);
    await waitFor(() => expect(apply.textContent).toBe("Applying…"));
    answer(Response.json({ error: "stop here" }, { status: 500 }));
    await waitFor(() => expect(apply.textContent).toBe("Apply import"));
  });
});

describe("ImportPanel, what the preview counts", () => {
  const deleted = () =>
    [...screen.getByText("invitations").closest("tr")!.querySelectorAll("td")].at(-1)!.textContent;

  it("adds the invitations that go with what is deleted to those the plan lists", async () => {
    await previewed(previewOf({ invitationRemoves: 7 }, { eventLinkRemoves: [{}, {}] }));
    expect(deleted()).toBe("9");
  });

  it("counts the plan's alone when the API sends no such number", async () => {
    await previewed(previewOf({}, { eventLinkRemoves: [{}, {}] }));
    expect(deleted()).toBe("2");
  });

  it("warns of no wider scope when the API names none", async () => {
    await previewed(previewOf({ scope: undefined, clears: null }));
    expect(screen.queryByText(/covers more than your/)).toBeNull();
  });

  it("says once what the sheet leaves alone", async () => {
    await previewed(previewOf());
    expect(screen.getAllByText(/guest list won't be touched/)).toHaveLength(1);
  });
});
