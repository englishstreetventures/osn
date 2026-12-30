import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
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
import { CEREMONY, json, RECEPTION } from "../test-support/event-server";
import { authFetchMock, resetOrganiserMocks } from "../test-support/mocks";

const GUEST = {
  guestId: "g_1",
  familyId: "fam_1",
  publicId: "ITO-1",
  familyName: "Ito",
  firstName: "Kai",
  lastName: "Ito",
  nickname: null,
  events: ["evt_1"],
  codeSharedAt: null,
  firstOpenedAt: null,
  deactivatedAt: null,
};

afterEach(() => {
  cleanup();
  resetOrganiserMocks();
});

describe("a guests save on a wedding with an event whose stored Maps link is no link", () => {
  it("is held, and says where the event is put right", async () => {
    authFetchMock.mockImplementation(async (url: string) => {
      const path = String(url);
      if (path.endsWith("/changes/head")) return json({ revision: "rev_1" });
      if (path.endsWith("/events"))
        return json([CEREMONY, { ...RECEPTION, mapsUrl: "the barn by the river" }]);
      if (path.endsWith("/guests")) return json([GUEST]);
      if (path.endsWith("/households")) {
        return json([{ ...GUEST, guestCount: 1, events: undefined }]);
      }
      return json({});
    });
    render(() => <GuestsEditor weddingId="wed_a" />);
    const name = await waitFor(() => screen.getByDisplayValue("Kai"));
    fireEvent.input(name, { target: { value: "Kaito" } });

    expect(
      await screen.findByText("An event has details to fix first. Open it on the Events page."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
  });
});
