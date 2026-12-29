import { type PeopleLimit, peopleLimitMessage, readPeopleLimit } from "./people-limit";

const ALREADY_HERE = "They are already part of this wedding.";

const SEAT_REFUSALS: ReadonlyMap<unknown, string> = new Map([
  ["last_owner", "A wedding always keeps at least one owner. Make someone else an owner first."],
  ["host_cap_reached", "This wedding has as many hosts as it can hold, owners included."],
  ["already_host", ALREADY_HERE],
  [
    "not_a_helper",
    "They aren’t a helper any more, so there is no run sheet to change. Reload to see their role.",
  ],
]);

/** What `…/hosts` answers when it refuses a write: a code, and the plan's count
 *  where that is what refused it. */
export interface RefusalBody {
  error?: unknown;
  used?: unknown;
  limit?: unknown;
  tier?: unknown;
}

/** The parsed body of a refused answer, or null where it has none. */
export async function readRefusalBody(res: Response): Promise<RefusalBody | null> {
  return res.json().catch(() => null);
}

/** The plan's count, where that is what refused somebody a seat. */
export const refusedPeopleLimit = (body: RefusalBody | null): PeopleLimit | null =>
  body?.error === "people_limit_reached" ? readPeopleLimit(body) : null;

/** Why a seat could not be added, changed or removed, or null for a refusal
 *  with no sentence of its own. */
export function seatRefusalMessage(body: RefusalBody | null): string | null {
  if (body?.error !== "people_limit_reached") return SEAT_REFUSALS.get(body?.error) ?? null;
  const limit = readPeopleLimit(body);
  return limit ? peopleLimitMessage(limit) : "This wedding has reached its plan's limit of people.";
}

/**
 * What to say when `POST …/hosts` refuses to seat `handle`, which carries no
 * "@". `body` is what {@link readRefusalBody} read. A 401 is the caller's to send
 * to sign in.
 */
export function addHostError(status: number, body: RefusalBody | null, handle: string): string {
  switch (status) {
    case 404:
      return `No Musubi account found for @${handle}.`;
    case 409:
      return seatRefusalMessage(body) ?? ALREADY_HERE;
    case 403:
      return "Only an owner can add someone to this wedding.";
    case 503:
      return "You cannot add people just now. Try again later.";
    default:
      return "Could not add them. Please try again.";
  }
}
