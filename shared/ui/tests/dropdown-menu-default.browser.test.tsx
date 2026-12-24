import { render, screen } from "@tools/solid-testing";
import { describe, expect, it } from "vitest";
import { commands, page, userEvent } from "vitest/browser";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../src/ui/dropdown-menu";

import "./test-support/tailwind.css";

const emulateMedia = (options: { forcedColors: "active" | "none" }) =>
  (
    commands as unknown as {
      emulateMedia: (o: { forcedColors: "active" | "none" }) => Promise<void>;
    }
  ).emulateMedia(options);

const settle = () => new Promise((resolve) => setTimeout(resolve, 250));

const shot = (name: string) => `__screenshots__/dropdown-menu-default.browser.test.tsx/${name}.png`;

function AccountMenu() {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger>Open menu</DropdownMenuTrigger>
      <DropdownMenuContent class="w-52">
        <DropdownMenuGroup>
          <DropdownMenuLabel tone="identity">@ada</DropdownMenuLabel>
          <DropdownMenuLabel>Profiles</DropdownMenuLabel>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem>Switch profile</DropdownMenuItem>
        <DropdownMenuItem disabled>Archived</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

async function openByKeyboard() {
  screen.getByRole("button", { name: "Open menu" }).focus();
  await userEvent.keyboard("{Enter}");
  await settle();
}

describe("the default menu", () => {
  it("renders exactly the classes it rendered before the accent variant", async () => {
    render(() => <AccountMenu />);
    await openByKeyboard();
    expect(screen.getByRole("menu").getAttribute("class")).toBe(
      "base:bg-ui-surface-raised base:text-ui-ink base:border-ui-hairline base:z-50 base:min-w-32 base:rounded-ui-md base:border base:p-1 base:shadow-md base:outline-none " +
        "base:data-[side=bottom]:data-[align=center]:origin-top base:data-[side=bottom]:data-[align=start]:origin-top-left base:data-[side=bottom]:data-[align=end]:origin-top-right " +
        "base:data-[side=top]:data-[align=center]:origin-bottom base:data-[side=top]:data-[align=start]:origin-bottom-left base:data-[side=top]:data-[align=end]:origin-bottom-right " +
        "base:data-[side=left]:data-[align=center]:origin-right base:data-[side=left]:data-[align=start]:origin-top-right base:data-[side=left]:data-[align=end]:origin-bottom-right " +
        "base:data-[side=right]:data-[align=center]:origin-left base:data-[side=right]:data-[align=start]:origin-top-left base:data-[side=right]:data-[align=end]:origin-bottom-left " +
        "base:data-[open]:animate-in base:data-[ending-style]:animate-out base:data-[ending-style]:fade-out-0 base:data-[open]:fade-in-0 base:data-[ending-style]:zoom-out base:data-[open]:zoom-in w-52",
    );
    expect(screen.getByRole("menuitem", { name: "Switch profile" }).getAttribute("class")).toBe(
      "base:relative base:flex base:cursor-pointer base:select-none base:items-center base:rounded-ui-menu-row base:px-2 base:py-1.5 base:text-ui-base base:outline-none " +
        "base:focus:bg-ui-surface-sunk base:focus:text-ui-ink base:focus:outline-hidden " +
        "base:data-[disabled]:pointer-events-none base:data-[disabled]:opacity-50",
    );
    expect(screen.getByText("@ada").getAttribute("class")).toBe(
      "base:px-2 base:py-1.5 base:text-ui-base base:text-ui-ink-secondary base:font-normal",
    );
    expect(screen.getByText("Profiles").getAttribute("class")).toBe(
      "base:px-2 base:py-1.5 base:text-ui-base base:text-ui-ink base:font-semibold",
    );
    expect(screen.getByRole("separator").getAttribute("class")).toBe(
      "base:bg-ui-hairline base:-mx-1 base:my-1 base:h-px base:border-0 base:forced-colors:border-t",
    );
  });

  it("paints what those classes paint", async () => {
    render(() => <AccountMenu />);
    await openByKeyboard();
    await page.screenshot({ path: shot("separator"), element: screen.getByRole("menu") });
    const panel = getComputedStyle(screen.getByRole("menu"));
    expect(panel.paddingTop).toBe("4px");
    expect(panel.borderTopWidth).toBe("1px");
    expect(panel.borderTopLeftRadius).not.toBe("0px");
    expect(panel.boxShadow).not.toBe("none");
    expect(panel.backgroundColor).toBe("rgb(255, 255, 255)");

    const row = screen.getByRole("menuitem", { name: "Switch profile" });
    expect(document.activeElement).toBe(row);
    const rowStyle = getComputedStyle(row);
    expect([rowStyle.paddingTop, rowStyle.paddingLeft]).toEqual(["6px", "8px"]);
    expect(rowStyle.backgroundColor).toBe("rgb(236, 236, 241)");
    expect(rowStyle.outlineStyle).toBe("none");
    expect(getComputedStyle(screen.getByRole("menuitem", { name: "Archived" })).pointerEvents).toBe(
      "none",
    );

    expect(getComputedStyle(screen.getByText("@ada")).fontWeight).toBe("400");
    expect(getComputedStyle(screen.getByText("Profiles")).fontWeight).toBe("600");
    const rule = getComputedStyle(screen.getByRole("separator"));
    expect([rule.height, rule.marginLeft]).toEqual(["1px", "-4px"]);
    expect(rule.borderTopWidth).toBe("0px");
    expect(rule.backgroundColor).toBe("rgb(220, 220, 228)");
  });

  it("rounds a row at the app's small corner until the app maps a menu-row corner", async () => {
    render(() => <AccountMenu />);
    await openByKeyboard();
    const row = screen.getByRole("menuitem", { name: "Switch profile" });
    const corner = () => getComputedStyle(row).borderTopLeftRadius;
    const root = document.documentElement.style;
    expect(corner()).toBe("4px");
    root.setProperty("--ui-radius-sm", "3px");
    expect(corner()).toBe("3px");
  });

  it("rounds a row at the menu-row corner once the app maps one", async () => {
    render(() => <AccountMenu />);
    await openByKeyboard();
    const root = document.documentElement.style;
    root.setProperty("--ui-radius-sm", "3px");
    root.setProperty("--ui-radius-menu-row", "9px");
    const row = screen.getByRole("menuitem", { name: "Switch profile" });
    expect(getComputedStyle(row).borderTopLeftRadius).toBe("9px");
  });

  it("portals to the document's body with no modal open", async () => {
    render(() => <AccountMenu />);
    await openByKeyboard();
    const panel = screen.getByRole("menu");
    let mount: HTMLElement = panel;
    while (mount.parentElement && mount.parentElement !== document.body)
      mount = mount.parentElement;
    expect(mount.parentElement).toBe(document.body);
    expect(mount.contains(screen.getByRole("button", { name: "Open menu", hidden: true }))).toBe(
      false,
    );
    expect(panel.closest("dialog")).toBeNull();
  });
});

describe("the default menu in a contrast theme", () => {
  it("outlines the focused row, and only that row, where the theme drops its fill", async () => {
    await emulateMedia({ forcedColors: "active" });
    render(() => <AccountMenu />);
    await openByKeyboard();
    const focused = screen.getByRole("menuitem", { name: "Switch profile" });
    expect(document.activeElement).toBe(focused);
    const ring = getComputedStyle(focused);
    expect([ring.outlineStyle, ring.outlineWidth]).toEqual(["solid", "2px"]);
    expect(getComputedStyle(screen.getByRole("menuitem", { name: "Archived" })).outlineStyle).toBe(
      "none",
    );
  });

  it("draws the separator as a top border, where the theme drops its fill", async () => {
    await emulateMedia({ forcedColors: "active" });
    render(() => <AccountMenu />);
    await openByKeyboard();
    await page.screenshot({ path: shot("separator-forced"), element: screen.getByRole("menu") });
    const rule = getComputedStyle(screen.getByRole("separator"));
    expect(rule.borderTopWidth).toBe("1px");
    expect(rule.height).toBe("1px");
  });

  it("outlines a pill trigger reached from the keyboard, where the theme drops its ring", async () => {
    render(() => (
      <div>
        <button type="button">Before</button>
        <DropdownMenu>
          <DropdownMenuTrigger treatment="pill">Account</DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem>Profile</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    ));
    const trigger = screen.getByRole("button", { name: "Account" });
    screen.getByRole("button", { name: "Before" }).focus();
    await userEvent.keyboard("{Tab}");
    expect(document.activeElement).toBe(trigger);
    expect(getComputedStyle(trigger).outlineStyle).toBe("none");
    expect(getComputedStyle(trigger).boxShadow).not.toBe("none");
    await emulateMedia({ forcedColors: "active" });
    const ring = getComputedStyle(trigger);
    expect([ring.outlineStyle, ring.outlineWidth]).toEqual(["solid", "2px"]);
  });
});
