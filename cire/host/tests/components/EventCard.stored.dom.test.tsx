import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, screen } from "@tools/solid-testing";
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
  cardOf,
  formGone,
  openEvents,
  openForm,
  pressSave,
  resetEventPage,
} from "../test-support/event-page";
import { CEREMONY, createEventServer, RECEPTION } from "../test-support/event-server";

const SAYS = "Saved details need fixing — open it to see them.";

afterEach(() => {
  cleanup();
  resetEventPage();
});

describe("an event whose stored details need fixing", () => {
  const broken = { ...CEREMONY, timezone: "AEST" };

  it("says so on its card alone, until the fix is stored", async () => {
    await openEvents(createEventServer([broken, RECEPTION]));
    expect(cardOf("Ceremony")).toHaveTextContent(SAYS);
    expect(cardOf("Reception")).not.toHaveTextContent(SAYS);
    const form = await openForm("Ceremony");
    expect(form).toHaveTextContent("These saved details need fixing");
    fireEvent.change(screen.getByLabelText("Time zone"), {
      target: { value: "Australia/Sydney" },
    });
    pressSave();
    await formGone();
    expect(screen.queryByText(SAYS)).toBeNull();
  });

  it("does not tell a viewer, who cannot fix them", async () => {
    await openEvents(createEventServer([broken]), { canEdit: false });
    expect(screen.queryByText(SAYS)).toBeNull();
  });
});
