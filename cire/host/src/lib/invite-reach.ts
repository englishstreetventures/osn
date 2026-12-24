/** Why guests of the households asked for would not get an invite email. */
export type InviteEmailSkip =
  | "suppressed"
  | "unconfirmed"
  | "same_address"
  | "repeat"
  | "withdrawn";

/** One household of an {@link InviteEmailPreview}. */
export interface PreviewedHousehold {
  familyId: string;
  state: "reached" | "no_address" | "skipped" | "withdrawn";
  /** The hosts sent it an invite email and replaced its code since. False says
   *  nothing of the code it has. */
  codeReplaced: boolean;
}

/** What `POST …/invite-email/preview` answers. */
export interface InviteEmailPreview {
  delivery: "on" | "off";
  /** Guests' own addresses the email would go to. */
  addresses: number;
  /** Guests linked to a Musubi account. Some of those accounts have no address
   *  with cire, and the hosts are not told which. */
  linkedAccounts: number;
  skipped: Record<InviteEmailSkip, number>;
  households: PreviewedHousehold[];
}

/** `3 households`, `1 household`. */
export const counted = (n: number, one: string, many = `${one}s`): string =>
  `${n} ${n === 1 ? one : many}`;

const inState = (preview: InviteEmailPreview, state: PreviewedHousehold["state"]) =>
  preview.households.filter((household) => household.state === state);

/** How many households the email would reach. */
export const reachedCount = (preview: InviteEmailPreview): number =>
  inState(preview, "reached").length;

/** The households whose message has to be copied by hand. */
export const noAddressIds = (preview: InviteEmailPreview): string[] =>
  inState(preview, "no_address").map((household) => household.familyId);

/** The households the hosts emailed a code that no longer opens the invite. */
export const codeReplacedIds = (preview: InviteEmailPreview): string[] =>
  preview.households
    .filter((household) => household.codeReplaced)
    .map((household) => household.familyId);

/**
 * Who the email leaves out, as a heading and a line per reason, or `null` when
 * nobody is. The figures count guests; a deactivated household none of whose
 * guests has an address counts as a household, so it is never left unexplained.
 */
export function leftOut(
  preview: InviteEmailPreview,
): { heading: string; reasons: string[] } | null {
  const { suppressed, unconfirmed, same_address, repeat, withdrawn } = preview.skipped;
  const off = inState(preview, "withdrawn").length;
  const guests = suppressed + unconfirmed + same_address + repeat + withdrawn;
  if (guests === 0 && off === 0) return null;
  const are = (n: number) => (n === 1 ? "is" : "are");
  const offLine =
    withdrawn > 0
      ? `${withdrawn} ${are(withdrawn)} in ${off === 1 ? "a deactivated household" : `${off} deactivated households`}`
      : `${counted(off, "household")} ${are(off)} deactivated`;
  const reasons: [number, string][] = [
    [suppressed, `${suppressed} opted out: no wedding email goes to them`],
    [unconfirmed, `${unconfirmed} unsubscribed: they must confirm first`],
    [
      same_address,
      `${same_address} ${same_address === 1 ? "shares" : "share"} an address with someone in their household, so it counts once`,
    ],
    [
      repeat,
      `${repeat} ${are(repeat)} in households you sent an invite email in the last 10 minutes`,
    ],
    [off, offLine],
  ];
  return {
    heading:
      guests > 0
        ? `${counted(guests, "guest")} ${are(guests)} left out`
        : `${counted(off, "household")} ${are(off)} left out`,
    reasons: reasons.filter(([n]) => n > 0).map(([, line]) => line),
  };
}

/** The answer's figures in one line, for a screen reader. */
export function spokenAnswer(preview: InviteEmailPreview): string {
  const reached = reachedCount(preview);
  const without = noAddressIds(preview).length;
  const linked =
    preview.linkedAccounts > 0 ? `, ${counted(preview.linkedAccounts, "linked account")}` : "";
  const total = counted(preview.households.length, "household");
  const figures =
    reached > 0
      ? `${reached} of ${total}, ${counted(preview.addresses, "address", "addresses")}${linked}.`
      : nobodyReached(preview);
  return without > 0 ? `${figures} ${noAddressHeading(without)}.` : figures;
}

/** The heading over the households with no address. */
export const noAddressHeading = (n: number): string =>
  `${counted(n, "household")} ${n === 1 ? "has" : "have"} no email address`;

/** What stands in place of the figures when no household would be reached. */
export const nobodyReached = (preview: InviteEmailPreview): string =>
  preview.households.length === 1
    ? "This household would not get an invite email."
    : "None of these households would get an invite email.";

/** The line over the households whose code was replaced. */
export const codeReplacedLine = (n: number): string =>
  `${counted(n, "household")} ${n === 1 ? "has" : "have"} a new code since you last sent ${
    n === 1 ? "it" : "them"
  } an invite email. The code in that email no longer opens the invite.`;
