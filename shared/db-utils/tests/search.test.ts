import { describe, it, expect } from "vitest";

import {
  escapeLike,
  handlePrefixRange,
  joinTokens,
  likeContains,
  normaliseHandleQuery,
  hasScanworthyToken,
  tokenContentLength,
  tokeniseQuery,
  tokensPrefixName,
} from "../src/search";

describe("normaliseHandleQuery", () => {
  it("trims BEFORE stripping the sigil", () => {
    expect(normaliseHandleQuery(" @alice")).toBe("alice");
    expect(normaliseHandleQuery("  @Alice  ")).toBe("alice");
  });

  it("folds repeated sigils", () => {
    expect(normaliseHandleQuery("@@alice")).toBe("alice");
  });

  it("only strips LEADING sigils", () => {
    expect(normaliseHandleQuery("al@ice")).toBe("al@ice");
  });

  it("returns an empty string for blank or sigil-only input", () => {
    expect(normaliseHandleQuery("")).toBe("");
    expect(normaliseHandleQuery("   ")).toBe("");
    expect(normaliseHandleQuery("@")).toBe("");
  });
});

describe("escapeLike", () => {
  it("leaves ordinary text untouched", () => {
    expect(escapeLike("alice")).toBe("alice");
  });
});

describe("handlePrefixRange", () => {
  it("returns null for a query that cannot prefix any handle", () => {
    expect(handlePrefixRange("")).toBeNull();
    expect(handlePrefixRange("Alice")).toBeNull();
    expect(handlePrefixRange("al ice")).toBeNull();
    expect(handlePrefixRange("al%")).toBeNull();
    expect(handlePrefixRange("ali.ce")).toBeNull();
    expect(handlePrefixRange("émile")).toBeNull();
  });
});

describe("tokeniseQuery", () => {
  it("splits on whitespace and punctuation", () => {
    expect(tokeniseQuery("john smith")).toEqual(["john", "smith"]);
    expect(tokeniseQuery("  john   smith  ")).toEqual(["john", "smith"]);
    expect(tokeniseQuery("smith-jones")).toEqual(["smith", "jones"]);
    expect(tokeniseQuery("o'brien")).toEqual(["o", "brien"]);
    expect(tokeniseQuery("acme inc.")).toEqual(["acme", "inc"]);
  });

  it("keeps every LIKE metacharacter, because escapeLike must still see them", () => {
    expect(tokeniseQuery("a%b")).toEqual(["a%b"]);
    expect(tokeniseQuery("a\\b")).toEqual(["a\\b"]);
    expect(likeContains(tokeniseQuery("a%b")[0]!)).toBe("%a\\%b%");
  });

  it("splits on ordinary punctuation, which is not a metacharacter", () => {
    expect(tokeniseQuery("smith, john")).toEqual(["smith", "john"]);
    expect(tokeniseQuery("a.b")).toEqual(["a", "b"]);
  });

  it("is unicode-aware", () => {
    expect(tokeniseQuery("zoë müller")).toEqual(["zoë", "müller"]);
    expect(tokeniseQuery("日本 太郎")).toEqual(["日本", "太郎"]);
  });
});

describe("tokenContentLength", () => {
  it("counts what was typed, not what was typed into", () => {
    expect(tokenContentLength(tokeniseQuery("a b"))).toBe(2);
    expect(tokenContentLength(tokeniseQuery("a."))).toBe(1);
    expect(tokenContentLength(tokeniseQuery("john smith"))).toBe(9);
    expect(tokenContentLength([])).toBe(0);
  });
});

describe("hasScanworthyToken", () => {
  it("passes a query carrying one real term, even beside short ones", () => {
    expect(hasScanworthyToken(tokeniseQuery("j smith"), 3)).toBe(true);
    expect(hasScanworthyToken(tokeniseQuery("smith"), 3)).toBe(true);
  });

  it("blocks a query that is only short tokens", () => {
    expect(hasScanworthyToken(tokeniseQuery("a b c"), 3)).toBe(false);
    expect(hasScanworthyToken(tokeniseQuery("a a"), 3)).toBe(false);
    expect(hasScanworthyToken(tokeniseQuery("ab"), 3)).toBe(false);
    expect(hasScanworthyToken([], 3)).toBe(false);
  });

  it("passes a Latin token exactly as long as the minimum", () => {
    expect(hasScanworthyToken(tokeniseQuery("abc"), 3)).toBe(true);
  });

  it("clears dense scripts at two characters", () => {
    expect(hasScanworthyToken(tokeniseQuery("日本 太郎"), 3)).toBe(true);
    expect(hasScanworthyToken(tokeniseQuery("太郎"), 3)).toBe(true);
    expect(hasScanworthyToken(tokeniseQuery("김민"), 3)).toBe(true);
    expect(hasScanworthyToken(tokeniseQuery("たろ"), 3)).toBe(true);
    expect(hasScanworthyToken(tokeniseQuery("本"), 3)).toBe(false);
  });

  it("does not lower the bar for accented Latin", () => {
    expect(hasScanworthyToken(tokeniseQuery("mü"), 3)).toBe(false);
    expect(hasScanworthyToken(tokeniseQuery("müller"), 3)).toBe(true);
  });
});

describe("joinTokens", () => {
  it("composes into a prefix range a spaced query could not produce alone", () => {
    expect(handlePrefixRange("john smith")).toBeNull();
    expect(handlePrefixRange(joinTokens(tokeniseQuery("john smith")))).toEqual({
      lower: "johnsmith",
      upper: "johnsmiti",
    });
  });
});

describe("tokensPrefixName", () => {
  it("matches a token that is not the first", () => {
    expect(tokensPrefixName("Roberta Smith", ["smith"])).toBe(true);
    expect(tokensPrefixName("Roberta Smith", ["rob"])).toBe(true);
    expect(tokensPrefixName("Roberta Smith", ["rob", "smi"])).toBe(true);
    expect(tokensPrefixName("Roberta Smith", ["smi", "rob"])).toBe(true);
  });

  it("requires a prefix, not a substring", () => {
    expect(tokensPrefixName("Blacksmith Ltd", ["smith"])).toBe(false);
    expect(tokensPrefixName("Blacksmith Ltd", ["black"])).toBe(true);
  });

  it("requires every query token to land", () => {
    expect(tokensPrefixName("Roberta Smith", ["rob", "zed"])).toBe(false);
  });

  it("is case-insensitive and splits the name like the query", () => {
    expect(tokensPrefixName("ROBERTA SMITH-JONES", ["jones"])).toBe(true);
    expect(tokensPrefixName("O'Brien", ["brien"])).toBe(true);
  });

  it("matches a duplicated token against the same word", () => {
    expect(tokensPrefixName("Jo", ["jo", "jo"])).toBe(true);
  });

  it("splits punctuation on both sides, not just the name", () => {
    expect(tokensPrefixName("Smith-Jones", ["smith-jones"])).toBe(true);
    expect(tokensPrefixName("O'Brien", ["o'bri"])).toBe(true);
  });

  it("is false for an absent name or an empty token list", () => {
    expect(tokensPrefixName(null, ["rob"])).toBe(false);
    expect(tokensPrefixName(undefined, ["rob"])).toBe(false);
    expect(tokensPrefixName("Roberta Smith", [])).toBe(false);
    expect(tokensPrefixName("!!!", ["rob"])).toBe(false);
  });
});
