import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { createSignal, flush } from "solid-js";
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
  return { ...(await organiserApiMock()), navigateTo: () => {} };
});

import UpgradeDialog from "../../src/components/UpgradeDialog";
import {
  __resetUpgradeStore,
  invalidateCatalogue,
  setCatalogue,
} from "../../src/lib/upgrade-store";
import { authFetchMock, redirectSpy, resetOrganiserMocks } from "../test-support/mocks";

const catalogue = (blurb = "The first answer.") =>
  Response.json({
    tier: "ivory",
    upgrades: [
      {
        tier: "gold",
        fromTier: "ivory",
        title: "Gold",
        blurb,
        amountMinor: 100,
        currency: "AUD",
      },
    ],
  });

function mount() {
  const [open, setOpen] = createSignal(true);
  render(() => (
    <UpgradeDialog
      open={open()}
      weddingId="wed_1"
      tier="gold"
      module="settings"
      title="Gold"
      blurb="For planning the day around it."
      onClose={() => setOpen(false)}
    />
  ));
  return {
    close: async () => {
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    },
    reopen: () => {
      setOpen(true);
      flush();
    },
  };
}

const pay = () => screen.getByRole("button", { name: "Continue to payment" });

afterEach(() => {
  cleanup();
  resetOrganiserMocks();
  __resetUpgradeStore();
});

describe("an upgrade dialog left mounted, opened again", () => {
  it("reads the price again after a read that failed, and once each time it opens", async () => {
    authFetchMock.mockRejectedValueOnce(new Error("offline"));
    const dialog = mount();
    expect(await screen.findByText(/could not load the price/i)).toBeInTheDocument();
    expect(authFetchMock).toHaveBeenCalledTimes(1);
    await dialog.close();
    expect(authFetchMock).toHaveBeenCalledTimes(1);

    authFetchMock.mockResolvedValueOnce(catalogue());
    dialog.reopen();
    await waitFor(() => expect(pay()).toBeEnabled());
    expect(screen.queryByText(/could not load the price/i)).toBeNull();
    expect(authFetchMock).toHaveBeenCalledTimes(2);
  });

  it("reads the price again once the one it held was dropped", async () => {
    authFetchMock.mockResolvedValueOnce(catalogue());
    const dialog = mount();
    await screen.findByText("The first answer.");
    await dialog.close();
    invalidateCatalogue("wed_1");

    authFetchMock.mockResolvedValueOnce(catalogue("The second answer."));
    dialog.reopen();
    expect(await screen.findByText("The second answer.")).toBeInTheDocument();
    expect(authFetchMock).toHaveBeenCalledTimes(2);
  });

  it("reads the price again when the one it held is dropped while it is open", async () => {
    authFetchMock.mockResolvedValueOnce(catalogue());
    mount();
    await screen.findByText("The first answer.");

    authFetchMock.mockResolvedValueOnce(catalogue("The second answer."));
    invalidateCatalogue("wed_1");
    expect(await screen.findByText("The second answer.")).toBeInTheDocument();
    expect(authFetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not repeat a failed read while it stays open", async () => {
    authFetchMock.mockRejectedValue(new Error("offline"));
    mount();
    expect(await screen.findByText(/could not load the price/i)).toBeInTheDocument();
    invalidateCatalogue("wed_1");
    flush();
    await Promise.resolve();
    expect(screen.getByText(/could not load the price/i)).toBeInTheDocument();
    expect(authFetchMock).toHaveBeenCalledTimes(1);
  });

  it("sends a signed-out read to sign-in, with no failure on the page", async () => {
    authFetchMock.mockResolvedValueOnce(Response.json({ error: "no session" }, { status: 401 }));
    mount();
    await waitFor(() => expect(redirectSpy).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByText(/checking the price/i)).toBeNull());
    expect(screen.queryByText(/could not load the price/i)).toBeNull();
  });

  it("says so for a read the API fails, and keeps the host signed in", async () => {
    authFetchMock.mockResolvedValueOnce(Response.json({ error: "down" }, { status: 503 }));
    mount();
    expect(await screen.findByText(/could not load the price/i)).toBeInTheDocument();
    expect(redirectSpy).not.toHaveBeenCalled();
  });

  it("shows a price another dialog read after this one failed, and no failure over it", async () => {
    authFetchMock.mockRejectedValueOnce(new Error("offline"));
    const dialog = mount();
    await screen.findByText(/could not load the price/i);
    await dialog.close();
    setCatalogue("wed_1", {
      tier: "ivory",
      upgrades: [
        {
          tier: "gold",
          fromTier: "ivory",
          title: "Gold",
          blurb: "Read by another dialog.",
          amountMinor: 100,
          currency: "AUD",
        },
      ],
    });

    dialog.reopen();
    expect(await screen.findByText("Read by another dialog.")).toBeInTheDocument();
    expect(pay()).toBeEnabled();
    expect(screen.queryByText(/could not load the price/i)).toBeNull();
    expect(authFetchMock).toHaveBeenCalledTimes(1);
  });

  it("announces a failed read, and Try again reads once more in place", async () => {
    authFetchMock.mockRejectedValueOnce(new Error("offline"));
    mount();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not load the price just now.",
    );
    expect(pay()).toBeDisabled();

    authFetchMock.mockResolvedValueOnce(catalogue());
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(pay()).toBeEnabled());
    expect(screen.getByText("paid once")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(authFetchMock).toHaveBeenCalledTimes(2);
  });

  it("says so again when Try again fails too", async () => {
    authFetchMock.mockRejectedValueOnce(new Error("offline"));
    mount();
    const again = await screen.findByRole("button", { name: "Try again" });
    let refuse!: (reason: Error) => void;
    authFetchMock.mockReturnValueOnce(new Promise((_resolve, reject) => (refuse = reject)));
    fireEvent.click(again);
    await screen.findByText(/checking the price/i);
    expect(screen.queryByRole("alert")).toBeNull();
    refuse(new Error("offline"));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not load the price just now.",
    );
    expect(authFetchMock).toHaveBeenCalledTimes(2);
  });

  it("starts no second read while the first is still out", async () => {
    let answer!: (response: Response) => void;
    authFetchMock.mockReturnValueOnce(new Promise<Response>((resolve) => (answer = resolve)));
    const dialog = mount();
    await screen.findByText(/checking the price/i);
    await dialog.close();
    dialog.reopen();
    expect(authFetchMock).toHaveBeenCalledTimes(1);
    answer(catalogue());
    await waitFor(() => expect(pay()).toBeEnabled());
  });

  it("no longer says a checkout failed", async () => {
    authFetchMock.mockResolvedValueOnce(catalogue());
    const dialog = mount();
    await waitFor(() => expect(pay()).toBeEnabled());
    authFetchMock.mockResolvedValueOnce(Response.json({ error: "down" }, { status: 502 }));
    fireEvent.click(pay());
    expect(await screen.findByRole("alert")).toHaveTextContent(/could not start checkout/i);
    await dialog.close();

    dialog.reopen();
    await waitFor(() => expect(pay()).toBeEnabled());
    expect(screen.queryByRole("alert")).toBeNull();
    expect(authFetchMock).toHaveBeenCalledTimes(2);
  });
});
