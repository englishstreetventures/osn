import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { appSpecs } from "../src/stack";

const FORBIDDEN = [/waitForTimeout\(/, /\bsetTimeout\(/, /networkidle/, /\.only\(/];

const dirs = [join(import.meta.dirname, "flows"), join(import.meta.dirname, "support")];

const testModeDir = join(import.meta.dirname, "stripe-test-mode");
const perfDir = join(import.meta.dirname, "perf");

describe("flow sources", () => {
  for (const dir of [...dirs, testModeDir, perfDir]) {
    for (const file of readdirSync(dir).filter((f) => f.endsWith(".ts"))) {
      test(`${file} waits on state, not time`, () => {
        const source = readFileSync(join(dir, file), "utf8");
        for (const pattern of FORBIDDEN) expect(source).not.toMatch(pattern);
      });
    }
  }

  test("every flow file is named *.flow.ts, the only files Playwright collects", () => {
    const files = readdirSync(join(import.meta.dirname, "flows"));
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) expect(file).toEndWith(".flow.ts");
  });

  test("the flows claim no more invitation codes than cire-api allows in a minute, per address", () => {
    const sources = dirs.flatMap((dir) =>
      readdirSync(dir)
        .filter((file) => file.endsWith(".ts"))
        .map((file) => readFileSync(join(dir, file), "utf8")),
    );
    const count = (source: string, pattern: RegExp) => source.match(pattern)?.length ?? 0;
    const press = /name: "Open invitation" \}\)\.click\(/gi;
    const link = /[?&]code=/g;
    const calls = (source: string, helper: string) =>
      new RegExp(`(?<!function )${helper}\\(`).test(source);
    const fromOrganiser = (source: string) => calls(source, "claimFromOrganiserAddress");
    const toKeyOnly = (source: string) => calls(source, "throughKeyOnlyCireApi");

    for (const source of sources) expect(fromOrganiser(source) && toKeyOnly(source)).toBe(false);
    const claims = (group: string[]) =>
      group.reduce((sum, source) => sum + count(source, press) + count(source, link), 0);

    const guests = claims(sources.filter((source) => !fromOrganiser(source) && !toKeyOnly(source)));
    const organiser = sources.filter(fromOrganiser);
    for (const source of organiser) expect(count(source, press)).toBe(0);
    const keyOnly = claims(sources.filter(toKeyOnly));

    expect(guests).toBeGreaterThan(0);
    expect(guests).toBeLessThanOrEqual(5);
    expect(claims(organiser)).toBeLessThanOrEqual(5);
    expect(keyOnly).toBeGreaterThan(0);
    expect(keyOnly).toBeLessThanOrEqual(5);
  });

  test("the flows sign an organiser in no more often than the sign-in limits allow", () => {
    const sources = dirs.flatMap((dir) =>
      readdirSync(dir)
        .filter((file) => file.endsWith(".ts"))
        .map((file) => readFileSync(join(dir, file), "utf8")),
    );
    const count = (pattern: RegExp) =>
      sources.reduce((sum, source) => sum + (source.match(pattern)?.length ?? 0), 0);
    const signIns = count(/(?<!function )signInToCireHost\(|\/dev\/login\?/g);
    const pulseSignIns = count(/(?<!function )signInToPulse\(/g);
    const musubiDevSignIns = count(/(?<!function )signInToMusubiAsDev(?:WithoutApp)?\(/g);
    expect(signIns).toBeGreaterThan(0);
    expect(signIns).toBeLessThanOrEqual(7);
    expect(signIns + pulseSignIns).toBeLessThanOrEqual(9);
    expect(signIns + musubiDevSignIns).toBeLessThanOrEqual(9);

    const declines = count(/(?<!function )declineCireHostSignIn\(/g);
    expect(declines).toBeGreaterThan(0);
    expect(6 * declines).toBeLessThanOrEqual(15);
  });

  const flowSources = () =>
    readdirSync(join(import.meta.dirname, "flows")).map((file) =>
      readFileSync(join(import.meta.dirname, "flows", file), "utf8"),
    );
  const toSecondApi = (source: string) => /throughEmailVerificationApi\(/.test(source);
  const countIn = (pattern: RegExp, second = false): number =>
    flowSources()
      .filter((source) => toSecondApi(source) === second)
      .reduce((sum, source) => sum + (source.match(pattern)?.length ?? 0), 0);
  const BEGINS = /name: "Send verification link" \}\)\.(?:click|press)\(|registerThroughApi\(/g;

  test("the flows begin no more sign-ups than osn-api allows in a minute", () => {
    const begins = countIn(BEGINS);
    expect(begins).toBeGreaterThan(0);
    expect(begins).toBeLessThanOrEqual(5);
  });

  test("the flows routed to the second osn-api begin no more sign-ups than it allows in a minute", () => {
    const begins = countIn(BEGINS, true);
    expect(begins).toBeGreaterThan(0);
    expect(begins).toBeLessThanOrEqual(5);
  });

  test("the flows resend and confirm no more links than osn-api allows in a minute", () => {
    const resends = countIn(/name: "Resend link" \}\)\.click\(/g);
    const CONFIRMS =
      /confirmLinkOnPage\(|pickWrongNumberOnPage\(|declineLinkOnPage\(|typeNumberOnPage\(|registerThroughApi\(|\.post\(confirmUrl/g;
    const PHONE_ADDRESS = /callOsnApiFrom\(phoneContext, ([A-Z_]+)\)/;
    const spent = new Map<string, number>();
    for (const source of flowSources().filter((s) => !toSecondApi(s))) {
      const address = PHONE_ADDRESS.exec(source)?.[1] ?? "the suite's own";
      const confirms = source.match(CONFIRMS)?.length ?? 0;
      spent.set(address, (spent.get(address) ?? 0) + confirms);
    }
    expect(resends).toBeLessThanOrEqual(5);
    expect(spent.get("the suite's own")).toBeGreaterThan(0);
    for (const [address, confirms] of spent) {
      expect(confirms, `confirms from ${address}`).toBeLessThanOrEqual(10);
    }
  });

  test("the flows send no more recovery links than osn-api allows one account a day", () => {
    const recovery = readdirSync(join(import.meta.dirname, "flows"))
      .map((file) => readFileSync(join(import.meta.dirname, "flows", file), "utf8"))
      .filter((source) => source.includes('name: "Send the link"'));
    const count = (source: string, pattern: RegExp) => source.match(pattern)?.length ?? 0;
    const beginsIn = (source: string) =>
      count(source, /name: "Send the link" \}\)\.click\(/g) *
        (source.includes("askForLink(") ? 0 : 1) +
      count(source, /askForLink\("/g);
    const resendsIn = (source: string) => count(source, /name: "Resend link" \}\)\.click\(/g);
    const people = recovery.map((source) => /const person = ([A-Z_]+);/.exec(source)?.[1]);

    expect(recovery.length).toBeGreaterThan(0);
    expect(people.every((name) => name !== undefined)).toBe(true);
    expect(new Set(people).size).toBe(people.length);
    for (const source of recovery) {
      expect(beginsIn(source)).toBeGreaterThan(0);
      expect(beginsIn(source) + resendsIn(source)).toBeLessThanOrEqual(3);
    }
    expect(recovery.reduce((sum, source) => sum + beginsIn(source), 0)).toBeLessThanOrEqual(5);
  });

  test("the flows begin no more step-up email links than osn-api allows in a minute", () => {
    const sources = readdirSync(join(import.meta.dirname, "flows")).map((file) =>
      readFileSync(join(import.meta.dirname, "flows", file), "utf8"),
    );
    const count = (source: string, pattern: RegExp) => source.match(pattern)?.length ?? 0;
    const begins = sources
      .filter((source) => !source.includes('name: "Send the link"'))
      .reduce(
        (sum, source) =>
          sum +
          count(source, /name: "Email (?:me a link|a link to my current address)" \}\)\.click\(/g) +
          count(source, /"\/step-up\/email\/begin"/g),
        0,
      );
    expect(begins).toBeGreaterThan(0);
    expect(begins).toBeLessThanOrEqual(5);
  });

  test("the stack's cire-api keeps the client address a request sends", () => {
    const cireApi = appSpecs().find((spec) => spec.name === "cireApi");
    expect(cireApi?.env?.CIRE_E2E_CLIENT_ADDRESS).toBe("1");
    const local = readFileSync(
      join(import.meta.dirname, "..", "..", "..", "cire", "api", "src", "local.ts"),
      "utf8",
    );
    expect(local).toContain('process.env.CIRE_E2E_CLIENT_ADDRESS === "1"');
    expect(local).toContain("localClientAddress(");
  });

  test("the stack's cire-api puts no limit on the changes the flows save", () => {
    const cireApi = appSpecs().find((spec) => spec.name === "cireApi");
    expect(cireApi?.env?.CIRE_E2E_UNMETERED_CHANGES).toBe("1");
    const local = readFileSync(
      join(import.meta.dirname, "..", "..", "..", "cire", "api", "src", "local.ts"),
      "utf8",
    );
    expect(local).toContain('localChangeLimiters(process.env.CIRE_E2E_UNMETERED_CHANGES === "1")');
  });

  test("the stack's osn-api keeps the client address a request sends", () => {
    const osnApi = appSpecs().find((spec) => spec.name === "osnApi");
    expect(osnApi?.env?.OSN_E2E_CLIENT_ADDRESS).toBe("1");
    const local = readFileSync(
      join(import.meta.dirname, "..", "..", "..", "osn", "api", "src", "local.ts"),
      "utf8",
    );
    expect(local).toContain('process.env.OSN_E2E_CLIENT_ADDRESS === "1"');
    expect(local).toContain("keepSentClientAddress(");
  });

  test("musubi-passkey's step-up deadline is the client's", () => {
    const declared = (...path: string[]) =>
      readFileSync(join(import.meta.dirname, ...path), "utf8").match(
        /\bconst STEP_UP_DEADLINE_MS = ([\d_]+);/,
      )?.[1];
    const client = declared("..", "..", "..", "osn", "client", "src", "step-up.ts");
    expect(client).toBeDefined();
    expect(declared("flows", "musubi-passkey.flow.ts")).toBe(client);
  });
});
