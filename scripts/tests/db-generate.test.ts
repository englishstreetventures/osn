import { expect, test } from "bun:test";

import {
  applyFixups,
  migrationFileName,
  parseArgs,
  rebuildReason,
  refuseName,
} from "../db-generate";

test("refuseName accepts snake_case", () => {
  expect(refuseName("event_venue_name")).toBeNull();
  expect(refuseName("seating2")).toBeNull();
});

test("refuseName refuses anything a timestamped file name could not carry", () => {
  for (const bad of [
    "",
    "EventVenue",
    "event-venue",
    "event venue",
    "_leading",
    "trailing_",
    "a__b",
  ]) {
    expect(refuseName(bad)).not.toBeNull();
  }
});

test("migrationFileName stamps the UTC time, whatever the local zone", () => {
  expect(migrationFileName(new Date("2027-01-01T00:30:05Z"), "x")).toBe("20270101003005_x.sql");
});

test("rebuildReason refuses a copy-and-swap table rebuild", () => {
  const rebuild =
    "PRAGMA foreign_keys=OFF;--> statement-breakpoint\nCREATE TABLE `__new_users` (`id` text);\nINSERT INTO `__new_users` SELECT * FROM `users`;";
  expect(rebuildReason(rebuild)).toContain("__new_users");
});

test("rebuildReason refuses a migration that switches foreign keys off on its own", () => {
  expect(rebuildReason("PRAGMA foreign_keys = OFF;")).not.toBeNull();
});

test("rebuildReason lets an ordinary ALTER through", () => {
  expect(rebuildReason("ALTER TABLE `users` ADD `bio` text;")).toBeNull();
});

test("applyFixups makes a text primary key NOT NULL, as SQLite will not on its own", () => {
  expect(applyFixups("CREATE TABLE `t` (\n\t`id` text PRIMARY KEY,\n\t`n` integer\n);")).toBe(
    "CREATE TABLE `t` (\n\t`id` text PRIMARY KEY NOT NULL,\n\t`n` integer\n);",
  );
});

test("applyFixups leaves an integer primary key alone, and one already NOT NULL", () => {
  const sql =
    "CREATE TABLE `t` (\n\t`id` integer PRIMARY KEY AUTOINCREMENT,\n\t`k` text PRIMARY KEY NOT NULL\n);";
  expect(applyFixups(sql)).toBe(sql);
});

test("applyFixups writes a boolean default as 1 or 0, not as a word", () => {
  expect(
    applyFixups(
      "ALTER TABLE `t` ADD `a` integer DEFAULT true NOT NULL;\nALTER TABLE `t` ADD `b` integer DEFAULT false;",
    ),
  ).toBe(
    "ALTER TABLE `t` ADD `a` integer DEFAULT 1 NOT NULL;\nALTER TABLE `t` ADD `b` integer DEFAULT 0;",
  );
});

test("applyFixups leaves a string default that merely contains the word alone", () => {
  const sql = "ALTER TABLE `t` ADD `a` text DEFAULT 'true';";
  expect(applyFixups(sql)).toBe(sql);
});

test("parseArgs reads --name, --from, --hints and --custom, and defaults --from to HEAD", () => {
  expect(parseArgs(["cire/db", "--name", "add_bio"])).toMatchObject({
    name: "add_bio",
    from: "HEAD",
    custom: false,
    hints: undefined,
  });
  expect(
    parseArgs(["cire/db", "--custom", "--name", "backfill", "--from", "HEAD~2", "--hints", "[]"]),
  ).toMatchObject({ name: "backfill", from: "HEAD~2", custom: true, hints: "[]" });
});

test("parseArgs refuses a missing package, a missing or bad name, and an unknown flag", () => {
  expect(parseArgs([])).toHaveProperty("error");
  expect(parseArgs(["--name", "x"])).toHaveProperty("error");
  expect(parseArgs(["cire/db"])).toHaveProperty("error");
  expect(parseArgs(["cire/db", "--name", "Add-Bio"])).toHaveProperty("error");
  expect(parseArgs(["cire/db", "--name", "x", "--force"])).toHaveProperty("error");
  expect(parseArgs(["cire/db", "--name"])).toHaveProperty("error");
});

test("parseArgs reads --now as a UTC instant, and leaves it unset without the flag", () => {
  expect(parseArgs(["cire/db", "--name", "x", "--now", "2099-01-01T00:00:05Z"])).toMatchObject({
    now: new Date("2099-01-01T00:00:05Z"),
  });
  expect(parseArgs(["cire/db", "--name", "x"])).toMatchObject({ now: undefined });
});

test("parseArgs refuses a --now that is not a whole, real UTC second", () => {
  for (const bad of [
    "",
    "now",
    "4070908800",
    "20990101000005",
    "2099-01-01",
    "2099-01-01T00:00:05",
    "2099-01-01T00:00:05.000Z",
    "2099-01-01T00:00:05+10:00",
    "2099-13-01T00:00:05Z",
    "2099-02-30T00:00:05Z",
    "2099-01-01T24:00:00Z",
    "+010000-01-01T00:00:00Z",
  ]) {
    expect(parseArgs(["cire/db", "--name", "x", "--now", bad]), bad).toHaveProperty("error");
  }
  expect(parseArgs(["cire/db", "--name", "x", "--now"])).toHaveProperty("error");
});
