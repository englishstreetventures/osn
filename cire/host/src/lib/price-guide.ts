const wholeDollars = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });

/**
 * One end of a listing's price guide, in whole dollars. The guide is held with
 * no currency, so it takes a plain "$" and not a currency's own sign.
 */
export const guideAmount = (minor: number): string => `$${wholeDollars.format(minor / 100)}`;
