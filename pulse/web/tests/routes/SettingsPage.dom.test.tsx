import { cleanup, fireEvent, render as _baseRender, waitFor } from "@solidjs/testing-library";
import type { JSX } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { wrapRouter } from "../helpers/router";

vi.mock("@shared/toast", async () => {
  const { toastMock } = await import("../helpers/toast");
  return toastMock();
});
import { authState, fakeSession } from "../helpers/auth";
import { mockToastError, mockToastSuccess } from "../helpers/toast";

vi.mock("@shared/rp-auth/solid", async () => {
  const { rpAuthSolidMock } = await import("../helpers/auth");
  return rpAuthSolidMock();
});

const mockUpdate = vi.fn();
vi.mock("../../src/lib/rsvps", () => ({
  updateMySettings: (...args: unknown[]) => mockUpdate(...args),
}));

import { SettingsPage } from "../../src/routes/settings";

const render: typeof _baseRender = ((factory: () => JSX.Element) =>
  _baseRender(wrapRouter(factory))) as unknown as typeof _baseRender;

describe("SettingsPage", () => {
  beforeEach(() => {
    authState.session = fakeSession();
    mockUpdate.mockResolvedValue({ ok: true });
  });

  afterEach(() => {
    cleanup();
    mockUpdate.mockReset();
    mockToastError.mockReset();
    mockToastSuccess.mockReset();
  });

  it("does NOT include the 'everyone' option (per the spec)", () => {
    const { queryByText } = render(() => <SettingsPage />);
    expect(queryByText("Everyone")).toBeNull();
  });

  it("connections is selected by default", () => {
    const { container } = render(() => <SettingsPage />);
    const connections = container.querySelector(
      'input[name="attendanceVisibility"][value="connections"]',
    ) as HTMLInputElement;
    expect(connections.checked).toBe(true);
  });

  it("toasts an error when updateMySettings returns ok=false", async () => {
    mockUpdate.mockResolvedValueOnce({ ok: false, error: "boom" });
    const { getByText } = render(() => <SettingsPage />);
    fireEvent.click(getByText("Save"));
    await waitFor(() => {
      expect(mockToastError).toHaveBeenCalledWith("boom");
    });
  });

  it("renders a sign-in prompt instead of the form when there is no session", () => {
    authState.session = null;
    const { getByText, queryByText } = render(() => <SettingsPage />);
    expect(getByText("Sign in to change your settings.")).toBeTruthy();
    expect(queryByText("Save")).toBeNull();
  });

  it("warns that a public guest list overrides the setting", () => {
    const { getByText } = render(() => <SettingsPage />);
    expect(getByText((content) => content.includes("public guest list"))).toBeTruthy();
  });
});
