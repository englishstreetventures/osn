import { describe, expect, it } from "vitest";

import {
  RECOVERY_LOCKOUT,
  RECOVERY_LOCKOUT_THRESHOLD,
} from "../../api/src/lib/recovery-lockout-store";
import {
  EMAIL_LINK_MAX_SENDS,
  REGISTRATION_LINK_LOCKOUT,
  REGISTRATION_LINK_LOCKOUT_THRESHOLD,
} from "../../api/src/services/auth/constants";
import { LINK_LOCKOUT, LINK_SENDS_PER_REQUEST } from "../src/link-lockout";

describe("the link page's lockout rule matches osn-api's", () => {
  it.each(["sign-up", "email-change"] as const)("%s: the address's counter", (purpose) => {
    expect(LINK_LOCKOUT[purpose]).toEqual({
      wrong: REGISTRATION_LINK_LOCKOUT_THRESHOLD,
      windowMs: REGISTRATION_LINK_LOCKOUT.total("milliseconds"),
      scope: "address",
    });
  });

  it.each(["recovery", "step-up"] as const)("%s: the account's counter", (purpose) => {
    expect(LINK_LOCKOUT[purpose]).toEqual({
      wrong: RECOVERY_LOCKOUT_THRESHOLD,
      windowMs: RECOVERY_LOCKOUT.total("milliseconds"),
      scope: "account",
    });
  });
});

describe("the waiting screen's link limit matches osn-api's", () => {
  it("states the links one request may send", () => {
    expect(LINK_SENDS_PER_REQUEST).toBe(EMAIL_LINK_MAX_SENDS);
  });
});
