import { priceWords } from "@cire/places";
import { decimalsOf } from "@cire/places/amount";
import { afterEach, describe, expect, it } from "vitest";

import { amountText, readAmount } from "../../src/lib/package-amount";
import { browserThatGives, realBrowser } from "../test-support/browser-decimals";
import { amounts, drawnAmount, NOT_EXACT_IN_BINARY } from "./package-price-amounts";
import {
  type Currency,
  DECIMALS,
  LIMIT,
  modelDecimals,
  modelPrinted,
  modelRead,
  modelShown,
} from "./package-price-model";
import { seeded } from "./seeded";

const CURRENCIES = Object.keys(DECIMALS) as Currency[];
const BY_DECIMALS = [
  [0, "JPY"],
  [2, "AUD"],
  [3, "KWD"],
] as const;

const PROBLEMS = [
  [/^Write an amount, or choose/, "Missing"],
  [/^Write the amount like /, "NotPlain"],
  [/^Amounts in [A-Z]{3} have (?:no|up to \d) decimals/, "TooFine"],
  [/^That amount is too high\.$/, "TooHigh"],
] as const;

function codeRead(text: string, currency: Currency) {
  const read = readAmount(text, currency);
  if ("minor" in read) return read.minor;
  return PROBLEMS.find(([words]) => words.test(read.problem))?.[1] ?? read.problem;
}

const agreeOn = (text: string, currency: Currency) => {
  const stored = codeRead(text, currency);
  expect([text, currency, stored]).toEqual([text, currency, modelRead(text, currency)]);
  return stored;
};

function worthInWholeNumbers(text: string, decimals: number): bigint {
  const [whole = "", fraction = ""] = text.trim().split(".");
  return (
    BigInt(whole || "0") * 10n ** BigInt(decimals) +
    BigInt(fraction || "0") * 10n ** BigInt(decimals - fraction.length)
  );
}

function digitsIn(words: string): string {
  const [amount = "", ...others] = words.match(/\d[\d.,]*/g) ?? [];
  const whole = /^\d{1,3}(?:,\d{3})*(?:\.\d+)?$/.test(amount) && others.length === 0;
  return whole ? amount.replaceAll(",", "") : words;
}

const differing = <T>(items: readonly T[], answers: (item: T) => readonly [unknown, unknown]) =>
  items
    .map((item) => [item, ...answers(item)] as const)
    .filter(([, one, other]) => one !== other)
    .slice(0, 5);

afterEach(realBrowser);

it("the model and the code count each currency's decimals alike", () => {
  for (const currency of CURRENCIES) {
    expect([currency, decimalsOf(currency)]).toEqual([currency, DECIMALS[currency]]);
    expect([currency, modelDecimals(currency)]).toEqual([currency, DECIMALS[currency]]);
  }
});

