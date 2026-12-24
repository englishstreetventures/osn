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
  rsvps,
  weddingHosts,
} from "@cire/db";
import {
  GUEST_DIETARY_CONSENT,
  GUEST_RSVP_CONSENT,
  MAX_LIVE_OPTIONS_PER_QUESTION,
  MAX_LIVE_QUESTIONS_PER_EVENT,
  MAX_OPTION_LABEL_CHARS,
  MAX_OPTIONS_PER_QUESTION,
  MAX_QUESTION_PROMPT_CHARS,
  MAX_QUESTIONS_PER_EVENT,
  ORGANISER_RSVP_ATTESTATION,
} from "@cire/dietary";
import { createRateLimiter } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { asc, eq } from "drizzle-orm";

import { createApp } from "../../src/app";
import { createDb, seedBootstrapWedding } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { CIRE_METRICS } from "../../src/metrics";
import { appRequest, jsonBody, setTier } from "../test-helpers";
import { captureLogs } from "../test-helpers/capture-logs";
import { captureSpans } from "../test-helpers/capture-spans";
import { instantOf } from "../test-helpers/instant";
import { counterValue } from "../test-helpers/metrics-harness";
import { seedOrganiserSession } from "../test-helpers/organiser-session";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";
import { countedStream, streamedInit } from "../test-helpers/streamed-body";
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

function setup(
  tier: "ivory" | "gold" | "crimson" = "gold",
  rsvpQuestionLimiter = createRateLimiter({ maxRequests: 10_000, windowMs: 60_000 }),
) {
  const db = buildDb(tier);
  return { db, app: createApp(db, { osnTestKey: auth.key, rsvpQuestionLimiter }) };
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
  chosen: boolean;
  shownCount: number;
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
        retiredAt: opts.retired ? instantOf(now) : null,
        createdAt: instantOf(now),
        updatedAt: instantOf(now),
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
        retiredAt: instantOf(now),
        createdAt: instantOf(now),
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
      updatedAt: Temporal.Now.instant(),
      ...value,
    })
    .run();
}

function householdAnswer(
  db: TestDb,
  questionId: string,
  familyId: string,
  value: { optionId: string } | { boolValue: boolean },
) {
  db.insert(rsvpHouseholdAnswers)
    .values({
      questionId,
      eventId: REC,
      familyId,
      answeredBy: "household",
      updatedAt: Temporal.Now.instant(),
      ...value,
    })
    .run();
}

const REASONS = [
  "question_limit",
  "question_history_limit",
  "option_limit",
  "option_history_limit",
  "meal_exists",
  "question_answered",
  "option_answered",
  "options_not_allowed",
] as const;

async function refusalCounts(): Promise<Record<string, number>> {
  return Object.fromEntries(
    await Promise.all(
      REASONS.map(
        async (reason) =>
          [reason, await counterValue(CIRE_METRICS.rsvpQuestionRefused, { reason })] as const,
      ),
    ),
  );
}

function grew(before: Record<string, number>, after: Record<string, number>) {
  return Object.fromEntries(
    Object.entries(after)
      .filter(([key, value]) => value !== before[key])
      .map(([key, value]) => [key, value - (before[key] ?? 0)]),
  );
}

