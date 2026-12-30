/**
 * How many decimals ISO 4217 gives each currency that is not on two, from the
 * minor units of "list one" as SIX published it on 2026-09-17 (`list-one.xml`
 * on six-group.com). Funds, metals and test codes are left out.
 */
export const ISO_4217_NOT_ON_TWO: Readonly<Record<string, 0 | 3>> = {
  BHD: 3,
  BIF: 0,
  CLP: 0,
  DJF: 0,
  GNF: 0,
  IQD: 3,
  ISK: 0,
  JOD: 3,
  JPY: 0,
  KMF: 0,
  KRW: 0,
  KWD: 3,
  LYD: 3,
  OMR: 3,
  PYG: 0,
  RWF: 0,
  TND: 3,
  UGX: 0,
  VND: 0,
  VUV: 0,
  XAF: 0,
  XOF: 0,
  XPF: 0,
};