describe("a typed price", () => {
  it.each([
    ["1200.50", "AUD", 120_050],
    ["1200.5", "AUD", 120_050],
    ["1200.05", "AUD", 120_005],
    ["0.29", "AUD", 29],
    ["1.005", "KWD", 1005],
    ["4.35", "AUD", 435],
    [".5", "AUD", 50],
    ["7.", "AUD", 700],
    ["007", "AUD", 700],
    ["0", "AUD", 0],
    ["1200", "JPY", 1200],
    ["1200.", "JPY", 1200],
    ["  12.5\t", "AUD", 1250],
    ["\u00a012.5\ufeff\n", "KWD", 12_500],
    ["90000000000", "AUD", LIMIT],
    ["90000000000.00", "ZZZ", LIMIT],
    ["9000000000", "KWD", LIMIT],
    ["9000000000000", "JPY", LIMIT],
    ["89999999999.99", "AUD", LIMIT - 1],
    ["8999999999.999", "KWD", LIMIT - 1],
    ["0000000000000000000000009.5", "AUD", 950],
  ] as const)("is stored as exactly the number typed: “%s” in %s", (text, currency, minor) => {
    expect(agreeOn(text, currency)).toBe(minor);
  });

  it.each([
    ["12.345", "AUD"],
    ["4.500", "EUR"],
    ["0.000", "AUD"],
    ["1.2345", "KWD"],
    ["1200.0", "JPY"],
    [".5", "JPY"],
    ["99999999999999999999.999", "AUD"],
  ] as const)(
    "with more decimals than its currency has is refused, never rounded: “%s” in %s",
    (text, currency) => {
      const known = currency === "EUR" ? "AUD" : currency;
      expect(agreeOn(text, known)).toBe("TooFine");
      expect(codeRead(text, currency as Currency)).toBe("TooFine");
    },
  );

  it.each([
    ["90000000000.01", "AUD"],
    ["90000000001", "AUD"],
    ["9000000000.001", "KWD"],
    ["9000000000001", "JPY"],
    ["9007199254740993", "JPY"],
    ["99999999999999999999999999", "AUD"],
    ["9".repeat(400), "JPY"],
  ] as const)("over the limit is refused, never lowered to it: “%s” in %s", (text, currency) => {
    expect(agreeOn(text, currency)).toBe("TooHigh");
  });

  it.each([
    ["", "Missing"],
    [" \n\u00a0", "Missing"],
    [".", "NotPlain"],
    ["1,200", "NotPlain"],
    ["1 200", "NotPlain"],
    ["1.2.3", "NotPlain"],
    ["1..2", "NotPlain"],
    ["-5", "NotPlain"],
    ["+5", "NotPlain"],
    ["1e3", "NotPlain"],
    ["0x10", "NotPlain"],
    ["$5", "NotPlain"],
    ["5 AUD", "NotPlain"],
    ["١٢", "NotPlain"],
    ["１２", "NotPlain"],
    ["12\u200b", "NotPlain"],
    ["Infinity", "NotPlain"],
    ["12\n34", "NotPlain"],
  ] as const)("is refused when it is no plain number: %j", (text, refusal) => {
    for (const currency of CURRENCIES) expect(agreeOn(text, currency)).toBe(refusal);
  });

  it("agrees with the model on plain amounts drawn from a fixed seed, and with whole-number arithmetic on each", () => {
    const { int, pick, chance } = seeded(3209);
    const digits = (length: number) => Array.from({ length }, () => int(10)).join("");
    const typed = Array.from({ length: 20_000 }, () => {
      const text = `${digits(int(15))}${chance(0.7) ? `.${digits(int(5))}` : ""}`;
      return [chance(0.1) ? ` ${text} ` : text, pick(CURRENCIES)] as const;
    });
    expect(
      differing(typed, ([text, currency]) => [codeRead(text, currency), modelRead(text, currency)]),
    ).toEqual([]);

    const stored = typed.filter(([text, currency]) => typeof codeRead(text, currency) === "number");
    expect(
      differing(stored, ([text, currency]) => [
        String(codeRead(text, currency)),
        String(worthInWholeNumbers(text, DECIMALS[currency])),
      ]),
    ).toEqual([]);

    const outcomes = typed.map(([text, currency]) => {
      const read = codeRead(text, currency);
      return typeof read === "number" ? "Stored" : read;
    });
    const often = [...new Set(outcomes)].filter(
      (one) => outcomes.filter((outcome) => outcome === one).length > 100,
    );
    expect(often.toSorted()).toEqual(["Missing", "NotPlain", "Stored", "TooFine", "TooHigh"]);
  });

  it("agrees with the model on any text drawn from a fixed seed", () => {
    const { int, pick } = seeded(92);
    const MARKS = [..."00123456789..  ,-+eE$", "\u00a0", "\n", "x", "٣"];
    const typed = Array.from(
      { length: 20_000 },
      () => [Array.from({ length: int(9) }, () => pick(MARKS)).join(""), pick(CURRENCIES)] as const,
    );
    expect(
      differing(typed, ([text, currency]) => [codeRead(text, currency), modelRead(text, currency)]),
    ).toEqual([]);
  });
});

