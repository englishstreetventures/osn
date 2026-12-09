import type { Locator } from "@playwright/test";

import type { Flow } from "./fixtures";

export async function menuSeparator(flow: Flow, what: string, rule: Locator): Promise<void> {
  const read = await rule.evaluate((el) => {
    const probe = document.createElement("span");
    probe.style.color = "var(--ui-hairline)";
    el.parentElement!.append(probe);
    const hairline = getComputedStyle(probe).color;
    probe.remove();
    const style = getComputedStyle(el);
    return {
      border: style.borderTopWidth,
      height: style.height,
      fill: style.backgroundColor,
      hairline,
    };
  });
  flow.check(`${what}: no border of its own`, "0px", read.border);
  flow.check(`${what}: 1px tall`, "1px", read.height);
  flow.check(`${what}: filled with the hairline`, read.hairline, read.fill);
}
