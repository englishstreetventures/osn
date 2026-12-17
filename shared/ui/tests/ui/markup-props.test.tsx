import { describe, expect, it } from "vitest";

import { Badge } from "../../src/ui/badge";
import { Chip } from "../../src/ui/chip";
import {
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../src/ui/dropdown-menu";
import {
  PopoverContent,
  PopoverDescription,
  PopoverTitle,
  PopoverTrigger,
} from "../../src/ui/popover";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../../src/ui/tabs";

describe("the menu's, the popover's, the tabs', the chip's and the badge's parts", () => {
  it("refuse the props that write markup", () => {
    const refused = () => (
      <>
        {/* @ts-expect-error — markup is not a menu panel's prop. */}
        <DropdownMenuContent innerHTML="<img src=x onerror=alert(1)>" />
        {/* @ts-expect-error — markup is not a menu item's prop. */}
        <DropdownMenuItem innerHTML="<img src=x onerror=alert(1)>" />
        {/* @ts-expect-error — nor is text written over its children. */}
        <DropdownMenuItem textContent="Deactivate" />
        {/* @ts-expect-error — nor a link item's: its words are children. */}
        <DropdownMenuItem as="a" href="/" innerHTML="<img src=x onerror=alert(1)>" />
        {/* @ts-expect-error — markup is not a checkbox item's prop. */}
        <DropdownMenuCheckboxItem checked={false} innerHTML="<img src=x onerror=alert(1)>" />
        {/* @ts-expect-error — markup is not a radio item's prop. */}
        <DropdownMenuRadioItem value="light" innerHTML="<img src=x onerror=alert(1)>" />
        {/* @ts-expect-error — markup is not a menu label's prop. */}
        <DropdownMenuLabel innerText="Signed in as" />
        {/* @ts-expect-error — markup is not a separator's prop. */}
        <DropdownMenuSeparator innerHTML="<hr>" />
        {/* @ts-expect-error — markup is not a menu trigger's prop. */}
        <DropdownMenuTrigger innerHTML="<img src=x onerror=alert(1)>" />
        {/* @ts-expect-error — nor a trigger drawn as another element's. */}
        <DropdownMenuTrigger render={(attrs) => <span {...attrs} />} textContent="Open" />
        {/* @ts-expect-error — markup is not a group's prop. */}
        <DropdownMenuGroup innerHTML="<img src=x onerror=alert(1)>" />
        {/* @ts-expect-error — markup is not a popover panel's prop. */}
        <PopoverContent innerHTML="<img src=x onerror=alert(1)>" />
        {/* @ts-expect-error — markup is not a popover trigger's prop. */}
        <PopoverTrigger innerHTML="<img src=x onerror=alert(1)>" />
        {/* @ts-expect-error — markup is not a popover title's prop: its words are children. */}
        <PopoverTitle innerHTML="<img src=x onerror=alert(1)>" />
        {/* @ts-expect-error — nor is text written over a description. */}
        <PopoverDescription textContent="For the ceremony" />
        {/* @ts-expect-error — markup is not a tab set's prop. */}
        <Tabs innerHTML="<img src=x onerror=alert(1)>" />
        {/* @ts-expect-error — nor a tab list's. */}
        <TabsList innerHTML="<img src=x onerror=alert(1)>" />
        {/* @ts-expect-error — nor a tab's: its words are children. */}
        <TabsTrigger value="going" innerHTML="<img src=x onerror=alert(1)>" />
        {/* @ts-expect-error — nor is text written over a panel. */}
        <TabsContent value="going" textContent="Twelve people" />
        {/* @ts-expect-error — markup is not a chip's prop: its words are children. */}
        <Chip innerHTML="<img src=x onerror=alert(1)>">live</Chip>
        {/* @ts-expect-error — nor is a title: a badge explains itself in a Tooltip. */}
        <Chip title="Owners can change anything">Owner</Chip>
        {/* @ts-expect-error — markup is not a badge's prop: its label is children. */}
        <Badge innerHTML="<img src=x onerror=alert(1)>" />
        {/* @ts-expect-error — nor is text written over its label. */}
        <Badge textContent="Owner" />
        {/* @ts-expect-error — nor is text written over its label as plain text. */}
        <Badge innerText="Owner" />
      </>
    );
    expect(typeof refused).toBe("function");
  });
});

describe("a menu link row", () => {
  it("takes its address, target and rel as its own props, never as a property", () => {
    const refused = () => (
      <>
        {/* @ts-expect-error — a link row's address is its href, which it checks. */}
        <DropdownMenuItem as="a" href="/" prop:href="https://example.test/" />
        {/* @ts-expect-error — nor is a part of its address set as a property. */}
        <DropdownMenuItem as="a" href="mailto:hello@example.test" prop:protocol="https:" />
        {/* @ts-expect-error — nor its target, which decides its rel. */}
        <DropdownMenuItem as="a" href="/" prop:target="_blank" />
        {/* @ts-expect-error — nor its rel. */}
        <DropdownMenuItem as="a" href="/" target="_blank" prop:rel="opener" />
      </>
    );
    expect(typeof refused).toBe("function");
  });
});

describe("the menu's other parts", () => {
  it("take no DOM property, which they would drop", () => {
    const refused = () => (
      <>
        {/* @ts-expect-error — a row takes no DOM property. */}
        <DropdownMenuItem prop:align="left">Rename</DropdownMenuItem>
        {/* @ts-expect-error — nor does a separator. */}
        <DropdownMenuSeparator prop:align="left" />
        {/* @ts-expect-error — nor does the panel. */}
        <DropdownMenuContent prop:align="left" />
        {/* @ts-expect-error — nor does the trigger. */}
        <DropdownMenuTrigger prop:disabled={true}>Open</DropdownMenuTrigger>
        {/* @ts-expect-error — nor does a group. */}
        <DropdownMenuGroup prop:align="left" />
        {/* @ts-expect-error — nor does a checkbox row. */}
        <DropdownMenuCheckboxItem checked={false} prop:align="left" />
        {/* @ts-expect-error — nor does a radio row. */}
        <DropdownMenuRadioItem value="light" prop:align="left" />
      </>
    );
    expect(typeof refused).toBe("function");
  });
});

describe("the menu panel's key and focus handlers", () => {
  it("take a function, not a bound pair the panel would drop", () => {
    const key = (_: string, event: KeyboardEvent) => event.key;
    const focus = (_: string, event: FocusEvent) => event.type;
    const refused = () => (
      <>
        <DropdownMenuContent onKeyDown={(event) => event.key} onFocusIn={(event) => event.type} />
        {/* @ts-expect-error — a bound pair is not a menu panel's key handler. */}
        <DropdownMenuContent onKeyDown={[key, "row"]} />
        {/* @ts-expect-error — nor its focus handler. */}
        <DropdownMenuContent onFocusIn={[focus, "row"]} />
      </>
    );
    expect(typeof refused).toBe("function");
  });
});
