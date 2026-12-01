/**
 * How long the Guests views take to draw: every move between Households, Edit
 * and RSVPs, and the interactions inside them, timed from input to the next
 * paint (`paint-timing.ts`) against a production build of the organiser
 * portal, with the sample wedding grown to the dev seed's 199 households. The
 * nightly run and `bun run test:e2e:perf` (`src/perf-launcher.ts`); never the
 * pull request suite, whose results must come out the same on every run.
 *
 * One sign-in, at 1440×900. Each of the six moves runs once a round, five
 * rounds; each interaction five times. A round starts from a reload, then a
 * visit to each view, so every view's cache is freshly read and a move times
 * the drawing, not a read: a move to RSVPs that reads the replies fails
 * ("RSVPs read on open: cache aged"). Each step is its own Chrome trace,
 * started before the input and stopped once the view's state is reached and
 * two frames have passed. A step whose work can land after its input's task —
 * a move, whose view may draw its rows in a later task; the households search,
 * debounced; a saved reply, drawn when the API answers — ends at the first
 * paint after the task holding the page's last `performance.mark` of the
 * change, put by a MutationObserver this flow adds to the page.
 *
 * Writes `e2e-artifacts/perf/timings.json` (every run, the median and the
 * worst of each step, each gated move's gate and whether it passed) and the
 * median run's trace of each step beside it (`<step>.trace.json`), which
 * Chrome's Performance panel opens. Timings stay out of `results.json`, which
 * holds only this flow's checks.
 *
 * A gated move's median must be at most its gate: half the median the same
 * move took, on this harness, when every view drew every row. `PERF_GATE=0`
 * records the timings without failing on them; the nightly job sets it.
 * Whatever passes or fails, `timings.json` holds every step measured.
 */

import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { ARTIFACT_DIR, DB_FILES, ORIGINS, REPO_ROOT } from "../../src/config";
import { signInToCireHost } from "../support/fixtures";
import { expect, test } from "./fixture";
import { inputToPaint, median } from "./paint-timing";

const PERF_DIR = resolve(ARTIFACT_DIR, "perf");
const RUNS_DIR = resolve(PERF_DIR, "runs");
const ROUNDS = 5;
/** The sample wedding, which the dev seed grows (`cire/db/seed/data/households.ts`). */
const WEDDING = "wed_bootstrap";
const SEED = resolve(REPO_ROOT, "cire/db/seed/dev-seed.sql");

/** What the trace records: the timeline, each task, and the page's marks. */
const CATEGORIES = [
  "devtools.timeline",
  "disabled-by-default-devtools.timeline",
  "toplevel",
  "blink.user_timing",
];

type View = "households" | "edit" | "rsvps";
const TAB: Record<View, string> = { households: "Households", edit: "Edit", rsvps: "RSVPs" };

/**
 * Each move's gate, in ms: half its median when every view drew every row,
 * measured on this harness on 2026-12-01 at 1440×900 on an M-series Mac.
 * Those medians, in the order below: 246.1, 333.2, 78.3, 469.5, 186.2, 64.6.
 */
const GATES: Record<string, number> = {
  "rsvps to households": 123,
  "households to edit": 166.6,
  "edit to rsvps": 39.1,
  "rsvps to edit": 234.7,
  "edit to households": 93.1,
  "households to rsvps": 32.3,
};

/** The six moves, in the order a round makes them: it starts and ends on RSVPs. */
const MOVES: readonly [View, View][] = [
  ["rsvps", "households"],
  ["households", "edit"],
  ["edit", "rsvps"],
  ["rsvps", "edit"],
  ["edit", "households"],
  ["households", "rsvps"],
];

/** What says each view is drawn: at least three of these, none in an outline. */
const READY_ROWS: Record<View, string> = {
  households: "[data-household-bar]",
  edit: "[data-card-head]",
  rsvps: '[aria-label*=" reply for "]',
};

/**
 * Marks the page puts for a step that ends after its input's task:
 * `perf:list-changed` when a list row is added or removed;
 * `perf:row-saved` when anything changes in the row of the guest named in
 * `__perfSaved` (or a row holding that guest's reply button is put in); and
 * `perf:view-ready`, once, when the rows named in `__perfReady` are drawn.
 */
