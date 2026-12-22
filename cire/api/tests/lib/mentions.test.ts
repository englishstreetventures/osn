import { describe, expect, it } from "bun:test";

import { mentionedSeats, renderMentions } from "../../src/lib/mentions";

const SAM = "whost_1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed";
const JO = "whost_jo";

describe("mentionedSeats", () => {
  it("finds each seat once, in the order they are first mentioned", () => {
    expect(mentionedSeats(`Ask @[${JO}]@[${SAM}], then @[${JO}] again`)).toEqual([JO, SAM]);
  });

  it("reads nothing from no notes, a typed handle, or a bracket that names no seat", () => {
    for (const notes of [null, "", "ask @sam", "@[front] row", `[${SAM}]`, `@[${SAM}`, "@[whost_]"])
      expect(mentionedSeats(notes)).toEqual([]);
  });

  it("starts from the beginning on every call", () => {
    expect(mentionedSeats(`@[${SAM}]`)).toEqual([SAM]);
    expect(mentionedSeats(`@[${SAM}]`)).toEqual([SAM]);
  });
});

describe("renderMentions", () => {
  it("writes each mention as its name and leaves every other character alone", () => {
    const names = new Map([[SAM, "Sam $& Lee"]]);
    expect(
      renderMentions(`@[front]\n@[${SAM}]: keys, @[${JO}]`, (id) => names.get(id) ?? "a co-host"),
    ).toBe("@[front]\nSam $& Lee: keys, a co-host");
  });
});
