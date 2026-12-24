import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import ResultsReporter, { failedFlow, RECORD_ATTACHMENT, recordFor } from "../src/reporter";

describe("failedFlow", () => {
  test("a failed flow is one line, as Playwright's list prints it, whatever its title holds", () => {
    const file = resolve(import.meta.dirname, "flows/a.flow.ts");
    const line = failedFlow({
      location: { file, line: 12, column: 3 },
      titlePath: () => ["", "", "flows/a.flow.ts", "seating", "a\nb"],
    });
    expect(line).toBe("✘ tests/flows/a.flow.ts:12:3 › seating › a b");
  });
});

describe("failed-flows.txt", () => {
  const run = (...outcomes: readonly ("expected" | "unexpected")[]): string | null => {
    const at = mkdtempSync(join(tmpdir(), "e2e-reporter-"));
    const failed = join(at, "failed-flows.txt");
    const reporter = new ResultsReporter({ results: join(at, "results.json"), failed });
    for (const [i, outcome] of outcomes.entries()) {
      const title = `flow ${i}`;
      const file = resolve(import.meta.dirname, "flows/a.flow.ts");
      const flow = {
        title,
        location: { file, line: i, column: 1 },
        titlePath: () => ["", "", "flows/a.flow.ts", title],
        outcome: () => outcome,
      };
      reporter.onTestEnd(
        flow as Parameters<typeof reporter.onTestEnd>[0],
        { status: "passed", attachments: [] } as unknown as Parameters<
          typeof reporter.onTestEnd
        >[1],
      );
    }
    reporter.onEnd();
    const text = existsSync(failed) ? readFileSync(failed, "utf8") : null;
    rmSync(at, { recursive: true });
    return text;
  };

  test("holds the flows that failed and no other, and is not written when none did", () => {
    expect(run("expected", "unexpected", "unexpected")).toBe(
      "✘ tests/flows/a.flow.ts:1:1 › flow 1\n✘ tests/flows/a.flow.ts:2:1 › flow 2\n",
    );
    expect(run("expected")).toBeNull();
  });
});

describe("recordFor", () => {
  test("a flow that died before attaching its record still appears, with its real status", () => {
    expect(recordFor({ title: "cire-rsvp" }, { status: "timedOut", attachments: [] })).toEqual({
      flow: "cire-rsvp",
      status: "timedOut",
      steps: [],
      requests: [],
      assertions: [],
    });
  });

  test("the runner's status wins over whatever the record says", () => {
    const body = Buffer.from(
      JSON.stringify({ flow: "x", status: "passed", steps: ["a"], requests: [], assertions: [] }),
    );
    const record = recordFor(
      { title: "musubi-passkey" },
      {
        status: "failed",
        attachments: [{ name: RECORD_ATTACHMENT, contentType: "application/json", body }],
      },
    );
    expect(record.status).toBe("failed");
    expect(record.flow).toBe("musubi-passkey");
    expect(record.steps).toEqual(["a"]);
  });
});
