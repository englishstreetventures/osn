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

describe("a guests save on a wedding with two events of one name", () => {
  it("is still blocked, and says which name and where to change it", async () => {
    authFetchMock.mockImplementation(async (url: string) => {
      const path = String(url);
      if (path.endsWith("/changes/head")) return json({ revision: "rev_1" });
      if (path.endsWith("/events")) {
        return json([CEREMONY, RECEPTION, { ...RECEPTION, id: "evt_3", slug: "reception-2" }]);
      }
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
      await screen.findByText("Two events are called Reception. Rename one on the Events page."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Fix \d+ error/)).toBeNull();
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
    expect(authFetchMock.mock.calls.some(([url]) => String(url).endsWith("/changes/preview"))).toBe(
      false,
    );
  });
});
