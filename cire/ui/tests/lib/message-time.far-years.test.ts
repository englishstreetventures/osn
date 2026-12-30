import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import { expect, it } from "vitest";

import { dividerLabel, segmentMessages } from "../../src/lib/message-time";

const ZONE = { locale: "en-AU", timeZone: "UTC" } as const;
const MINUTE = 60_000;

it.each([
  ["12026", "+012026-10-14T09:00:00Z"],
  ["800", "0800-10-14T09:00:00Z"],
])("counts days in the year %s", (_year, iso) => {
  const at = isoToEpochMilliseconds(iso);
  const later = at + 5 * MINUTE;
  expect(segmentMessages([{ sentAt: at }, { sentAt: later }], ZONE)).toHaveLength(1);
  expect(dividerLabel(at, { ...ZONE, now: later })).toBe("Today 9:00 am");
  expect(dividerLabel(at, { ...ZONE, now: at + 24 * 60 * MINUTE })).toBe("Yesterday 9:00 am");
});
