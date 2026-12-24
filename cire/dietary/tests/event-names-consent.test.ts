import { expect, it } from "bun:test";

import { EVENT_NAMES_CONSENT } from "../src/enquiry-details";

it("pins the wording of the event-names tick to its version", () => {
  expect({
    version: EVENT_NAMES_CONSENT.version,
    one: EVENT_NAMES_CONSENT.label(1),
    several: EVENT_NAMES_CONSENT.label(2),
    text: EVENT_NAMES_CONSENT.text,
  }).toEqual({
    version: "2026-12-23",
    one: "Send the event name too",
    several: "Send the event names too",
    text: "A name can show your faith or culture.",
  });
});
