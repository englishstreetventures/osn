import { describe, expect, it } from "vitest";

import { parseHelpHash } from "../../src/lib/help";

describe("the Help page's address", () => {
  it.each([
    ["#/help", { ticketId: undefined }],
    ["#/help/sup_1", { ticketId: "sup_1" }],
    ["#/help/a%2Fb", { ticketId: "a/b" }],
    ["#/help/%", { ticketId: undefined }],
    ["#/helpful", null],
    ["#/orgs/help", null],
    ["", null],
  ])("reads %s", (hash, route) => {
    expect(parseHelpHash(hash)).toEqual(route);
  });
});
