import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  buildTemplate,
  contested,
  desk,
  HOUR,
  lineOf,
  MINUTE,
  redHolder,
  removeTemplate,
  SCRIPT,
} from "./merge-desk-world";
import type { Desk } from "./merge-desk-world";

setDefaultTimeout(240_000);
beforeAll(buildTemplate);
afterAll(removeTemplate);

const DAY = 24 * HOUR;
const OWN = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
const LOG = `# @tools/merge-desk

## 9.0.0

### Major Changes

- 9999999: Not on this main.

## 1.2.0

### Minor Changes

- abcdef1: Old screenshots
  are removed.

### Patch Changes

- Updated dependencies [abcdef1]
  - @shared/typescript-config@0.0.2

## 1.1.1

### Patch Changes

- Updated dependencies [1234567]
  - @shared/typescript-config@0.0.1

## 1.1.0

### Minor Changes

- 1234567: The list names the version.

## 1.0.0

### Major Changes

- 7654321: The desk is a package.
`;

async function installed(version = "1.0.0", from = desk): Promise<Desk> {
  const d = await from();
  d.release({ version, changelog: LOG });
  await d.install();
  return d;
}

const installCommand = (d: Desk) =>
  `From main/: bun --no-env-file --no-install --config=/dev/null "${d.copy}" install`;
const READ =
  "Read the change: https://github.com/englishstreetventures/osn/commits/main/tools/merge-desk.";
const pass = (d: Desk, later = 2 * MINUTE) => d.tick(later, {}, d.copy);
const needs = (d: Desk): string => d.board().needs.join("\n");
const status = async (d: Desk, script = SCRIPT) => (await d.run(["status"], {}, script)).out;
const stateText = (d: Desk) => readFileSync(join(d.app, "state.json"), "utf8");

function otherScript(d: Desk): string {
  const path = join(d.home, "other.ts");
  writeFileSync(path, `${readFileSync(SCRIPT, "utf8")}\n`);
  return path;
}

