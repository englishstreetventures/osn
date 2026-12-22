import type { RegistrationClient } from "@osn/client";
import { Temporal } from "@shared/temporal";
import { cleanup, render, screen } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@osn/client/solid", () => ({
  useAuth: () => ({ adoptSession: vi.fn(), refreshHeldSession: vi.fn() }),
}));

vi.mock("@simplewebauthn/browser", () => ({
  browserSupportsWebAuthn: () => true,
  startRegistration: vi.fn(),
}));

import { DRAFT_KEY } from "../src/pending-sign-up";
import { Register } from "../src/Register";

const RealFormat = Intl.DateTimeFormat;
const GLOBAL = Object.getOwnPropertyDescriptor(globalThis, "Temporal");
const client = {
  checkHandle: () => Promise.resolve({ available: true }),
} as unknown as RegistrationClient;

function open(birthdate = "") {
  sessionStorage.setItem(
    DRAFT_KEY,
    JSON.stringify({ email: "a@example.com", handle: "alice", displayName: "", birthdate }),
  );
  render(() => (
    <Register
      host="page"
      client={client}
      onCancel={() => {}}
      productName="Musubi"
      legal={{ termsHref: "/fixture/terms", privacyHref: "/fixture/privacy" }}
    />
  ));
  return screen.getByLabelText(/Date of birth/) as HTMLInputElement;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  sessionStorage.clear();
  if (GLOBAL !== undefined) Object.defineProperty(globalThis, "Temporal", GLOBAL);
  vi.unstubAllEnvs();
});

describe.each(["native", "polyfill"])("the date of birth on the %s Temporal", (implementation) => {
  beforeEach(() => {
    vi.useFakeTimers({ now: 1_797_501_600_000 });
    if (implementation === "polyfill") Reflect.deleteProperty(globalThis, "Temporal");
    else if (GLOBAL === undefined) throw new Error("this runtime has no Temporal of its own");
  });

  it.each([
    ["Pacific/Kiritimati", "1906-12-18", "2026-12-18"],
    ["America/Los_Angeles", "1906-12-17", "2026-12-17"],
    ["Pacific/Pago_Pago", "1906-12-16", "2026-12-16"],
  ])("runs from 120 years ago to today in %s", (zone, min, max) => {
    vi.stubEnv("TZ", zone);
    const field = open();
    expect([field.min, field.max]).toEqual([min, max]);
  });

  it.each([
    ["2013-12-17", false],
    ["2013-12-18", true],
  ])("counts 13 on the UTC day: born %s, refused: %s", async (birthdate, refused) => {
    vi.stubEnv("TZ", "Pacific/Kiritimati");
    open(birthdate);
    await vi.advanceTimersByTimeAsync(350);
    expect(screen.queryAllByText(/for users 13 and older/)).toHaveLength(refused ? 1 : 0);
  });

  it("draws where the browser cannot name its zone, on the UTC day", () => {
    const options = RealFormat().resolvedOptions();
    vi.spyOn(RealFormat.prototype, "resolvedOptions").mockReturnValue({
      ...options,
      timeZone: "Etc/Unknown",
    });
    vi.spyOn(Temporal.Now, "timeZoneId").mockReturnValue("Etc/Unknown");
    expect(open().max).toBe("2026-12-17");
  });

  it("opens with a stored date that does not exist, and refuses it", async () => {
    open("2000-02-31");
    await vi.advanceTimersByTimeAsync(350);
    const submit = screen.getByRole("button", { name: /Send verification link/i });
    expect((submit as HTMLButtonElement).disabled).toBe(true);
  });
});
