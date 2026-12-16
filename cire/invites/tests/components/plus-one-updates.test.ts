import { describe, expect, it } from "vitest";

import {
  hasUnansweredEvents,
  isValidPlusOneSaveResponse,
  plusOneOf,
  plusOneRefusalMessage,
  withPlusOneRemoved,
  withPlusOneSaved,
} from "../../src/components/plus-one-updates";
import type {
  ClaimResult,
  FamilyMember,
  PlusOneSaved,
  RsvpSummary,
} from "../../src/components/types";

const bo: FamilyMember = {
  guestId: "g-bo",
  firstName: "Bo",
  lastName: "Lee",
  nickname: null,
  eventIds: ["e1", "e2"],
  plusOneAllowed: true,
  plusOneOf: null,
};
const cleo: FamilyMember = {
  guestId: "g-cleo",
  firstName: "Cleo",
  lastName: "Lee",
  nickname: null,
  eventIds: ["e1"],
  plusOneAllowed: false,
  plusOneOf: null,
};
const sam: FamilyMember = {
  guestId: "g-sam",
  firstName: "Sam",
  lastName: "Park",
  nickname: null,
  eventIds: ["e1", "e2"],
  plusOneAllowed: false,
  plusOneOf: "g-bo",
};

const reply = (
  guestId: string,
  eventId: string,
  extra: Partial<RsvpSummary> = {},
): RsvpSummary => ({
  guestId,
  eventId,
  status: "attending",
  dietary: "",
  dietaryPresets: [],
  consentCurrent: false,
  ...extra,
});

function household(members: FamilyMember[], rsvps: RsvpSummary[] = []): ClaimResult {
  return { publicId: "LEE-OAK-AB12", familyName: "Lee", members, events: [], rsvps };
}

const answer = (questionId: string, guestId: string | null, eventId = "e1") => ({
  questionId,
  eventId,
  guestId,
  optionId: null,
  textValue: "Yes please",
  boolValue: null,
  optionRetired: false,
  asked: true,
});

const answersOf = (result: ClaimResult) =>
  (result.answers as { questionId: string; guestId: string | null }[]).map(
    (a) => `${a.questionId}:${a.guestId ?? "household"}`,
  );

const saved = (
  overrides: Partial<PlusOneSaved["plusOne"]> = {},
  extra: Partial<PlusOneSaved> = {},
) => ({
  plusOne: {
    guestId: "g-sam",
    firstName: "Sam",
    lastName: "Park",
    plusOneOf: "g-bo",
    eventIds: ["e1", "e2"],
    ...overrides,
  },
  created: true,
  ...extra,
});

describe("plusOneOf", () => {
  it("finds the plus-one a member brought", () => {
    expect(plusOneOf([bo, sam, cleo], "g-bo")).toBe(sam);
    expect(plusOneOf([bo, sam, cleo], "g-cleo")).toBeUndefined();
  });
});

