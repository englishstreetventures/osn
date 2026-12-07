// @vitest-environment happy-dom
import { cleanup, render } from "@tools/solid-testing";
import List from "lucide-solid/icons/list";
import Pin from "lucide-solid/icons/pin";
import X from "lucide-solid/icons/x";
import { afterEach, describe, expect, it } from "vitest";

import { FilterSearch } from "../../src/components/FilterField";
import { LinkPill } from "../../src/components/LinkPill";
import ModuleIcon from "../../src/components/ModuleIcon";
import { StatusDot } from "../../src/components/StatusMark";

/**
 * The markup `lucide-solid` 1.77.0 draws today, once for each set of props the
 * portal draws an icon with. A replacement for the library has to draw the
 * same, so these hold whatever draws the icons.
 *
 * The sets, and the places that use each:
 *
 * - in place, `aria-hidden`, stroke 1.75 and a class: most places
 *   (`MenuSheet`, `GuestTable`, `GuestsEditor`, `WeddingList`, `TopBar`,
 *   `RsvpView`, `CsvExportButton`, `InviteBuilder`, `InviteMessageCopy`, the
 *   lock on `ModuleSidebar`);
 * - the same with a data attribute: `FilterSearch`'s glyph, and the hidden
 *   field's eye in `invite/fields.tsx`;
 * - through `ModuleIcon`: every module mark (`module-nav.ts`, `ModuleShell`,
 *   `ModuleSidebar`, `CommandPalette`);
 * - through `LinkPill`'s mark, a class alone and lucide's own stroke:
 *   `EventTable`, `DirectoryBrowseView`;
 * - in `StatusMark`'s circle, stroke 3: every reply's mark.
 *
 * Attributes are compared in name order, so a pin holds what is drawn, not
 * the order it is written in. `lucide-solid` also writes each shape's `key`
 * from its icon data onto the element, which draws nothing; the pins leave it
 * out.
 */

afterEach(cleanup);

/** `el` and every element under it, each element's attributes in name order. */
function markup(el: Element): string {
  const attrs = [...el.attributes]
    .filter((a) => a.name !== "key")
    .map((a) => ` ${a.name}="${a.value}"`)
    .toSorted();
  const inner = [...el.children].map(markup).join("");
  return `<${el.localName}${attrs.join("")}>${inner}</${el.localName}>`;
}

const svgIn = (container: HTMLElement) => markup(container.querySelector("svg")!);

describe("lucide-solid's markup", () => {
  it("an icon drawn in place", () => {
    const { container } = render(() => <X aria-hidden="true" strokeWidth={1.75} class="size-4" />);
    expect(svgIn(container)).toBe(
      '<svg aria-hidden="true" class="lucide lucide-x lucide-icon size-4" fill="none" height="24" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.75" stroke="currentColor" viewBox="0 0 24 24" width="24" xmlns="http://www.w3.org/2000/svg"><path d="M18 6 6 18"></path><path d="m6 6 12 12"></path></svg>',
    );
  });

  it("an icon with a data attribute", () => {
    const { container } = render(() => <FilterSearch aria-label="Filter" />);
    expect(svgIn(container)).toBe(
      '<svg aria-hidden="true" class="lucide lucide-search lucide-icon text-text-muted pointer-events-none absolute start-2.5 size-3.5" data-filter-glyph="true" fill="none" height="24" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.75" stroke="currentColor" viewBox="0 0 24 24" width="24" xmlns="http://www.w3.org/2000/svg"><path d="m21 21-4.34-4.34"></path><circle cx="11" cy="11" r="8"></circle></svg>',
    );
  });

  it("a module mark, through ModuleIcon", () => {
    const { container } = render(() => <ModuleIcon icon={List} class="opacity-80" />);
    expect(svgIn(container)).toBe(
      '<svg aria-hidden="true" class="lucide lucide-list lucide-icon size-icon shrink-0 opacity-80" fill="none" height="24" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.75" stroke="currentColor" viewBox="0 0 24 24" width="24" xmlns="http://www.w3.org/2000/svg"><path d="M3 5h.01"></path><path d="M3 12h.01"></path><path d="M3 19h.01"></path><path d="M8 5h13"></path><path d="M8 12h13"></path><path d="M8 19h13"></path></svg>',
    );
  });

  it("a link's mark, through LinkPill", () => {
    const { container } = render(() => (
      <LinkPill href="https://example.com/map" label="Map" mark={Pin} />
    ));
    expect(svgIn(container)).toBe(
      '<svg aria-hidden="true" class="lucide lucide-pin lucide-icon size-3.5 shrink-0" fill="none" height="24" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" stroke="currentColor" viewBox="0 0 24 24" width="24" xmlns="http://www.w3.org/2000/svg"><path d="M12 17v5"></path><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"></path></svg>',
    );
  });

  it("a reply's mark, in StatusMark's circle", () => {
    const { container } = render(() => <StatusDot tone="no" />);
    expect(svgIn(container)).toBe(
      '<svg aria-hidden="true" class="lucide lucide-x lucide-icon size-2" fill="none" height="24" stroke-linecap="round" stroke-linejoin="round" stroke-width="3" stroke="currentColor" viewBox="0 0 24 24" width="24" xmlns="http://www.w3.org/2000/svg"><path d="M18 6 6 18"></path><path d="m6 6 12 12"></path></svg>',
    );
  });
});
