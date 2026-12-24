import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";

import { failedFlow, RECORD_ATTACHMENT, recordFor } from "../src/reporter";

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
