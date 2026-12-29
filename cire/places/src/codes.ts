const COUNTRIES_BY_CURRENCY = {
  AED: "AE",
  AFN: "AF",
  ALL: "AL",
  AMD: "AM",
  AOA: "AO",
  ARS: "AR",
  AUD: "AU CC CX KI NF NR TV",
  AWG: "AW",
  AZN: "AZ",
  BAM: "BA",
  BBD: "BB",
  BDT: "BD",
  BHD: "BH",
  BIF: "BI",
  BMD: "BM",
  BND: "BN",
  BOB: "BO",
  BRL: "BR",
  BSD: "BS",
  BTN: "BT",
  BWP: "BW",
  BYN: "BY",
  BZD: "BZ",
  CAD: "CA",
  CDF: "CD",
  CHF: "CH LI",
  CLP: "CL",
  CNY: "CN",
  COP: "CO",
  CRC: "CR",
  CUP: "CU",
  CVE: "CV",
  CZK: "CZ",
  DJF: "DJ",
  DKK: "DK FO GL",
  DOP: "DO",
  DZD: "DZ",
  EGP: "EG",
  ERN: "ER",
  ETB: "ET",
  EUR: "AD AT AX BE BG BL CY DE EE ES FI FR GF GP GR HR IE IT LT LU LV MC ME MF MQ MT NL PM PT RE SI SK SM VA XK YT",
  FJD: "FJ",
  FKP: "FK",
  GBP: "GB GG IM JE",
  GEL: "GE",
  GHS: "GH",
  GIP: "GI",
  GMD: "GM",
  GNF: "GN",
  GTQ: "GT",
  GYD: "GY",
  HKD: "HK",
  HNL: "HN",
  HTG: "HT",
  HUF: "HU",
  IDR: "ID",
  ILS: "IL PS",
  INR: "IN",
  IQD: "IQ",
  IRR: "IR",
  ISK: "IS",
  JMD: "JM",
  JOD: "JO",
  JPY: "JP",
  KES: "KE",
  KGS: "KG",
  KHR: "KH",
  KMF: "KM",
  KPW: "KP",
  KRW: "KR",
  KWD: "KW",
  KYD: "KY",
  KZT: "KZ",
  LAK: "LA",
  LBP: "LB",
  LKR: "LK",
  LRD: "LR",
  LSL: "LS",
  LYD: "LY",
  MAD: "MA EH",
  MDL: "MD",
  MGA: "MG",
  MKD: "MK",
  MMK: "MM",
  MNT: "MN",
  MOP: "MO",
  MRU: "MR",
  MUR: "MU",
  MVR: "MV",
  MWK: "MW",
  MXN: "MX",
  MYR: "MY",
  MZN: "MZ",
  NAD: "NA",
  NGN: "NG",
  NIO: "NI",
  NOK: "NO SJ",
  NPR: "NP",
  NZD: "NZ CK NU PN TK",
  OMR: "OM",
  PAB: "PA",
  PEN: "PE",
  PGK: "PG",
  PHP: "PH",
  PKR: "PK",
  PLN: "PL",
  PYG: "PY",
  QAR: "QA",
  RON: "RO",
  RSD: "RS",
  RUB: "RU",
  RWF: "RW",
  SAR: "SA",
  SBD: "SB",
  SCR: "SC",
  SDG: "SD",
  SEK: "SE",
  SGD: "SG",
  SHP: "SH",
  SLE: "SL",
  SOS: "SO",
  SRD: "SR",
  SSP: "SS",
  STN: "ST",
  SYP: "SY",
  SZL: "SZ",
  THB: "TH",
  TJS: "TJ",
  TMT: "TM",
  TND: "TN",
  TOP: "TO",
  TRY: "TR",
  TTD: "TT",
  TWD: "TW",
  TZS: "TZ",
  UAH: "UA",
  UGX: "UG",
  USD: "US AS BQ EC FM GU MH MP PR PW SV TC TL VG VI",
  UYU: "UY",
  UZS: "UZ",
  VES: "VE",
  VND: "VN",
  VUV: "VU",
  WST: "WS",
  XAF: "CF CG CM GA GQ TD",
  XCD: "AG AI DM GD KN LC MS VC",
  XCG: "CW SX",
  XOF: "BF BJ CI GW ML NE SN TG",
  XPF: "NC PF WF",
  YER: "YE",
  ZAR: "ZA",
  ZMW: "ZM",
  ZWG: "ZW",
} as const;

