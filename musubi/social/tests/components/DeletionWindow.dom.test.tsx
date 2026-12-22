import { AccountError } from "@osn/client";
import { AuthContext } from "@osn/client/solid";
import { toast } from "@shared/toast";
import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { createSignal } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  status: vi.fn(),
  cancel: vi.fn(),
  renewSession: vi.fn<(options?: { pending?: boolean }) => Promise<void>>(),
  logout: vi.fn<() => Promise<void>>(),
  exportAccount: vi.fn(),
  stepUps: [] as string[],
}));

vi.mock("../../src/lib/authClients", () => ({
  accountClient: {
    getAccountDeletionStatus: mocks.status,
    cancelAccountDeletion: mocks.cancel,
    exportAccount: mocks.exportAccount,
    sendDataLink: vi.fn(),
  },
}));
vi.mock("../../src/components/StepUpSheet", () => ({
  default: (props: { purpose: string; onToken: (token: { token: string }) => void }) => {
    mocks.stepUps.push(props.purpose);
    queueMicrotask(() => props.onToken({ token: `tok-${mocks.stepUps.length}` }));
    return null;
  },
}));

import DeletionWindow from "../../src/components/DeletionWindow";

const SCHEDULED_FOR = 1_795_424_400;

function renderWindow() {
  const value = {
    renewSession: mocks.renewSession,
    logout: mocks.logout,
    pendingDeletion: () => true,
    activeProfileId: () => "usr_alice",
  };
  render(() => (
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- mocked AuthContext
    <AuthContext value={value as any}>
      <DeletionWindow />
    </AuthContext>
  ));
}