describe("withPlusOneSaved", () => {
  it("places a new plus-one straight after the member who brought them", () => {
    const last = withPlusOneSaved(household([cleo, bo]), saved());
    expect(last.members.map((m) => m.guestId)).toEqual(["g-cleo", "g-bo", "g-sam"]);
    const next = withPlusOneSaved(household([bo, cleo]), saved());
    expect(next.members.map((m) => m.guestId)).toEqual(["g-bo", "g-sam", "g-cleo"]);
    expect(next.members[1]).toEqual({
      guestId: "g-sam",
      firstName: "Sam",
      lastName: "Park",
      nickname: null,
      eventIds: ["e1", "e2"],
      plusOneAllowed: false,
      plusOneOf: "g-bo",
    });
  });

  it("keeps the replies and answers of the same person, saved again", () => {
    const rows = [reply("g-sam", "e1", { dietaryPresets: ["nuts"], consentCurrent: true })];
    const answers = [answer("meal", "g-sam"), answer("bus", null)];
    const before = { ...household([bo, sam, cleo], rows), answers };
    const next = withPlusOneSaved(before, saved({}, { created: false }));
    expect(next.members).toEqual([bo, sam, cleo]);
    expect(next.rsvps).toEqual(rows);
    expect(next.answers).toBe(answers);
  });

  it.each([
    ["first", { firstName: "Samuel" }],
    ["last", { lastName: "Parker" }],
  ])(
    "drops what was given for the person before when the %s name is another, with no flag sent",
    (_, name) => {
      const given = { dietary: "No sesame", dietaryPresets: ["nuts"], consentCurrent: true };
      const next = withPlusOneSaved(
        {
          ...household(
            [bo, sam, cleo],
            [reply("g-sam", "e1", { ...given, status: "maybe" }), reply("g-bo", "e1", given)],
          ),
          answers: [answer("meal", "g-sam"), answer("meal", "g-bo"), answer("bus", null)],
        },
        saved(name, { created: false }),
      );
      expect(next.members[1]).toMatchObject({ guestId: "g-sam", ...name });
      expect(next.rsvps).toEqual([
        reply("g-sam", "e1", { status: "maybe" }),
        reply("g-bo", "e1", given),
      ]);
      expect(answersOf(next)).toEqual(["meal:g-bo", "bus:household"]);
    },
  );

  it.each([
    ["dietary needs", { dietaryCleared: true }, "", ["meal:g-sam", "meal:g-bo"]],
    ["answers", { answersCleared: true }, "No sesame", ["meal:g-bo"]],
  ])(
    "drops the %s alone when those went, under the name it already shows",
    (_, flag, dietary, answers) => {
      const given = { dietary: "No sesame", consentCurrent: true };
      const next = withPlusOneSaved(
        {
          ...household([bo, sam], [reply("g-sam", "e1", given)]),
          answers: [answer("meal", "g-sam"), answer("meal", "g-bo")],
        },
        saved({}, { created: false, ...flag }),
      );
      expect(next.rsvps).toEqual([reply("g-sam", "e1", { dietary })]);
      expect(answersOf(next)).toEqual(answers);
    },
  );

  it("drops what it holds for a plus-one this page never showed", () => {
    const before = {
      ...household([bo], [reply("g-sam", "e1", { dietary: "No sesame", consentCurrent: true })]),
      answers: [answer("meal", "g-sam")],
    };
    const next = withPlusOneSaved(before, saved({}, { created: false }));
    expect(next.rsvps).toEqual([reply("g-sam", "e1")]);
    expect(next.answers).toEqual([]);
  });

  it("drops the page's copy of the dietary answers the server cleared, and keeps the status", () => {
    const rows = [
      reply("g-sam", "e1", {
        dietary: "No sesame",
        dietaryPresets: ["nuts", "other"],
        consentCurrent: true,
      }),
      reply("g-bo", "e1", { dietaryPresets: ["vegan"], consentCurrent: true }),
    ];
    const next = withPlusOneSaved(
      household([bo, sam], rows),
      saved({ firstName: "Alex" }, { created: false, dietaryCleared: true }),
    );
    expect(next.rsvps).toEqual([
      reply("g-sam", "e1", { dietary: "", dietaryPresets: [], consentCurrent: false }),
      rows[1],
    ]);
  });

  it("drops the answers the server cleared, with the consent behind them, and nobody else's", () => {
    const rows = [
      reply("g-sam", "e1", { consentCurrent: true }),
      reply("g-bo", "e1", { consentCurrent: true }),
    ];
    const before = {
      ...household([bo, sam], rows),
      answers: [answer("meal", "g-sam"), answer("meal", "g-bo"), answer("bus", null)],
    };
    const next = withPlusOneSaved(
      before,
      saved({ firstName: "Alex" }, { created: false, answersCleared: true }),
    );
    expect(answersOf(next)).toEqual(["meal:g-bo", "bus:household"]);
    expect(next.rsvps.map((r) => r.consentCurrent)).toEqual([false, true]);
  });

  it("drops the answers of a plus-one the server replaced, and the household's where nobody else may come", () => {
    const rows = [reply("g-bo", "e1", { status: "declined" }), reply("g-sam", "e1")];
    const before = {
      ...household([bo, sam], rows),
      answers: [answer("meal", "g-sam"), answer("bus", null), answer("hotel", null, "e2")],
    };
    const next = withPlusOneSaved(
      before,
      saved({ guestId: "g-alex", firstName: "Alex", lastName: "" }, { created: false }),
    );
    expect(answersOf(next)).toEqual(["hotel:household"]);
  });

  it("replaces a stale plus-one the server no longer has, with their replies", () => {
    const next = withPlusOneSaved(
      household([bo, sam], [reply("g-sam", "e1")]),
      saved({ guestId: "g-alex", firstName: "Alex", lastName: "" }, { created: false }),
    );
    expect(next.members.map((m) => m.guestId)).toEqual(["g-bo", "g-alex"]);
    expect(next.rsvps).toEqual([]);
  });

  it("puts a plus-one whose inviter this page does not know at the end", () => {
    const next = withPlusOneSaved(household([cleo]), saved());
    expect(next.members.map((m) => m.guestId)).toEqual(["g-cleo", "g-sam"]);
  });

  it("leaves the result it was given untouched", () => {
    const before = household([bo, cleo]);
    withPlusOneSaved(before, saved());
    expect(before.members).toEqual([bo, cleo]);
  });
});

