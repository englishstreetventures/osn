import { beforeAll, describe, expect, it } from "bun:test";

import {
  BOOTSTRAP_WEDDING_ID,
  events,
  families,
  guestEvents,
  guests,
  rsvpAnswers,
  rsvpHouseholdAnswers,
  rsvpQuestionOptions,
  rsvpQuestions,
  weddingHosts,
} from "@cire/db";
import {
  MAX_LIVE_OPTIONS_PER_QUESTION,
  MAX_LIVE_QUESTIONS_PER_EVENT,
  MAX_OPTION_LABEL_CHARS,
  MAX_OPTIONS_PER_QUESTION,
  MAX_QUESTION_PROMPT_CHARS,
  MAX_QUESTIONS_PER_EVENT,
} from "@cire/dietary";
import { createRateLimiter } from "@shared/rate-limit";
import { asc } from "drizzle-orm";

import { createApp } from "../../src/app";
import { createDb, seedBootstrapWedding } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { CIRE_METRICS } from "../../src/metrics";
import { appRequest, jsonBody, setTier } from "../test-helpers";
import { counterValue } from "../test-helpers/metrics-harness";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";
import { insertWedding } from "../test-helpers/wedding";

const OWNER = "usr_dev_bootstrap_owner";
const EDITOR = "usr_editor";
const VIEWER = "usr_viewer";
const STRANGER = "usr_bob";

const W = BOOTSTRAP_WEDDING_ID;
const REC = "evt_rec";
const CER = "evt_cer";
const OTHER_EVENT = "evt_other";

let auth: OsnTestAuth;
beforeAll(async () => {
  auth = await makeOsnTestAuth();
});

function buildDb(tier: "ivory" | "gold" | "crimson"): TestDb {
  const db = createDb(":memory:");
  seedBootstrapWedding(db);
  const now = new Date();
  for (const [id, osnProfileId, role] of [
    ["whost_editor", EDITOR, "editor"],
    ["whost_viewer", VIEWER, "viewer"],
  ] as const) {
    db.insert(weddingHosts)
      .values({ id, weddingId: W, osnProfileId, addedByOsnProfileId: OWNER, role, createdAt: now })
      .run();
  }
  insertWedding(db, { id: "wed_other", slug: "other", displayName: "Other", owners: [STRANGER] });
  setTier(db, W, tier);
  setTier(db, "wed_other", "gold");
  const event = (id: string, weddingId: string, slug: string) => ({
    id,
    weddingId,
    slug,
    name: slug,
    startAt: "2027-03-01T15:00",
    endAt: "",
    timezone: "Australia/Sydney",
  });
  db.insert(events)
    .values([
      event(REC, W, "reception"),
      event(CER, W, "ceremony"),
      event(OTHER_EVENT, "wed_other", "reception"),
    ])
    .run();
  for (const [id, weddingId] of [
    ["fam_a", W],
    ["fam_x", "wed_other"],
  ] as const) {
    db.insert(families)
      .values({
        id,
        weddingId,
        publicId: `CODE-${id}`,
        familyName: id,
        createdAt: now,
        updatedAt: now,
      })
      .run();
  }
  for (const [id, familyId] of [
    ["g_ada", "fam_a"],
    ["g_bo", "fam_a"],
    ["g_xeno", "fam_x"],
  ] as const) {
    db.insert(guests).values({ id, familyId, firstName: id, createdAt: now, updatedAt: now }).run();
  }
  db.insert(guestEvents)
    .values([
      { guestId: "g_ada", eventId: REC },
      { guestId: "g_bo", eventId: REC },
      { guestId: "g_xeno", eventId: OTHER_EVENT },
    ])
    .run();
  return db;
}

function setup(tier: "ivory" | "gold" | "crimson" = "gold") {
  const db = buildDb(tier);
  return {
    db,
    app: createApp(db, {
      osnTestKey: auth.key,
      rsvpQuestionLimiter: createRateLimiter({ maxRequests: 10_000, windowMs: 60_000 }),
    }),
  };
}
type App = ReturnType<typeof setup>["app"];

