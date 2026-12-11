import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  disown: vi.fn<(input: { token: string }) => Promise<void>>(),
}));

vi.mock("../../src/lib/authClients", () => ({
  recoveryClient: {
    disown: (input: { token: string }) => mocks.disown(input),
  },
}));

import { captureDisownToken, disownToken } from "../../src/lib/disown";
import { DisownRecoveryPage } from "../../src/pages/DisownRecoveryPage";

describe("DisownRecoveryPage", () => {
  beforeEach(() => {
    mocks.disown.mockReset();
    window.history.replaceState(null, "", "/");
    captureDisownToken();
  });

  afterEach(() => {
    cleanup();
  });

  it("strips #token from the URL on boot and submits only after an explicit button press", async () => {
    mocks.disown.mockResolvedValue(undefined);
    const fixture = `rdt_test.${"a".repeat(16)}`;
    window.history.replaceState(null, "", `/recovery/disown#token=${fixture}`);
    captureDisownToken();

    expect(window.location.hash).toBe("");
    expect(disownToken()).toBe(fixture);

    render(() => <DisownRecoveryPage />);
    expect(
      await screen.findByRole("heading", { name: "Undo this account recovery?" }),
    ).toBeTruthy();
    expect(mocks.disown).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Undo this recovery" }));
    await waitFor(() => expect(mocks.disown).toHaveBeenCalledWith({ token: fixture }));
    expect(await screen.findByRole("heading", { name: "Recovery undone" })).toBeTruthy();
  });

  it("keeps the token retryable when disown fails with a transport or rate-limit error", async () => {
    mocks.disown.mockRejectedValueOnce(new Error("network down")).mockResolvedValueOnce(undefined);
    const fixture = `rdt_test.${"b".repeat(16)}`;
    window.history.replaceState(null, "", `/recovery/disown#token=${fixture}`);
    captureDisownToken();

    render(() => <DisownRecoveryPage />);
    fireEvent.click(screen.getByRole("button", { name: "Undo this recovery" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).not.toContain("network down");

    fireEvent.click(screen.getByRole("button", { name: "Undo this recovery" }));
    expect(await screen.findByRole("heading", { name: "Recovery undone" })).toBeTruthy();
    expect(mocks.disown).toHaveBeenCalledTimes(2);
  });

  it("shows an invalid-link card when no token was present", async () => {
    window.history.replaceState(null, "", "/recovery/disown");
    captureDisownToken();

    render(() => <DisownRecoveryPage />);
    expect(
      await screen.findByRole("heading", { name: "This link is no longer valid" }),
    ).toBeTruthy();
    expect(mocks.disown).not.toHaveBeenCalled();
  });
});
