import { describe, expect, it } from "bun:test";

import { DIETARY_PRESETS } from "@cire/dietary";
import { Schema } from "effect";

import { ClaimResponse } from "../../src/schemas/claim";

const summaries = Schema.Struct({ rsvps: ClaimResponse.fields.rsvps });

const decode = (dietaryPresets: readonly string[]) =>
  Schema.decodeUnknownResult(summaries)({
    rsvps: [
      {
        guestId: "b0000000-0000-4000-8000-000000000001",
        eventId: "9f7a2c14-1b3d-4e5f-8a01-000000000003",
        status: "attending",
        dietary: "",
        dietaryPresets,
        consentCurrent: true,
      },
    ],
  });

describe("dietary presets in the claim summary", () => {
  it("accepts every key in the vocabulary", () => {
    expect(decode(DIETARY_PRESETS)._tag).toBe("Success");
  });

  it("rejects a key outside the vocabulary", () => {
    expect(decode(["vegetarian", "gluten_free"])._tag).toBe("Failure");
  });
});
