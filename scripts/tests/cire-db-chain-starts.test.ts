import { expect, test } from "bun:test";

import { archivedMigrations, BASELINE, checkLedger } from "../cire-db-migrate";

const DECEMBER_START = "20261218011039_seating_floor.sql";

const archive = archivedMigrations();
const afterDecember = archive.slice(archive.indexOf(DECEMBER_START));

test("the real archive passes a database the December baseline built, with every migration after it", () => {
  expect(afterDecember[0]).toBe(DECEMBER_START);
  expect(checkLedger([BASELINE, ...afterDecember], archive)).toMatchObject({
    ok: true,
    baselineOnly: false,
  });
});

test("the real archive refuses a December-baseline database that skipped its first follow-on, naming only it", () => {
  expect(checkLedger([BASELINE, ...afterDecember.slice(1)], archive)).toMatchObject({
    ok: false,
    missing: [DECEMBER_START],
  });
});
