import { statSync } from "node:fs";

import type { Temporal } from "@shared/temporal";

/** When an object was put in R2, as a bucket answers it: the one method of its `Date` the code calls. */
export const r2Uploaded = (at: Temporal.Instant): Pick<Date, "getTime"> => ({
  getTime: () => at.epochMilliseconds,
});

/** A real `Date`, which a file's stat carries, to show that a column refuses one. */
export const realDate = (): Date => statSync(import.meta.path).mtime;
