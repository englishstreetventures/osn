import { expect, test } from "vitest";

import { aiMarks } from "./ai-binding";
import { booted } from "./bound";
import { supportMarks } from "./support-binding";

test("what osn-api, the Musubi AI Worker and the Musubi support Worker logged holds no id, reference or words of a person's", () => {
  const logs = booted.logs.join("");
  for (const line of [
    "Musubi AI forget failed",
    "musubi_ai: the database failed",
    "Musubi support health check failed",
    "Musubi support forget failed",
    "musubi_support: the database failed",
  ]) {
    expect(logs).toContain(line);
  }
  const marks = [...aiMarks(), ...supportMarks()];
  expect(marks).toHaveLength(2 + 4 + 3 + 20);
  expect(marks.filter((mark) => logs.includes(mark))).toEqual([]);
});
