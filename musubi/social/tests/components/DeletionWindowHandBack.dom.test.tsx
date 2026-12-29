import { AuthContext } from "@osn/client/solid";
import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ status: vi.fn(), cancel: vi.fn() }));

vi.mock("../../src/lib/authClients", () => ({
  accountClient: {
    getAccountDeletionStatus: mocks.status,
    cancelAccountDeletion: mocks.cancel,
    exportAccount: vi.fn(),
    sendDataLink: vi.fn(),
  },
}));
vi.mock("../../src/components/StepUpSheet", () => ({
  default: (props: { onToken: (token: { token: string }) => void }) => {
    queueMicrotask(() => props.onToken({ token: "tok" }));
    return null;
  },
}));

import DeletionWindow from "../../src/components/DeletionWindow";

function renderWindow() {
  const value = {
    sessionError: () => undefined,
    session: () => ({ accessToken: "pending" }),
    renewSession: () => Promise.resolve(),
    logout: () => Promise.resolve(true),
    pendingDeletion: () => true,
    activeProfileId: () => "usr_alice",
  };
  const onKept = vi.fn();
  render(() => (
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- mocked AuthContext
    <AuthContext value={value as any}>
      <DeletionWindow
        app={{ name: "Cire", back: () => Promise.resolve() }}
        onKept={onKept}
        onSignedOut={() => {}}
      />
    </AuthContext>
  ));
  return onKept;
}

afterEach(() => {
  cleanup();
  mocks.status.mockReset();
  mocks.cancel.mockReset();
});

it("tells the page the person pressed Keep my account", async () => {
  mocks.status.mockResolvedValue({
    scheduled: true,
    scheduledFor: 1_795_424_400,
    softDeletedAt: 0,
  });
  mocks.cancel.mockResolvedValue({ cancelled: true });
  const onKept = renderWindow();
  fireEvent.click(await screen.findByRole("button", { name: "Keep my account" }));

  await waitFor(() => expect(onKept.mock.calls).toEqual([[true]]));
});

it("tells the page nothing was pressed when the deletion was already cancelled", async () => {
  mocks.status.mockResolvedValue({ scheduled: false });
  const onKept = renderWindow();

  await waitFor(() => expect(onKept.mock.calls).toEqual([[false]]));
});
