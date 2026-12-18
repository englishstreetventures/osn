import { describe, expect, it } from "vitest";

import {
  noticeDigest,
  parseChangeNotices,
  takesEffectSeconds,
} from "../../src/services/change-notice-registry";
import shipped from "../../src/services/change-notices.json";

const good = {
  "privacy-2027-01": {
    document: "privacy notice",
    path: "/privacy",
    takesEffect: "2027-01-01",
    changes: ["We now keep sign-in records for 12 months, not 6."],
  },
};

const withEntry = (entry: Record<string, unknown>) => ({
  "privacy-2027-01": { ...good["privacy-2027-01"], ...entry },
});

describe("parseChangeNotices", () => {
  it("parses the registry osn-api ships", () => {
    expect(() => parseChangeNotices(shipped)).not.toThrow();
  });

  it("reads a good entry, and its day as a UTC midnight", () => {
    const notices = parseChangeNotices(good);
    const notice = notices.get("privacy-2027-01");
    expect(notice).toEqual(good["privacy-2027-01"]);
    expect(takesEffectSeconds(notice!)).toBe(1_798_761_600);
  });

  it.each([
    ["1000-01-01", -30_610_224_000],
    ["1900-03-01", -2_203_891_200],
    ["2000-02-29", 951_782_400],
    ["2024-02-29", 1_709_164_800],
    ["2027-03-01", 1_803_859_200],
    ["2027-04-01", 1_806_537_600],
    ["2027-05-01", 1_809_129_600],
    ["2027-06-01", 1_811_808_000],
    ["2027-07-01", 1_814_400_000],
    ["2027-08-01", 1_817_078_400],
    ["2027-09-01", 1_819_756_800],
    ["2027-10-01", 1_822_348_800],
    ["2027-11-01", 1_825_027_200],
    ["2027-12-01", 1_827_619_200],
    ["2027-12-31", 1_830_211_200],
    ["2028-02-29", 1_835_395_200],
  ])("reads %s as the UTC midnight %d", (takesEffect, seconds) => {
    const notice = parseChangeNotices(withEntry({ takesEffect })).get("privacy-2027-01")!;
    expect(takesEffectSeconds(notice)).toBe(seconds);
  });

  it("accepts each field at its cap", () => {
    const atCap = withEntry({
      document: `a${" b".repeat(19)}c`,
      path: `/${"a".repeat(63)}`,
      changes: Array.from({ length: 8 }, () => "a".repeat(300)),
    });
    expect(`a${" b".repeat(19)}c`).toHaveLength(40);
    expect(() => parseChangeNotices(atCap)).not.toThrow();
    expect(() => parseChangeNotices({ ["a".repeat(63)]: good["privacy-2027-01"] })).not.toThrow();
  });

  it("names the notice and the field in what it refuses", () => {
    expect(() => parseChangeNotices(withEntry({ path: "privacy" }))).toThrow(
      "change-notice registry: privacy-2027-01.path",
    );
  });

  it.each([
    ["not an object", []],
    ["null", null],
    ["an entry that is not an object", { "privacy-2027-01": "x" }],
    ["an id with a capital", { Privacy: good["privacy-2027-01"] }],
    ["an id with a slash", { "privacy/2027": good["privacy-2027-01"] }],
    ["an id starting with a dash", { "-privacy": good["privacy-2027-01"] }],
    ["an id of 64 characters", { ["a".repeat(64)]: good["privacy-2027-01"] }],
    ["a document with a capital", withEntry({ document: "Privacy notice" })],
    ["an empty document", withEntry({ document: "" })],
    ["a document of 41 characters", withEntry({ document: "a".repeat(41) })],
    ["a path with no leading slash", withEntry({ path: "privacy" })],
    ["a path to another host", withEntry({ path: "//evil.example/privacy" })],
    ["a path with a query", withEntry({ path: "/privacy?x=1" })],
    ["a path of 65 characters", withEntry({ path: `/${"a".repeat(64)}` })],
    ["a day in another format", withEntry({ takesEffect: "1 January 2027" })],
    ["a day that does not exist", withEntry({ takesEffect: "2027-02-30" })],
    ["29 February of a common year", withEntry({ takesEffect: "2023-02-29" })],
    ["29 February of a century not divisible by 400", withEntry({ takesEffect: "1900-02-29" })],
    ["29 February 2100", withEntry({ takesEffect: "2100-02-29" })],
    ["31 April", withEntry({ takesEffect: "2027-04-31" })],
    ["31 June", withEntry({ takesEffect: "2027-06-31" })],
    ["31 September", withEntry({ takesEffect: "2027-09-31" })],
    ["31 November", withEntry({ takesEffect: "2027-11-31" })],
    ["a year below 1000", withEntry({ takesEffect: "0999-12-31" })],
    ["month 13", withEntry({ takesEffect: "2027-13-01" })],
    ["month 0", withEntry({ takesEffect: "2027-00-10" })],
    ["day 0", withEntry({ takesEffect: "2027-01-00" })],
    ["no change line", withEntry({ changes: [] })],
    ["nine change lines", withEntry({ changes: Array.from({ length: 9 }, () => "A change.") })],
    ["a change line with a break", withEntry({ changes: ["One\nTwo"] })],
    ["an empty change line", withEntry({ changes: [""] })],
    ["a change line of 301 characters", withEntry({ changes: ["a".repeat(301)] })],
    ["a change line that is not text", withEntry({ changes: [42] })],
    ["a field the registry does not know", withEntry({ subject: "Hello" })],
    ["a missing field", { "privacy-2027-01": { document: "privacy notice", path: "/privacy" } }],
  ])("refuses %s", (_, value) => {
    expect(() => parseChangeNotices(value)).toThrow(/change-notice registry/);
  });
});

describe("noticeDigest", () => {
  it("names exactly the words of one notice", async () => {
    const notice = parseChangeNotices(good).get("privacy-2027-01")!;
    const digest = await noticeDigest(notice);
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
    expect(await noticeDigest({ ...notice })).toBe(digest);
    for (const changed of [
      { ...notice, document: "terms" },
      { ...notice, path: "/terms" },
      { ...notice, takesEffect: "2027-01-02" },
      { ...notice, changes: [...notice.changes, "Another change."] },
      { ...notice, changes: ["We now keep sign-in records for 12 months, not 7."] },
    ]) {
      expect(await noticeDigest(changed)).not.toBe(digest);
    }
  });

  it("hashes the same bytes from commit to commit", async () => {
    const notice = parseChangeNotices(good).get("privacy-2027-01")!;
    expect(await noticeDigest(notice)).toBe(
      "009fd4e8e59540528ef481823619d66f8704ff081099112a7401a4875c789c18",
    );
  });
});
