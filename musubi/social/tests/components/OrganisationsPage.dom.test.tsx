import { AuthExpiredError, OrgClientError } from "@osn/client";
import { AuthContext } from "@osn/client/solid";
import { epochMilliseconds } from "@shared/temporal/now";
import { toast } from "@shared/toast";
import { cleanup, fireEvent, screen, waitFor, within } from "@tools/solid-testing";
import { renderAt } from "@tools/solid-testing/router";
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
    sessionError: () => undefined,
    session: asResource({
      accessToken: "tkn",
      idToken: null,
      expiresAt: epochMilliseconds() + 60_000,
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
  renderAt("/", [{ path: "/", component: OrganisationsPage }], {
    wrapper: (props) => <AuthContext value={authedProvider()}>{props.children}</AuthContext>,
  });
  fireEvent.click(await screen.findByRole("button", { name: "Create" }));
  fireEvent.input(await screen.findByLabelText("Handle"), { target: { value: "acme" } });
  fireEvent.input(screen.getByLabelText("Name"), { target: { value: "Acme" } });
  const submit = screen
    .getAllByRole("button", { name: "Create" })
    .find((b) => b.getAttribute("type") === "submit");
  fireEvent.click(submit!);
}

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

describe("<OrganisationsPage /> create dialog's Handle", () => {
  it("draws the @ inside the field's box, and drops a typed one from the handle", async () => {
    renderAt("/", [{ path: "/", component: OrganisationsPage }], {
      wrapper: (props) => <AuthContext value={authedProvider()}>{props.children}</AuthContext>,
    });
    fireEvent.click(await screen.findByRole("button", { name: "Create" }));
    const dialog = await screen.findByRole("dialog", { name: "Create organisation" });
    const input = within(dialog).getByLabelText("Handle") as HTMLInputElement;
    const at = input.previousElementSibling;
    expect(at?.textContent).toBe("@");
    expect(at?.getAttribute("aria-hidden")).toBe("true");
    expect(at?.parentElement).toBe(input.parentElement);

    fireEvent.input(input, { target: { value: "@Acme_1" } });
    expect(input.value).toBe("acme_1");
  });
});
