import {
  cleanLine,
  type EnquiryDetails,
  MAX_ENQUIRY_GUESTS,
  packDetails,
} from "@cire/dietary/enquiry-details";

import type { ChosenDetails, EnquirySharing, OfferedEvent } from "./enquiries-api";

/** The details half of an enquiry being written, as its controls hold it. */
export interface DetailsDraft {
  readonly picked: ReadonlySet<string>;
  readonly withNames: boolean;
  readonly area: string;
  readonly guests: string;
}

/** Nothing chosen: how every enquiry starts. */
export const EMPTY_DRAFT: DetailsDraft = {
  picked: new Set(),
  withNames: false,
  area: "",
  guests: "",
};

/** The ticked events that are still on offer, in the order they are listed. */
export const pickedEvents = (sharing: EnquirySharing, draft: DetailsDraft): OfferedEvent[] =>
  sharing.events.filter((event) => draft.picked.has(event.id));

/** The ticked events whose names can go too. */
export const nameableEvents = (
  sharing: EnquirySharing,
  picked: ReadonlySet<string>,
): OfferedEvent[] => sharing.events.filter((event) => picked.has(event.id) && event.canSendName);

/**
 * The draft against what is on offer now: the choice to send names is dropped
 * once no ticked event has a name to send, so a later tick never brings it back.
 */
export const keepsNames = (sharing: EnquirySharing, draft: DetailsDraft): DetailsDraft => ({
  ...draft,
  withNames: draft.withNames && nameableEvents(sharing, draft.picked).length > 0,
});

function guestCount(draft: DetailsDraft): number | undefined {
  const typed = draft.guests.trim();
  const count = /^\d+$/.test(typed) ? Number(typed) : 0;
  return count >= 1 && count <= MAX_ENQUIRY_GUESTS ? count : undefined;
}

/** Whether something is typed for the guest number that cannot be sent. */
export const guestsProblem = (draft: DetailsDraft): boolean =>
  draft.guests.trim() !== "" && guestCount(draft) === undefined;

/** The details as the API takes them, or `undefined` when nothing is chosen. */
export function chosenDetails(
  sharing: EnquirySharing,
  draft: DetailsDraft,
): ChosenDetails | undefined {
  const events = pickedEvents(sharing, draft).map(({ id, date, name, canSendName }) =>
    draft.withNames && canSendName ? { id, date, name } : { id, date },
  );
  const chosen: ChosenDetails = {};
  if (events.length > 0) chosen.events = events;
  const area = cleanLine(draft.area);
  if (area) chosen.area = area;
  const guests = guestCount(draft);
  if (guests !== undefined) chosen.guestCount = guests;
  return Object.keys(chosen).length > 0 ? chosen : undefined;
}

/** The same details as the vendor will read them. */
export const previewDetails = (sharing: EnquirySharing, draft: DetailsDraft): EnquiryDetails =>
  packDetails(chosenDetails(sharing, draft) ?? {}) ?? {};
