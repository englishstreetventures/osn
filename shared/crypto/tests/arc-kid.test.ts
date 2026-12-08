import { afterEach, describe, expect, it, vi } from "vitest";

import {
  checkArcKid,
  holdsArcKidKey,
  mintArcKid,
  readArcKeyAsk,
  type ArcKidSecrets,
} from "../src/arc-kid";

/** `OSN_ARC_KID_SECRET`'s stand-in: the secret held for the key-id MAC alone. */
const KID = "kid-secret-kid-secret-kid-secret-kid";
/** `INTERNAL_SERVICE_SECRET`'s stand-in: the value no key-id MAC is keyed from. */
const SERVICE = "test-internal-secret-of-32-chars!";

const NONE: ArcKidSecrets = { kidSecret: undefined };
const HOLDS: ArcKidSecrets = { kidSecret: KID };

afterEach(() => vi.restoreAllMocks());
const NOW = 1_900_000_000;

/**
 * Kids an osn-api isolate minted, expiring at `NOW + 60`, before osn-api put
 * one MAC in each: holding {@link KID} and {@link SERVICE}, the kid secret's
 * MAC then the service secret's; and holding {@link SERVICE} alone. Written
 * out rather than minted, since nothing mints either shape now.
 */
const OLD_BOTH =
  "86ec8a18-2895-4566-a67a-02f256a242f0.1900000060.OKh2FpyHJrAYfpOxKMRlLh.ery7Q97LAdKFa_XjZjMpfL";
const OLD_SERVICE_ONLY = "5d33f2c0-4ff9-467d-8289-0f9ffb1cb9ea.1900000060.M4M5PDIuGH3UEXOQ-yoOOy";

/** Whether `kid` passes the check, whatever the app then looks it up by. */
const passes = async (kid: string, secrets: ArcKidSecrets, nowSec: number): Promise<boolean> =>
  (await checkArcKid(kid, secrets, nowSec)) !== null;

/** `kid` with part `index` replaced by 22 base64url characters no secret keyed. */
const swap = (kid: string, index: 2 | 3) => {
  const parts = kid.split(".");
  parts[index] = "Z".repeat(22);
  return parts.join(".");
};

describe("ARC key ids that carry their expiry and a MAC", () => {
  it("a kid minted under the kid secret has one MAC and passes the same holder's check until its expiry", async () => {
    const kid = await mintArcKid(HOLDS, NOW + 60);
    expect(kid.split(".")).toHaveLength(3);
    expect(await passes(kid, HOLDS, NOW)).toBe(true);
    expect(await passes(kid, HOLDS, NOW + 59)).toBe(true);
  });

  it("refuses a kid whose expiry has passed", async () => {
    const kid = await mintArcKid(HOLDS, NOW + 60);
    expect(await passes(kid, HOLDS, NOW + 60)).toBe(false);
  });

  it.each([
    ["another value of the kid secret", "another-secret-also-of-32-characters"],
    ["the service secret's value", SERVICE],
  ])("refuses a kid minted under %s", async (_label, other) => {
    expect(await passes(await mintArcKid({ kidSecret: other }, NOW + 60), HOLDS, NOW)).toBe(false);
  });

  it("refuses a kid whose expiry was raised after minting", async () => {
    const [uuid, , ...macs] = (await mintArcKid(HOLDS, NOW + 60)).split(".");
    expect(await passes([uuid, NOW + 6000, ...macs].join("."), HOLDS, NOW)).toBe(false);
  });

  it.each([
    ["no MAC", (kid: string) => kid.split(".").slice(0, 2).join(".")],
    ["a random kid", () => crypto.randomUUID()],
    ["an empty kid", () => ""],
    ["a non-numeric expiry", (kid: string) => kid.replace(/\.\d+\./, ".soon.")],
    ["a MAC part of the wrong length", (kid: string) => `${kid}.x`],
    [
      "a MAC part one character short beside a valid one",
      (kid: string) => `${kid}.${"A".repeat(21)}`,
    ],
    [
      "five parts built from valid ones",
      (kid: string) => {
        const mac = kid.split(".")[2];
        return `${kid}.${mac}.${mac}`;
      },
    ],
  ])("refuses %s", async (_label, alter) => {
    const kid = await mintArcKid(HOLDS, NOW + 60);
    expect(await passes(alter(kid), HOLDS, NOW)).toBe(false);
  });

  it("mints a kid with no MAC when there is no secret, and the check then passes anything", async () => {
    const kid = await mintArcKid(NONE, NOW + 60);
    expect(kid.split(".")).toHaveLength(2);
    expect(await passes(kid, NONE, NOW)).toBe(true);
    expect(await passes("anything", NONE, NOW)).toBe(true);
  });

  it("a checker holding the secret refuses a kid minted without it", async () => {
    expect(await passes(await mintArcKid(NONE, NOW + 60), HOLDS, NOW)).toBe(false);
  });

  it("never keys the MAC with a kid secret shorter than 32 characters, on either side", async () => {
    const short = { kidSecret: "k".repeat(31) };
    const kid = await mintArcKid(short, NOW + 60);
    expect(kid.split(".")).toHaveLength(2);
    expect(await passes(kid, short, NOW)).toBe(true);
    expect(await passes("anything", short, NOW)).toBe(true);
    expect(await passes(kid, HOLDS, NOW)).toBe(false);
    const long = { kidSecret: "k".repeat(32) };
    expect((await mintArcKid(long, NOW + 60)).split(".")).toHaveLength(3);
  });
});

