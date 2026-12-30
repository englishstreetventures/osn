import { render, cleanup, fireEvent, screen } from "@tools/solid-testing";
import { vi, describe, it, expect, beforeEach, afterEach } from "vitest";

import { CreateEventForm } from "../../src/components/CreateEventForm";

vi.mock("@shared/toast", async () => {
  const { toastMock } = await import("../helpers/toast");
  return toastMock();
});
import { mockToastError } from "../helpers/toast";

const mockPost = vi.fn();
vi.mock("../../src/lib/api", () => ({
  api: {
    events: {
      post: (...args: unknown[]) => mockPost(...args),
    },
  },
}));

vi.stubGlobal(
  "fetch",
  vi.fn(() => new Promise(() => {})),
);

describe("CreateEventForm", () => {
  beforeEach(() => {
    mockPost.mockReset();
    mockToastError.mockReset();
  });

  afterEach(() => {
    cleanup();
  });

  it("renders title, start time, end time, location, description fields + Cancel/Create buttons", () => {
    const { getByLabelText, getByText } = render(() => (
      <CreateEventForm onSuccess={() => {}} onCancel={() => {}} />
    ));
    expect(getByLabelText("Title")).toBeTruthy();
    expect(getByLabelText("Start time")).toBeTruthy();
    expect(getByLabelText("End time")).toBeTruthy();
    expect(getByLabelText("Location")).toBeTruthy();
    expect(getByLabelText("Description")).toBeTruthy();
    expect(getByText("Cancel")).toBeTruthy();
    expect(getByText("Create")).toBeTruthy();
  });

  const describedBy = (input: Element) =>
    (input.getAttribute("aria-describedby") ?? "")
      .split(" ")
      .map((id) => document.getElementById(id)?.textContent ?? "")
      .join(" | ");

  it("names every group of choices by its question", () => {
    const { getByRole } = render(() => (
      <CreateEventForm onSuccess={() => {}} onCancel={() => {}} />
    ));
    for (const name of [
      "Event visibility",
      "Guest list visibility",
      "Who can RSVP?",
      'Allow "Maybe" replies?',
    ]) {
      expect(getByRole("radiogroup", { name })).toBeTruthy();
    }
    expect(getByRole("group", { name: "How long will it run?" })).toBeTruthy();
    expect(getByRole("group", { name: "How to reach guests" })).toBeTruthy();
  });

  it("says an end before the start is wrong once the field is left, tied to the field", () => {
    const { getByLabelText, getByRole, queryByRole } = render(() => (
      <CreateEventForm onSuccess={() => {}} onCancel={() => {}} />
    ));
    const endInput = getByLabelText("End time");

    fireEvent.input(getByLabelText("Start time"), { target: { value: "2030-06-01T12:00" } });
    fireEvent.input(endInput, { target: { value: "2030-06-01T10:00" } });
    expect(queryByRole("alert")).toBeNull();
    expect(endInput.getAttribute("aria-invalid")).toBeNull();

    fireEvent.blur(endInput);
    expect(getByRole("alert").textContent).toBe("End time must be after start time");
    expect(describedBy(endInput)).toBe("End time must be after start time");
    expect(endInput.getAttribute("aria-invalid")).toBe("true");

    fireEvent.input(endInput, { target: { value: "2030-06-01T14:00" } });
    fireEvent.blur(endInput);
    expect(queryByRole("alert")).toBeNull();
    expect(endInput.getAttribute("aria-invalid")).toBeNull();
  });

  it("says an end is wrong when the start moves past it", () => {
    const { getByLabelText, getByRole } = render(() => (
      <CreateEventForm onSuccess={() => {}} onCancel={() => {}} />
    ));
    const startInput = getByLabelText("Start time");
    fireEvent.input(startInput, { target: { value: "2030-06-01T12:00" } });
    fireEvent.input(getByLabelText("End time"), { target: { value: "2030-06-01T14:00" } });
    fireEvent.input(startInput, { target: { value: "2030-06-01T15:00" } });
    fireEvent.blur(startInput);
    expect(getByRole("alert").textContent).toBe("End time must be after start time");
  });

  it("keeps the message on the page when the browser itself refuses the form", () => {
    const { getByLabelText, getAllByRole } = render(() => (
      <CreateEventForm onSuccess={() => {}} onCancel={() => {}} />
    ));
    const endInput = getByLabelText("End time");
    const price = getByLabelText("Price");
    fireEvent.input(getByLabelText("Start time"), { target: { value: "2030-06-01T12:00" } });
    fireEvent.input(endInput, { target: { value: "2030-06-01T10:00" } });
    fireEvent.input(price, { target: { value: "-5" } });
    fireEvent(endInput, new Event("invalid"));
    fireEvent(price, new Event("invalid"));
    expect(getAllByRole("alert").map((alert) => alert.textContent)).toEqual([
      "End time must be after start time",
      "Price cannot be negative",
    ]);
  });

  it("says a price is wrong once the field is left, tied to the field", () => {
    const { getByLabelText, getByRole, queryByRole } = render(() => (
      <CreateEventForm onSuccess={() => {}} onCancel={() => {}} />
    ));
    const price = getByLabelText("Price");
    fireEvent.input(price, { target: { value: "20" } });
    fireEvent.blur(price);
    expect(queryByRole("alert")).toBeNull();
    expect(describedBy(price)).toContain("$20.00");

    fireEvent.input(price, { target: { value: "-5" } });
    expect(queryByRole("alert")).toBeNull();
    fireEvent.blur(price);
    expect(getByRole("alert").textContent).toBe("Price cannot be negative");
    expect(describedBy(price)).toBe("Price cannot be negative");
    expect(price.getAttribute("aria-invalid")).toBe("true");
  });

  it("submit with end-time error → does NOT call api.events.post", async () => {
    const { getByLabelText, getByText } = render(() => (
      <CreateEventForm onSuccess={() => {}} onCancel={() => {}} />
    ));
    const startInput = getByLabelText("Start time") as HTMLInputElement;
    const endInput = getByLabelText("End time") as HTMLInputElement;

    fireEvent.input(startInput, { target: { value: "2030-06-01T12:00" } });
    fireEvent.input(endInput, { target: { value: "2030-06-01T10:00" } });

    const form = getByText("Create").closest("form")!;
    fireEvent.submit(form);
    expect(mockPost).not.toHaveBeenCalled();
    expect(getByText("End time must be after start time")).toBeTruthy();
    expect(document.activeElement).toBe(endInput);
  });

  it("API error → does not call onSuccess; calls toast.error", async () => {
    mockPost.mockResolvedValue({ error: new Error("server error") });
    const onSuccess = vi.fn();
    const { getByLabelText, getByText } = render(() => (
      <CreateEventForm onSuccess={onSuccess} onCancel={() => {}} />
    ));

    fireEvent.input(getByLabelText("Title"), { target: { value: "Event" } });
    fireEvent.input(getByLabelText("Start time"), { target: { value: "2030-06-01T10:00" } });

    fireEvent.submit(getByText("Create").closest("form")!);
    await Promise.resolve();
    await Promise.resolve();

    expect(onSuccess).not.toHaveBeenCalled();
    expect(mockToastError).toHaveBeenCalledWith("Failed to create event");
  });

  it("RadioGroup: clicking 'Private (link only)' changes visibility in submit payload", async () => {
    mockPost.mockResolvedValue({ error: null });
    const { getByLabelText, getByText } = render(() => (
      <CreateEventForm onSuccess={() => {}} onCancel={() => {}} />
    ));

    fireEvent.input(getByLabelText("Title"), { target: { value: "Event" } });
    fireEvent.input(getByLabelText("Start time"), { target: { value: "2030-06-01T10:00" } });

    fireEvent.click(screen.getByText("Private (link only)"));

    fireEvent.submit(getByText("Create").closest("form")!);
    await Promise.resolve();
    await Promise.resolve();

    const [body] = mockPost.mock.calls[0] as [Record<string, unknown>];
    expect(body.visibility).toBe("private");
  });

  it("price 0 → submit omits priceAmount/priceCurrency (free)", async () => {
    mockPost.mockResolvedValue({ error: null });
    const { getByLabelText, getByText } = render(() => (
      <CreateEventForm onSuccess={() => {}} onCancel={() => {}} />
    ));
    fireEvent.input(getByLabelText("Title"), { target: { value: "Event" } });
    fireEvent.input(getByLabelText("Start time"), { target: { value: "2030-06-01T10:00" } });
    fireEvent.input(getByLabelText("Price"), { target: { value: "0" } });
    fireEvent.submit(getByText("Create").closest("form")!);
    await Promise.resolve();
    await Promise.resolve();
    const [body] = mockPost.mock.calls[0] as [Record<string, unknown>];
    expect(body.priceAmount).toBeUndefined();
    expect(body.priceCurrency).toBeUndefined();
  });

  it("price 18.50 + default currency → submit includes priceAmount + priceCurrency", async () => {
    mockPost.mockResolvedValue({ error: null });
    const { getByLabelText, getByText } = render(() => (
      <CreateEventForm onSuccess={() => {}} onCancel={() => {}} />
    ));
    fireEvent.input(getByLabelText("Title"), { target: { value: "Event" } });
    fireEvent.input(getByLabelText("Start time"), { target: { value: "2030-06-01T10:00" } });
    fireEvent.input(getByLabelText("Price"), { target: { value: "18.50" } });
    fireEvent.submit(getByText("Create").closest("form")!);
    await Promise.resolve();
    await Promise.resolve();
    const [body] = mockPost.mock.calls[0] as [Record<string, unknown>];
    expect(body.priceAmount).toBe(18.5);
    expect(body.priceCurrency).toBe("USD");
  });

  it("price > 99999.99 → validation error shown, does NOT call api.events.post", async () => {
    const { getByLabelText, getByText, queryByText } = render(() => (
      <CreateEventForm onSuccess={() => {}} onCancel={() => {}} />
    ));
    fireEvent.input(getByLabelText("Title"), { target: { value: "Event" } });
    fireEvent.input(getByLabelText("Start time"), { target: { value: "2030-06-01T10:00" } });
    fireEvent.input(getByLabelText("Price"), { target: { value: "100000" } });
    fireEvent.submit(getByText("Create").closest("form")!);
    await Promise.resolve();
    expect(queryByText(/Max price/)).toBeTruthy();
    expect(mockPost).not.toHaveBeenCalled();
  });

  it("button shows 'Creating…' while mockPost is pending", async () => {
    mockPost.mockReturnValue(new Promise(() => {}));
    const { getByLabelText, getByText } = render(() => (
      <CreateEventForm onSuccess={() => {}} onCancel={() => {}} />
    ));

    fireEvent.input(getByLabelText("Title"), { target: { value: "Event" } });
    fireEvent.input(getByLabelText("Start time"), { target: { value: "2030-06-01T10:00" } });

    fireEvent.submit(getByText("Create").closest("form")!);
    await Promise.resolve();

    expect(getByText("Creating…")).toBeTruthy();
  });
});
