import { cleanup, render, waitFor } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";

const loads = vi.hoisted(() => ({ pulse: 0, auth: 0, plusOne: 0 }));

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

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.cookie = "cire_claimed=; Path=/; Max-Age=0";
});

describe("LoginSection warms the controls for a returning household", () => {
  it("starts loading them at mount when the restore hint says the prompt showed", async () => {
    vi.stubGlobal("fetch", vi.fn());
    document.cookie = "cire_claimed=plus-one; Path=/";
    const { LoginSection } = await import("../../src/components/LoginSection");
    render(() => <LoginSection apiUrl="http://x" result={null} onClaimed={() => {}} />);
    await waitFor(() => expect(loads.pulse).toBe(1));
    await waitFor(() => expect(loads.plusOne).toBe(1));
    expect(loads.auth).toBe(0);
  });
});
