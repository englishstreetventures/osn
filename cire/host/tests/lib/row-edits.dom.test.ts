import { flush } from "solid-js";
import { describe, expect, it } from "vitest";

import { createRowEdit, createRowEdits, type SaveResult } from "../../src/lib/row-edits";

describe("createRowEdits", () => {
  it("closes the edit it is given, and not a newer one under the same row", () => {
    const edits = createRowEdits<{ words: string }>();
    const older = { words: "older" };
    const newer = { words: "newer" };
    edits.open("row", older);
    flush();
    edits.open("row", newer);
    flush();
    edits.close("row", older);
    flush();
    expect(edits.of("row")).toBe(newer);
    edits.close("row", newer);
    flush();
    expect(edits.of("row")).toBeUndefined();
  });
});

describe("createRowEdit", () => {
  it("takes the last refusal down as the next save goes, and sends no second save meanwhile", async () => {
    const edit = createRowEdit({}, { name: "Bower" });
    expect(await edit.save(async () => ({ refused: "Try again." }))).toBe(false);
    flush();
    expect(edit.refusal()).toBe("Try again.");

    let answer: (result: SaveResult) => void = () => {};
    const saved = edit.save(() => new Promise((resolve) => (answer = resolve)));
    flush();
    expect(edit.refusal()).toBeNull();
    let sentTwice = false;
    expect(
      await edit.save(async () => {
        sentTwice = true;
        return "saved";
      }),
    ).toBe(false);
    expect(sentTwice).toBe(false);
    answer("saved");
    expect(await saved).toBe(true);
  });
});