/**
 * osn-api and the apps deploy in either order, so a kid osn-api minted with
 * two MACs, the kid secret's and the service secret's, still passes on the
 * kid secret's alone, and one with the service secret's alone passes nowhere.
 */
describe("key ids an osn-api minted with the service secret's MAC", () => {
  it("passes a 4-part kid on its kid-secret MAC, in either slot, until its expiry", async () => {
    const [uuid, expiry, first, second] = OLD_BOTH.split(".") as [string, string, string, string];
    expect(await passes(OLD_BOTH, HOLDS, NOW)).toBe(true);
    expect(await passes([uuid, expiry, second, first].join("."), HOLDS, NOW)).toBe(true);
    expect(await passes(OLD_BOTH, HOLDS, NOW + 60)).toBe(false);
  });

  it("refuses a 4-part kid once its kid-secret MAC is replaced: the service secret's never passes", async () => {
    expect(await passes(swap(OLD_BOTH, 2), HOLDS, NOW)).toBe(false);
  });

  it("refuses a kid minted under the service secret alone, even where the kid secret holds that value", async () => {
    expect(await passes(OLD_SERVICE_ONLY, HOLDS, NOW)).toBe(false);
    expect(await passes(OLD_SERVICE_ONLY, { kidSecret: SERVICE }, NOW)).toBe(false);
  });
});

/**
 * What a key id that passes may be looked up by. A 4-part kid carries a MAC
 * part the app did not verify, and anyone can replace that part; the lookup
 * must not depend on it, or every altered copy would be a new fetch.
 */
describe("what a kid that passes is looked up by", () => {
  it("an app looks a 4-part kid, and a copy with its unverified part replaced, up by the uuid and expiry", async () => {
    const [uuid, expiry] = OLD_BOTH.split(".");
    const real = await checkArcKid(OLD_BOTH, HOLDS, NOW);
    const copy = await checkArcKid(swap(OLD_BOTH, 3), HOLDS, NOW);
    expect(real?.id).toBe(`${uuid}.${expiry}`);
    expect(copy?.id).toBe(`${uuid}.${expiry}`);
  });

  it("a checked lookup names every published kid of that uuid and expiry, and no other", async () => {
    const [uuid, expiry, v2, v1] = OLD_BOTH.split(".") as [string, string, string, string];
    const lookup = await checkArcKid(OLD_BOTH, HOLDS, NOW);
    expect(lookup).not.toBeNull();
    for (const published of [OLD_BOTH, `${uuid}.${expiry}.${v1}`, `${uuid}.${expiry}.${v2}`]) {
      expect({ published, names: lookup?.names(published) }).toEqual({ published, names: true });
    }
    for (const published of [
      `${uuid}.${expiry}`,
      `${uuid}.${Number(expiry) + 1}.${v2}`,
      `${uuid}.${expiry}0.${v2}`,
      `${uuid}.${expiry.slice(0, -1)}.${v2}`,
      `${crypto.randomUUID()}.${expiry}.${v2}`,
      `${uuid}.${expiry}.${v2}.${v1}.${v1}`,
      `${uuid}${expiry}.${v2}`,
      `x${uuid}.${expiry}.${v2}`,
    ]) {
      expect({ published, names: lookup?.names(published) }).toEqual({ published, names: false });
    }
  });

  it("an app holding no secret checks nothing and looks the kid up exactly as sent", async () => {
    const lookup = await checkArcKid(OLD_BOTH, NONE, NOW);
    expect(lookup?.id).toBe(OLD_BOTH);
    expect(lookup?.names(OLD_BOTH)).toBe(true);
    expect(lookup?.names(swap(OLD_BOTH, 3))).toBe(false);
    expect((await checkArcKid("anything", NONE, NOW))?.id).toBe("anything");
  });
});

