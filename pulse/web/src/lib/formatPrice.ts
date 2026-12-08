interface CurrencyExponents {
  readonly [currency: string]: number;
}

const EXPONENT: CurrencyExponents = {
  USD: 2,
  EUR: 2,
  GBP: 2,
  CAD: 2,
  AUD: 2,
  JPY: 0,
};

const formatterCache = new Map<string, Intl.NumberFormat>();

function getFormatter(
  locale: string | undefined,
  currency: string,
  exp: number,
): Intl.NumberFormat {
  const key = `${locale ?? ""}|${currency}|${exp}`;
  const cached = formatterCache.get(key);
  if (cached) return cached;
  const fmt = new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    minimumFractionDigits: exp,
    maximumFractionDigits: exp,
  });
  formatterCache.set(key, fmt);
  return fmt;
}

export function formatPrice(
  amount: number | null | undefined,
  currency: string | null | undefined,
  locale?: string,
): string {
  if (amount == null || amount === 0 || !currency) return "Free";
  const exp = EXPONENT[currency] ?? 2;
  const major = amount / 10 ** exp;
  try {
    return getFormatter(locale, currency, exp).format(major);
  } catch {
    return `${currency} ${major.toFixed(exp)}`;
  }
}
