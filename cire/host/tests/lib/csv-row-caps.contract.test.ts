import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { ANSWER_FILE_ROWS } from "../../src/lib/rsvp-answers-api";

const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");
const capIn = (source: string, name: string) =>
  Number(new RegExp(`export const ${name} = (\\d+);`).exec(source)?.[1]);

describe("the row limit the answers' downloads name", () => {
  it("is the one each file is cut at", () => {
    const answers = read("../../../api/src/services/rsvp-answers-view.ts");
    const catering = read("../../../api/src/services/catering-export.ts");
    expect(capIn(answers, "MAX_RSVP_ANSWER_ROWS")).toBe(ANSWER_FILE_ROWS);
    expect(capIn(catering, "MAX_CATERING_EXPORT_ROWS")).toBe(ANSWER_FILE_ROWS);
  });
});
