import { describe, expect, it } from "bun:test";

import { namesGuest } from "../../src/lib/guest-name-match";

const guest = (firstName: string, lastName = "", nickname: string | null = null) => ({
  firstName,
  lastName,
  nickname,
});

describe("namesGuest", () => {
  it.each([
    ["a precomposed accent against its parts", "Zoë", guest("Zoë")],
    ["a name with no Latin letters", "अनिकेत चव्हाण", guest("अनिकेत", "चव्हाण")],
    ["a name typed full width", "Ｚｏｅ", guest("Zoe")],
    ["a guest whose whole name is in the first field", "Ada Lovelace", guest("Ada Lovelace")],
    ["a hyphen and an apostrophe", "Anne Marie ODonnell", guest("Anne-Marie", "O’Donnell")],
  ])("matches %s", (_, displayName, named) => {
    expect(namesGuest(displayName, named)).toBe(true);
  });

  it.each([
    ["names that differ only in their vowel signs", "रम", guest("राम")],
    ["two people with one last name", "Bo Sampleton", guest("Cleo", "Sampleton")],
    ["a guest with no name to compare", "Ada", guest("—", "")],
    ["an empty name against an empty nickname", "", guest("Ada", "", "")],
    ["a last name against an empty nickname", "Sampleton", guest("Cleo", "Sampleton", " ")],
  ])("does not match %s", (_, displayName, named) => {
    expect(namesGuest(displayName, named)).toBe(false);
  });
});
