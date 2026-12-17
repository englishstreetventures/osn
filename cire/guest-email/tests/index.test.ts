import { describe, expect, it } from "bun:test";

import {
  ACCOUNT_EMAIL_NOTICE,
  GUEST_EMAIL_CONSENT,
  guestMailbox,
  isValidGuestEmail,
  MAX_GUEST_EMAIL_LENGTH,
  ORGANISER_EMAIL_ATTESTATION,
  parseGuestEmail,
} from "../src/index";

describe("isValidGuestEmail refuses", () => {
  it("an address with no @", () => {
    expect(isValidGuestEmail("ada.example.com")).toBe(false);
  });

  it("an address with two @", () => {
    expect(isValidGuestEmail("ada@home.example@example.com")).toBe(false);
  });

  it("an empty local part", () => {
    expect(isValidGuestEmail("@example.com")).toBe(false);
  });

  it("an empty domain", () => {
    expect(isValidGuestEmail("ada@")).toBe(false);
  });

  it("a domain without a dot", () => {
    expect(isValidGuestEmail("ada@localhost")).toBe(false);
  });

  it("whitespace inside the address", () => {
    expect(isValidGuestEmail("ada lovelace@example.com")).toBe(false);
    expect(isValidGuestEmail("ada@exam\tple.com")).toBe(false);
  });

  it("an address longer than 254 characters, and not one of exactly 254", () => {
    const of = (length: number) => {
      const domain = `${"d".repeat(length - "ada@".length - ".com".length)}.com`;
      return `ada@${domain}`;
    };
    expect(of(MAX_GUEST_EMAIL_LENGTH).length).toBe(254);
    expect(isValidGuestEmail(of(MAX_GUEST_EMAIL_LENGTH))).toBe(true);
    expect(isValidGuestEmail(of(MAX_GUEST_EMAIL_LENGTH + 1))).toBe(false);
  });

  it("a local part longer than 64 characters", () => {
    expect(isValidGuestEmail(`${"a".repeat(65)}@example.com`)).toBe(false);
    expect(isValidGuestEmail(`${"a".repeat(64)}@example.com`)).toBe(true);
  });

  it("a control character", () => {
    expect(isValidGuestEmail("ada\u0000@example.com")).toBe(false);
    expect(isValidGuestEmail("ada@example.com\u007f")).toBe(false);
  });

  it("a list of addresses", () => {
    expect(isValidGuestEmail("ada@example.com,bo@example.com")).toBe(false);
    expect(isValidGuestEmail("ada@example.com;bo@example.com")).toBe(false);
  });

  it("a display-name form", () => {
    expect(isValidGuestEmail("Ada <ada@example.com>")).toBe(false);
    expect(isValidGuestEmail('"Ada" ada@example.com')).toBe(false);
  });

  it("a domain with an empty label", () => {
    expect(isValidGuestEmail("ada@example..com")).toBe(false);
    expect(isValidGuestEmail("ada@.example.com")).toBe(false);
    expect(isValidGuestEmail("ada@example.com.")).toBe(false);
  });

  it.each([
    [".ada"],
    ["ada."],
    ["a..da"],
    ["."],
    [".."],
    [".+wedding"],
    ["ada.+wedding"],
    ["a..da+wedding"],
    ["ada+.wedding"],
    ["ada+wedding."],
    ["ada+a..b"],
    ["ada+."],
    ["ada+.."],
    ["+.wedding"],
    ["ada+one.+two"],
    ["ada+one+.two"],
  ])("a stray dot in the name or in a tag: %s", (local) => {
    expect(isValidGuestEmail(`${local}@example.com`)).toBe(false);
  });
});

describe("isValidGuestEmail admits", () => {
  it.each([
    ["a.d.a@example.com"],
    ["a.d.a+w.e.d@example.com"],
    ["ada+wedding+more@example.com"],
    ["ada+@example.com"],
    ["+wedding@example.com"],
    ["!#$%&'*/=?^_`{|}~-@example.com"],
  ])("%s", (address) => {
    expect(isValidGuestEmail(address)).toBe(true);
  });
});

