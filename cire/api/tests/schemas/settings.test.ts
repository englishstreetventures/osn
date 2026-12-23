import { describe, expect, it } from "bun:test";

import { ownerOnlySettingsIn, UpdateSettingsBody } from "../../src/schemas/settings";

describe("ownerOnlySettingsIn", () => {
  it("allows an empty patch", () => {
    expect(ownerOnlySettingsIn({})).toEqual([]);
  });

  it("allows the deadline pair", () => {
    expect(
      ownerOnlySettingsIn({ rsvpDeadline: "2027-02-20", rsvpDeadlineTimezone: "Australia/Sydney" }),
    ).toEqual([]);
  });

  it("allows clearing the deadline — an explicit null on a writable field", () => {
    expect(ownerOnlySettingsIn({ rsvpDeadline: null, rsvpDeadlineTimezone: null })).toEqual([]);
  });

  it("names only the owner-only keys in a mixed patch", () => {
    expect(
      ownerOnlySettingsIn({
        displayName: "Renamed",
        guestCountEstimate: 40,
        rsvpDeadline: "2027-02-20",
      }).toSorted(),
    ).toEqual(["displayName", "guestCountEstimate"]);
  });

  it("treats an explicit null on an owner-only field as a write", () => {
    expect(ownerOnlySettingsIn({ weddingMonth: null })).toEqual(["weddingMonth"]);
    expect(ownerOnlySettingsIn({ weddingDate: null })).toEqual(["weddingDate"]);
    expect(ownerOnlySettingsIn({ budgetTotalMinor: null })).toEqual(["budgetTotalMinor"]);
  });

  it("ignores an explicit undefined — absent, not cleared", () => {
    expect(ownerOnlySettingsIn({ displayName: undefined, rsvpDeadline: "2027-02-20" })).toEqual([]);
  });

  it("reads inherited keys, because the writer does", () => {
    const polluted = Object.create({ displayName: "POLLUTED" }) as Record<string, unknown>;
    polluted.rsvpDeadline = "2027-02-20";
    expect(ownerOnlySettingsIn(polluted as never)).toEqual(["displayName"]);
  });

  it("covers every field the body accepts", () => {
    const fields = Object.keys(UpdateSettingsBody.fields).toSorted();
    const editorWritable = new Set(["rsvpDeadline", "rsvpDeadlineTimezone"]);
    const everyFieldSet = Object.fromEntries(fields.map((f) => [f, null]));
    expect(ownerOnlySettingsIn(everyFieldSet as never).toSorted()).toEqual(
      fields.filter((f) => !editorWritable.has(f)),
    );
  });
});
