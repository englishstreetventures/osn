/** A guest as the RSVPs list sends one, replied or not. */
export interface ListedGuest {
  guestId: string;
  firstName: string;
  lastName: string;
  plusOneOf?: string | null;
  status?: string;
  dietary?: string;
  dietaryPresets?: readonly string[];
  consentSource?: string;
}

/** The RSVPs list, as far as one guest's reply is read from it. */
export interface RsvpList {
  events: readonly {
    id: string;
    guests: readonly ListedGuest[];
    unresponded: readonly ListedGuest[];
  }[];
}

/** The `basis` every {@link replyReadOf} gives, for a save to send back. */
export const BASIS = "basis-1";

/** Whether a path is one guest's reply to one event. */
export const isReplyPath = (path: string): boolean => /\/guests\/[^/]+\/rsvps\/[^/]+$/.test(path);

/**
 * What `GET …/guests/:guestId/rsvps/:eventId` answers for a guest of the list:
 * an event that asks no question. `undefined` when the list does not hold them.
 */
export function replyReadOf(list: RsvpList, path: string) {
  const [guestId, eventId] = (/\/guests\/([^/]+)\/rsvps\/([^/]+)$/.exec(path) ?? [])
    .slice(1)
    .map(decodeURIComponent);
  const event = list.events.find(({ id }) => id === eventId);
  const guest = [...(event?.guests ?? []), ...(event?.unresponded ?? [])].find(
    (listed) => listed.guestId === guestId,
  );
  if (!guest) return undefined;
  const { firstName, lastName, plusOneOf, status, consentSource } = guest;
  const { dietary = "", dietaryPresets = [] } = guest;
  return {
    name: `${firstName} ${lastName}`,
    plusOne: Boolean(plusOneOf),
    reply: status === undefined ? null : { status, dietary, dietaryPresets, consentSource },
    canAsk: true,
    questions: [],
    answers: [],
    hidden: [],
    removedBy: {
      declined: dietary !== "" || dietaryPresets.length > 0 ? ["dietary"] : [],
      maybe: [],
    },
    basis: BASIS,
  };
}
