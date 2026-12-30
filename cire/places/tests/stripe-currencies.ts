/**
 * What https://docs.stripe.com/currencies said on 2026-12-30.
 *
 * `ZERO_DECIMAL` is its list of zero-decimal currencies. `SENT_WITH_TWO` are
 * the two on it that the page then says are still sent with two decimals, "where
 * the decimal amount is always 00": 5 ISK is 500. Any other currency is sent in
 * its ISO 4217 minor unit.
 */
export const ZERO_DECIMAL = "BIF CLP DJF GNF JPY KMF KRW MGA PYG RWF UGX VND VUV XAF XOF XPF".split(
  " ",
);
export const SENT_WITH_TWO = ["ISK", "UGX"];

/** The least Stripe charges, in whole units, from the same page. */
export const LEAST_CHARGE: Readonly<Record<string, number>> = {
  USD: 0.5,
  AED: 2,
  ARS: 0.5,
  AUD: 0.5,
  BRL: 0.5,
  CAD: 0.5,
  CHF: 0.5,
  COP: 0.5,
  CZK: 15,
  DKK: 2.5,
  EUR: 0.5,
  GBP: 0.3,
  HKD: 4,
  HUF: 175,
  IDR: 0.5,
  ILS: 0.5,
  INR: 0.5,
  JPY: 50,
  KRW: 50,
  MXN: 10,
  MYR: 2,
  NOK: 3,
  NZD: 0.5,
  PHP: 0.5,
  PLN: 2,
  RON: 2,
  RUB: 0.5,
  SEK: 3,
  SGD: 0.5,
  THB: 10,
  ZAR: 0.5,
};

/** The digits an amount sent for a card payment may have, from the same page. */
export const MOST_DIGITS = 12;

/** The Iranian rial, which the page's currency data names nowhere. */
export const NOT_CHARGED = ["IRR"];