async function req(
  app: App,
  method: string,
  path: string,
  profileId: string | undefined,
  body?: unknown,
): Promise<Response> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (profileId) headers.Authorization = `Bearer ${await auth.sign(profileId)}`;
  return appRequest(app, path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const base = `/api/organiser/weddings/${W}`;
const theirBase = "/api/organiser/weddings/wed_other";
const listPath = (eventId: string, from = base) => `${from}/rsvp-questions?event=${eventId}`;
const questionsPath = (from = base) => `${from}/rsvp-questions`;
const questionPath = (id: string, from = base) => `${from}/rsvp-questions/${id}`;
const optionsPath = (id: string, from = base) => `${from}/rsvp-questions/${id}/options`;
const optionPath = (id: string, optionId: string, from = base) =>
  `${from}/rsvp-questions/${id}/options/${optionId}`;

interface OptionDto {
  id: string;
  label: string;
  sortOrder: number;
  retired: boolean;
  answerCount: number;
}
interface QuestionDto {
  id: string;
  eventId: string;
  kind: string;
  scope: string;
  prompt: string;
  sortOrder: number;
  rev: number;
  retired: boolean;
  answerCount: number;
  retiredSelections: number;
  options: OptionDto[];
}

const errorOf = async (res: Response) => ((await res.json()) as { error: string }).error;

async function refused(res: Response): Promise<{ status: number; error: string }> {
  return { status: res.status, error: await errorOf(res) };
}

async function create(
  app: App,
  body: { eventId?: string; kind: string; scope?: string; prompt: string; options?: string[] },
  as = EDITOR,
  from = base,
): Promise<QuestionDto> {
  const res = await req(app, "POST", questionsPath(from), as, {
    eventId: REC,
    scope: "person",
    ...body,
  });
  expect(res.status).toBe(200);
  return ((await res.json()) as { question: QuestionDto }).question;
}

async function list(app: App, eventId = REC, as = EDITOR): Promise<QuestionDto[]> {
  const res = await req(app, "GET", listPath(eventId), as);
  expect(res.status).toBe(200);
  return ((await res.json()) as { questions: QuestionDto[] }).questions;
}

function snapshot(db: TestDb) {
  return {
    questions: db.select().from(rsvpQuestions).orderBy(asc(rsvpQuestions.id)).all(),
    options: db.select().from(rsvpQuestionOptions).orderBy(asc(rsvpQuestionOptions.id)).all(),
  };
}

function seedQuestions(
  db: TestDb,
  eventId: string,
  count: number,
  opts: { retired: boolean; prefix: string },
) {
  const now = new Date();
  for (let i = 0; i < count; i += 1) {
    db.insert(rsvpQuestions)
      .values({
        id: `rq_${opts.prefix}_${i}`,
        weddingId: W,
        eventId,
        kind: "text",
        scope: "person",
        prompt: `Seeded ${i}`,
        sortOrder: 100 + i,
        retiredAt: opts.retired ? now : null,
        createdAt: now,
        updatedAt: now,
      })
      .run();
  }
}

function seedOptions(db: TestDb, questionId: string, count: number, prefix: string) {
  const now = new Date();
  for (let i = 0; i < count; i += 1) {
    db.insert(rsvpQuestionOptions)
      .values({
        id: `rqo_${prefix}_${i}`,
        questionId,
        label: `Retired ${i}`,
        sortOrder: 100 + i,
        retiredAt: now,
        createdAt: now,
      })
      .run();
  }
}

function personAnswer(
  db: TestDb,
  questionId: string,
  guestId: string,
  value: { optionId: string } | { textValue: string } | { boolValue: boolean },
) {
  db.insert(rsvpAnswers)
    .values({
      questionId,
      eventId: REC,
      guestId,
      answeredBy: "guest",
      updatedAt: new Date(),
      ...value,
    })
    .run();
}

function householdAnswer(db: TestDb, questionId: string, familyId: string, boolValue: boolean) {
  db.insert(rsvpHouseholdAnswers)
    .values({
      questionId,
      eventId: REC,
      familyId,
      boolValue,
      answeredBy: "household",
      updatedAt: new Date(),
    })
    .run();
}

describe("rsvp questions — who may read and write", () => {
  it("lets a viewer read the questions and change none of them", async () => {
    const { app, db } = setup();
    const meal = await create(app, { kind: "meal", prompt: "Main course", options: ["Lamb"] });
    const option = meal.options[0]!;
    expect((await list(app, REC, VIEWER)).map((q) => q.id)).toEqual([meal.id]);
    const before = snapshot(db);
    for (const [method, path, body] of [
      ["POST", questionsPath(), { eventId: REC, kind: "text", scope: "person", prompt: "Song?" }],
      ["PATCH", questionPath(meal.id), { prompt: "Mains" }],
      ["PUT", `${questionPath(meal.id)}/retired`, { retired: true }],
      ["DELETE", questionPath(meal.id), undefined],
      ["PUT", `${questionsPath()}/order`, { eventId: REC, orderedIds: [meal.id] }],
      ["POST", optionsPath(meal.id), { label: "Fish" }],
      ["PATCH", optionPath(meal.id, option.id), { label: "Beef" }],
      ["PUT", `${optionPath(meal.id, option.id)}/retired`, { retired: true }],
      ["DELETE", optionPath(meal.id, option.id), undefined],
    ] as const) {
      const res = await req(app, method, path, VIEWER, body);
      expect({ method, path, ...(await refused(res)) }).toEqual({
        method,
        path,
        status: 403,
        error: "read_only_role",
      });
    }
    expect(snapshot(db)).toEqual(before);
  });

  it("refuses a caller with no seat at the wedding, and one with no session", async () => {
    const { app, db } = setup();
    expect(await refused(await req(app, "GET", listPath(REC), STRANGER))).toEqual({
      status: 403,
      error: "forbidden",
    });
    const write = await req(app, "POST", questionsPath(), STRANGER, {
      eventId: REC,
      kind: "text",
      scope: "person",
      prompt: "Song?",
    });
    expect(await refused(write)).toEqual({ status: 403, error: "forbidden" });
    expect((await req(app, "GET", listPath(REC), undefined)).status).toBe(401);
    const anonymous = await req(app, "POST", questionsPath(), undefined, {
      eventId: REC,
      kind: "text",
      scope: "person",
      prompt: "Song?",
    });
    expect(anonymous.status).toBe(401);
    expect(snapshot(db)).toEqual({ questions: [], options: [] });
  });

  it("answers 404 for another wedding's event, question or option, and changes none of them", async () => {
    const { app, db } = setup();
    const theirs = await create(
      app,
      { eventId: OTHER_EVENT, kind: "single_choice", prompt: "Bus?", options: ["Yes", "No"] },
      STRANGER,
      theirBase,
    );
    const theirOption = theirs.options[0]!.id;
    const ours = await create(app, { kind: "single_choice", prompt: "Shuttle?", options: ["Yes"] });
    const before = snapshot(db);

    expect(await refused(await req(app, "GET", listPath(OTHER_EVENT), EDITOR))).toEqual({
      status: 404,
      error: "event_not_found",
    });
    const intoTheirEvent = await req(app, "POST", questionsPath(), EDITOR, {
      eventId: OTHER_EVENT,
      kind: "text",
      scope: "person",
      prompt: "Song?",
    });
    expect(await refused(intoTheirEvent)).toEqual({ status: 404, error: "event_not_found" });

    for (const [method, path, body] of [
      ["PATCH", questionPath(theirs.id), { prompt: "Mine now" }],
      ["PUT", `${questionPath(theirs.id)}/retired`, { retired: true }],
      ["DELETE", questionPath(theirs.id), undefined],
      ["POST", optionsPath(theirs.id), { label: "Maybe" }],
      ["PATCH", optionPath(theirs.id, theirOption), { label: "Mine now" }],
      ["PUT", `${optionPath(theirs.id, theirOption)}/retired`, { retired: true }],
      ["DELETE", optionPath(theirs.id, theirOption), undefined],
    ] as const) {
      const res = await req(app, method, path, EDITOR, body);
      expect({ method, path, ...(await refused(res)) }).toEqual({
        method,
        path,
        status: 404,
        error: "question_not_found",
      });
    }
    for (const [method, path, body] of [
      ["PATCH", optionPath(ours.id, theirOption), { label: "Mine now" }],
      ["PUT", `${optionPath(ours.id, theirOption)}/retired`, { retired: true }],
      ["DELETE", optionPath(ours.id, theirOption), undefined],
    ] as const) {
      const res = await req(app, method, path, EDITOR, body);
      expect({ method, path, ...(await refused(res)) }).toEqual({
        method,
        path,
        status: 404,
        error: "option_not_found",
      });
    }
    const reorder = await req(app, "PUT", `${questionsPath()}/order`, EDITOR, {
      eventId: OTHER_EVENT,
      orderedIds: [theirs.id],
    });
    expect(reorder.status).toBe(200);
    expect(snapshot(db)).toEqual(before);
  });

  it("answers 402 naming Gold to a write below Gold, and still serves the read", async () => {
    const { app, db } = setup("ivory");
    for (const [method, path, body] of [
      ["POST", questionsPath(), { eventId: REC, kind: "text", scope: "person", prompt: "Song?" }],
      ["PATCH", questionPath("rq_x"), { prompt: "Mains" }],
      ["PUT", `${questionPath("rq_x")}/retired`, { retired: true }],
      ["DELETE", questionPath("rq_x"), undefined],
      ["PUT", `${questionsPath()}/order`, { eventId: REC, orderedIds: ["rq_x"] }],
      ["POST", optionsPath("rq_x"), { label: "Fish" }],
      ["PATCH", optionPath("rq_x", "rqo_x"), { label: "Beef" }],
      ["PUT", `${optionPath("rq_x", "rqo_x")}/retired`, { retired: true }],
      ["DELETE", optionPath("rq_x", "rqo_x"), undefined],
    ] as const) {
      const res = await req(app, method, path, OWNER, body);
      expect({ method, path, status: res.status, body: await jsonBody(res) }).toEqual({
        method,
        path,
        status: 402,
        body: { error: "payment_required", tier: "gold" },
      });
    }
    expect(await list(app, REC, OWNER)).toEqual([]);
    expect(snapshot(db)).toEqual({ questions: [], options: [] });
  });
});

describe("rsvp questions — limits", () => {
  it("refuses a question past the event's live cap, and past its cap with retired ones counted", async () => {
    const { app, db } = setup();
    const refusedBefore = await counterValue(CIRE_METRICS.rsvpQuestionRefused, {
      reason: "question_limit",
    });
    const live: QuestionDto[] = [];
    for (let i = 0; i < MAX_LIVE_QUESTIONS_PER_EVENT; i += 1) {
      live.push(await create(app, { kind: "text", prompt: `Question ${i}` }));
    }
    const over = await req(app, "POST", questionsPath(), EDITOR, {
      eventId: REC,
      kind: "yes_no",
      scope: "household",
      prompt: "One more?",
    });
    expect(await refused(over)).toEqual({ status: 409, error: "question_limit" });
    expect(await counterValue(CIRE_METRICS.rsvpQuestionRefused, { reason: "question_limit" })).toBe(
      refusedBefore + 1,
    );

    await create(app, { eventId: CER, kind: "text", prompt: "Another event has room" });

    const retire = await req(app, "PUT", `${questionPath(live[0]!.id)}/retired`, EDITOR, {
      retired: true,
    });
    expect(retire.status).toBe(200);
    const replacement = await create(app, { kind: "text", prompt: "Replacement" });
    const back = await req(app, "PUT", `${questionPath(live[0]!.id)}/retired`, EDITOR, {
      retired: false,
    });
    expect(await refused(back)).toEqual({ status: 409, error: "question_limit" });
    expect((await list(app)).filter((q) => !q.retired)).toHaveLength(MAX_LIVE_QUESTIONS_PER_EVENT);

    const retiredSoFar = 1;
    seedQuestions(db, REC, MAX_QUESTIONS_PER_EVENT - MAX_LIVE_QUESTIONS_PER_EVENT - retiredSoFar, {
      retired: true,
      prefix: "old",
    });
    const removed = await req(app, "DELETE", questionPath(replacement.id), EDITOR);
    expect(removed.status).toBe(200);
    expect((await list(app)).length).toBe(MAX_QUESTIONS_PER_EVENT - 1);
    const last = await create(app, { kind: "text", prompt: "Fills the event" });
    expect((await list(app)).length).toBe(MAX_QUESTIONS_PER_EVENT);
    await req(app, "PUT", `${questionPath(last.id)}/retired`, EDITOR, { retired: true });
    const full = await req(app, "POST", questionsPath(), EDITOR, {
      eventId: REC,
      kind: "text",
      scope: "person",
      prompt: "No room left",
    });
    expect(await refused(full)).toEqual({ status: 409, error: "question_history_limit" });
    expect((await req(app, "DELETE", questionPath("rq_old_0"), EDITOR)).status).toBe(200);
    await create(app, { kind: "text", prompt: "Room again" });
  });

  it("refuses an option past the question's live cap, and past its cap with retired ones counted", async () => {
    const { app, db } = setup();
    const labels = Array.from({ length: MAX_LIVE_OPTIONS_PER_QUESTION }, (_, i) => `Dish ${i}`);
    const tooMany = await req(app, "POST", questionsPath(), EDITOR, {
      eventId: REC,
      kind: "meal",
      scope: "person",
      prompt: "Main course",
      options: [...labels, "One too many"],
    });
    expect(tooMany.status).toBe(400);

    const meal = await create(app, { kind: "meal", prompt: "Main course", options: labels });
    expect(meal.options.map((o) => o.label)).toEqual(labels);
    const ninth = await req(app, "POST", optionsPath(meal.id), EDITOR, { label: "Ninth" });
    expect(await refused(ninth)).toEqual({ status: 409, error: "option_limit" });

    const first = meal.options[0]!.id;
    const retire = await req(app, "PUT", `${optionPath(meal.id, first)}/retired`, EDITOR, {
      retired: true,
    });
    expect(retire.status).toBe(200);
    const added = await req(app, "POST", optionsPath(meal.id), EDITOR, { label: "Replacement" });
    expect(added.status).toBe(200);
    const back = await req(app, "PUT", `${optionPath(meal.id, first)}/retired`, EDITOR, {
      retired: false,
    });
    expect(await refused(back)).toEqual({ status: 409, error: "option_limit" });

    const retiredSoFar = 1;
    seedOptions(
      db,
      meal.id,
      MAX_OPTIONS_PER_QUESTION - MAX_LIVE_OPTIONS_PER_QUESTION - retiredSoFar,
      "old",
    );
    const replacement = ((await added.json()) as { question: QuestionDto }).question.options.find(
      (o) => o.label === "Replacement",
    )!;
    await req(app, "PUT", `${optionPath(meal.id, replacement.id)}/retired`, EDITOR, {
      retired: true,
    });
    const full = await req(app, "POST", optionsPath(meal.id), EDITOR, { label: "No room left" });
    expect(await refused(full)).toEqual({ status: 409, error: "option_history_limit" });
    expect((await req(app, "DELETE", optionPath(meal.id, "rqo_old_0"), EDITOR)).status).toBe(200);
    expect((await req(app, "POST", optionsPath(meal.id), EDITOR, { label: "Room" })).status).toBe(
      200,
    );
  });

  it("refuses a second live meal question at an event, by adding one or by bringing one back", async () => {
    const { app } = setup();
    const first = await create(app, { kind: "meal", prompt: "Main course", options: ["Lamb"] });
    const second = await req(app, "POST", questionsPath(), EDITOR, {
      eventId: REC,
      kind: "meal",
      scope: "person",
      prompt: "Dessert",
      options: ["Cake"],
    });
    expect(await refused(second)).toEqual({ status: 409, error: "meal_exists" });
    expect((await list(app)).map((q) => q.id)).toEqual([first.id]);

    await create(app, { eventId: CER, kind: "meal", prompt: "Canapés", options: ["Blini"] });

    await req(app, "PUT", `${questionPath(first.id)}/retired`, EDITOR, { retired: true });
    const replacement = await create(app, {
      kind: "meal",
      prompt: "Main course",
      options: ["Fish"],
    });
    const back = await req(app, "PUT", `${questionPath(first.id)}/retired`, EDITOR, {
      retired: false,
    });
    expect(await refused(back)).toEqual({ status: 409, error: "meal_exists" });
    expect((await list(app)).map((q) => [q.id, q.retired])).toEqual([
      [first.id, true],
      [replacement.id, false],
    ]);
  });
});

describe("rsvp questions — answered wording", () => {
  it("refuses editing or deleting a question once anyone has answered it, for a person or a household", async () => {
    const { app, db } = setup();
    const song = await create(app, { kind: "text", prompt: "Song request?" });
    const bus = await create(app, { kind: "yes_no", scope: "household", prompt: "Need the bus?" });
    const fresh = await create(app, { kind: "text", prompt: "Anything else?" });
    personAnswer(db, song.id, "g_ada", { textValue: "Dancing Queen" });
    householdAnswer(db, bus.id, "fam_a", true);
    const before = snapshot(db);

    for (const question of [song, bus]) {
      const edit = await req(app, "PATCH", questionPath(question.id), EDITOR, { prompt: "New" });
      expect({ id: question.id, ...(await refused(edit)) }).toEqual({
        id: question.id,
        status: 409,
        error: "question_answered",
      });
      const remove = await req(app, "DELETE", questionPath(question.id), EDITOR);
      expect({ id: question.id, ...(await refused(remove)) }).toEqual({
        id: question.id,
        status: 409,
        error: "question_answered",
      });
    }
    expect(snapshot(db)).toEqual(before);
    expect((await list(app)).map((q) => [q.id, q.answerCount])).toEqual([
      [song.id, 1],
      [bus.id, 1],
      [fresh.id, 0],
    ]);

    const edited = await req(app, "PATCH", questionPath(fresh.id), EDITOR, { prompt: "Notes?" });
    expect(edited.status).toBe(200);
    expect(((await edited.json()) as { question: QuestionDto }).question).toMatchObject({
      prompt: "Notes?",
      rev: fresh.rev + 1,
    });
    expect((await req(app, "DELETE", questionPath(fresh.id), EDITOR)).status).toBe(200);
    expect(
      (await req(app, "PUT", `${questionPath(song.id)}/retired`, EDITOR, { retired: true })).status,
    ).toBe(200);
  });

  it("refuses editing or deleting an option someone has chosen, and lets it be retired", async () => {
    const { app, db } = setup();
    const meal = await create(app, {
      kind: "meal",
      prompt: "Main course",
      options: ["Lamb", "Fish"],
    });
    const [lamb, fish] = meal.options as [OptionDto, OptionDto];
    personAnswer(db, meal.id, "g_ada", { optionId: lamb.id });
    const before = snapshot(db);

    const edit = await req(app, "PATCH", optionPath(meal.id, lamb.id), EDITOR, { label: "Beef" });
    expect(await refused(edit)).toEqual({ status: 409, error: "option_answered" });
    const remove = await req(app, "DELETE", optionPath(meal.id, lamb.id), EDITOR);
    expect(await refused(remove)).toEqual({ status: 409, error: "option_answered" });
    expect(snapshot(db)).toEqual(before);

    const renamed = await req(app, "PATCH", optionPath(meal.id, fish.id), EDITOR, {
      label: "Salmon",
    });
    expect(renamed.status).toBe(200);
    const retired = await req(app, "PUT", `${optionPath(meal.id, lamb.id)}/retired`, EDITOR, {
      retired: true,
    });
    expect(retired.status).toBe(200);
    const [read] = await list(app);
    expect(read).toMatchObject({ answerCount: 1, retiredSelections: 1, rev: meal.rev + 2 });
    expect(read!.options.map((o) => [o.label, o.retired, o.answerCount])).toEqual([
      ["Lamb", true, 1],
      ["Salmon", false, 0],
    ]);
    expect((await req(app, "DELETE", optionPath(meal.id, fish.id), EDITOR)).status).toBe(200);
  });
});

describe("rsvp questions — what a body may hold", () => {
  it("refuses options on a question that takes none, and a meal asked of a household", async () => {
    const { app, db } = setup();
    for (const body of [
      { kind: "text", scope: "person", prompt: "Song?", options: ["Any"] },
      { kind: "yes_no", scope: "household", prompt: "Bus?", options: ["Yes"] },
      { kind: "meal", scope: "household", prompt: "Main course", options: ["Lamb"] },
      { kind: "poll", scope: "person", prompt: "Which?" },
    ]) {
      const res = await req(app, "POST", questionsPath(), EDITOR, { eventId: REC, ...body });
      expect({ body, status: res.status }).toEqual({ body, status: 400 });
    }
    const text = await create(app, { kind: "text", prompt: "Song?" });
    const option = await req(app, "POST", optionsPath(text.id), EDITOR, { label: "Any" });
    expect(await refused(option)).toEqual({ status: 409, error: "options_not_allowed" });
    expect(snapshot(db).options).toEqual([]);
  });

  it("refuses wording that is blank, too long or hides characters, and folds lookalikes", async () => {
    const { app, db } = setup();
    for (const prompt of [
      "   ",
      "x".repeat(MAX_QUESTION_PROMPT_CHARS + 1),
      "Main\u202ecourse",
      "Main\ncourse",
      "\u3164",
    ]) {
      const res = await req(app, "POST", questionsPath(), EDITOR, {
        eventId: REC,
        kind: "text",
        scope: "person",
        prompt,
      });
      expect({ prompt, status: res.status }).toEqual({ prompt, status: 400 });
    }
    expect(snapshot(db).questions).toEqual([]);
    const meal = await create(app, {
      kind: "meal",
      prompt: "  ＭＡＩＮ course  ",
      options: [" ﬁsh "],
    });
    expect([meal.prompt, meal.options[0]!.label]).toEqual(["MAIN course", "fish"]);
    for (const label of ["", "x".repeat(MAX_OPTION_LABEL_CHARS + 1), "Fi\u200bsh"]) {
      const res = await req(app, "POST", optionsPath(meal.id), EDITOR, { label });
      expect({ label, status: res.status }).toEqual({ label, status: 400 });
    }
    expect(snapshot(db).options).toHaveLength(1);
  });
});
