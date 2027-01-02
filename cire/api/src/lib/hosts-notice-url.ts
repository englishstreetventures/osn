/**
 * The hosts' privacy notice on the marketing site `marketingOrigin` names, or
 * null where the value is unset, does not parse or is not `https:`.
 */
export function hostsNoticeUrl(marketingOrigin: string | undefined): string | null {
  if (marketingOrigin === undefined || !URL.canParse(marketingOrigin)) return null;
  const site = new URL(marketingOrigin);
  return site.protocol === "https:" ? new URL("/privacy/hosts/", site.origin).href : null;
}
