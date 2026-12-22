import { cleanup, render } from "@tools/solid-testing";
import { afterEach, describe, expect, it } from "vitest";

import MentionText from "../../src/components/MentionText";
import type { SeatFace } from "../../src/lib/hosts-store";

const SEATS = new Map<string, SeatFace>([
  ["whost_ana", { hostId: "whost_ana", handle: "ana", displayName: "Ana Okafor" }],
  ["whost_jo", { hostId: "whost_jo", handle: "jo" }],
  ["whost_anon", { hostId: "whost_anon", osnProfileId: "usr_anon" }],
]);

function draw(notes: string, viewerHostId: string | null) {
  const { container } = render(() => (
    <MentionText notes={notes} seatOf={(hostId) => SEATS.get(hostId)} viewerHostId={viewerHostId} />
  ));
  return {
    text: container.textContent,
    own: [...container.querySelectorAll("mark")].map((el) => el.textContent),
  };
}

afterEach(cleanup);

describe("MentionText", () => {
  it("names each person, by handle when they have no display name, and keeps the rest as typed", () => {
    expect(draw("Ask @[whost_ana]\nor @[whost_jo], not @[front]", null)).toEqual({
      text: "Ask Ana Okafor\nor @jo, not @[front]",
      own: [],
    });
  });

  it("says a co-host for a seat that has gone and for one with no name, and never shows an id", () => {
    expect(draw("@[whost_gone] and @[whost_anon]", null).text).toBe("a co-host and a co-host");
  });

  it("marks the reader's own mention, and only theirs, in words", () => {
    expect(draw("@[whost_ana] and @[whost_jo]", "whost_ana")).toEqual({
      text: "Ana Okafor (you) and @jo",
      own: ["Ana Okafor (you)"],
    });
  });

  it.each(["whost_anon", "whost_gone"])(
    "says you, marked, to a reader no name is known for (%s)",
    (hostId) => {
      expect(draw(`Ask @[${hostId}]`, hostId)).toEqual({ text: "Ask you", own: ["you"] });
    },
  );
});