describe("parseGuestEmail refuses anything outside printable ASCII", () => {
  it("a zero-width space", () => {
    expect(parseGuestEmail("ada\u200b@example.com")).toBeNull();
  });

  it("a right-to-left override", () => {
    expect(parseGuestEmail("ada@\u202emoc.elpmaxe")).toBeNull();
  });

  it("a bidi isolate", () => {
    for (const isolate of ["\u2066", "\u2067", "\u2068", "\u2069"]) {
      expect(parseGuestEmail(`ada${isolate}@example.com`)).toBeNull();
    }
  });

  it("a soft hyphen", () => {
    expect(parseGuestEmail("ada@exam\u00adple.com")).toBeNull();
  });

  it("a C1 control character", () => {
    expect(parseGuestEmail("ada\u0080@example.com")).toBeNull();
    expect(parseGuestEmail("ada@example.com\u009f")).toBeNull();
  });

  it("a no-break space inside the address", () => {
    expect(parseGuestEmail("ada\u00a0lovelace@example.com")).toBeNull();
  });

  it("an accented letter, composed or decomposed", () => {
    expect(parseGuestEmail("andr\u00e9@example.com")).toBeNull();
    expect(parseGuestEmail("andre\u0301@example.com")).toBeNull();
  });

  it("a domain in Unicode, while its xn-- form stays valid", () => {
    expect(parseGuestEmail("anna@m\u00fcller.de")).toBeNull();
    expect(parseGuestEmail("anna@xn--mller-kva.de")).toBe("anna@xn--mller-kva.de");
  });

  it("a local part outside ASCII", () => {
    expect(parseGuestEmail("\u5c71\u7530@example.com")).toBeNull();
  });

  it("a fullwidth at sign", () => {
    expect(parseGuestEmail("ada\uff20example.com")).toBeNull();
    expect(parseGuestEmail("ada\uff20home@example.com")).toBeNull();
  });
});

describe("parseGuestEmail", () => {
  it("answers the stored form for a valid address and null for anything else", () => {
    expect(parseGuestEmail(" Ada@Example.com ")).toBe("ada@example.com");
    expect(parseGuestEmail("not an address")).toBeNull();
    expect(parseGuestEmail("")).toBeNull();
  });
});

describe("the consent wordings", () => {
  it("pins the guest's consent to its version", () => {
    expect(GUEST_EMAIL_CONSENT.version).toBe("guest-email-2026-10-21");
    expect(GUEST_EMAIL_CONSENT.text).toBe(
      "I’d like emails about this wedding from my hosts, sent through Cire to this address. I can remove it here at any time.",
    );
  });

  it("pins the organiser's attestation to its version", () => {
    expect(ORGANISER_EMAIL_ATTESTATION.version).toBe("organiser-email-2026-10-21");
    expect(ORGANISER_EMAIL_ATTESTATION.text).toBe(
      "I confirm each guest whose email address I’m adding or changing agreed to get emails about this wedding, and I’ll share Cire’s guest privacy notice with them.",
    );
  });

  it("pins the account-email notice to its version", () => {
    expect(ACCOUNT_EMAIL_NOTICE.version).toBe("account-email-2026-12-15");
    expect(ACCOUNT_EMAIL_NOTICE.text).toBe(
      "Once linked, this wedding’s emails go to your musubi account’s email address instead of any address saved on this invite.",
    );
  });

  it("never lets the versions be confused", () => {
    expect(ACCOUNT_EMAIL_NOTICE.version.startsWith("account-")).toBe(true);
    expect(GUEST_EMAIL_CONSENT.version).not.toBe(ORGANISER_EMAIL_ATTESTATION.version);
    expect(GUEST_EMAIL_CONSENT.version.startsWith("guest-")).toBe(true);
    expect(ORGANISER_EMAIL_ATTESTATION.version.startsWith("organiser-")).toBe(true);
  });
});

describe("guestMailbox", () => {
  it.each([
    ["ada@example.test", "ada@example.test"],
    ["ada+wedding@example.test", "ada+wedding@example.test"],
    ["a.d.a@example.test", "a.d.a@example.test"],
    ["ada+wedding@outlook.com", "ada@outlook.com"],
    ["ada+a+b@proton.me", "ada@proton.me"],
    ["a.d.a+x@hotmail.com", "a.d.a@hotmail.com"],
    ["ada+x@live.com", "ada@live.com"],
    ["ada+x@fastmail.com", "ada@fastmail.com"],
    ["ada+x@protonmail.com", "ada@protonmail.com"],
    ["ada+x@outlook.co.uk", "ada+x@outlook.co.uk"],
    ["a.d.a+x@gmail.com", "ada@gmail.com"],
    ["a.da@googlemail.com", "ada@gmail.com"],
    ["a.da@mail.gmail.com", "a.da@mail.gmail.com"],
    ["+tag@fastmail.com", "+tag@fastmail.com"],
    ["..@gmail.com", "..@gmail.com"],
  ])("reads %s as %s", (address, mailbox) => {
    expect(guestMailbox(address)).toBe(mailbox);
  });
});
