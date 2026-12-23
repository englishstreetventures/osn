import { cleanup, fireEvent, render, waitFor } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ClaimResult } from "../../src/components/types";
import { LOGIN_PANEL } from "../../src/frames/classic/login-panel";

const loads = vi.hoisted(() => ({ pulse: 0, auth: 0, authCore: 0, plusOne: 0 }));

vi.mock("../../src/components/PulseAccountLink", () => {
  loads.pulse++;
  return { PulseAccountLink: () => <div data-testid="pulse-account-link-stub" /> };
});

vi.mock("../../src/components/PlusOnePrompt", () => {
  loads.plusOne++;
  return { PlusOnePrompt: () => <div data-testid="plus-one-prompt-stub" /> };
});

vi.mock("@shared/rp-auth/solid", () => {
  loads.auth++;
  return { AuthProvider: (props: { children: unknown }) => props.children };
});

vi.mock("@shared/rp-auth", () => {
  loads.authCore++;
  return { signOut: () => Promise.resolve(true) };
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const claim: ClaimResult = {
  publicId: "OKAFOR-LILY-AB12CD",
  familyName: "Okafor",
  members: [
    { guestId: "g-1", firstName: "Chidi", lastName: "Okafor", nickname: null, eventIds: [] },
  ],
  events: [],
  rsvps: [],
  accountLink: { enabled: true, signedIn: false, linkedGuestIds: [] },
  member: { guestId: "g-1" },
};

async function settle() {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
}

describe("LoginSection keeps account linking out of the first download", () => {
  it("does not load it with the panel", async () => {
    await import("../../src/components/LoginSection");
    expect(loads).toEqual({ pulse: 0, auth: 0, authCore: 0, plusOne: 0 });
  });

  it("does not load it for a visitor who has not claimed", async () => {
    vi.stubGlobal("fetch", vi.fn());
    const { LoginSection } = await import("../../src/components/LoginSection");
    render(() => (
      <LoginSection layout={LOGIN_PANEL} apiUrl="http://x" result={null} onClaimed={() => {}} />
    ));
    await settle();
    expect(loads).toEqual({ pulse: 0, auth: 0, authCore: 0, plusOne: 0 });
  });

  it("does not load it for a host preview", async () => {
    vi.stubGlobal("fetch", vi.fn());
    const { LoginSection } = await import("../../src/components/LoginSection");
    render(() => (
      <LoginSection
        layout={LOGIN_PANEL}
        apiUrl="http://x"
        result={{ ...claim, preview: true }}
        onClaimed={() => {}}
      />
    ));
    await settle();
    expect(loads).toEqual({ pulse: 0, auth: 0, authCore: 0, plusOne: 0 });
  });

  it("starts loading it as soon as a code is submitted, before the claim answers", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise(() => {})),
    );
    const { LoginSection } = await import("../../src/components/LoginSection");
    const { getByLabelText, getByText } = render(() => (
      <LoginSection layout={LOGIN_PANEL} apiUrl="http://x" result={null} onClaimed={() => {}} />
    ));
    fireEvent.input(getByLabelText("Invitation code"), { target: { value: "OKAFOR-LILY-AB12CD" } });
    fireEvent.click(getByText("Open invitation"));
    await waitFor(() => expect(loads).toEqual({ pulse: 1, auth: 0, authCore: 0, plusOne: 1 }));
  });

  it("renders it once a household has claimed", async () => {
    vi.stubGlobal("fetch", vi.fn());
    const { LoginSection } = await import("../../src/components/LoginSection");
    const { findByTestId } = render(() => (
      <LoginSection
        layout={LOGIN_PANEL}
        apiUrl="http://x"
        result={claim}
        onClaimed={() => {}}
        onMemberChange={() => {}}
      />
    ));
    await findByTestId("pulse-account-link-stub");
    await waitFor(() => expect(loads).toEqual({ pulse: 1, auth: 0, authCore: 0, plusOne: 1 }));
  });
});