const CURRENCIES_BESIDE_ANOTHER = ["SVC", "VED"];

const CURRENCIES_BY_DECIMALS = [
  [0, "BIF CLP DJF GNF ISK JPY KMF KRW PYG RWF UGX VND VUV XAF XOF XPF"],
  [
    2,
    "AED AFN ALL AMD AOA ARS AUD AWG AZN BAM BBD BDT BMD BND BOB BRL BSD BTN BWP BYN BZD CAD CDF CHF CNY COP CRC CUP CVE CZK DKK DOP DZD EGP ERN ETB EUR FJD FKP GBP GEL GHS GIP GMD GTQ GYD HKD HNL HTG HUF IDR ILS INR IRR JMD KES KGS KHR KPW KYD KZT LAK LBP LKR LRD LSL MAD MDL MGA MKD MMK MNT MOP MRU MUR MVR MWK MXN MYR MZN NAD NGN NIO NOK NPR NZD PAB PEN PGK PHP PKR PLN QAR RON RSD RUB SAR SBD SCR SDG SEK SGD SHP SLE SOS SRD SSP STN SVC SYP SZL THB TJS TMT TOP TRY TTD TWD TZS UAH USD UYU UZS VED VES WST XCD XCG YER ZAR ZMW ZWG",
  ],
  [3, "BHD IQD JOD KWD LYD OMR TND"],
] as const;

const DECIMALS_BY_CURRENCY: ReadonlyMap<string, number> = new Map(
  CURRENCIES_BY_DECIMALS.flatMap(([decimals, currencies]) =>
    currencies.split(" ").map((currency) => [currency, decimals] as const),
  ),
);

const COUNTRY_AND_CURRENCY = Object.entries(COUNTRIES_BY_CURRENCY).flatMap(
  ([currency, countries]) => countries.split(" ").map((country) => [country, currency] as const),
);

const CURRENCY_BY_COUNTRY = new Map(COUNTRY_AND_CURRENCY);

/**
 * Every country a couple can be based in, by ISO 3166-1 alpha-2 code: each one
 * people live in, and Kosovo as `XK`, the code Unicode gives it.
 */
export const COUNTRY_CODES: readonly string[] = COUNTRY_AND_CURRENCY.map(([country]) => country);

/** Whether `value` is one of {@link COUNTRY_CODES}. */
export const isCountryCode = (value: string): boolean => CURRENCY_BY_COUNTRY.has(value);

/**
 * The ISO 4217 code of the money `country` uses, or null for a code not on the
 * list. A country that uses two has the one it issues, or the US dollar in El
 * Salvador, where prices are in it.
 */
export const currencyOf = (country: string): string | null =>
  CURRENCY_BY_COUNTRY.get(country) ?? null;

/**
 * Every current ISO 4217 code for money people spend. The standard's funds,
 * units of account, metals and test codes are left out.
 */
export const CURRENCY_CODES: readonly string[] = [
  ...Object.keys(COUNTRIES_BY_CURRENCY),
  ...CURRENCIES_BESIDE_ANOTHER,
];

const KNOWN_CURRENCIES = new Set(CURRENCY_CODES);

/** Whether `value` is one of {@link CURRENCY_CODES}. */
export const isCurrencyCode = (value: string): boolean => KNOWN_CURRENCIES.has(value);

/**
 * How many decimals ISO 4217 gives a currency on {@link CURRENCY_CODES}, or
 * null for any other code. Read this, and never the `maximumFractionDigits`
 * that `Intl` resolves: engines disagree over it, and an amount written to
 * minor units by one would be read back a hundred times too large by another.
 */
export const currencyDecimals = (currency: string): number | null =>
  DECIMALS_BY_CURRENCY.get(currency) ?? null;
