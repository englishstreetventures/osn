import { describe, expect, it } from "bun:test";

import { numberCell, serialiseCsv } from "../../src/lib/csv";

const cell = (text: string, options = {}) =>
  serialiseCsv(["H"], [[numberCell(text)]], options).slice("H\r\n".length);

describe("a number cell", () => {
  it.each(["-12.50", "-1", "0", "7", "12.50", "-0.0", "1234567890.123"])(
    "prints %s as it is",
    (text) => {
      expect(cell(text)).toBe(text);
      expect(cell(text, { guard: false })).toBe(text);
    },
  );

  it.each([
    ["a sum", "-1+1", "'-1+1"],
    ["a formula", "=1", "'=1"],
    ["a formula after a number", "-1\n=x", "\"'-1\n'=x\""],
    ["a number and a line break", "-1\n", '"\'-1\n"'],
    ["a number after a space", " -1", " '-1"],
    ["an exponent", "-1e5", "'-1e5"],
    ["two signs", "--1", "'--1"],
    ["a sign alone", "-", "'-"],
    ["a plus sign", "+1", "'+1"],
    ["no digits after the point", "-1.", "'-1."],
    ["no digits before the point", "-.5", "'-.5"],
    ["a grouped number", "-1,000", '"\'-1,000"'],
    ["full-width digits", "-\uff11", "'-\uff11"],
  ])("guards %s like any text", (_, text, printed) => {
    expect(cell(text)).toBe(printed);
  });

  it("is empty when it holds nothing", () => {
    expect(cell("")).toBe("");
  });

  it("leaves the text beside it guarded", () => {
    expect(serialiseCsv(["Note", "Amount"], [["-12.50", numberCell("-12.50")]])).toBe(
      "Note,Amount\r\n'-12.50,-12.50",
    );
  });
});
