import { describe, expect, it } from "vitest";

import { addHostError } from "../../src/lib/host-refusals";

describe("addHostError", () => {
  it.each([
    [
      "an unknown handle",
      404,
      { error: "No Musubi account with that handle" },
      "No Musubi account found for @ghost.",
    ],
    [
      "someone already seated",
      409,
      { error: "already_host" },
      "They are already part of this wedding.",
    ],
    [
      "a wedding with every seat taken",
      409,
      { error: "host_cap_reached" },
      "This wedding has as many hosts as it can hold, owners included.",
    ],
    [
      "a plan with no room for one more",
      409,
      { error: "people_limit_reached", used: 6, limit: 6, tier: "gold" },
      "This wedding has reached its plan's limit of 6 people. Remove someone, or upgrade to Gold.",
    ],
    [
      "a plan limit sent without its count",
      409,
      { error: "people_limit_reached" },
      "This wedding has reached its plan's limit of people.",
    ],
    [
      "a conflict it does not know",
      409,
      { error: "new_rule" },
      "They are already part of this wedding.",
    ],
    ["a conflict with no body", 409, null, "They are already part of this wedding."],
    [
      "someone who is not an owner",
      403,
      { error: "forbidden" },
      "Only an owner can add someone to this wedding.",
    ],
    [
      "a service that cannot look handles up",
      503,
      { error: "Adding hosts is not available" },
      "You cannot add people just now. Try again later.",
    ],
    ["too many tries", 429, { error: "rate_limited" }, "Could not add them. Please try again."],
    [
      "a service that is down",
      502,
      { error: "Musubi handle lookup failed" },
      "Could not add them. Please try again.",
    ],
  ])("words the refusal of %s", (_, status, body, sentence) => {
    expect(addHostError(status, body, "ghost")).toBe(sentence);
  });
});
