import { describe, expect, it } from "bun:test";

import { getTableConfig } from "drizzle-orm/sqlite-core";

import * as schema from "../src/schema";

describe("events schema indexes", () => {
  it("declares the (wedding_id, sort_order) composite index", () => {
    const { indexes } = getTableConfig(schema.events);
    const indexNames = new Set(indexes.map((i) => i.config.name));
    expect(indexNames.has("events_wedding_id_sort_idx")).toBe(true);
  });

  it("does not re-declare the dropped single-column indexes", () => {
    const { indexes } = getTableConfig(schema.events);
    const indexNames = new Set(indexes.map((i) => i.config.name));
    expect(indexNames.has("events_sort_order_idx")).toBe(false);
    expect(indexNames.has("events_wedding_idx")).toBe(false);
  });
});

describe("rsvp_changes kinds", () => {
  it("keeps the household's kinds and the organiser's apart", () => {
    const household = new Set<string>(schema.RSVP_CHANGE_KINDS);
    expect(schema.RSVP_HOST_CHANGE_KINDS.filter((kind) => household.has(kind))).toEqual([]);
  });
});
