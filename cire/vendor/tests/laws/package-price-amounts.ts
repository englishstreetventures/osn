import { type Currency, DECIMALS, LIMIT } from "./package-price-model";
import { seeded } from "./seeded";

/** Amounts whose hundredth and thousandth no binary fraction holds, up to the limit. */
export const NOT_EXACT_IN_BINARY = [
  1, 7, 29, 57, 58, 435, 1005, 1015, 2677, 100_005, 120_005, 899_999_999, 4_503_599_627_371,
  8_999_999_999_997, 8_999_999_999_999,
];

/** An amount from 0 to the limit, as often short as long. */
export const drawnAmount = (int: (below: number) => number): number =>
  Math.min(LIMIT, int(10 ** (1 + int(13))) + int(2));

const around = (minor: number) => [minor - 2, minor - 1, minor, minor + 1, minor + 2];

/**
 * The amounts each law is tried on: the first thousand, both ends, each side of
 * every power of ten and of two and of whole amounts near the limit, the ones
 * above, and a wide draw from a fixed seed.
 */
export function amounts(currency: Currency): number[] {
  const { int } = seeded(9000 + DECIMALS[currency]);
  const one = 10 ** DECIMALS[currency];
  const edges = [
    ...Array.from({ length: 14 }, (_, power) => 10 ** power),
    ...Array.from({ length: 44 }, (_, power) => 2 ** power),
    ...[1, 2, 3, 999, 1000, 123_456].flatMap((whole) => [whole * one, LIMIT - whole * one]),
    LIMIT / 2,
    LIMIT,
  ].flatMap(around);
  return [
    ...Array.from({ length: 1000 }, (_, minor) => minor),
    ...edges.filter((minor) => minor >= 0 && minor <= LIMIT),
    ...NOT_EXACT_IN_BINARY,
    ...Array.from({ length: 5000 }, () => drawnAmount(int)),
    ...Array.from({ length: 1000 }, () => LIMIT - int(1_000_000)),
  ];
}