describe("the MAC key", () => {
  const encoder = new TextEncoder();
  const base64url = (bytes: ArrayBuffer) =>
    btoa(String.fromCharCode(...new Uint8Array(bytes)))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
  const macUnder = async (key: CryptoKey, uuid: string, expiry: string) =>
    base64url(
      await crypto.subtle.sign("HMAC", key, encoder.encode(`osn-arc-kid:${uuid}.${expiry}`)),
    ).slice(0, 22);
  // The derivation is a contract between osn-api and every app that checks
  // its kids, so its values are written out here rather than imported.
  const derivedKey = async (secret: string, info: string) =>
    crypto.subtle.deriveKey(
      {
        name: "HKDF",
        hash: "SHA-256",
        salt: encoder.encode("osn-arc-kid-salt"),
        info: encoder.encode(info),
      },
      await crypto.subtle.importKey("raw", encoder.encode(secret), "HKDF", false, ["deriveKey"]),
      { name: "HMAC", hash: "SHA-256", length: 256 },
      false,
      ["sign"],
    );
  const directKey = (secret: string) =>
    crypto.subtle.importKey(
      "raw",
      encoder.encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );

  it("is derived by HKDF-SHA-256 under info osn-arc-kid-mac-v2, never the secret itself", async () => {
    const kid = await mintArcKid(HOLDS, NOW + 60);
    const [uuid, expiry, mac] = kid.split(".") as [string, string, string];
    expect(mac).toBe(await macUnder(await derivedKey(KID, "osn-arc-kid-mac-v2"), uuid, expiry));
    expect(mac).not.toBe(await macUnder(await directKey(KID), uuid, expiry));
  });

  it("refuses a kid whose MAC is keyed with the secret itself", async () => {
    const uuid = crypto.randomUUID();
    const expiry = String(NOW + 60);
    const direct = await macUnder(await directKey(KID), uuid, expiry);
    expect(await passes(`${uuid}.${expiry}.${direct}`, HOLDS, NOW)).toBe(false);
    const derived = await macUnder(await derivedKey(KID, "osn-arc-kid-mac-v2"), uuid, expiry);
    expect(await passes(`${uuid}.${expiry}.${derived}`, HOLDS, NOW)).toBe(true);
  });

  it("drops a MAC key whose import failed, so the next kid imports it again", async () => {
    const secrets = { kidSecret: "a-secret-whose-first-import-fails" };
    const importKey = vi.spyOn(crypto.subtle, "importKey");
    importKey.mockRejectedValueOnce(new Error("import failed"));
    await expect(mintArcKid(secrets, NOW + 60)).rejects.toThrow("import failed");
    const kid = await mintArcKid(secrets, NOW + 60);
    expect(await passes(kid, secrets, NOW)).toBe(true);
  });
});

/**
 * What an app sends osn-api to ask for the key a kid names, and what osn-api
 * reads from that ask. osn-api answers an ask it cannot read with no key and
 * no read, and an app that checked a MAC caches that answer under the kid's
 * `<uuid>.<expiry>`: so an ask the app builds for a kid whose MAC verified
 * must always be one osn-api reads, whatever the other parts hold.
 */
