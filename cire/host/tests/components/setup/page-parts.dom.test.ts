import { createRoot, flush } from "solid-js";
import { expect, it } from "vitest";

import { createSave } from "../../../src/components/setup/page-parts";

it("gives the button back when a save throws, and takes the next press", async () => {
  const save = createRoot(() => createSave());
  const thrown = save.run("go", async () => {
    throw new Error("the wave");
  });
  flush();
  expect(save.busy()).toBe("go");
  await expect(thrown).rejects.toThrow("the wave");
  flush();
  expect(save.busy()).toBeNull();
  let ran = false;
  await save.run("go", async () => {
    ran = true;
    return null;
  });
  expect(ran).toBe(true);
});