describe("a stored price", () => {
  it.each(BY_DECIMALS)(
    "is shown in the form as the model shows it, and reads back as the same price, with %i decimals",
    (_decimals, currency) => {
      const tried = amounts(currency);
      expect(
        differing(tried, (minor) => [amountText(minor, currency), modelShown(minor, currency)]),
      ).toEqual([]);
      expect(
        differing(tried, (minor) => [codeRead(amountText(minor, currency), currency), minor]),
      ).toEqual([]);
    },
  );

  it.each(
    BY_DECIMALS.flatMap(([decimals, currency]) =>
      [0, 2].map((gives) => [decimals, currency, gives] as const),
    ),
  )(
    "is printed to a couple as the model prints it, with %i decimals (%s) in a browser that gives every currency %i",
    (decimals, currency, gives) => {
      browserThatGives(gives);
      const printed = new Map(
        amounts(currency).map((amountMinor) => [
          amountMinor,
          digitsIn(priceWords({ amountMinor, currency, kind: "fixed" })),
        ]),
      );
      const tried = [...printed.keys()];
      expect(
        differing(tried, (minor) => [printed.get(minor), modelPrinted(minor, currency)]),
      ).toEqual([]);
      expect(differing(tried, (minor) => [codeRead(printed.get(minor)!, currency), minor])).toEqual(
        [],
      );
      expect(
        differing(tried, (minor) => [printed.get(minor)!.split(".")[1]?.length ?? 0, decimals]),
      ).toEqual([]);
    },
  );

  it.each(["from", "per_person", "fixed"] as const)(
    "has the same digits beside its kind: %s",
    (kind) => {
      browserThatGives(2);
      for (const amountMinor of [0, 5, 120_050, LIMIT]) {
        expect(digitsIn(priceWords({ amountMinor, currency: "ZZZ", kind }))).toBe(
          modelPrinted(amountMinor, "ZZZ"),
        );
      }
    },
  );

  it("is never shown or printed like the price next to it, at either end of the range", () => {
    browserThatGives(0);
    for (const [, currency] of BY_DECIMALS) {
      for (const start of [0, 2 ** 42, LIMIT - 500]) {
        const next = Array.from({ length: 501 }, (_, step) => start + step);
        expect(new Set(next.map((minor) => amountText(minor, currency))).size).toBe(next.length);
        const printed = next.map((amountMinor) =>
          priceWords({ amountMinor, currency, kind: "fixed" }),
        );
        expect(new Set(printed).size).toBe(next.length);
      }
    }
  });

  it.each([
    [2, "AUD"],
    [3, "KWD"],
  ] as const)(
    "is tried where dividing by its currency's power of ten is not exact in binary, with %i decimals",
    (decimals, currency) => {
      const inexact = (minor: number) => minor % 5 ** decimals !== 0;
      expect(NOT_EXACT_IN_BINARY.every(inexact)).toBe(true);
      expect(amounts(currency).filter(inexact).length).toBeGreaterThan(5000);
    },
  );
});

describe("one text in two currencies", () => {
  it.each([
    ["1200", "AUD", 120_000, "JPY", 1200],
    ["1200", "JPY", 1200, "KWD", 1_200_000],
    ["1200.5", "AUD", 120_050, "KWD", 1_200_500],
    ["1200.50", "AUD", 120_050, "JPY", "TooFine"],
    ["9000000000.01", "AUD", 900_000_000_001, "KWD", "TooHigh"],
  ] as const)(
    "is the same number in both or is refused: “%s” in %s is %s, and in %s %s",
    (text, one, first, other, second) => {
      expect([agreeOn(text, one), agreeOn(text, other)]).toEqual([first, second]);
    },
  );

  it("is the same number in both for what the form shows of any price", () => {
    const { pick, int } = seeded(4217);
    const moved = Array.from({ length: 5000 }, () => {
      const [from, to] = [pick(CURRENCIES), pick(CURRENCIES)];
      const text = amountText(drawnAmount(int), from);
      return { text, from, to, before: codeRead(text, from), after: codeRead(text, to) };
    });
    expect(differing(moved, ({ text, to, after }) => [after, modelRead(text, to)])).toEqual([]);
    const taken = moved.filter(({ after }) => typeof after === "number");
    expect(taken.length).toBeGreaterThan(1500);
    expect(
      differing(taken, ({ from, to, before, after }) => [
        BigInt(after) * 10n ** BigInt(DECIMALS[from]),
        BigInt(before) * 10n ** BigInt(DECIMALS[to]),
      ]),
    ).toEqual([]);
  });
});
