import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";

import type { Reporter, TestCase, TestResult } from "@playwright/test/reporter";

import { CLOCK_T0_ISO, FAILED_FLOWS_FILE, RESULTS_FILE } from "./config";
import { buildResults, stableJson, type FlowRecord } from "./record";

export const RECORD_ATTACHMENT = "e2e-record";

export function recordFor(
  test: Pick<TestCase, "title">,
  result: Pick<TestResult, "status" | "attachments">,
): FlowRecord {
  const attachment = result.attachments.find((a) => a.name === RECORD_ATTACHMENT);
  const base: FlowRecord = attachment?.body
    ? (JSON.parse(attachment.body.toString("utf8")) as FlowRecord)
    : { flow: test.title, status: result.status, steps: [], requests: [], assertions: [] };
  return { ...base, flow: test.title, status: result.status };
}

/** A failed flow, as Playwright's `list` reporter names it: its place, then its titles. */
export function failedFlow(test: Pick<TestCase, "location" | "titlePath">): string {
  const { file, line, column } = test.location;
  const place = relative(resolve(import.meta.dirname, ".."), file);
  const titles = test.titlePath().slice(3);
  return ["✘", [`${place}:${line}:${column}`, ...titles].join(" › ")]
    .join(" ")
    .replaceAll(/\s+/g, " ");
}

export default class ResultsReporter implements Reporter {
  private readonly records = new Map<string, FlowRecord>();
  private readonly failed: string[] = [];
  private readonly files: { readonly results: string; readonly failed: string };

  constructor(options: { readonly results?: string; readonly failed?: string } = {}) {
    const { results = RESULTS_FILE, failed = FAILED_FLOWS_FILE } = options;
    this.files = { results, failed };
  }

  onTestEnd(test: TestCase, result: TestResult): void {
    this.records.set(test.title, recordFor(test, result));
    if (test.outcome() === "unexpected") this.failed.push(failedFlow(test));
  }

  onEnd(): void {
    mkdirSync(dirname(this.files.results), { recursive: true });
    writeFileSync(
      this.files.results,
      stableJson(buildResults(CLOCK_T0_ISO, [...this.records.values()])),
    );
    if (this.failed.length > 0) writeFileSync(this.files.failed, `${this.failed.join("\n")}\n`);
  }

  printsToStdio(): boolean {
    return false;
  }
}
