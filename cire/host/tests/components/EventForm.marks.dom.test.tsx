import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@tools/solid-testing";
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

import {
  choosePhoto,
  openEvents,
  openForm,
  openNewForm,
  pressSave,
  resetEventPage,
  type,
} from "../test-support/event-page";
import { CEREMONY, createEventServer } from "../test-support/event-server";

afterEach(() => {
  cleanup();
  resetEventPage();
});

const describedBy = (control: HTMLElement) =>
  (control.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .filter(Boolean)
    .map((id) => document.getElementById(id)?.textContent)
    .join(" ");

const LONG = "a".repeat(10_001);

describe("a wrong dress code colour", () => {
  it("carries its reason, and the others do not", async () => {
    await openEvents(
      createEventServer([
        {
          ...CEREMONY,
          dressCodePalette: [
            { name: "Sage", color: "#9caf88" },
            { name: "Blush", color: "#e8b4b8" },
            { name: "Rose", color: "#e8a4a8" },
          ],
        },
      ]),
    );
    await openForm("Ceremony");
    type("Swatch 2 name", " ");
    type("Swatch 3 name", LONG);
    pressSave();
    const [sage, blank, long] = [1, 2, 3].map((n) => screen.getByLabelText(`Swatch ${n} name`));
    await waitFor(() => expect(document.activeElement).toBe(blank));
    for (const wrong of [blank!, long!]) {
      expect(wrong).toHaveAttribute("aria-invalid", "true");
      expect(describedBy(wrong)).toMatch(/needs a name/);
      expect(describedBy(wrong)).toMatch(/is too long/);
    }
    expect(sage).not.toHaveAttribute("aria-invalid");
    expect(sage).not.toHaveAttribute("aria-describedby");
    type("Swatch 2 name", "Blush");
    type("Swatch 3 name", "Rose");
    await waitFor(() => expect(blank).not.toHaveAttribute("aria-invalid"));
    expect(blank).not.toHaveAttribute("aria-describedby");
  });
});

it("takes focus to Add item, with the reason, when a run of show is too long", async () => {
  await openEvents(
    createEventServer([
      {
        ...CEREMONY,
        runOfShow: Array.from({ length: 41 }, (_, i) => ({ time: "15:00", label: `Item ${i}` })),
      },
    ]),
  );
  await openForm("Ceremony");
  type("Address", "12 Chapel Street");
  pressSave();
  const add = screen.getByRole("button", { name: "Add item" });
  await waitFor(() => expect(document.activeElement).toBe(add));
  expect(describedBy(add)).toBe("A run of show holds at most 40 items.");
});

describe("examples in the fields", () => {
  const examples = (form: HTMLElement) =>
    [...form.querySelectorAll<HTMLInputElement>("[placeholder]")]
      .map((field) => field.placeholder)
      .filter(Boolean);

  it("stand in a new event's form, and name no real place", async () => {
    await openEvents(createEventServer());
    const found = examples(await openNewForm());
    expect(found.length).toBeGreaterThan(3);
    expect(found.join(" ")).not.toMatch(/Alexandria/);
  });

  it("never stand in a stored event, whose empty fields are empty", async () => {
    await openEvents(createEventServer());
    expect(examples(await openForm("Ceremony"))).toEqual([]);
  });
});

describe("the photo group", () => {
  it("is a group by the name Photo, as the form's other groups are", async () => {
    await openEvents(createEventServer());
    const form = await openForm("Ceremony");
    const group = within(form).getByRole("group", { name: "Photo" });
    expect(within(group).getByLabelText("Event photo")).toBeTruthy();
  });

  it("says a chosen photo waits for Save, by its name, until it is let go", async () => {
    await openEvents(createEventServer([{ ...CEREMONY, imageUrl: "/api/photos/evt_1" }]));
    const form = await openForm("Ceremony");
    const group = within(form).getByRole("group", { name: "Photo" });
    expect(group).not.toHaveTextContent(/press Save/);
    choosePhoto("marquee at dusk.png");
    await waitFor(() =>
      expect(group).toHaveTextContent(
        "marquee at dusk.png is saved with the event when you press Save.",
      ),
    );
    const picker = screen.getByLabelText<HTMLInputElement>("Event photo");
    expect(describedBy(picker)).toMatch(/press Save/);
    fireEvent.click(within(group).getByRole("button", { name: "Remove photo" }));
    await waitFor(() => expect(group).not.toHaveTextContent(/press Save/));
  });
});