beforeEach(() => {
  mocks.status.mockReset();
  mocks.cancel.mockReset();
  mocks.exportAccount.mockReset();
  mocks.renewSession.mockReset().mockResolvedValue(undefined);
  mocks.logout.mockReset().mockResolvedValue(undefined);
  mocks.stepUps.length = 0;
  vi.spyOn(toast, "success");
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("<DeletionWindow />", () => {
  it("signs out when the status read is refused at 401", async () => {
    mocks.status.mockRejectedValue(new AccountError("unauthorized", 401, "unauthorized"));
    renderWindow();
    await waitFor(() => expect(mocks.logout).toHaveBeenCalledOnce());
  });

  it("says the date did not load, and Try again reads it again", async () => {
    mocks.status
      .mockRejectedValueOnce(new AccountError("server", 503, "temporarily_unavailable"))
      .mockResolvedValueOnce({ scheduled: true, scheduledFor: SCHEDULED_FOR, softDeletedAt: 0 });
    renderWindow();
    expect(await screen.findByText(/Your deletion date didn't load\./)).toBeTruthy();
    expect(screen.queryByText(/that day/)).toBeNull();
    expect(screen.queryByText(/Until it is deleted/)).toBeNull();
    expect(screen.getByText(/You can keep it for 7 days after you asked\./)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(document.querySelector("time")).not.toBeNull());
    expect(mocks.status).toHaveBeenCalledTimes(2);
  });

  it("says the account is back when nothing is pending and the renewal leaves this screen up", async () => {
    mocks.status.mockResolvedValue({ scheduled: false });
    renderWindow();
    expect(await screen.findByRole("heading", { name: "Your account is back" })).toBeTruthy();
    expect(mocks.renewSession).toHaveBeenCalledWith();
    expect(screen.queryByText(/didn't load/)).toBeNull();
    expect(screen.getByRole("button", { name: "Reload" })).toBeTruthy();
  });

  it("keeps the account: steps up, restores, renews the session and says so", async () => {
    mocks.status.mockResolvedValue({
      scheduled: true,
      scheduledFor: SCHEDULED_FOR,
      softDeletedAt: 0,
    });
    mocks.cancel.mockResolvedValue({ cancelled: true });
    renderWindow();
    fireEvent.click(screen.getByRole("button", { name: "Keep my account" }));

    await waitFor(() => expect(mocks.renewSession).toHaveBeenCalledOnce());
    expect(mocks.stepUps).toEqual(["account_restore"]);
    expect(mocks.cancel).toHaveBeenCalledWith({ stepUpToken: "tok-1" });
    expect(mocks.renewSession).toHaveBeenCalledWith();
    expect(toast.success).toHaveBeenCalledWith("Your account is back");
  });

  it("says it is too late when the restore answers cancelled: false, and offers only Sign out", async () => {
    mocks.status.mockResolvedValue({
      scheduled: true,
      scheduledFor: SCHEDULED_FOR,
      softDeletedAt: 0,
    });
    mocks.cancel.mockResolvedValue({ cancelled: false });
    renderWindow();
    fireEvent.click(screen.getByRole("button", { name: "Keep my account" }));

    expect(
      await screen.findByRole("heading", { name: "It's too late to keep this account" }),
    ).toBeTruthy();
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Sign out"]);
    expect(mocks.renewSession).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(mocks.logout).toHaveBeenCalledOnce();
  });

  it("brings the app back when cancelled: false means another device kept it first", async () => {
    mocks.status
      .mockResolvedValueOnce({ scheduled: true, scheduledFor: SCHEDULED_FOR, softDeletedAt: 0 })
      .mockResolvedValueOnce({ scheduled: false });
    mocks.cancel.mockResolvedValue({ cancelled: false });
    renderWindow();
    fireEvent.click(screen.getByRole("button", { name: "Keep my account" }));

    await waitFor(() => expect(mocks.renewSession).toHaveBeenCalledOnce());
    expect(
      screen.queryByRole("heading", { name: "It's too late to keep this account" }),
    ).toBeNull();
    expect(toast.success).toHaveBeenCalledWith("Your account is back");
  });

  it("says a refused download above the buttons, and Keep takes the line away", async () => {
    mocks.status.mockResolvedValue({
      scheduled: true,
      scheduledFor: SCHEDULED_FOR,
      softDeletedAt: 0,
    });
    mocks.exportAccount.mockRejectedValue(
      new AccountError("PLANTED server text", 500, "internal_error"),
    );
    mocks.cancel.mockReturnValue(new Promise(() => {}));
    const toastError = vi.spyOn(toast, "error");
    renderWindow();
    const download = screen.getByRole("button", { name: "Download my data" });
    fireEvent.click(download);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(
      "Couldn't download your data. Something went wrong on our side. Try again.",
    );
    expect(alert.textContent).not.toContain("PLANTED");
    const keep = screen.getByRole("button", { name: "Keep my account" });
    expect(alert.compareDocumentPosition(keep) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(toastError).not.toHaveBeenCalled();

    fireEvent.click(keep);
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });

  it("says a refused restore failed, and stays", async () => {
    mocks.status.mockResolvedValue({
      scheduled: true,
      scheduledFor: SCHEDULED_FOR,
      softDeletedAt: 0,
    });
    mocks.cancel.mockRejectedValue(new AccountError("refused", 403, "step_up_required"));
    renderWindow();
    fireEvent.click(screen.getByRole("button", { name: "Keep my account" }));

    expect(
      await screen.findByText("Couldn't keep your account. Confirm it's you, then try again."),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Keep my account" })).toBeTruthy();
    expect(mocks.renewSession).not.toHaveBeenCalled();

    mocks.exportAccount.mockReturnValue(new Promise(() => {}));
    fireEvent.click(screen.getByRole("button", { name: "Download my data" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });
});

describe("<DeletionWindow app={…} />", () => {
  function renderAppWindow() {
    const [session, setSession] = createSignal<unknown>({ accessToken: "pending" });
    const sessionResource = Object.assign(() => session(), { loading: false, error: undefined });
    const value = {
      sessionError: () => undefined,
      session: sessionResource,
      renewSession: mocks.renewSession,
      logout: mocks.logout,
      pendingDeletion: () => true,
      activeProfileId: () => "usr_alice",
    };
    const back = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
    const onKept = vi.fn();
    const onSignedOut = vi.fn();
    render(() => (
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- mocked AuthContext
      <AuthContext value={value as any}>
        <DeletionWindow app={{ name: "Cire", back }} onKept={onKept} onSignedOut={onSignedOut} />
      </AuthContext>
    ));
    return { back, onKept, onSignedOut, endSession: () => setSession(null) };
  }

  it("hands back to the page when nothing is pending any more, rather than asking for a reload", async () => {
    mocks.status.mockResolvedValue({ scheduled: false });
    const { onKept } = renderAppWindow();
    await waitFor(() => expect(onKept).toHaveBeenCalledOnce());
    expect(screen.queryByRole("button", { name: "Reload" })).toBeNull();
  });

  it("hands back to the page after a keep even when the renewal fails", async () => {
    mocks.status.mockResolvedValue({
      scheduled: true,
      scheduledFor: SCHEDULED_FOR,
      softDeletedAt: 0,
    });
    mocks.cancel.mockResolvedValue({ cancelled: true });
    mocks.renewSession.mockRejectedValue(new AccountError("server", 503, "unavailable"));
    const { onKept } = renderAppWindow();
    fireEvent.click(await screen.findByRole("button", { name: "Keep my account" }));

    await waitFor(() => expect(onKept).toHaveBeenCalledOnce());
    expect(screen.queryByText(/Couldn't keep your account/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Reload" })).toBeNull();
  });

  it("offers the way back to the app when it is too late to keep the account", async () => {
    mocks.status.mockResolvedValue({
      scheduled: true,
      scheduledFor: SCHEDULED_FOR,
      softDeletedAt: 0,
    });
    mocks.cancel.mockResolvedValue({ cancelled: false });
    const { back, onKept } = renderAppWindow();
    fireEvent.click(await screen.findByRole("button", { name: "Keep my account" }));

    expect(
      await screen.findByRole("heading", { name: "It's too late to keep this account" }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Back to Cire" }));
    await waitFor(() => expect(back).toHaveBeenCalledOnce());
    expect(onKept).not.toHaveBeenCalled();
  });

  it("hands back to the page when its session ends", async () => {
    mocks.status.mockResolvedValue({
      scheduled: true,
      scheduledFor: SCHEDULED_FOR,
      softDeletedAt: 0,
    });
    const { onSignedOut, endSession } = renderAppWindow();
    await screen.findByRole("button", { name: "Keep my account" });
    expect(onSignedOut).not.toHaveBeenCalled();
    endSession();
    await waitFor(() => expect(onSignedOut).toHaveBeenCalledOnce());
  });
});
