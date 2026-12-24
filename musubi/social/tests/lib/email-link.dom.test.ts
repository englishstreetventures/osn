import { epochMilliseconds } from "@shared/temporal/now";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  captureEmailLinkSecret,
  clearEmailLinkSecret,
  emailLinkRequestId,
  emailLinkSecret,
} from "../../src/lib/email-link";

beforeEach(() => {
  sessionStorage.clear();
  clearEmailLinkSecret();
  window.history.replaceState(null, "", "/");
});

afterEach(() => {
  sessionStorage.clear();
  clearEmailLinkSecret();
  vi.restoreAllMocks();
});

describe("email-link secret capture and reload survival", () => {
  it("parses /verify/<requestId> paths and rejects others", () => {
    expect(emailLinkRequestId("/verify/signup_0123456789ab")).toBe("signup_0123456789ab");
    expect(emailLinkRequestId("/verify/signup_0123456789ab/")).toBe("signup_0123456789ab");
    expect(emailLinkRequestId("/verify/")).toBeNull();
    expect(emailLinkRequestId("/verify/a/b")).toBeNull();
    expect(emailLinkRequestId("/settings")).toBeNull();
  });

  it("captures the fragment, strips it from the URL, and survives a reload via sessionStorage", () => {
    const id = "signup_0123456789ab";
    const secret = "a".repeat(64);
    window.history.replaceState(null, "", `/verify/${id}#${secret}`);

    captureEmailLinkSecret();

    expect(window.location.hash).toBe("");
    expect(emailLinkSecret(id)).toBe(secret);

    window.history.replaceState(null, "", `/verify/${id}`);
    const saved = sessionStorage.getItem("osn.verify.link");
    expect(saved).not.toBeNull();

    clearEmailLinkSecret();
    sessionStorage.setItem("osn.verify.link", saved!);

    captureEmailLinkSecret();
    expect(emailLinkSecret(id)).toBe(secret);
  });

  it("does not leak a stored secret to a different request id", () => {
    const idA = "signup_0123456789ab";
    const idB = "signup_fedcba987654";
    window.history.replaceState(null, "", `/verify/${idA}#${"b".repeat(64)}`);
    captureEmailLinkSecret();

    expect(emailLinkSecret(idB)).toBeNull();
  });

  it("clears the stored secret for a request id once finished", () => {
    const id = "signup_0123456789ab";
    window.history.replaceState(null, "", `/verify/${id}#${"c".repeat(64)}`);
    captureEmailLinkSecret();

    clearEmailLinkSecret(id);

    expect(emailLinkSecret(id)).toBeNull();
    expect(sessionStorage.getItem("osn.verify.link")).toBeNull();
  });

  it("falls back to in-memory capture when sessionStorage throws", () => {
    const id = "signup_0123456789ab";
    const secret = "d".repeat(64);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    window.history.replaceState(null, "", `/verify/${id}#${secret}`);

    captureEmailLinkSecret();

    expect(window.location.hash).toBe("");
    expect(emailLinkSecret(id)).toBe(secret);
  });

  it("ignores non-hex fragments and drops stored secrets once the path leaves /verify/<id>", () => {
    const id = "signup_0123456789ab";
    window.history.replaceState(null, "", `/verify/${id}#not-a-valid-secret`);
    captureEmailLinkSecret();
    expect(emailLinkSecret(id)).toBeNull();
    expect(sessionStorage.getItem("osn.verify.link")).toBeNull();

    window.history.replaceState(null, "", `/verify/${id}#${"e".repeat(64)}`);
    captureEmailLinkSecret();
    expect(emailLinkSecret(id)).toBe("e".repeat(64));

    window.history.replaceState(null, "", "/settings");
    captureEmailLinkSecret();
    expect(emailLinkSecret(id)).toBeNull();
    expect(sessionStorage.getItem("osn.verify.link")).toBeNull();
  });

  it("drops stored secrets once past the 15-minute TTL or when JSON is corrupt", () => {
    const id = "signup_0123456789ab";
    sessionStorage.setItem(
      "osn.verify.link",
      JSON.stringify({
        requestId: id,
        secret: "f".repeat(64),
        capturedAt: epochMilliseconds() - 16 * 60_000,
      }),
    );
    window.history.replaceState(null, "", `/verify/${id}`);
    captureEmailLinkSecret();
    expect(emailLinkSecret(id)).toBeNull();
    expect(sessionStorage.getItem("osn.verify.link")).toBeNull();

    sessionStorage.setItem("osn.verify.link", "{not json");
    captureEmailLinkSecret();
    expect(emailLinkSecret(id)).toBeNull();
    expect(sessionStorage.getItem("osn.verify.link")).toBeNull();
  });

  it("holds a secret in an open tab for 15 minutes, and no longer", () => {
    vi.useFakeTimers({ toFake: ["Date", "Temporal"], now: 1_700_000_000_000 });
    try {
      const id = "signup_0123456789ab";
      window.history.replaceState(null, "", `/verify/${id}#${"9".repeat(64)}`);
      captureEmailLinkSecret();

      vi.setSystemTime(epochMilliseconds() + 15 * 60_000);
      expect(emailLinkSecret(id)).toBe("9".repeat(64));
      vi.setSystemTime(epochMilliseconds() + 1);
      expect(emailLinkSecret(id)).toBeNull();
      expect(sessionStorage.getItem("osn.verify.link")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not clear a different request id's secret", () => {
    const idA = "signup_0123456789ab";
    const idB = "signup_fedcba987654";
    window.history.replaceState(null, "", `/verify/${idA}#${"1".repeat(64)}`);
    captureEmailLinkSecret();

    clearEmailLinkSecret(idB);
    expect(emailLinkSecret(idA)).toBe("1".repeat(64));
  });
});
