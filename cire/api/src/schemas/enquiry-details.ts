import { cleanLine, MAX_AREA_CHARS, MAX_ENQUIRY_GUESTS } from "@cire/dietary/enquiry-details";
import { Schema } from "effect";

import { MAX_EVENTS } from "./import";

const PickedEvent = Schema.Struct({
  id: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64)),
  date: Schema.String.check(Schema.isMaxLength(10)),
  name: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(1000))),
});

/**
 * The details a couple chose to send with an enquiry, as the composer posts
 * them. An event's `date` and `name` are what the couple read; the server
 * compares them with its own row and stores its own.
 */
export const EnquiryDetailsBody = Schema.Struct({
  events: Schema.optionalKey(
    Schema.Array(PickedEvent).check(
      Schema.isMaxLength(MAX_EVENTS),
      Schema.makeFilter((picked) =>
        new Set(picked.map((event) => event.id)).size === picked.length
          ? undefined
          : "one event twice",
      ),
    ),
  ),
  area: Schema.optionalKey(
    Schema.String.check(
      Schema.isMaxLength(1000),
      Schema.makeFilter((area) =>
        cleanLine(area).length <= MAX_AREA_CHARS ? undefined : "too long for a suburb or town",
      ),
    ),
  ),
  guestCount: Schema.optionalKey(
    Schema.Number.check(
      Schema.isInt(),
      Schema.isBetween({ minimum: 1, maximum: MAX_ENQUIRY_GUESTS }),
    ),
  ),
});

export type EnquiryDetailsBody = typeof EnquiryDetailsBody.Type;
