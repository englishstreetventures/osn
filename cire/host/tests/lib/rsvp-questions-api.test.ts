import { describe, expect, it } from "vitest";

import { QuestionRefused, refusalWords } from "../../src/lib/rsvp-questions-api";

const PLAIN = "That could not be saved. Please try again.";

describe("a refused question change, in words", () => {
  it.each([
    [400, "Missing or invalid fields", /^That can't be saved as written/],
    [402, "payment_required", /comes with Gold/],
    [403, "read_only_role", /view-only access/],
    [404, "event_not_found", /^This event has been deleted/],
    [404, "question_not_found", /^That question has been deleted/],
    [404, "option_not_found", /^That choice has been deleted/],
    [409, "question_limit", /^An event asks at most 6 questions at a time/],
    [409, "question_history_limit", /^This event has had 30 questions/],
    [409, "option_limit", /^A question offers at most 8 choices at a time/],
    [409, "option_history_limit", /^This question has had 20 choices/],
    [409, "meal_exists", /^This event already asks for a meal choice/],
    [409, "question_answered", /^Someone has answered this, so its words stay as they are/],
    [409, "option_answered", /^Someone has chosen this, so its words stay as they are/],
    [409, "options_not_allowed", /^This kind of question has no choices/],
    [413, "Payload too large", /^That is too long to save/],
    [429, "Too many requests", /^Too many requests\. Wait a minute/],
  ])("says what %i %s means", (status, code, words) => {
    expect(refusalWords(new QuestionRefused(status, code))).toMatch(words);
  });

  it("falls back to the plain words for anything else", () => {
    expect(refusalWords(new QuestionRefused(500, "Internal error"))).toBe(PLAIN);
    expect(refusalWords(new TypeError("Failed to fetch"))).toBe(PLAIN);
  });
});