describe("the ask for a key, and osn-api's reading of it", () => {
  const LIFE = 4 * 3_600 + 300;
  const junkParts = ["~".repeat(22), "!".repeat(22), `${"A".repeat(21)}\ud800`, "A".repeat(23), ""];

  // Each row: a kid that passes for an app holding the kid secret, and the
  // MAC slot it cannot verify (a 4th part added when the kid has three).
  it.each([
    ["a kid osn-api mints now", "fresh", 3],
    ["a 4-part kid an earlier osn-api minted", "old", 3],
  ] as const)(
    "asks for %s with the uuid, the expiry and only well-formed MAC parts, whatever a part it cannot verify holds",
    async (_label, which, slot) => {
      const kid = which === "fresh" ? await mintArcKid(HOLDS, NOW + 60) : OLD_BOTH;
      const parts = kid.split(".");
      const [uuid, expiry] = parts as [string, string];
      let asked = 0;
      for (const junk of junkParts) {
        const copy = [...parts];
        copy[slot] = junk;
        const lookup = await checkArcKid(copy.join("."), HOLDS, NOW);
        if (!lookup) continue; // the app refused it before asking
        const kept = copy.slice(2).filter((part) => /^[A-Za-z0-9_-]{22}$/.test(part));
        expect(lookup.ask).toBe([uuid, expiry, ...kept].join("."));
        expect(lookup.ask).not.toContain(junk === "" ? ".." : junk);
        expect(readArcKeyAsk(lookup.ask, NOW, LIFE)).toBe(`${uuid}.${expiry}`);
        asked += 1;
      }
      // The three junk parts of 22 characters pass the app's length check.
      expect(asked).toBe(3);
      const real = await checkArcKid(kid, HOLDS, NOW);
      expect(real?.ask).toBe(kid);
      expect(readArcKeyAsk(kid, NOW, LIFE)).toBe(`${uuid}.${expiry}`);
    },
  );

  it("an app holding no secret asks with the kid as it came", async () => {
    for (const kid of ["anything", "a&b#c+d/e=f", OLD_BOTH, await mintArcKid(HOLDS, NOW + 60)]) {
      expect((await checkArcKid(kid, NONE, NOW))?.ask).toBe(kid);
    }
  });

  it("osn-api reads a kid of two, three or four parts whose expiry is ahead within a key's life", async () => {
    const uuid = crypto.randomUUID();
    const mac = "A".repeat(22);
    for (const ask of [
      `${uuid}.${NOW + 1}`,
      `${uuid}.${NOW + LIFE}.${mac}`,
      `${uuid}.${NOW + 60}.${mac}.${"-_".repeat(11)}`,
    ]) {
      expect({ ask, id: readArcKeyAsk(ask, NOW, LIFE) }).toEqual({
        ask,
        id: ask.split(".").slice(0, 2).join("."),
      });
    }
  });

  it("osn-api reads no ask osn-api could not have minted", () => {
    const uuid = crypto.randomUUID();
    const mac = "A".repeat(22);
    for (const ask of [
      "",
      uuid,
      `${uuid}.${NOW}`,
      `${uuid}.${NOW - 1}.${mac}`,
      `${uuid}.${NOW + LIFE + 1}.${mac}`,
      `${uuid.toUpperCase()}.${NOW + 60}.${mac}`,
      `${uuid.slice(1)}.${NOW + 60}.${mac}`,
      `x${uuid}.${NOW + 60}.${mac}`,
      `${uuid}.${NOW + 60}x.${mac}`,
      `${uuid}.0${NOW + 60}.${mac}`,
      `${uuid}.${NOW + 60}.${mac}.${mac}.${mac}`,
      `${uuid}.${NOW + 60}.${"~".repeat(22)}`,
      `${uuid}.${NOW + 60}.${"A".repeat(21)}`,
      `${uuid}.${NOW + 60}.${mac}.`,
      `${uuid}.${NOW + 60}.${"A".repeat(21)}\ud800`,
    ]) {
      expect({ ask, id: readArcKeyAsk(ask, NOW, LIFE) }).toEqual({ ask, id: null });
    }
  });

  it.each([
    ["no secret", NONE, false],
    ["the kid secret", HOLDS, true],
    ["a kid secret too short to key a MAC", { kidSecret: "s".repeat(31) }, false],
  ] as const)("holding %s, a Worker holds a MAC key: %s", (_label, secrets, holds) => {
    expect(holdsArcKidKey(secrets)).toBe(holds);
  });
});
