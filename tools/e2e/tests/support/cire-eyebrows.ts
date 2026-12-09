import type { Locator } from "@playwright/test";

import { eyebrowOver as readEyebrowOver } from "../../../../cire/host/tests/test-support/eyebrow-over";

/** The text of the eyebrow straight above `heading`, or "" when there is none. */
export function eyebrowOver(heading: Locator): Promise<string> {
  return heading.evaluate(readEyebrowOver);
}
