import { afterEach, describe, expect, it } from "vitest";

import {
  __resetDirectoryCache,
  freshDirectoryPage,
  setFreshDirectoryPage,
} from "../../src/lib/directory-store";
import { __resetEventsCache, invalidateEvents } from "../../src/lib/events-store";

describe("the saved directory page when a wedding's events change", () => {
  afterEach(() => {
    __resetEventsCache();
    __resetDirectoryCache();
  });

  it("goes for that wedding only, as its badges are for the old days", () => {
    setFreshDirectoryPage("wed_1", { listings: [], total: 0 });
    setFreshDirectoryPage("wed_2", { listings: [], total: 0 });
    invalidateEvents("wed_1");
    expect(freshDirectoryPage("wed_1")).toBeNull();
    expect(freshDirectoryPage("wed_2")).not.toBeNull();
  });
});
