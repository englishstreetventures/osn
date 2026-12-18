/** Now, as the `Date` a drizzle timestamp column takes. */
export const nowDate = (): Date =>
  // oxlint-disable-next-line house/no-date -- drizzle takes a Date
  new Date();

/** Now, in whole unix seconds, as an integer column holds it. */
export const nowSeconds = (): number => Math.floor(nowDate().getTime() / 1000);
