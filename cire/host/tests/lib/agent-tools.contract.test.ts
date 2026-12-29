import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { TIMEFRAME_BUCKETS } from "../../src/lib/checklist-buckets";
import { EVENTS, GUESTS, HOUSEHOLDS, RSVPS, TASKS } from "../test-support/agent-tool-answers";

const SOURCE = "../../../api/src/";
const api = (path: string) =>
  readFileSync(fileURLToPath(new URL(SOURCE + path, import.meta.url)), "utf8");

function fieldsOf(path: string, opening: string): string[] {
  const source = api(path);
  const start = source.indexOf(opening);
  expect(start, `could not find "${opening}" in cire/api/src/${path}`).toBeGreaterThan(-1);
  const body = source.slice(start + opening.length);
  const fields = body.slice(0, body.search(/^\}/m)).matchAll(/^ {2}(\w+)\??:/gm);
  return [...fields].map((field) => field[1]!).toSorted();
}

const wordsIn = (source: string, declaration: RegExp) =>
  [...(declaration.exec(source)?.[1] ?? "").matchAll(/"([^"]+)"/g)].map((word) => word[1]!);

function handlerOf(route: string): string {
  const source = api("routes/organiser-weddings.ts");
  const start = source.indexOf(`.get("${route}"`);
  expect(start, `could not find GET ${route}`).toBeGreaterThan(-1);
  const rest = source.slice(start);
  return rest.slice(0, rest.search(/^ {8}\}\)/m)).replaceAll(/\s+/g, " ");
}

const keysOf = (row: object) => Object.keys(row).toSorted();

describe("the agent tools' fixtures are the answers cire-api gives", () => {
  it("GET /guests", () => {
    const declared = fieldsOf(
      "schemas/claim.ts",
      "export const OrganiserGuestRow = Schema.Struct({",
    );
    for (const guest of GUESTS) expect(keysOf(guest)).toEqual(declared);
  });

  it("GET /households", () => {
    const declared = fieldsOf(
      "schemas/claim.ts",
      "export const OrganiserHouseholdRow = Schema.Struct({",
    );
    for (const household of HOUSEHOLDS) expect(keysOf(household)).toEqual(declared);
  });

  it("GET /events, the two fields the tools read", () => {
    const source = api("services/claim.ts");
    const listEvents = source.slice(
      source.indexOf("  listEvents("),
      source.indexOf("getAllGuests("),
    );
    expect(listEvents).toMatch(/^ {10}id: row\.id,$/m);
    expect(listEvents).toMatch(/^ {10}name: row\.name,$/m);
    for (const event of EVENTS)
      expect(keysOf(event)).toEqual(expect.arrayContaining(["id", "name"]));
  });

  it("GET /rsvps", () => {
    const file = "services/rsvp-export.ts";
    const event = fieldsOf(file, "export interface RsvpViewEvent {");
    const guest = fieldsOf(file, "interface RsvpViewGuest {");
    const invited = fieldsOf(file, "interface RsvpViewInvitedGuest {");
    expect(fieldsOf(file, "export interface RsvpView {")).toEqual(keysOf(RSVPS));
    for (const row of RSVPS.events) {
      expect(keysOf(row)).toEqual(event);
      for (const reply of row.guests) expect(keysOf(reply)).toEqual(guest);
      for (const waiting of row.unresponded) expect(keysOf(waiting)).toEqual(invited);
    }
  });

  it("GET /tasks", () => {
    const declared = [
      ...fieldsOf("services/tasks.ts", "export interface TaskDto extends DerivedRunTime {"),
      ...fieldsOf("lib/run-time.ts", "export interface DerivedRunTime {"),
    ].toSorted();
    for (const task of TASKS.tasks) expect(keysOf(task)).toEqual(declared);
    expect(api("routes/tasks.ts")).toContain("({ tasks: list, viewerHostId: weddingHostId })");
  });

  it("the words the tools match a reply, a task and its timeframe against", () => {
    expect(
      wordsIn(
        api("services/rsvp-export.ts"),
        /^interface RsvpViewGuest \{[^}]*?^ {2}status: ([^;]+);/m,
      ).toSorted(),
    ).toEqual(["attending", "declined", "maybe"]);
    expect(
      wordsIn(api("services/tasks.ts"), /^export type TaskStatus = ([^;]+);/m).toSorted(),
    ).toEqual(["done", "open"]);
    const buckets = api("lib/checklist-buckets.ts").matchAll(/\{ key: "(\w+)", label: "/g);
    expect([...buckets].map((bucket) => bucket[1])).toEqual(
      TIMEFRAME_BUCKETS.map((bucket) => bucket.key),
    );
  });

  it("each answer as its service gives it, in no other object", () => {
    expect(handlerOf("/guests")).toContain(
      "return runCire( claimService.getAllGuests(weddingId).pipe( Effect.provideService(DbService, db), Effect.catchDefect(",
    );
    expect(handlerOf("/households")).toContain(
      "return runCire( claimService.getAllHouseholds(weddingId).pipe( Effect.provideService(DbService, db), Effect.catchDefect(",
    );
    expect(handlerOf("/events")).toContain(
      "return runCire( claimService.listEvents(weddingId, weddingSlug).pipe( Effect.provideService(DbService, db), Effect.catchDefect(",
    );
    expect(handlerOf("/rsvps")).toMatch(
      /const view = yield\* onEffectDb\(effectDb, rsvpExportService\.buildView\(weddingId\)\); set\.headers\["cache-control"\] = "no-store"; return view; \}\)\.pipe\(Effect\.catchDefect\(/,
    );
  });

  it("the refusals' codes", () => {
    expect(api("middleware/osn-auth.ts")).toContain('{ error: "unauthorised" }');
    const member = api("middleware/wedding-member.ts");
    expect(member).toContain('fail(404, "wedding_not_found")');
    expect(member).toContain('fail(403, "forbidden")');
    expect(api("middleware/wedding-tier.ts")).toContain('{ error: "payment_required", tier: min }');
  });
});