const MARKS = `(() => {
  const ROW = "tr, li, [role=group], [data-index]";
  const ready = () => {
    const want = window.__perfReady;
    if (!want) return;
    const rows = [...document.querySelectorAll(want)].filter((el) => !el.closest("[data-skeleton-outline]"));
    if (rows.length < 3) return;
    delete window.__perfReady;
    performance.mark("perf:view-ready");
  };
  const isRow = (node) => node instanceof Element && node.matches(ROW);
  const replyOf = (name) => '[aria-label$=" reply for ' + name + '"]';
  new MutationObserver((records) => {
    let list = false;
    let saved = false;
    const name = window.__perfSaved;
    for (const record of records) {
      const nodes = [...record.addedNodes, ...record.removedNodes];
      if (record.type === "childList" && nodes.some(isRow)) list = true;
      if (!name || saved) continue;
      const at = record.target instanceof Element ? record.target : record.target.parentElement;
      const row = at && at.closest("tr, li");
      if (row && row.querySelector(replyOf(name))) saved = true;
      for (const node of record.addedNodes) {
        if (node instanceof Element && (node.matches(replyOf(name)) || node.querySelector(replyOf(name)))) saved = true;
      }
    }
    if (list) performance.mark("perf:list-changed");
    if (saved) performance.mark("perf:row-saved");
    ready();
  }).observe(document, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["aria-label"] });
})();`;

interface Step {
  readonly runs: number[];
  readonly traces: string[];
}

const slug = (name: string) => name.replace(/\W+/g, "-");