function breakQuestionTables(db: TestDb) {
  const client = db.$client;
  const query = client.query.bind(client);
  Object.defineProperty(client, "query", {
    configurable: true,
    value: (text: string) => {
      if (text.includes("rsvp_question")) throw new Error("disk I/O error");
      return query(text);
    },
  });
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

  it("takes a live organiser cookie on a read and a write, and refuses both with one that names no session", async () => {
    const { app, db } = setup();
    const send = (session: string, method: string, path: string, body?: object) =>
      appRequest(app, path, {
        method,
        headers: { "Content-Type": "application/json", cookie: `cire_org_session=${session}` },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    const body = { eventId: REC, kind: "text", scope: "person", prompt: "A song?" };
    const live = await seedOrganiserSession(db, EDITOR);
    expect((await send(live, "POST", questionsPath(), body)).status).toBe(200);
    const read = await send(live, "GET", listPath(REC));
    expect(read.status).toBe(200);
    expect(
      ((await read.json()) as { questions: QuestionDto[] }).questions.map((q) => q.prompt),
    ).toEqual(["A song?"]);

    const before = snapshot(db);
    const dead = "not-a-live-session-token";
    expect((await send(dead, "GET", listPath(REC))).status).toBe(401);
    expect((await send(dead, "POST", questionsPath(), body)).status).toBe(401);
    expect(snapshot(db)).toEqual(before);
  });

  it("answers 429 to an editor past the write budget, writes nothing, and leaves reads and the owner alone", async () => {
    const { app, db } = setup("gold", createRateLimiter({ maxRequests: 1, windowMs: 60_000 }));
    const song = await create(app, { kind: "text", prompt: "A song?" });
    const before = snapshot(db);
    const another = { eventId: REC, kind: "text", scope: "person", prompt: "Another?" };
    expect((await req(app, "POST", questionsPath(), EDITOR, another)).status).toBe(429);
    expect((await req(app, "DELETE", questionPath(song.id), EDITOR)).status).toBe(429);
    expect(snapshot(db)).toEqual(before);
    expect(await list(app)).toHaveLength(1);
    expect((await req(app, "POST", questionsPath(), OWNER, another)).status).toBe(200);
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
    const refusedBefore = await refusalCounts();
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
    expect(grew(refusedBefore, await refusalCounts())).toEqual({
      question_limit: 2,
      question_history_limit: 1,
    });
  });

  it("names the live cap when the live cap and the total cap are both full", async () => {
    const { app, db } = setup();
    seedQuestions(db, REC, MAX_QUESTIONS_PER_EVENT - MAX_LIVE_QUESTIONS_PER_EVENT, {
      retired: true,
      prefix: "old",
    });
    for (let i = 0; i < MAX_LIVE_QUESTIONS_PER_EVENT; i += 1) {
      await create(app, { kind: "text", prompt: `Question ${i}` });
    }
    const over = await req(app, "POST", questionsPath(), EDITOR, {
      eventId: REC,
      kind: "text",
      scope: "person",
      prompt: "One more?",
    });
    expect(await refused(over)).toEqual({ status: 409, error: "question_limit" });

    const labels = Array.from({ length: MAX_LIVE_OPTIONS_PER_QUESTION }, (_, i) => `Dish ${i}`);
    const meal = await create(app, {
      eventId: CER,
      kind: "meal",
      prompt: "Mains",
      options: labels,
    });
    seedOptions(db, meal.id, MAX_OPTIONS_PER_QUESTION - MAX_LIVE_OPTIONS_PER_QUESTION, "old");
    const ninth = await req(app, "POST", optionsPath(meal.id), EDITOR, { label: "Ninth" });
    expect(await refused(ninth)).toEqual({ status: 409, error: "option_limit" });
  });

  it("refuses an option past the question's live cap, and past its cap with retired ones counted", async () => {
    const { app, db } = setup();
    const refusedBefore = await refusalCounts();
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
    expect(grew(refusedBefore, await refusalCounts())).toEqual({
      option_limit: 2,
      option_history_limit: 1,
    });
  });

  it("refuses a second live meal question at an event, by adding one or by bringing one back", async () => {
    const { app } = setup();
    const refusedBefore = await refusalCounts();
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
    expect(grew(refusedBefore, await refusalCounts())).toEqual({ meal_exists: 2 });
  });
});

describe("rsvp questions — answered wording", () => {
  it("refuses editing or deleting a question once anyone has answered it, for a person or a household", async () => {
    const { app, db } = setup();
    const refusedBefore = await refusalCounts();
    const song = await create(app, { kind: "text", prompt: "Song request?" });
    const bus = await create(app, { kind: "yes_no", scope: "household", prompt: "Need the bus?" });
    const fresh = await create(app, { kind: "text", prompt: "Anything else?" });
    personAnswer(db, song.id, "g_ada", { textValue: "Dancing Queen" });
    householdAnswer(db, bus.id, "fam_a", { boolValue: true });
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
    expect(grew(refusedBefore, await refusalCounts())).toEqual({ question_answered: 4 });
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
    const refusedBefore = await refusalCounts();

    const edit = await req(app, "PATCH", optionPath(meal.id, lamb.id), EDITOR, { label: "Beef" });
    expect(await refused(edit)).toEqual({ status: 409, error: "option_answered" });
    const remove = await req(app, "DELETE", optionPath(meal.id, lamb.id), EDITOR);
    expect(await refused(remove)).toEqual({ status: 409, error: "option_answered" });
    expect(snapshot(db)).toEqual(before);
    expect(grew(refusedBefore, await refusalCounts())).toEqual({ option_answered: 2 });

    const renamed = await req(app, "PATCH", optionPath(meal.id, fish.id), EDITOR, {
      label: "Salmon",
    });
    expect(renamed.status).toBe(200);
    const retired = await req(app, "PUT", `${optionPath(meal.id, lamb.id)}/retired`, EDITOR, {
      retired: true,
    });
    expect(retired.status).toBe(200);
    const [read] = await list(app);
    expect(read).toMatchObject({ answerCount: 1, rev: meal.rev + 2 });
    expect(read!.options.map((o) => [o.label, o.retired, o.chosen])).toEqual([
      ["Lamb", true, true],
      ["Salmon", false, false],
    ]);
    const added = await req(app, "POST", optionsPath(meal.id), EDITOR, { label: "Pie" });
    expect(added.status).toBe(200);
    const longer = ((await added.json()) as { question: QuestionDto }).question;
    expect(longer.rev).toBe(meal.rev + 3);
    const removed = await req(app, "DELETE", optionPath(meal.id, fish.id), EDITOR);
    expect(removed.status).toBe(200);
    const after = ((await removed.json()) as { question: QuestionDto }).question;
    expect(after.options.map((o) => o.label)).toEqual(["Lamb", "Pie"]);
    expect(after.rev).toBe(meal.rev + 4);
  });

  it("tells anyone of the couple that a choice is taken, and counts only the answers they may read", async () => {
    const { app, db } = setup();
    const meal = await create(app, { kind: "meal", prompt: "Main?", options: ["Lamb", "Fish"] });
    const [lamb] = meal.options as [OptionDto, OptionDto];
    await req(app, "PUT", `${optionPath(meal.id, lamb.id)}/retired`, EDITOR, { retired: true });
    const bus = await create(app, {
      kind: "single_choice",
      scope: "household",
      prompt: "Which bus?",
      options: ["Early", "Late"],
    });
    personAnswer(db, meal.id, "g_ada", { optionId: lamb.id });
    householdAnswer(db, bus.id, "fam_a", { optionId: bus.options[0]!.id });
    const shown = async () => {
      const [dish, coach] = await list(app, REC, VIEWER);
      expect([dish, coach].map((q) => [q!.answerCount, q!.options.map((o) => o.chosen)])).toEqual([
        [1, [true, false]],
        [1, [true, false]],
      ]);
      expect(dish!.retiredSelections).toBe(dish!.options[0]!.shownCount);
      return [dish, coach].map((q) => q!.options.map((o) => o.shownCount));
    };
    expect(await shown()).toEqual([
      [0, 0],
      [0, 0],
    ]);

    const covered = {
      status: "attending",
      consentSource: "guest",
      dietaryConsentVersion: GUEST_RSVP_CONSENT.version,
      hostAttestedVersion: null,
    } as const;
    db.insert(rsvps)
      .values({
        id: "r_ada",
        guestId: "g_ada",
        eventId: REC,
        createdAt: Temporal.Now.instant(),
        ...covered,
      })
      .run();
    const replies = [
      [{}, 1],
      [{ status: "maybe" }, 0],
      [{ dietaryConsentVersion: GUEST_DIETARY_CONSENT.version }, 0],
      [
        {
          dietaryConsentVersion: GUEST_DIETARY_CONSENT.version,
          hostAttestedVersion: ORGANISER_RSVP_ATTESTATION.version,
        },
        1,
      ],
    ] as const;
    for (const [reply, n] of replies) {
      db.update(rsvps)
        .set({ ...covered, ...reply })
        .run();
      expect(await shown()).toEqual([
        [n, 0],
        [n, 0],
      ]);
    }
    db.update(families).set({ deactivatedAt: new Date() }).where(eq(families.id, "fam_a")).run();
    expect(await shown()).toEqual([
      [0, 0],
      [0, 0],
    ]);
  });

  it("counts a household's choice against that option alone", async () => {
    const { app, db } = setup();
    const bus = await create(app, {
      kind: "single_choice",
      scope: "household",
      prompt: "Which bus?",
      options: ["Early", "Late"],
    });
    const [early, late] = bus.options as [OptionDto, OptionDto];
    householdAnswer(db, bus.id, "fam_a", { optionId: early.id });
    const [read] = await list(app);
    expect(read!.options.map((o) => [o.label, o.chosen])).toEqual([
      ["Early", true],
      ["Late", false],
    ]);
    const relabel = await req(app, "PATCH", optionPath(bus.id, early.id), EDITOR, {
      label: "Dawn",
    });
    expect(await refused(relabel)).toEqual({ status: 409, error: "option_answered" });
    const renamed = await req(app, "PATCH", optionPath(bus.id, late.id), EDITOR, {
      label: "Night",
    });
    expect(renamed.status).toBe(200);
    expect(
      ((await renamed.json()) as { question: QuestionDto }).question.options.map((o) => o.label),
    ).toEqual(["Early", "Night"]);
    const added = await req(app, "POST", optionsPath(bus.id), EDITOR, { label: "Midnight" });
    expect(added.status).toBe(200);
    expect(
      ((await added.json()) as { question: QuestionDto }).question.options.map((o) => o.label),
    ).toEqual(["Early", "Night", "Midnight"]);
  });
});

describe("rsvp questions — order and retirement", () => {
  it("puts an event's questions in the order given, leaving other events' questions alone", async () => {
    const { app } = setup();
    const a = await create(app, { kind: "text", prompt: "A" });
    const b = await create(app, { kind: "text", prompt: "B" });
    const c = await create(app, { kind: "text", prompt: "C" });
    const elsewhere = await create(app, { eventId: CER, kind: "text", prompt: "Elsewhere" });

    const res = await req(app, "PUT", `${questionsPath()}/order`, EDITOR, {
      eventId: REC,
      orderedIds: [c.id, a.id, elsewhere.id, b.id],
    });
    expect({ status: res.status, body: await jsonBody(res) }).toEqual({
      status: 200,
      body: { ok: true },
    });
    expect((await list(app)).map((q) => q.prompt)).toEqual(["C", "A", "B"]);
    expect((await list(app, CER)).map((q) => [q.prompt, q.sortOrder])).toEqual([
      ["Elsewhere", elsewhere.sortOrder],
    ]);
    const reordered = { action: "reorder", kind: "mixed" };
    const reorders = await counterValue(CIRE_METRICS.rsvpQuestionChanged, reordered);
    for (const orderedIds of [[], [c.id, a.id, elsewhere.id, b.id]]) {
      const nothing = await req(app, "PUT", `${questionsPath()}/order`, EDITOR, {
        eventId: REC,
        orderedIds,
      });
      expect(nothing.status).toBe(200);
    }
    expect((await list(app)).map((q) => q.prompt)).toEqual(["C", "A", "B"]);
    expect(await counterValue(CIRE_METRICS.rsvpQuestionChanged, reordered)).toBe(reorders);
  });

  it("retires a question or option already retired without refusing or writing, and answers with it", async () => {
    const { app, db } = setup();
    const meal = await create(app, { kind: "meal", prompt: "Mains", options: ["Lamb", "Fish"] });
    const lamb = meal.options[0]!.id;
    const retire = async () => {
      const question = await req(app, "PUT", `${questionPath(meal.id)}/retired`, EDITOR, {
        retired: true,
      });
      expect(question.status).toBe(200);
      expect(((await question.json()) as { question: QuestionDto }).question.retired).toBe(true);
      const option = await req(app, "PUT", `${optionPath(meal.id, lamb)}/retired`, EDITOR, {
        retired: true,
      });
      expect(option.status).toBe(200);
      expect(
        ((await option.json()) as { question: QuestionDto }).question.options.map((o) => o.retired),
      ).toEqual([true, false]);
    };
    const retirements = () =>
      Promise.all(
        ["retire", "option_retire"].map((action) =>
          counterValue(CIRE_METRICS.rsvpQuestionChanged, { action, kind: "meal" }),
        ),
      );
    await retire();
    const retiredAt = new Date("2026-06-01T00:00:00Z");
    db.update(rsvpQuestions)
      .set({ retiredAt: instantOf(retiredAt) })
      .run();
    db.update(rsvpQuestionOptions)
      .set({ retiredAt: instantOf(retiredAt) })
      .where(eq(rsvpQuestionOptions.id, lamb))
      .run();
    const before = { stored: snapshot(db), retirements: await retirements() };
    await retire();
    expect({ stored: snapshot(db), retirements: await retirements() }).toEqual(before);
    const removed = await req(app, "DELETE", questionPath(meal.id), EDITOR);
    expect({ status: removed.status, body: await jsonBody(removed) }).toEqual({
      status: 200,
      body: { ok: true },
    });
  });

  it("takes wording already stored as no edit, before and after someone has answered", async () => {
    const { app, db } = setup();
    const meal = await create(app, { kind: "meal", prompt: "Mains", options: ["Lamb"] });
    const lamb = meal.options[0]!.id;
    const edits = () =>
      Promise.all(
        ["update", "option_update"].map((action) =>
          counterValue(CIRE_METRICS.rsvpQuestionChanged, { action, kind: "meal" }),
        ),
      );
    const save = async () => {
      const prompt = await req(app, "PATCH", questionPath(meal.id), EDITOR, { prompt: "Main?" });
      const label = await req(app, "PATCH", optionPath(meal.id, lamb), EDITOR, { label: "Beef" });
      expect([prompt.status, label.status]).toEqual([200, 200]);
      return ((await label.json()) as { question: QuestionDto }).question;
    };
    const [updates, optionUpdates] = await edits();
    const refusals = await refusalCounts();
    const saved = await save();
    expect(saved).toMatchObject({ prompt: "Main?", rev: meal.rev + 2 });
    const stored = snapshot(db);

    expect(await save()).toEqual(saved);
    personAnswer(db, meal.id, "g_ada", { optionId: lamb });
    expect(await save()).toMatchObject({ prompt: "Main?", rev: saved.rev, answerCount: 1 });

    expect(snapshot(db)).toEqual(stored);
    expect(await edits()).toEqual([updates! + 1, optionUpdates! + 1]);
    expect(grew(refusals, await refusalCounts())).toEqual({});
  });
});

describe("rsvp questions — what the routes report", () => {
  it("counts each change by action and kind, each refusal by reason, and opens a span for each", async () => {
    const { app, db } = setup();
    const changes = [
      ["create", "meal"],
      ["create", "text"],
      ["update", "text"],
      ["retire", "text"],
      ["unretire", "text"],
      ["reorder", "mixed"],
      ["option_add", "meal"],
      ["option_update", "meal"],
      ["option_retire", "meal"],
      ["option_unretire", "meal"],
      ["option_remove", "meal"],
      ["remove", "text"],
    ] as const;
    const changed = async () =>
      Promise.all(
        changes.map(([action, kind]) =>
          counterValue(CIRE_METRICS.rsvpQuestionChanged, { action, kind }),
        ),
      );
    const changedBefore = await changed();
    const refusedBefore = await refusalCounts();

    const spans = await captureSpans(async () => {
      const meal = await create(app, { kind: "meal", prompt: "Mains", options: ["Lamb"] });
      const text = await create(app, { kind: "text", prompt: "Song?" });
      await req(app, "PATCH", questionPath(text.id), EDITOR, { prompt: "Song request?" });
      await req(app, "PUT", `${questionPath(text.id)}/retired`, EDITOR, { retired: true });
      await req(app, "PUT", `${questionPath(text.id)}/retired`, EDITOR, { retired: false });
      await req(app, "PUT", `${questionsPath()}/order`, EDITOR, {
        eventId: REC,
        orderedIds: [text.id, meal.id],
      });
      const added = await req(app, "POST", optionsPath(meal.id), EDITOR, { label: "Fish" });
      const fish = ((await added.json()) as { question: QuestionDto }).question.options[1]!.id;
      await req(app, "PATCH", optionPath(meal.id, fish), EDITOR, { label: "Salmon" });
      await req(app, "PUT", `${optionPath(meal.id, fish)}/retired`, EDITOR, { retired: true });
      await req(app, "PUT", `${optionPath(meal.id, fish)}/retired`, EDITOR, { retired: false });
      await req(app, "DELETE", optionPath(meal.id, fish), EDITOR);
      await req(app, "DELETE", questionPath(text.id), EDITOR);
      await list(app);

      const other = await create(app, { kind: "text", prompt: "Anything else?" });
      await req(app, "POST", optionsPath(other.id), EDITOR, { label: "Yes" });
      await req(app, "POST", questionsPath(), EDITOR, {
        eventId: REC,
        kind: "meal",
        scope: "person",
        prompt: "Dessert",
      });
      personAnswer(db, other.id, "g_ada", { textValue: "No" });
      personAnswer(db, meal.id, "g_ada", { optionId: meal.options[0]!.id });
      await req(app, "PATCH", questionPath(other.id), EDITOR, { prompt: "More?" });
      await req(app, "PATCH", optionPath(meal.id, meal.options[0]!.id), EDITOR, { label: "Beef" });
    });

    const changedAfter = await changed();
    expect(
      Object.fromEntries(
        changes.map(([action, kind], i) => [
          `${action}/${kind}`,
          changedAfter[i]! - changedBefore[i]!,
        ]),
      ),
    ).toEqual({
      "create/meal": 1,
      "create/text": 2,
      "update/text": 1,
      "retire/text": 1,
      "unretire/text": 1,
      "reorder/mixed": 1,
      "option_add/meal": 1,
      "option_update/meal": 1,
      "option_retire/meal": 1,
      "option_unretire/meal": 1,
      "option_remove/meal": 1,
      "remove/text": 1,
    });
    expect(grew(refusedBefore, await refusalCounts())).toEqual({
      options_not_allowed: 1,
      meal_exists: 1,
      question_answered: 1,
      option_answered: 1,
    });
    expect(
      [...new Set(spans.map((span) => span.name))]
        .filter((name) => name.startsWith("cire.rsvp_question."))
        .toSorted(),
    ).toEqual([
      "cire.rsvp_question.create",
      "cire.rsvp_question.list",
      "cire.rsvp_question.option.add",
      "cire.rsvp_question.option.remove",
      "cire.rsvp_question.option.setRetired",
      "cire.rsvp_question.option.update",
      "cire.rsvp_question.remove",
      "cire.rsvp_question.reorder",
      "cire.rsvp_question.setRetired",
      "cire.rsvp_question.update",
    ]);
  });

  it("answers 500 on a database failure, logging the wedding and operation but no wording", async () => {
    const { app, db } = setup();
    const meal = await create(app, { kind: "meal", prompt: "Secret menu", options: ["Hidden"] });
    const option = meal.options[0]!.id;
    const list200 = await req(app, "GET", listPath(REC), EDITOR);
    expect(list200.headers.get("cache-control")).toBe("no-store");
    breakQuestionTables(db);
    for (const [operation, method, path, body] of [
      ["list", "GET", listPath(REC), undefined],
      [
        "create",
        "POST",
        questionsPath(),
        { eventId: REC, kind: "text", scope: "person", prompt: "Secret song" },
      ],
      ["update", "PATCH", questionPath(meal.id), { prompt: "Secret mains" }],
      ["setRetired", "PUT", `${questionPath(meal.id)}/retired`, { retired: true }],
      ["remove", "DELETE", questionPath(meal.id), undefined],
      ["reorder", "PUT", `${questionsPath()}/order`, { eventId: REC, orderedIds: [meal.id] }],
      ["addOption", "POST", optionsPath(meal.id), { label: "Secret dish" }],
      ["updateOption", "PATCH", optionPath(meal.id, option), { label: "Secret dish" }],
      ["setOptionRetired", "PUT", `${optionPath(meal.id, option)}/retired`, { retired: true }],
      ["removeOption", "DELETE", optionPath(meal.id, option), undefined],
    ] as const) {
      let res: Response | undefined;
      const logs = await captureLogs(async () => {
        res = await req(app, method, path, EDITOR, body);
      });
      expect({ operation, status: res!.status, body: await jsonBody(res!) }).toEqual({
        operation,
        status: 500,
        body: { error: "Internal error" },
      });
      expect(logs).toContain("rsvp question request failed");
      expect(logs).toContain(W);
      expect(logs).toMatch(new RegExp(`operation\\W+${operation}\\b`));
      expect(logs).not.toContain("Secret");
      expect(logs).not.toContain("Hidden");
    }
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
    const text = await create(app, { kind: "text", prompt: "Song?", options: [] });
    expect(text.options).toEqual([]);
    const bus = await create(app, { kind: "yes_no", scope: "household", prompt: "Bus?" });
    expect(bus.options).toEqual([]);
    const option = await req(app, "POST", optionsPath(text.id), EDITOR, { label: "Any" });
    expect(await refused(option)).toEqual({ status: 409, error: "options_not_allowed" });
    expect(snapshot(db).options).toEqual([]);
  });

  it("refuses a malformed body or query on every route, and changes nothing", async () => {
    const { app, db } = setup();
    const meal = await create(app, { kind: "meal", prompt: "Mains", options: ["Lamb"] });
    const option = meal.options[0]!.id;
    const before = snapshot(db);
    for (const [method, path, body] of [
      ["GET", questionsPath(), undefined],
      ["GET", listPath("!x"), undefined],
      ["GET", listPath("x!"), undefined],
      ["PATCH", questionPath(meal.id), { prompt: "" }],
      ["PUT", `${questionPath(meal.id)}/retired`, { retired: "yes" }],
      ["PUT", `${questionsPath()}/order`, { eventId: "x!", orderedIds: [] }],
      ["PUT", `${questionsPath()}/order`, { eventId: REC, orderedIds: ["!x"] }],
      ["PATCH", optionPath(meal.id, option), { label: "" }],
      ["PUT", `${optionPath(meal.id, option)}/retired`, { retired: "yes" }],
    ] as const) {
      const res = await req(app, method, path, EDITOR, body);
      expect({ method, path, body, ...(await refused(res)) }).toEqual({
        method,
        path,
        body,
        status: 400,
        error: "Missing or invalid fields",
      });
    }
    expect(snapshot(db)).toEqual(before);
  });

  it("refuses a body over the bound with 413 on every route that takes one, without reading it whole", async () => {
    const { app, db } = setup();
    const meal = await create(app, { kind: "meal", prompt: "Mains", options: ["Lamb"] });
    const lamb = meal.options[0]!.id;
    const before = snapshot(db);
    const headers = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${await auth.sign(EDITOR)}`,
    };
    for (const [method, path] of [
      ["POST", questionsPath()],
      ["PUT", `${questionsPath()}/order`],
      ["PATCH", questionPath(meal.id)],
      ["PUT", `${questionPath(meal.id)}/retired`],
      ["POST", optionsPath(meal.id)],
      ["PATCH", optionPath(meal.id, lamb)],
      ["PUT", `${optionPath(meal.id, lamb)}/retired`],
    ] as const) {
      const { body, seen } = countedStream(new Uint8Array(1024).fill(0x20), 1_000);
      const streamed = await appRequest(app, path, { ...streamedInit(body, headers), method });
      expect({ method, path, ...(await refused(streamed)) }).toEqual({
        method,
        path,
        status: 413,
        error: "Payload too large",
      });
      expect(seen.cancelled).toBe(true);
      expect(seen.pulled).toBeLessThan(40);
      const declared = await appRequest(app, path, {
        method,
        headers: { ...headers, "Content-Length": String(64 * 1024) },
        body: "{}",
      });
      expect(declared.status).toBe(413);
    }
    expect(snapshot(db)).toEqual(before);
  });

  it("refuses a body that is not JSON with 400 on every route that takes one", async () => {
    const { app, db } = setup();
    const meal = await create(app, { kind: "meal", prompt: "Mains", options: ["Lamb"] });
    const lamb = meal.options[0]!.id;
    const before = snapshot(db);
    const headers = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${await auth.sign(EDITOR)}`,
    };
    for (const [method, path] of [
      ["POST", questionsPath()],
      ["PUT", `${questionsPath()}/order`],
      ["PATCH", questionPath(meal.id)],
      ["PUT", `${questionPath(meal.id)}/retired`],
      ["POST", optionsPath(meal.id)],
      ["PATCH", optionPath(meal.id, lamb)],
      ["PUT", `${optionPath(meal.id, lamb)}/retired`],
    ] as const) {
      const res = await appRequest(app, path, { method, headers, body: '{"prompt":' });
      expect({ method, path, ...(await refused(res)) }).toEqual({
        method,
        path,
        status: 400,
        error: "Missing or invalid fields",
      });
    }
    expect(snapshot(db)).toEqual(before);
  });

  it("refuses wording that is blank, too long or hides characters, and folds lookalikes", async () => {
    const { app, db } = setup();
    for (const prompt of [
      "   ",
      "x".repeat(MAX_QUESTION_PROMPT_CHARS + 1),
      "Main\u202ecourse",
      "Main\ncourse",
      "\u3164",
      "\u200D",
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
    for (const label of ["", "x".repeat(MAX_OPTION_LABEL_CHARS + 1), "Fi\u200bsh", "\uFE0F"]) {
      const res = await req(app, "POST", optionsPath(meal.id), EDITOR, { label });
      expect({ label, status: res.status }).toEqual({ label, status: 400 });
    }
    expect(snapshot(db).options).toHaveLength(1);
    const heart = await req(app, "POST", optionsPath(meal.id), EDITOR, { label: "\u2764\uFE0F" });
    expect(heart.status).toBe(200);
    const longest = await create(app, {
      kind: "single_choice",
      prompt: "p".repeat(MAX_QUESTION_PROMPT_CHARS),
      options: ["l".repeat(MAX_OPTION_LABEL_CHARS)],
    });
    expect([longest.prompt.length, longest.options[0]!.label.length]).toEqual([
      MAX_QUESTION_PROMPT_CHARS,
      MAX_OPTION_LABEL_CHARS,
    ]);
  });
});
