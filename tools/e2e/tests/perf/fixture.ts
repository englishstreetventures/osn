/**
 * The `flow` fixture of the guests-speed timing run (`guests-speed.flow.ts`):
 * the `Flow` the suite's sign-in takes, recording steps, API requests and
 * checks into the record `results.json` is written from, and standing in for
 * cire's realtime hub as the suite's fixture does — but with no page clock.
 * Playwright's fake clock wraps the page's timers and `Date`, which is part of
 * what is timed; this run's servers start on the real now instead
 * (`src/perf-launcher.ts`).
 */

import { mkdirSync } from "node:fs";
import { resolve } from "node:path";

import { test as base, expect, type BrowserContext } from "@playwright/test";

import { API_LABELS, SCREENSHOT_DIR } from "../../src/config";
import { requestLine, requestSet, type Assertion, type FlowRecord } from "../../src/record";
import { RECORD_ATTACHMENT } from "../../src/reporter";
import {
  type Flow,
  type HubStandInLog,
  NO_HTML_IN_CANVAS,
  standInForCireHub,
} from "../support/fixtures";

export const test = base.extend<{ flow: Flow }>({
  flow: async ({ page, context }, use, testInfo) => {
    const steps: string[] = [];
    const lines: string[] = [];
    const assertions: Assertion[] = [];
    const hub: HubStandInLog = { topics: [], pings: 0 };
    const watched = new WeakSet<BrowserContext>();
    const watch = async (ctx: BrowserContext): Promise<void> => {
      if (watched.has(ctx)) return;
      watched.add(ctx);
      await ctx.addInitScript(NO_HTML_IN_CANVAS);
      ctx.on("response", (response) => {
        const request = response.request();
        const line = requestLine(request.method(), request.url(), response.status(), API_LABELS);
        if (line) lines.push(line);
      });
      await standInForCireHub(ctx, hub);
    };

    const flow: Flow = {
      finalPage: page,
      async step(name, body) {
        steps.push(name);
        return test.step(name, body);
      },
      check(name, expected, actual) {
        const pass = actual === expected;
        assertions.push({ name, expected: String(expected), actual: String(actual), pass });
        expect(actual, name).toBe(expected);
      },
      async newPage(ctx) {
        await watch(ctx);
        return ctx.newPage();
      },
      saw(line) {
        return lines.includes(line);
      },
      count(prefix) {
        return lines.filter((recorded) => recorded.startsWith(prefix)).length;
      },
      recordRequest(method, url, status) {
        const line = requestLine(method, url, status, API_LABELS);
        if (line) lines.push(line);
      },
      realtimeTopics() {
        return [...hub.topics];
      },
      realtimePings() {
        return hub.pings;
      },
      // This run opens no page Turnstile or a Content-Security-Policy refusal is checked on.
      turnstileServed() {
        return { script: 0, frame: 0 };
      },
      cspMessages() {
        return [];
      },
    };

    await watch(context);
    try {
      await use(flow);
    } finally {
      mkdirSync(SCREENSHOT_DIR, { recursive: true });
      await flow.finalPage
        .screenshot({
          path: resolve(SCREENSHOT_DIR, `${testInfo.title}.png`),
          animations: "disabled",
        })
        .catch(() => undefined);
      const record: FlowRecord = {
        flow: testInfo.title,
        status: testInfo.status ?? "unknown",
        steps,
        requests: requestSet(lines),
        assertions,
      };
      await testInfo.attach(RECORD_ATTACHMENT, {
        body: JSON.stringify(record),
        contentType: "application/json",
      });
    }
  },
});

export { expect };