describe("withPlusOneRemoved", () => {
  it("takes the plus-one and their replies off the page, and nobody else's", () => {
    const next = withPlusOneRemoved(
      household([bo, sam, cleo], [reply("g-sam", "e1"), reply("g-bo", "e1")]),
      "g-bo",
    );
    expect(next.members.map((m) => m.guestId)).toEqual(["g-bo", "g-cleo"]);
    expect(next.rsvps.map((r) => r.guestId)).toEqual(["g-bo"]);
  });

  it("takes their answers too, and the household's where nobody else may come", () => {
    const cy = { ...bo, guestId: "g-cy", firstName: "Cy", eventIds: ["e2"] };
    const before = {
      ...household(
        [bo, cy, sam],
        [
          reply("g-cy", "e2", { status: "declined" }),
          reply("g-bo", "e1", { status: "declined" }),
          reply("g-bo", "e2", { status: "maybe" }),
          reply("g-sam", "e1"),
        ],
      ),
      answers: [
        answer("meal", "g-sam"),
        answer("drink", "g-sam", "e2"),
        answer("bus", null),
        answer("seat", "g-bo", "e2"),
        answer("hotel", null, "e2"),
      ],
    };
    const next = withPlusOneRemoved(before, "g-bo");
    expect(answersOf(next)).toEqual(["seat:g-bo", "hotel:household"]);
  });
});

describe("hasUnansweredEvents", () => {
  it("is true while any of the plus-one's events has no reply", () => {
    expect(hasUnansweredEvents(sam, [reply("g-sam", "e1")])).toBe(true);
    expect(hasUnansweredEvents(sam, [reply("g-sam", "e1"), reply("g-sam", "e2")])).toBe(false);
  });

  it("is false for someone invited to nothing", () => {
    expect(hasUnansweredEvents({ ...sam, eventIds: [] }, [])).toBe(false);
  });
});

describe("isValidPlusOneSaveResponse, answersCleared", () => {
  it("takes it as a boolean or not at all", () => {
    expect(isValidPlusOneSaveResponse(saved({}, { answersCleared: true }))).toBe(true);
    expect(isValidPlusOneSaveResponse({ ...saved(), answersCleared: "yes" })).toBe(false);
  });
});

describe("plusOneRefusalMessage", () => {
  it("names the closed RSVP window apart from any other 403", () => {
    expect(plusOneRefusalMessage(403, "rsvp_closed")).toMatch(/RSVPs have closed/);
    expect(plusOneRefusalMessage(403, "plus_one_not_allowed")).toMatch(/contact the couple/);
    expect(plusOneRefusalMessage(403, "Unauthorized")).toMatch(/re-enter your code/);
  });

  it("says the guest list is full on a capacity refusal", () => {
    expect(plusOneRefusalMessage(409, "guest_capacity")).toMatch(/guest list is full/);
  });

  it("gives every other status its own direction", () => {
    const messages = [
      plusOneRefusalMessage(400, "Missing or invalid fields"),
      plusOneRefusalMessage(401, "Unauthorized"),
      plusOneRefusalMessage(404, "guest_not_found"),
      plusOneRefusalMessage(409, "plus_one_cannot_invite"),
      plusOneRefusalMessage(413, "Payload too large"),
      plusOneRefusalMessage(429, undefined),
      plusOneRefusalMessage(500, undefined),
    ];
    expect(messages[0]).toMatch(/check the name/i);
    expect(messages[1]).toMatch(/re-enter your code/);
    expect(messages[2]).toMatch(/reload/i);
    expect(messages[3]).toMatch(/can't bring a guest of their own/);
    expect(messages[4]).toMatch(/shorter/);
    expect(messages[5]).toMatch(/try again in a moment/);
    expect(messages[6]).toMatch(/try again/);
    for (const m of messages) expect(m.length).toBeGreaterThan(0);
  });
});

describe("isValidPlusOneSaveResponse", () => {
  const body = {
    plusOne: {
      guestId: "g-sam",
      firstName: "Sam",
      lastName: "",
      plusOneOf: "g-bo",
      eventIds: ["e1", "e2"],
    },
    created: true,
    dietaryCleared: false,
  };

  it("accepts the answer to a naming or a rename", () => {
    expect(isValidPlusOneSaveResponse(body)).toBe(true);
  });

  it("accepts an answer without dietaryCleared", () => {
    const { dietaryCleared: _d, ...older } = body;
    expect(isValidPlusOneSaveResponse(older)).toBe(true);
  });

  it("rejects anything the page could not place", () => {
    for (const bad of [
      null,
      {},
      { ...body, created: "yes" },
      { ...body, dietaryCleared: 1 },
      { ...body, plusOne: null },
      { ...body, plusOne: { ...body.plusOne, guestId: 3 } },
      { ...body, plusOne: { ...body.plusOne, firstName: undefined } },
      { ...body, plusOne: { ...body.plusOne, lastName: null } },
      { ...body, plusOne: { ...body.plusOne, plusOneOf: null } },
      { ...body, plusOne: { ...body.plusOne, eventIds: ["e1", 2] } },
    ]) {
      expect(isValidPlusOneSaveResponse(bad)).toBe(false);
    }
  });
});
