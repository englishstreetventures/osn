// @vitest-environment happy-dom
import { AuthExpiredError, OrgClientError } from "@osn/client";
import { AuthContext } from "@osn/client/solid";
import { toast } from "@shared/toast";
import { MemoryRouter, Route } from "@solidjs/router";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@solidjs/testing-library";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  listMyOrgs: vi.fn(),
  createOrg: vi.fn(),
}));

vi.mock("../../src/lib/api", () => ({
  graphClient: {},
  recommendationClient: {},
  orgClient: { listMyOrgs: mocks.listMyOrgs, createOrg: mocks.createOrg },
}));

import { OrganisationsPage } from "../../src/pages/OrganisationsPage";

function authedProvider() {
  const asResource = <T,>(value: T) =>
    Object.assign(() => value, {
      state: "ready",
      loading: false,
      error: undefined,
      latest: null,
      refetch: () => {},
      mutate: () => {},
    });
  return {
    session: asResource({
      accessToken: "tkn",
      idToken: null,
      expiresAt: Date.now() + 60_000,
      scopes: [],
    }),
    profiles: asResource([]),
    activeProfileId: () => "usr_1",
    logout: () => Promise.resolve(),
    adoptSession: () => Promise.resolve(),
    switchProfile: () => Promise.reject(new Error("unused")),
    createProfile: () => Promise.reject(new Error("unused")),
    deleteProfile: () => Promise.resolve(),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- mocked AuthContext; full interface fidelity not required for this test
  } as any;
}

async function submitCreate() {
  render(() => (
    <AuthContext.Provider value={authedProvider()}>
      <MemoryRouter>
        <Route path="/" component={OrganisationsPage} />
      </MemoryRouter>
    </AuthContext.Provider>
  ));
  fireEvent.click(await screen.findByRole("button", { name: "Create" }));
  fireEvent.input(await screen.findByLabelText("Handle"), { target: { value: "acme" } });
  fireEvent.input(screen.getByLabelText("Name"), { target: { value: "Acme" } });
  const submit = screen
    .getAllByRole("button", { name: "Create" })
    .find((b) => b.getAttribute("type") === "submit");
  fireEvent.click(submit!);
}

// happy-dom reports every element's `animationName` as "", which Kobalte's
// presence reads as an exit animation still running, so a closed dialog would
// stay mounted. With every animation `none`, as under reduced motion, a closed
// dialog unmounts at once, as it does in a browser once its exit has run.
let noMotion: HTMLStyleElement | undefined;
beforeEach(() => {
  mocks.listMyOrgs.mockResolvedValue({ organisations: [] });
  noMotion = document.createElement("style");
  noMotion.textContent = "* { animation-name: none; }";
  document.head.append(noMotion);
});

afterEach(() => {
  noMotion?.remove();
  vi.restoreAllMocks();
  cleanup();
  vi.clearAllMocks();
});

const PLANTED = "PLANTED server text";

describe("<OrganisationsPage /> create failure", () => {
  // The dialog stays open with the line above its buttons: the lead, then the
  // copy map's sentence for a form of details; never the server's own words,
  // and never a toast.
  it.each([
    [
      "a refusal of the details",
      new OrgClientError(PLANTED, 400, "invalid_request"),
      "Check the details you entered and try again.",
    ],
    [
      "a server error",
      new OrgClientError(PLANTED, 500, "internal_error"),
      "Something went wrong on our side. Try again.",
    ],
    [
      "a rate limit",
      new OrgClientError(PLANTED, 429, "rate_limited"),
      "Too many attempts. Wait a while, then try again.",
    ],
    ["an ended session", new AuthExpiredError({}), "Your session has ended. Sign in again."],
  ])("says %s in the dialog, without the server's text", async (_name, err, sentence) => {
    mocks.createOrg.mockRejectedValue(err);
    const toastError = vi.spyOn(toast, "error");
    await submitCreate();

    const dialog = screen.getByRole("dialog", { name: "Create organisation" });
    const alert = await within(dialog).findByRole("alert");
    expect(alert.textContent).toContain(`Couldn't create the organisation. ${sentence}`);
    expect(alert.textContent).not.toContain(PLANTED);
    const create = within(dialog)
      .getAllByRole("button", { name: "Create" })
      .find((b) => b.getAttribute("type") === "submit")!;
    expect(alert.compareDocumentPosition(create) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // What was typed stays, for another try.
    expect((within(dialog).getByLabelText("Handle") as HTMLInputElement).value).toBe("acme");
    expect(toastError).not.toHaveBeenCalled();
  });

  it("clears the line as the dialog opens again", async () => {
    mocks.createOrg.mockRejectedValue(new OrgClientError(PLANTED, 500, "internal_error"));
    await submitCreate();
    const dialog = screen.getByRole("dialog", { name: "Create organisation" });
    await within(dialog).findByRole("alert");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Create organisation" })).toBeNull(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    await screen.findByRole("dialog", { name: "Create organisation" });
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
