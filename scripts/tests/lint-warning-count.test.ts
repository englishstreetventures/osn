import { describe, expect, test } from "bun:test";

import { countWarnings, type OxlintReport } from "../lint-warning-count";

function diagnostic(severity: string, code: string) {
  return { severity, code };
}

describe("countWarnings", () => {
  test("counts only severity: warning, ignoring error and other values", () => {
    const report: OxlintReport = {
      diagnostics: [
        diagnostic("warning", "eslint(no-console)"),
        diagnostic("error", "eslint(no-debugger)"),
        diagnostic("warning", "eslint(no-console)"),
        diagnostic("off", "eslint(no-var)"),
      ],
    };

    expect(countWarnings(report).total).toBe(2);
  });

  test("does not match on the word 'warning' appearing in a rule code", () => {
    const report: OxlintReport = {
      diagnostics: [
        {
          severity: "error",
          code: "house(no-warning-suppression)",
        },
      ],
    };

    expect(countWarnings(report).total).toBe(0);
  });

  test("groups by rule code, highest count first", () => {
    const report: OxlintReport = {
      diagnostics: [
        diagnostic("warning", "eslint(no-console)"),
        diagnostic("warning", "house(no-tracker-ref-in-comment)"),
        diagnostic("warning", "eslint(no-console)"),
        diagnostic("warning", "eslint(no-console)"),
        diagnostic("warning", "house(no-tracker-ref-in-comment)"),
      ],
    };

    expect(countWarnings(report).byRule).toEqual([
      ["eslint(no-console)", 3],
      ["house(no-tracker-ref-in-comment)", 2],
    ]);
  });

  test("an empty diagnostics array counts zero", () => {
    expect(countWarnings({ diagnostics: [] }).total).toBe(0);
  });

  test("a missing diagnostics field counts zero rather than throwing", () => {
    expect(countWarnings({}).total).toBe(0);
  });

  test("a diagnostic with a non-string code groups under '(unknown rule)'", () => {
    const report = {
      diagnostics: [{ severity: "warning", code: 42 }],
    } as unknown as OxlintReport;

    expect(countWarnings(report).byRule).toEqual([["(unknown rule)", 1]]);
  });

  test("a null entry in diagnostics is skipped rather than throwing", () => {
    const report = {
      diagnostics: [null, diagnostic("warning", "eslint(no-console)")],
    } as unknown as OxlintReport;

    expect(countWarnings(report).total).toBe(1);
  });
});