test("cire-guests-speed", async ({ page, flow }) => {
  const browser = page.context().browser()!;
  const steps = new Map<string, Step>();
  rmSync(PERF_DIR, { recursive: true, force: true });
  mkdirSync(RUNS_DIR, { recursive: true });
  await page.addInitScript(MARKS);

  /** Two frames: the paint the step ends at is in the trace before it stops. */
  const twoFrames = () =>
    page.evaluate(
      () =>
        new Promise<void>((done) =>
          requestAnimationFrame(() => requestAnimationFrame(() => done())),
        ),
    );

  /** The page's clock now, for a wait on a mark put after it. */
  const pageNow = () => page.evaluate(() => performance.now());
  const markAfter = (name: string, since: number) =>
    page.waitForFunction(
      ([mark, t0]) => performance.getEntriesByName(mark).some((e) => e.startTime > t0),
      [name, since] as const,
    );

  /**
   * The first six `selector`s in the page, as text: the list's first rows
   * once the page is at its top. A search for "w" changes them (the wedding's
   * first household holds no "w", and its fourth guest none either); clearing
   * the search puts them back. Read from those rows alone: rows further down
   * are drawn and dropped as a list drawn near the screen settles, which says
   * nothing about the search.
   */
  const FIRST_ROWS = 6;
  const firstText = (selector: string) =>
    page.evaluate(
      ([sel, n]) =>
        [...document.querySelectorAll(sel)]
          .slice(0, n)
          .map((el) => el.getAttribute("aria-label") ?? el.textContent)
          .join("\n"),
      [selector, FIRST_ROWS] as const,
    );
  const firstIs = (selector: string, text: string, is: boolean) =>
    page.waitForFunction(
      ([sel, n, want, same]) => {
        const now = [...document.querySelectorAll(sel)]
          .slice(0, n)
          .map((el) => el.getAttribute("aria-label") ?? el.textContent)
          .join("\n");
        return now !== "" && (now === want) === same;
      },
      [selector, FIRST_ROWS, text, is] as const,
    );

  /** At least `n` of `selector` drawn and not in a loading outline. */
  const drawn = (selector: string, n = 3) =>
    page.waitForFunction(
      ([sel, min]) =>
        [...document.querySelectorAll(sel)].filter(
          (el) => el.closest("[data-skeleton-outline]") === null,
        ).length >= min,
      [selector, n] as const,
    );
  const READY: Record<View, () => Promise<unknown>> = {
    households: () => drawn(READY_ROWS.households),
    edit: () => drawn(READY_ROWS.edit),
    rsvps: () => drawn(READY_ROWS.rsvps),
  };
  /** Have the page mark the moment `view`'s rows are drawn (`perf:view-ready`). */
  const armReady = (view: View) =>
    page.evaluate((rows) => {
      (window as unknown as { __perfReady?: string }).__perfReady = rows;
    }, READY_ROWS[view]);
  const tab = (view: View) => page.getByRole("tab", { name: TAB[view], exact: true });
  const visit = async (view: View) => {
    await tab(view).click();
    await READY[view]();
  };

  /**
   * One timed run of `name`: trace on, act, wait for `ready`, two frames,
   * trace off, then input to paint read from the trace. Returns the requests
   * the step sent.
   */
  const timed = async (
    name: string,
    input: "pointerdown" | "keydown",
    act: () => Promise<unknown>,
    ready: () => Promise<unknown>,
    after?: string,
  ): Promise<string[]> => {
    const requests: string[] = [];
    const onRequest = (request: { method(): string; url(): string }) =>
      requests.push(`${request.method()} ${request.url()}`);
    page.on("request", onRequest);
    await browser.startTracing(page, { categories: CATEGORIES });
    let trace: Buffer;
    try {
      await act();
      await ready();
      await twoFrames();
    } finally {
      trace = await browser.stopTracing();
      page.off("request", onRequest);
    }
    const { ms } = inputToPaint(JSON.parse(trace.toString("utf8")), { step: name, input, after });
    const step = steps.get(name) ?? { runs: [], traces: [] };
    const file = resolve(RUNS_DIR, `${slug(name)}-${step.runs.length + 1}.trace.json`);
    writeFileSync(file, trace);
    step.runs.push(Math.round(ms * 10) / 10);
    step.traces.push(file);
    steps.set(name, step);
    return requests;
  };

  await signInToCireHost(flow, page);

  await flow.step("grow the sample wedding to the dev seed's households", async () => {
    // cire-api seeds a database only when it boots into a missing file, so
    // the dev seed goes in here, as `bun run db:seed` puts it into a local D1.
    const db = new DatabaseSync(DB_FILES.cire);
    try {
      db.exec("PRAGMA foreign_keys = OFF;");
      db.exec(readFileSync(SEED, "utf8"));
      const { n } = db
        .prepare("SELECT count(*) AS n FROM families WHERE wedding_id = ?")
        .get(WEDDING) as { n: number };
      flow.check("the wedding holds the dev seed's households and the suite's own", true, n >= 199);
    } finally {
      db.close();
    }
  });

  const guests = `${ORIGINS.cireHost}/#/w/${WEDDING}/guests`;
  /** A reload, then each view once: every view's cache is freshly read. */
  const freshRound = async () => {
    await page.goto("about:blank");
    await page.goto(guests);
    await READY.households();
    await visit("edit");
    await visit("rsvps");
  };

  await flow.step("the portal is a production build", async () => {
    await page.goto(guests);
    await READY.households();
    flow.check(
      "the portal is served built: no Vite client in the page",
      0,
      await page.locator('script[src*="@vite/client"]').count(),
    );
  });

  /** Every step measured so far, its median and worst, written out. */
  const writeTimings = (gate: boolean) => {
    const out: Record<string, unknown> = {};
    const worst: Partial<Record<View, number>> = {};
    for (const [name, step] of steps) {
      const mid = median(step.runs);
      const limit = GATES[name] ?? null;
      out[name] = {
        runs: step.runs,
        median: mid,
        worst: Math.max(...step.runs),
        gate: limit,
        pass: limit === null ? null : mid <= limit,
      };
      // The median run's trace (the lower middle of an even count) is kept.
      const order = step.runs.map((ms, i) => [ms, i] as const).toSorted((a, b) => a[0] - b[0]);
      const keep = order[Math.floor((order.length - 1) / 2)]![1];
      renameSync(step.traces[keep]!, resolve(PERF_DIR, `${slug(name)}.trace.json`));
      const to = /to (households|edit|rsvps)$/.exec(name)?.[1] as View | undefined;
      if (to) worst[to] = Math.max(worst[to] ?? 0, ...step.runs);
    }
    rmSync(RUNS_DIR, { recursive: true, force: true });
    writeFileSync(
      resolve(PERF_DIR, "timings.json"),
      `${JSON.stringify(
        {
          viewport: "1440x900",
          households: "dev seed",
          gated: gate,
          steps: out,
          "worst move into each view": worst,
        },
        null,
        2,
      )}\n`,
    );
  };
  const gate = process.env["PERF_GATE"] !== "0";
  let written = false;
  try {
    await flow.step(`time the six moves, ${ROUNDS} rounds`, async () => {
      for (let round = 1; round <= ROUNDS; round += 1) {
        await freshRound();
        for (const [from, to] of MOVES) {
          const name = `${from} to ${to}`;
          // Ends at the paint after the rows are drawn: a view drawn near the
          // screen can draw them a task after the click's.
          const requests = await timed(
            name,
            "pointerdown",
            async () => {
              await armReady(to);
              await tab(to).click();
            },
            READY[to],
            "perf:view-ready",
          );
          // Only the view's own read of the replies is sent to this path, on
          // mount, when its cache has aged.
          if (to === "rsvps") {
            const reads = requests.filter((r) => /^GET \S+\/rsvps(\?|$)/.test(r)).length;
            flow.check(`${name}, round ${round}: RSVPs read on open: cache aged`, 0, reads);
          }
        }
      }
    });

    await flow.step("time the interactions", async () => {
      await freshRound();

      // Households: one key in the search, its list drawn once the debounce ends.
      await visit("households");
      const householdSearch = page.getByRole("searchbox", { name: "Search guests" });
      const BARS = "[data-household-bar]";
      const firstHousehold = await firstText(BARS);
      for (let run = 0; run < ROUNDS; run += 1) {
        await householdSearch.click();
        await householdSearch.fill("");
        await firstIs(BARS, firstHousehold, true);
        await timed(
          "households search key",
          "keydown",
          () => householdSearch.press("w"),
          () => firstIs(BARS, firstHousehold, false),
          "perf:list-changed",
        );
      }
      await householdSearch.fill("");

      // Edit: the first key of a draft (its save bar arrives) and a later one.
      await visit("edit");
      const name = page.getByRole("textbox", { name: "Household name" }).first();
      const discard = page.getByRole("button", { name: "Discard changes" });
      for (let run = 0; run < ROUNDS; run += 1) {
        await name.click();
        await name.press("End");
        await timed(
          "edit first key",
          "keydown",
          () => name.press("x"),
          () => discard.waitFor(),
        );
        await timed(
          "edit later key",
          "keydown",
          () => name.press("y"),
          () => expect(name).toHaveValue(/xy$/),
        );
        await discard.click();
        await discard.waitFor({ state: "detached" });
      }

      // RSVPs: open a reply's editor, and save a changed status. One save first,
      // so every timed run opens a reply already recorded.
      await visit("rsvps");
      const first = page.locator('[aria-label*=" reply for "]').first();
      const guest = (await first.getAttribute("aria-label"))!.replace(/^\w+ reply for /, "");
      const reply = page.locator(`[aria-label$=" reply for ${guest}"]`);
      const status = page.getByRole("combobox", { name: "Status" });
      const saveReply = page.getByRole("button", { name: "Save reply" });
      const record = async (to: string) => {
        await status.selectOption(to);
        await saveReply.click();
        await saveReply.waitFor({ state: "detached" });
      };
      await reply.click();
      await record("maybe");
      await expect(reply).toHaveAttribute("aria-label", `Edit reply for ${guest}`);
      for (let run = 0; run < ROUNDS; run += 1) {
        await timed(
          "rsvps open reply editor",
          "pointerdown",
          () => reply.click(),
          () => status.waitFor(),
        );
        await status.selectOption(run % 2 === 0 ? "declined" : "attending");
        await page.evaluate((who) => {
          (window as unknown as { __perfSaved?: string }).__perfSaved = who;
        }, guest);
        const t0 = await pageNow();
        await timed(
          "rsvps save reply",
          "pointerdown",
          () => saveReply.click(),
          async () => {
            await saveReply.waitFor({ state: "detached" });
            await markAfter("perf:row-saved", t0);
          },
          "perf:row-saved",
        );
        await page.evaluate(() => {
          delete (window as unknown as { __perfSaved?: string }).__perfSaved;
        });
      }

      // RSVPs: one key in the search, which filters at once.
      const replySearch = page.getByRole("searchbox", { name: /^Search .* guests$/ });
      const REPLIES = '[aria-label*=" reply for "]';
      const firstReply = await firstText(REPLIES);
      for (let run = 0; run < ROUNDS; run += 1) {
        await replySearch.click();
        await replySearch.fill("");
        await firstIs(REPLIES, firstReply, true);
        await timed(
          "rsvps search key",
          "keydown",
          () => replySearch.press("w"),
          () => firstIs(REPLIES, firstReply, false),
        );
      }
      await replySearch.fill("");

      // RSVPs: another event's tab, and back untimed.
      const events = page.getByRole("tablist", { name: "Events" }).getByRole("tab");
      for (let run = 0; run < ROUNDS; run += 1) {
        await timed(
          "rsvps event tab",
          "pointerdown",
          () => events.nth(1).click(),
          async () => {
            await expect(events.nth(1)).toHaveAttribute("aria-selected", "true");
            await READY.rsvps();
          },
        );
        await events.nth(0).click();
        await expect(events.nth(0)).toHaveAttribute("aria-selected", "true");
        await READY.rsvps();
      }
    });

    await flow.step("write the timings and the median runs' traces", async () => {
      writeTimings(gate);
      written = true;
      for (const [name, limit] of Object.entries(GATES)) {
        if (!gate) continue;
        const mid = median(steps.get(name)!.runs);
        expect
          .soft(mid, `${name}: median ${mid}ms against a gate of ${limit}ms`)
          .toBeLessThanOrEqual(limit);
      }
    });
  } finally {
    // A run that failed part way still leaves what it measured.
    if (!written && steps.size > 0) writeTimings(gate);
  }
});
