import { expect, setDefaultTimeout, test } from "bun:test";

import { setIncluded } from "@musubi/ai/accounts";
import type { SetIncludedInput } from "@musubi/ai/contract";
import { createD1Db } from "@shared/db-utils";
import { Effect } from "effect";

import {
  answered,
  HOUR,
  MINUTE,
  now,
  OK,
  refused,
  scenario,
  type Scenario,
} from "./support/scenario";

setDefaultTimeout(120_000);

const SILVER = { group: "group_a", amount: 100_000, owner: "profile_a", free: true } as const;
const GOLD = { group: "group_a", amount: 200_000, owner: "profile_b", free: false } as const;

const set = (s: Scenario, input: SetIncludedInput) => s.cire.call("setIncluded", input);

const held = async (s: Scenario) => {
  const [fund] = await s.rows("funds");
  return {
    group: fund?.group_id,
    amount: fund?.amount,
    owner: fund?.owner_profile,
    free: fund?.free === 1,
  };
};

test("a group's included AI keeps the state read last, in whatever order the calls arrive", () =>
  scenario("included: out of order", async (s) => {
    const read = now() - HOUR;
    expect(await set(s, { ...SILVER, asOf: read })).toEqual(OK);
    expect(await set(s, { ...GOLD, asOf: read + 2 })).toEqual(OK);
    expect(await held(s)).toEqual(GOLD);
    const before = await s.rows("funds");
    expect(await set(s, { ...SILVER, asOf: read + 1 })).toEqual(OK);
    expect(await s.rows("funds")).toEqual(before);
    expect(await set(s, { ...SILVER, asOf: read + 2 })).toEqual(OK);
    expect(await held(s)).toEqual(SILVER);
    expect(await s.rows("funds")).toHaveLength(1);
    expect(await s.runAnswered()).toEqual(answered("included"));
  }));

test("sending the same state again keeps the later time, so an older state after it changes nothing", () =>
  scenario("included: the same state read later", async (s) => {
    const read = now() - HOUR;
    await s.given("gold", set(s, { ...GOLD, asOf: read }));
    await s.given("gold again", set(s, { ...GOLD, asOf: read + 2 }));
    expect(await set(s, { ...SILVER, asOf: read + 1 })).toEqual(OK);
    expect(await held(s)).toEqual(GOLD);
  }));

test("with no time given the change applies, and the fund keeps the later time", () =>
  scenario("included: no time given", async (s) => {
    await s.given("silver", set(s, { ...SILVER, asOf: now() - HOUR }));
    expect(await set(s, GOLD)).toEqual(OK);
    expect(await held(s)).toEqual(GOLD);
    expect(await set(s, { ...SILVER, asOf: now() - HOUR })).toEqual(OK);
    expect(await held(s)).toEqual(GOLD);
    const ahead = now() + MINUTE / 2;
    expect(await set(s, { ...SILVER, asOf: ahead })).toEqual(OK);
    expect(await held(s)).toEqual(SILVER);
    expect(await set(s, GOLD)).toEqual(OK);
    expect(await held(s)).toEqual(GOLD);
    expect(await set(s, { ...SILVER, asOf: ahead - 1 })).toEqual(OK);
    expect(await held(s)).toEqual(GOLD);
  }));

test("a time over a minute ahead is refused, so it cannot hold back the changes after it", () =>
  scenario("included: a time ahead", async (s) => {
    const inMicroseconds = now() * 1_000;
    for (const asOf of [now() + 2 * MINUTE, inMicroseconds]) {
      expect(await set(s, { ...SILVER, asOf })).toEqual(refused("bad_request"));
    }
    expect(await s.rows("funds")).toEqual([]);
    expect(await set(s, { ...GOLD, asOf: now() })).toEqual(OK);
    expect(await held(s)).toEqual(GOLD);
  }));

test("a time that is not a whole number of milliseconds is refused and changes nothing", () =>
  scenario("included: a malformed time", async (s) => {
    await s.given("silver", set(s, { ...SILVER, asOf: 1_000 }));
    const before = await s.rows("funds");
    const malformed: readonly unknown[] = [-1, 1_000.5, "2000", null];
    const outcomes: unknown[] = [];
    for (const asOf of malformed) {
      outcomes.push(await s.ai.cire.attempt("setIncluded", { ...GOLD, asOf }));
    }
    expect(outcomes).toEqual(malformed.map(() => ({ answer: refused("bad_request") })));
    const lost: SetIncludedInput = { ...GOLD, asOf: undefined };
    const answer = await Effect.runPromise(setIncluded(createD1Db(s.ai.db), "cire", lost));
    expect(answer).toEqual(refused("bad_request"));
    expect(await s.rows("funds")).toEqual(before);
  }));
