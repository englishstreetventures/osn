import type { AuthFetch } from "@shared/rp-auth";
import { describe, expect, it } from "vitest";

import {
  isOutOfDate,
  QuestionRefused,
  type QuestionsApi,
  questionsApi,
  refusalWords,
  wordingFault,
} from "../../src/lib/rsvp-questions-api";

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

describe("what each change asks of the API", () => {
  const asked = async (change: (api: QuestionsApi) => Promise<unknown>) => {
    let url = "";
    let sent: RequestInit = {};
    const authFetch: AuthFetch = async (input, init = {}) => {
      url = String(input);
      sent = init;
      return new Response(JSON.stringify({ question: { id: "q" }, questions: [], ok: true }));
    };
    await change(questionsApi(authFetch, "wed_a"));
    const { method, body, headers, keepalive } = sent;
    return {
      to: `${method} ${url.slice(url.indexOf("/rsvp-questions") + "/rsvp-questions".length)}`,
      body: body && JSON.parse(String(body)),
      type: new Headers(headers).get("content-type"),
      keepalive,
    };
  };
  const JSON_TYPE = "application/json";
  const song = { eventId: "e", kind: "text", scope: "person", prompt: "Song?" } as const;

  it.each<[string, (api: QuestionsApi) => Promise<unknown>, object | undefined]>([
    ["POST ", (api) => api.add(song), song],
    ["PUT /order", (api) => api.reorder("e", ["b", "a"]), { eventId: "e", orderedIds: ["b", "a"] }],
    ["PATCH /q%2F1", (api) => api.reword("q/1", "Song?"), { prompt: "Song?" }],
    ["PUT /q/retired", (api) => api.setRetired("q", true), { retired: true }],
    ["POST /q/options", (api) => api.addOption("q", "Beef"), { label: "Beef" }],
    ["PATCH /q/options/o", (api) => api.rewordOption("q", "o", "Beef"), { label: "Beef" }],
    [
      "PUT /q/options/o/retired",
      (api) => api.setOptionRetired("q", "o", false),
      { retired: false },
    ],
  ])("%s", async (to, change, body) => {
    expect(await asked(change)).toEqual({ to, body, type: JSON_TYPE, keepalive: undefined });
  });

  it("deletes one choice or one question, and outlives the page only when it must", async () => {
    const bare = { body: undefined, type: null };
    expect(await asked((api) => api.remove("q", false))).toEqual({
      to: "DELETE /q",
      keepalive: undefined,
      ...bare,
    });
    expect(await asked((api) => api.removeOption("q", "o", true))).toEqual({
      to: "DELETE /q/options/o",
      keepalive: true,
      ...bare,
    });
  });

  it("lists one event's questions", async () => {
    expect((await asked((api) => api.list("e&1"))).to).toBe("GET ?event=e%261");
  });

  it("refuses with the status and the code, when there is one", async () => {
    const answering = (body: BodyInit | null) =>
      questionsApi(async () => new Response(body, { status: 409 }), "wed_a").list("e");
    await expect(answering('{"error":"meal_exists"}')).rejects.toMatchObject({
      status: 409,
      code: "meal_exists",
    });
    await expect(answering("<html>")).rejects.toMatchObject({ status: 409, code: "" });
  });
});

describe("whether the page holds an older list", () => {
  it("says so for a question that is gone or has changed, and nothing else", () => {
    expect(isOutOfDate(new QuestionRefused(404, "question_not_found"))).toBe(true);
    expect(isOutOfDate(new QuestionRefused(409, "question_answered"))).toBe(true);
    expect(isOutOfDate(new QuestionRefused(402, "payment_required"))).toBe(false);
    expect(isOutOfDate(new TypeError("Failed to fetch"))).toBe(false);
  });
});

describe("words that can't be saved", () => {
  it.each([
    ["Song?", null],
    ["12345", null],
    ["  ", "Write something here first."],
    ["123456", "Keep this to 5 characters."],
    ["a\u200bb", "This has characters we can't store. Please type it again."],
    ["\u3164", "This has characters we can't store. Please type it again."],
  ])("%j: %s", (typed, fault) => {
    expect(wordingFault(typed, 5)).toBe(fault);
  });
});
