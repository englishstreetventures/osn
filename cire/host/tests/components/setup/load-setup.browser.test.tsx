import { expect, it, vi } from "vitest";

import { loadSetup } from "../../../src/components/setup/load-setup";

const sheets = () => [
  ...document.head.querySelectorAll<HTMLLinkElement>(
    'link[rel="stylesheet"][href*="setup.css"], link[rel="stylesheet"][href*="scene.css"]',
  ),
];

it("arrives with both stylesheets in force, fails without them, and asks again after a failure", async () => {
  const append = vi.spyOn(document.head, "append").mockImplementation((...nodes) => {
    for (const node of nodes) {
      if (node instanceof HTMLLinkElement) node.dispatchEvent(new Event("error"));
    }
  });
  await expect(loadSetup()).rejects.toThrow(/stylesheet did not load/);
  expect(sheets()).toEqual([]);
  append.mockRestore();

  await Promise.all([loadSetup(), loadSetup()]);
  expect(sheets().map(({ sheet }) => sheet !== null)).toEqual([true, true]);
  expect(sheets().map(({ href }) => /(\w+)\.css/.exec(href)?.[1])).toEqual(["setup", "scene"]);

  await loadSetup();
  expect(sheets()).toHaveLength(2);
});