describe.concurrent("the version", () => {
  test("V1 version prints the version of the copy it runs from", async () => {
    const d = await installed("1.4.2");
    expect(await d.run(["version"])).toEqual({ code: 0, out: `${OWN}\n` });
    expect(await d.run(["version"], {}, d.copy)).toEqual({ code: 0, out: "1.4.2\n" });
  });

  test("V2 status names the installed version, and main's when it is newer", async () => {
    const none = await desk();
    expect(await status(none)).toContain("version: not installed");
    const d = await installed();
    await pass(d);
    expect(await status(d)).toMatch(/^version: 1\.0\.0$/m);
    d.release({ version: "1.2.0" });
    await pass(d, 61 * MINUTE);
    expect(await status(d)).toMatch(/^version: 1\.0\.0, main has 1\.2\.0$/m);
  });

  test("V3 the list names both versions and what each one between them changed", async () => {
    const d = await installed();
    await pass(d);
    expect(needs(d)).toBe("");
    d.release({ version: "1.2.0" });
    await pass(d, 61 * MINUTE);
    expect(d.board().needs).toEqual([
      `Merge desk 1.2.0 is on main and this Mac runs 1.0.0. ${READ} ${installCommand(d)}. What changes: 1.2.0: Old screenshots are removed. 1.1.0: The list names the version.`,
    ]);
  });

  test("V3 a version whose changelog cannot be read is announced without it", async () => {
    const d = await installed();
    d.release({ version: "1.1.0", missing: "CHANGELOG.md" });
    await pass(d);
    expect(d.board().needs).toEqual([
      `Merge desk 1.1.0 is on main and this Mac runs 1.0.0. ${READ} ${installCommand(d)}`,
    ]);
    expect(d.log()).toContain("the changelog");
  });

  test("V3 control characters are flattened, and a cut never splits a character", async () => {
    const d = await installed();
    d.release({
      version: "1.1.0",
      changelog: `## 1.1.0\n\n- 1234567: a\u001b[31mb\u202Ec "q" ${"😀".repeat(3000)}\n\n## 1.0.0\n`,
    });
    await pass(d);
    expect(needs(d)).toContain('1.1.0: a [31mb c "q" 😀');
    expect(needs(d)).not.toContain("\uFFFD");
    expect(needs(d)).toEndWith("😀…");
  });

  test("V3 a long changelog is cut", async () => {
    const d = await installed();
    d.release({
      version: "1.1.0",
      changelog: `## 1.1.0\n\n- 1234567: ${"word ".repeat(2000)}\n\n## 1.0.0\n`,
    });
    await pass(d);
    expect(needs(d).length).toBeLessThan(2400);
    expect(needs(d)).toContain("1.1.0: word word");
  });

  test("V4 another script under the same version is listed after six hours", async () => {
    const d = await installed();
    await pass(d);
    d.release({ script: otherScript(d) });
    await pass(d, 61 * MINUTE);
    await pass(d, 5 * HOUR);
    expect(needs(d)).toBe("");
    await pass(d, 61 * MINUTE);
    expect(needs(d)).toContain(
      "differs from this Mac's under no newer version: 1.0.0 there, 1.0.0 here",
    );
    d.release({ script: SCRIPT });
    await pass(d, 61 * MINUTE);
    expect(needs(d)).toBe("");
  });

  test("V4 a main that went back to an older version is listed as that", async () => {
    const d = await installed("1.1.0");
    d.release({ version: "1.0.0", script: otherScript(d) });
    await pass(d);
    await pass(d, 6 * HOUR);
    expect(needs(d)).toContain("1.0.0 there, 1.1.0 here");
  });

  test("V5 one failed check after days asleep is not a day of them", async () => {
    const d = await installed();
    await pass(d);
    d.release({ down: true });
    await pass(d, 3 * DAY);
    expect(needs(d)).toBe("");
    await pass(d, 61 * MINUTE);
    expect(needs(d)).toBe("");
  });

  test("V5 a worktree's pass does not ask GitHub for the version", async () => {
    const d = await desk();
    d.release({ version: "9.0.0" });
    await d.tick();
    expect(d.deskFiles()).toEqual([]);
  });

  for (const [name, broken] of [
    ["GitHub does not answer", { down: true }],
    ["the package is gone", { package: null }],
    ["the version is not one", { version: "1.2" }],
  ] as const)
    test(`V5 the pass goes on when ${name}, and a day of it is listed`, async () => {
      const d = await installed();
      d.release({ version: "1.1.0" });
      await pass(d);
      expect(needs(d)).toContain("Merge desk 1.1.0");
      d.release(broken);
      d.pull(1, { "a.txt": "one\n" });
      d.session(1, { tasks: 1 });
      await d.join(1);
      await pass(d, 61 * MINUTE);
      expect(d.state()).toMatchObject({ failures: 0, lastOk: d.now() });
      expect(await lineOf(d, 1)).toContain("go");
      expect(needs(d)).toContain("Merge desk 1.1.0");
      expect(d.log()).toContain("the version check");
      const asked = d.deskFiles().length;
      await pass(d);
      expect(d.deskFiles()).toHaveLength(asked);
      await pass(d, DAY);
      expect(needs(d)).toContain("has not learned main's version for a day");
    });

  test("V6 install says and logs what it replaces and what it installs", async () => {
    const d = await desk();
    d.release({ version: "1.0.0" });
    expect(await d.install()).toContain("installed 1.0.0, the first on this Mac");
    d.release({ version: "1.1.0" });
    expect(await d.install()).toContain("installed 1.1.0 in place of 1.0.0");
    expect(d.log()).toMatch(/^\S+Z installed 1\.0\.0, the first/m);
    expect(d.log()).toMatch(/^\S+Z installed 1\.1\.0 in place of 1\.0\.0/m);
  });

  test("V7 install takes the script and its version from one commit", async () => {
    const d = await installed();
    const files = d.deskFiles().toSorted();
    expect(files).toEqual([`index.ts ${"c".repeat(40)}`, `package.json ${"c".repeat(40)}`]);
  });

  for (const [name, broken] of [
    ["no package.json", { package: null }],
    ["no script", { script: "/nowhere" }],
    ["an empty script", { script: "/dev/null" }],
    ["a version that is not one", { version: "latest" }],
  ] as const)
    test(`V7 install refuses a main with ${name}, and changes nothing`, async () => {
      const d = await installed();
      const [script, state, calls] = [
        readFileSync(d.copy, "utf8"),
        stateText(d),
        d.launchctl().length,
      ];
      d.release({ script: otherScript(d), ...broken });
      expect((await d.run(["install"])).code).toBe(1);
      expect(readFileSync(d.copy, "utf8")).toBe(script);
      expect(stateText(d)).toBe(state);
      expect(d.launchctl()).toHaveLength(calls);
      expect((await d.run(["version"], {}, d.copy)).out).toBe("1.0.0\n");
    });

  test("V8 only the installed copy records its version in the state", async () => {
    const d = await desk();
    expect(d.state().version).toBeNull();
    d.release({ version: "1.0.0" });
    await d.install();
    d.setState((state) => (state.version = null));
    await d.tick();
    expect(d.state().version).toBeNull();
    await pass(d);
    expect(d.state().version).toBe("1.0.0");
  });

  test("V9 a copy older than the state writes no state, and says so once", async () => {
    const d = await installed();
    d.pull(1, { "a.txt": "one\n" });
    d.main({ "a.txt": "main\n" });
    d.session(1, { transcript: true });
    await d.join(1);
    await pass(d);
    expect(d.mail()).not.toEqual([]);
    d.setState((state) => {
      state.version = "1.1.0";
      state.shown = {
        question: { key: "k", session: "s", pull: 1, waiting: [] },
        first: { sessions: ["s"], folders: ["f"] },
      };
    });
    const [before, notices, calls] = [stateText(d), d.notices().length, d.calls().length];
    expect((await d.run(["tick", "--dry-run"], {}, d.copy)).out).toContain("has stopped");
    expect(d.board().needs.join()).not.toContain("has stopped");
    const { lastOk } = d.state();
    await pass(d, HOUR);
    await pass(d);
    expect(stateText(d)).toBe(before);
    expect(d.calls()).toHaveLength(calls);
    expect(d.board()).toMatchObject({
      at: d.now(),
      lastOk,
      mail: [],
      question: null,
      first: { sessions: ["s"], folders: ["f"] },
    });
    const text = `Merge desk 1.0.0 has stopped: 1.1.0 wrote its state. ${installCommand(d)}`;
    expect(d.board().needs.filter((one: string) => one === text)).toHaveLength(1);
    expect(d.notices()).toHaveLength(notices + 1);
    expect(await status(d)).toContain(text);
  });

  test("V9 a worktree's older copy writes nothing either, and reports no stop of a newer desk", async () => {
    const d = await installed("99.0.0");
    await pass(d);
    const [state, board] = [stateText(d), d.board()];
    const out = await d.tick();
    expect(out).toContain("99.0.0 wrote the desk's state: nothing done");
    expect(out).not.toContain("has stopped");
    expect(stateText(d)).toBe(state);
    expect(d.board()).toEqual(board);
    expect(await status(d)).not.toContain("has stopped");
  });

  test("V10 an install gets a stopped desk going, and keeps the state it found", async () => {
    const d = await installed("1.0.0", contested);
    await pass(d);
    const { turn } = d.state().turns;
    expect(turn).not.toBeNull();
    d.setState((state) => (state.version = "1.1.0"));
    const before = stateText(d);
    await pass(d);
    await d.install(d.copy);
    expect(readFileSync(join(d.app, "state-1.1.0.json"), "utf8")).toBe(before);
    await pass(d);
    expect(d.state()).toMatchObject({ version: "1.0.0", lastOk: d.now(), turns: { turn } });
    expect(needs(d)).not.toContain("has stopped");
  });

  test("V11 the line, a turn and a hold survive the install over a desk that had no version", async () => {
    const d = await redHolder();
    await d.run(["hold", 1, "--minutes", 15, "--why", "x"]);
    await d.tick();
    d.setState((state) => {
      for (const name of [
        "version",
        "uncheckedSince",
        "main",
        "openers",
        "takeovers",
        "outAt",
        "deskStops",
        "starts",
      ])
        delete state[name];
      state.outdated = true;
    });
    const { turns } = d.state();
    expect(turns.turn.holds).toBe(1);
    d.release({ version: "1.0.0" });
    writeFileSync(d.copy, "the old desk");
    expect(await d.install()).toContain("installed 1.0.0 in place of a copy with no version");
    expect(d.state().turns).toEqual(turns);
    await pass(d);
    const after = d.state();
    expect(after.turns.turn).toEqual(turns.turn);
    expect(after.turns.entries.map((e: { id: number }) => e.id)).toEqual(
      turns.entries.map((e: { id: number }) => e.id),
    );
    expect(after).toMatchObject({ version: "1.0.0", failures: 0 });
    expect(after).not.toHaveProperty("outdated");
  });

  test("V12 a copy the old installer left works, and asks for one more install", async () => {
    const d = await desk();
    d.release({ version: "1.0.0" });
    copyFileSync(SCRIPT, d.copy);
    await pass(d);
    expect(d.state()).toMatchObject({ lastOk: d.now(), version: null });
    expect(needs(d)).toContain(`cannot tell its version. ${installCommand(d)}`);
    expect(await status(d)).toContain("version: unknown");
    await d.install(d.copy);
    expect(await status(d)).toContain("nothing needs you");
  });

  test("V12 a newer script beside an older record goes on, with no version claimed", async () => {
    const d = await installed();
    await pass(d);
    copyFileSync(otherScript(d), d.copy);
    await pass(d);
    expect(d.state()).toMatchObject({ lastOk: d.now(), version: "1.0.0" });
    expect(needs(d)).toContain("cannot tell its version");
    expect((await d.run(["version"], {}, d.copy)).out).toContain("unknown");
  });

  test("V13 what the installed desk tells a session to run is a file that exists", async () => {
    const d = await installed();
    d.pull(1, { "a.txt": "one\n" });
    d.main({ "a.txt": "main\n" });
    d.session(1, { transcript: true });
    await d.join(1);
    await pass(d);
    const [mail] = d.mail();
    const paths = Array.from(mail?.text.matchAll(/bun "([^"]+)" (?:wait|join|leave)/g) ?? []);
    expect(paths.length).toBeGreaterThan(0);
    for (const [, path] of paths) expect(existsSync(path ?? "")).toBe(true);
    expect(mail?.text).not.toMatch(/bun tools\//);
  });

  test("V13 a worktree's copy names itself by its path in the repository", async () => {
    const d = await desk();
    d.pull(1, { "a.txt": "one\n" });
    d.session(1, { tasks: 1 });
    expect(await d.join(1)).toContain("bun tools/merge-desk/index.ts wait 1 --since");
  });

  test("V11 the old path runs this script", async () => {
    const d = await desk();
    const old = new URL("../../../scripts/merge-desk.ts", import.meta.url).pathname;
    expect(await d.run(["version"], {}, old)).toEqual({ code: 0, out: `${OWN}\n` });
    expect(readFileSync(old, "utf8")).toBe(readFileSync(SCRIPT, "utf8"));
  });

  test("V12 a copy with nothing beside it to name its version still runs", async () => {
    const d = await desk();
    const folder = join(d.home, "elsewhere");
    mkdirSync(folder);
    copyFileSync(SCRIPT, join(folder, "index.ts"));
    expect(await d.run(["version"], {}, join(folder, "index.ts"))).toMatchObject({
      code: 0,
      out: expect.stringContaining("unknown"),
    });
    await d.tick(2 * MINUTE, {}, join(folder, "index.ts"));
    expect(d.state().lastOk).toBe(d.now());
  });

  test("V15 a second new version is announced again", async () => {
    const d = await installed();
    await pass(d);
    const before = d.notices().length;
    d.release({ version: "1.1.0" });
    await pass(d, 61 * MINUTE);
    await pass(d);
    expect(d.notices()).toHaveLength(before + 1);
    d.release({ version: "1.2.0" });
    await pass(d, 61 * MINUTE);
    expect(d.notices()).toHaveLength(before + 2);
  });
});
