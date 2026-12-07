import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { CIRE_OIDC, CLOCK_T0, DELETION_PERSON, PULSE_OIDC, PULSE_SEED } from "../src/config";
import { seedOsn, seedPulse } from "../src/seed";

const dir = mkdtempSync(join(tmpdir(), "e2e-seed-"));

describe("seedOsn", () => {
  const path = join(dir, "osn.db");
  seedOsn(path);
  const client = (clientId: string) => {
    const db = new Database(path, { readonly: true });
    const row = db
      .query(
        "SELECT client_id, redirect_uris, client_secret_hash, is_first_party, sector_identifier FROM oauth_clients WHERE client_id = ?",
      )
      .get(clientId) as Record<string, unknown>;
    db.close();
    return row;
  };

  test("registers Pulse as a first-party client with the exact callback and hashed secret", () => {
    expect(client(PULSE_OIDC.clientId)).toEqual({
      client_id: PULSE_OIDC.clientId,
      redirect_uris: JSON.stringify([PULSE_OIDC.redirectUri]),
      client_secret_hash: createHash("sha256").update(PULSE_OIDC.secret).digest("hex"),
      is_first_party: 1,
      sector_identifier: "localhost:3001",
    });
  });

  test("registers cire as a first-party client with the exact callback and hashed secret", () => {
    expect(client(CIRE_OIDC.clientId)).toEqual({
      client_id: CIRE_OIDC.clientId,
      redirect_uris: JSON.stringify([CIRE_OIDC.redirectUri]),
      client_secret_hash: createHash("sha256").update(CIRE_OIDC.secret).digest("hex"),
      is_first_party: 1,
      sector_identifier: "localhost:8787",
    });
  });

  test("refuses a database file that already exists", () => {
    const twice = join(dir, "osn-twice.db");
    seedOsn(twice);
    expect(() => seedOsn(twice)).toThrow(/already exists/);
  });
});

describe("seedPulse", () => {
  const path = join(dir, "pulse.db");
  seedPulse(path);
  const all = (sql: string) => {
    const db = new Database(path, { readonly: true });
    const rows = db.query(sql).all();
    db.close();
    return rows;
  };

  test("writes one public, uncategorised event, ended before the suite clock, with no RSVP", () => {
    const { event, venue, series, host } = PULSE_SEED;
    expect(
      all(
        "SELECT id, title, visibility, category, status, venue_id, series_id, created_by_profile_id, start_time, end_time FROM events",
      ),
    ).toEqual([
      {
        id: event.id,
        title: event.title,
        visibility: "public",
        category: null,
        status: "finished",
        venue_id: venue.id,
        series_id: series.id,
        created_by_profile_id: host.profileId,
        start_time: Date.parse(event.start) / 1000,
        end_time: Date.parse(event.end) / 1000,
      },
    ]);
    // Discover lists from the suite clock on, so the feed never shows it.
    expect(Date.parse(event.end)).toBeLessThan(CLOCK_T0);
    expect(all("SELECT count(*) AS n FROM event_rsvps")).toEqual([{ n: 0 }]);
  });

  test("writes the event's venue, with no position, and its series", () => {
    const { venue, series } = PULSE_SEED;
    expect(all("SELECT id, org_handle, handle, name, latitude, longitude FROM venues")).toEqual([
      {
        id: venue.id,
        org_handle: venue.orgHandle,
        handle: venue.handle,
        name: venue.name,
        latitude: null,
        longitude: null,
      },
    ]);
    expect(all("SELECT id, title, rrule FROM event_series")).toEqual([
      { id: series.id, title: series.title, rrule: series.rrule },
    ]);
  });

  test("hosts them as a profile seedOsn writes and no flow deletes", () => {
    expect(PULSE_SEED.host.profileId).not.toBe(DELETION_PERSON.profileId);
    const osnPath = join(dir, "osn-for-pulse.db");
    seedOsn(osnPath);
    const db = new Database(osnPath, { readonly: true });
    const user = db.query("SELECT id FROM users WHERE id = ?").get(PULSE_SEED.host.profileId);
    const org = db
      .query("SELECT handle FROM organisations WHERE handle = ?")
      .get(PULSE_SEED.venue.orgHandle);
    db.close();
    expect(user).toEqual({ id: PULSE_SEED.host.profileId });
    expect(org).toEqual({ handle: PULSE_SEED.venue.orgHandle });
  });

  test("refuses a database file that already exists", () => {
    const twice = join(dir, "pulse-twice.db");
    seedPulse(twice);
    expect(() => seedPulse(twice)).toThrow(/already exists/);
  });
});
