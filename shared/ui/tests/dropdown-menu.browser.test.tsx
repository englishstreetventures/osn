import type { JSX } from "@solidjs/web";
import { render, screen } from "@tools/solid-testing";
import { createSignal, flush, Show } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { commands, page, userEvent } from "vitest/browser";

import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuHandle,
  type DropdownMenuHandleValue,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../src/ui/dropdown-menu";
import { MENU_TOUCH } from "../src/ui/menu-touch-classes";
import { Modal } from "../src/ui/modal";

import "./test-support/tailwind.css";

type MediaPreference = {
  reducedMotion?: "reduce" | "no-preference";
  forcedColors?: "active" | "none";
};
const emulateMedia = (options: MediaPreference) =>
  (commands as unknown as { emulateMedia: (o: MediaPreference) => Promise<void> }).emulateMedia(
    options,
  );

afterEach(() => {
  if (location.hash) history.replaceState(null, "", location.pathname + location.search);
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 250));

function completions() {
  let opened!: () => void;
  let closed!: (focused: Element | null) => void;
  return {
    opened: new Promise<void>((resolve) => (opened = resolve)),
    closed: new Promise<Element | null>((resolve) => (closed = resolve)),
    onOpenChangeComplete: (isOpen: boolean) => (isOpen ? opened() : closed(document.activeElement)),
  };
}

const CIRE = {
  dark: {
    "--ui-ground": "oklch(16.9% 0.025 142)",
    "--ui-surface-raised": "oklch(24.8% 0.036 143)",
    "--ui-hairline": "oklch(88% 0.05 122 / 0.14)",
    "--ui-hairline-strong": "oklch(88% 0.05 122 / 0.5)",
    "--ui-ink": "oklch(94.4% 0.014 85)",
    "--ui-ink-secondary": "oklch(94.4% 0.014 85 / 0.68)",
    "--ui-accent": "oklch(68.2% 0.078 77)",
    "--ui-accent-ink": "oklch(82% 0.072 80)",
    "--ui-on-accent": "oklch(16.9% 0.025 142)",
    "--ui-focus": "oklch(75% 0.078 78)",
  },
  light: {
    "--ui-ground": "oklch(90.2% 0.02 85)",
    "--ui-surface-raised": "oklch(96.6% 0.01 85)",
    "--ui-hairline": "oklch(22.1% 0.053 144 / 0.15)",
    "--ui-hairline-strong": "oklch(22.1% 0.053 144 / 0.6)",
    "--ui-ink": "oklch(20% 0.035 143)",
    "--ui-ink-secondary": "oklch(41% 0.03 140)",
    "--ui-accent": "oklch(64% 0.095 78)",
    "--ui-accent-ink": "oklch(45% 0.078 72)",
    "--ui-on-accent": "oklch(16.9% 0.025 142)",
    "--ui-focus": "oklch(45% 0.078 72)",
  },
} as const satisfies Record<"dark" | "light", JSX.CSSProperties>;

function paint(layers: readonly string[]): [number, number, number] {
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const ctx = canvas.getContext("2d")!;
  for (const layer of layers) {
    ctx.fillStyle = layer;
    ctx.fillRect(0, 0, 1, 1);
  }
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return [r!, g!, b!];
}

function luminance([r, g, b]: [number, number, number]): number {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrast(a: [number, number, number], b: [number, number, number]): number {
  const [la, lb] = [luminance(a), luminance(b)];
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

async function open(name = "Open menu") {
  await userEvent.click(screen.getByRole("button", { name }));
  await settle();
}

async function openByKeyboard(name = "Open menu") {
  screen.getByRole("button", { name }).focus();
  await userEvent.keyboard("{Enter}");
  await settle();
}

describe("a checkbox item", () => {
  function Toggle(props: { indicator?: "check" | "switch" }) {
    const [on, setOn] = createSignal(false);
    return (
      <DropdownMenu>
        <DropdownMenuTrigger>Open menu</DropdownMenuTrigger>
        <DropdownMenuContent variant="accent">
          <DropdownMenuCheckboxItem checked={on()} onChange={setOn} indicator={props.indicator}>
            Haptics
          </DropdownMenuCheckboxItem>
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }

  it("toggles on Enter and on Space, and the menu stays open", async () => {
    render(() => <Toggle />);
    await openByKeyboard();
    const item = screen.getByRole("menuitemcheckbox", { name: "Haptics" });
    expect(item.getAttribute("aria-checked")).toBe("false");
    await userEvent.keyboard("{Enter}");
    await settle();
    expect(item.isConnected).toBe(true);
    expect(item.getAttribute("aria-checked")).toBe("true");
    await userEvent.keyboard(" ");
    await settle();
    expect(
      screen.getByRole("menuitemcheckbox", { name: "Haptics" }).getAttribute("aria-checked"),
    ).toBe("false");
  });

  it("draws its switch for the eye alone, and carries the state on the item", async () => {
    render(() => <Toggle indicator="switch" />);
    await openByKeyboard();
    const item = screen.getByRole("menuitemcheckbox", { name: "Haptics" });
    const glyph = item.querySelector("[data-menu-switch]");
    expect(glyph).not.toBeNull();
    expect(glyph!.getAttribute("aria-hidden")).toBe("true");
    expect(glyph!.hasAttribute("data-checked")).toBe(false);
    await userEvent.keyboard("{Enter}");
    await settle();
    expect(item.getAttribute("aria-checked")).toBe("true");
    expect(glyph!.hasAttribute("data-checked")).toBe(true);
  });
});

describe("a row's own settings", () => {
  it("closes a checkbox row told to, and keeps a disabled radio row from choosing", async () => {
    const [on, setOn] = createSignal(false);
    const [theme, setTheme] = createSignal("system");
    render(() => (
      <DropdownMenu>
        <DropdownMenuTrigger>Open menu</DropdownMenuTrigger>
        <DropdownMenuContent variant="accent">
          <DropdownMenuRadioGroup value={theme()} onChange={setTheme}>
            <DropdownMenuRadioItem value="system">System</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="light" disabled>
              Light
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
          <DropdownMenuCheckboxItem checked={on()} onChange={setOn} closeOnSelect>
            Haptics
          </DropdownMenuCheckboxItem>
        </DropdownMenuContent>
      </DropdownMenu>
    ));
    await open();
    screen.getByRole("menuitemradio", { name: "Light" }).click();
    await settle();
    expect(theme()).toBe("system");
    await userEvent.click(screen.getByRole("menuitemcheckbox", { name: "Haptics" }));
    await settle();
    expect(on()).toBe(true);
    expect(screen.queryByRole("menu")).toBeNull();
  });
});

describe("a radio item", () => {
  it("moves the selection, and marks the chosen row", async () => {
    const [theme, setTheme] = createSignal("system");
    render(() => (
      <DropdownMenu>
        <DropdownMenuTrigger>Open menu</DropdownMenuTrigger>
        <DropdownMenuContent variant="accent">
          <DropdownMenuGroup>
            <DropdownMenuLabel tone="eyebrow">Appearance</DropdownMenuLabel>
            <DropdownMenuRadioGroup value={theme()} onChange={setTheme}>
              <DropdownMenuRadioItem value="system" closeOnSelect={false}>
                System
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="light" closeOnSelect={false}>
                Light
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    ));
    await openByKeyboard();
    const system = screen.getByRole("menuitemradio", { name: "System" });
    expect(system.getAttribute("aria-checked")).toBe("true");
    expect(system.querySelector("[data-menu-check]")).not.toBeNull();
    await userEvent.keyboard("{ArrowDown}{Enter}");
    await settle();
    expect(theme()).toBe("light");
    const light = screen.getByRole("menuitemradio", { name: "Light" });
    expect(light.getAttribute("aria-checked")).toBe("true");
    expect(light.querySelector("[data-menu-check]")).not.toBeNull();
    expect(system.querySelector("[data-menu-check]")).toBeNull();
  });
});

describe("every part of the menu", () => {
  it("lets no markup or text past its typed props, however it is spread and whenever it changes", async () => {
    const [round, setRound] = createSignal(1);
    const html = () => `<img data-injected="${round()}" src=x>`;
    const text = () => `Injected ${round()}`;
    const spread: any = {
      get innerHTML() {
        return html();
      },
      get textContent() {
        return text();
      },
      get innerText() {
        return text();
      },
      get "prop:innerHTML"() {
        return html();
      },
      get "prop:textContent"() {
        return text();
      },
      get "prop:innerText"() {
        return text();
      },
      get "prop:outerHTML"() {
        return html();
      },
    };
    render(() => (
      <DropdownMenu>
        <DropdownMenuTrigger {...spread}>Open menu</DropdownMenuTrigger>
        <DropdownMenuContent {...spread}>
          <DropdownMenuGroup {...spread}>
            <DropdownMenuLabel {...spread}>Signed in</DropdownMenuLabel>
            <DropdownMenuItem {...spread}>Rename</DropdownMenuItem>
            <DropdownMenuItem as="a" href="/account" {...spread}>
              Account
            </DropdownMenuItem>
          </DropdownMenuGroup>
          <DropdownMenuSeparator {...spread} />
          <DropdownMenuCheckboxItem checked={false} {...spread}>
            Notify me
          </DropdownMenuCheckboxItem>
          <DropdownMenuRadioGroup value="light">
            <DropdownMenuRadioItem value="light" {...spread}>
              Light
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    ));
    await openByKeyboard();
    const panel = () => document.querySelector<HTMLElement>("[role='menu']");
    const parts: [string, () => Element | null | undefined, string][] = [
      ["trigger", () => document.querySelector("button[aria-haspopup='menu']"), "Open menu"],
      ["content", panel, "Signed inRenameAccountNotify meLight"],
      ["group", () => panel()?.querySelector("[role='group']"), "Signed inRenameAccount"],
      ["label", () => panel()?.querySelector("[role='group'] > span"), "Signed in"],
      ["row", () => panel()?.querySelector("div[role='menuitem']"), "Rename"],
      ["link row", () => panel()?.querySelector("a[role='menuitem']"), "Account"],
      ["separator", () => panel()?.querySelector("[role='separator']"), ""],
      ["check row", () => panel()?.querySelector("[role='menuitemcheckbox']"), "Notify me"],
      ["radio row", () => panel()?.querySelector("[role='menuitemradio']"), "Light"],
    ];
    const check = () => {
      for (const [part, find, words] of parts) {
        const el = find();
        expect({ part, words: el?.textContent }).toEqual({ part, words });
        expect({ part, injected: el?.querySelector("[data-injected]") }).toEqual({
          part,
          injected: null,
        });
      }
      expect(document.querySelector("[data-injected]")).toBeNull();
    };
    check();
    setRound(2);
    flush();
    check();
  });
});

describe("a link item", () => {
  it("is an anchor, and keeps its href, target, rel and download", async () => {
    render(() => (
      <DropdownMenu>
        <DropdownMenuTrigger>Open menu</DropdownMenuTrigger>
        <DropdownMenuContent variant="accent">
          <DropdownMenuItem
            as="a"
            href="https://example.test/account"
            target="_blank"
            rel="noopener"
          >
            Account
          </DropdownMenuItem>
          <DropdownMenuItem as="a" href="/invite.ics" download="invite.ics">
            Calendar file
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    ));
    await open();
    const account = screen.getByRole("menuitem", { name: "Account" });
    expect(account.tagName).toBe("A");
    expect(account.getAttribute("href")).toBe("https://example.test/account");
    expect(account.getAttribute("target")).toBe("_blank");
    expect(account.getAttribute("rel")).toBe("noopener noreferrer");
    const file = screen.getByRole("menuitem", { name: "Calendar file" });
    expect(file.tagName).toBe("A");
    expect(file.getAttribute("download")).toBe("invite.ics");
  });

  it("opens a new tab with no opener and no referrer when the caller names no rel", async () => {
    render(() => (
      <DropdownMenu>
        <DropdownMenuTrigger>Open menu</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem as="a" href="https://example.test/" target="_blank">
            Elsewhere
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    ));
    await open();
    const link = screen.getByRole("menuitem", { name: "Elsewhere" });
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("keeps only an address a menu link may follow", async () => {
    render(() => (
      <DropdownMenu>
        <DropdownMenuTrigger>Open menu</DropdownMenuTrigger>
        <DropdownMenuContent>
          {/* oxlint-disable-next-line no-script-url -- the refusal under test */}
          <DropdownMenuItem as="a" href="javascript:alert(1)">
            Script
          </DropdownMenuItem>
          <DropdownMenuItem as="a" href="data:text/html,<p>hi</p>">
            Data
          </DropdownMenuItem>
          <DropdownMenuItem as="a" href="/account">
            Path
          </DropdownMenuItem>
          <DropdownMenuItem as="a" href="mailto:hello@example.test">
            Mail
          </DropdownMenuItem>
          <DropdownMenuItem as="a" href="https://example.test/">
            Web
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    ));
    await open();
    const href = (name: string) => screen.getByRole("menuitem", { name }).getAttribute("href");
    expect(href("Script")).toBeNull();
    expect(href("Data")).toBeNull();
    expect(href("Path")).toBe("/account");
    expect(href("Mail")).toBe("mailto:hello@example.test");
    expect(href("Web")).toBe("https://example.test/");
  });

  it("keeps no address set as a property, whole or in part, or under a capitalised name", async () => {
    const script: Record<string, unknown> = {
      // oxlint-disable-next-line no-script-url -- the refusal under test
      "prop:href": "javascript:alert(1)",
    };
    const [protocol, setProtocol] = createSignal("mailto:");
    const scheme: Record<string, unknown> = {
      get "prop:protocol"() {
        return protocol();
      },
    };
    // oxlint-disable-next-line no-script-url -- the refusal under test
    const shouted: Record<string, unknown> = { HREF: "javascript:alert(1)" };
    render(() => (
      <DropdownMenu>
        <DropdownMenuTrigger>Open menu</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem as="a" {...script}>
            Script
          </DropdownMenuItem>
          <DropdownMenuItem as="a" href="mailto:alert(1)" {...scheme}>
            Scheme
          </DropdownMenuItem>
          <DropdownMenuItem as="a" {...shouted}>
            Shouted
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    ));
    await open();
    setProtocol("javascript:");
    flush();
    const href = (name: string) => screen.getByRole("menuitem", { name }).getAttribute("href");
    expect(href("Script")).toBeNull();
    expect(href("Scheme")).toBe("mailto:alert(1)");
    expect(href("Shouted")).toBeNull();
  });

  it("opens no tab from a target set as a property, and keeps no rel set as one", async () => {
    const tab: Record<string, unknown> = { "prop:target": "_blank" };
    const opener: Record<string, unknown> = { "prop:rel": "opener" };
    render(() => (
      <DropdownMenu>
        <DropdownMenuTrigger>Open menu</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem as="a" href="https://example.test/" {...tab}>
            Tab
          </DropdownMenuItem>
          <DropdownMenuItem as="a" href="https://example.test/" target="_blank" {...opener}>
            Opener
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    ));
    await open();
    const link = (name: string) => screen.getByRole("menuitem", { name });
    expect(link("Tab").getAttribute("target")).toBeNull();
    expect(link("Tab").getAttribute("rel")).toBeNull();
    expect(link("Opener").getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("cuts the opener and the referrer for every new tab, keeping the caller's own rel", async () => {
    render(() => (
      <DropdownMenu>
        <DropdownMenuTrigger>Open menu</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem as="a" href="https://example.test/" target="help">
            Named
          </DropdownMenuItem>
          <DropdownMenuItem as="a" href="https://example.test/" target="_BLANK" rel="external">
            External
          </DropdownMenuItem>
          <DropdownMenuItem as="a" href="https://example.test/" target="_blank" rel="opener">
            Opener
          </DropdownMenuItem>
          <DropdownMenuItem as="a" href="/here" target="_self" rel="external">
            Same tab
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    ));
    await open();
    const rel = (name: string) =>
      (screen.getByRole("menuitem", { name }).getAttribute("rel") ?? "")
        .split(/\s+/)
        .filter(Boolean);
    expect(rel("Named")).toEqual(expect.arrayContaining(["noopener", "noreferrer"]));
    expect(rel("External")).toEqual(expect.arrayContaining(["external", "noopener", "noreferrer"]));
    expect(rel("Opener")).toEqual(expect.arrayContaining(["noopener", "noreferrer"]));
    expect(rel("Opener")).not.toContain("opener");
    expect(rel("Same tab")).toEqual(["external"]);
  });

  it("navigates when chosen from the keyboard", async () => {
    render(() => (
      <DropdownMenu>
        <DropdownMenuTrigger>Open menu</DropdownMenuTrigger>
        <DropdownMenuContent variant="accent">
          <DropdownMenuItem as="a" href="#menu-link-target">
            Jump
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    ));
    await openByKeyboard();
    expect(document.activeElement?.textContent).toBe("Jump");
    await userEvent.keyboard("{Enter}");
    await settle();
    expect(location.hash).toBe("#menu-link-target");
    expect(screen.queryByRole("menu")).toBeNull();
  });

  function Jump(props: { disabled?: boolean; onSelect?: () => void }) {
    return (
      <DropdownMenu>
        <DropdownMenuTrigger>Open menu</DropdownMenuTrigger>
        <DropdownMenuContent variant="accent">
          <DropdownMenuItem
            as="a"
            href="#menu-link-target"
            disabled={props.disabled}
            onSelect={props.onSelect}
          >
            Jump
          </DropdownMenuItem>
          <DropdownMenuItem>Stay</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }

  it("follows a mouse click, runs its onSelect, and then closes", async () => {
    const [picked, setPicked] = createSignal("");
    render(() => <Jump onSelect={() => setPicked("jump")} />);
    await open();
    await userEvent.click(screen.getByRole("menuitem", { name: "Jump" }));
    await settle();
    expect(picked()).toBe("jump");
    expect(location.hash).toBe("#menu-link-target");
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("follows the link on Space, as on Enter, and then closes", async () => {
    render(() => <Jump />);
    await openByKeyboard();
    expect(document.activeElement?.textContent).toBe("Jump");
    await userEvent.keyboard(" ");
    await settle();
    expect(location.hash).toBe("#menu-link-target");
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("follows a tap whose click arrives after the finger lifts", async () => {
    render(() => <Jump />);
    await open();
    const link = screen.getByRole("menuitem", { name: "Jump" });
    const rect = link.getBoundingClientRect();
    const [x, y] = [rect.left + rect.width / 2, rect.top + rect.height / 2];
    const touch = {
      bubbles: true,
      cancelable: true,
      pointerType: "touch",
      isPrimary: true,
      button: 0,
      clientX: x,
      clientY: y,
    };
    link.dispatchEvent(new PointerEvent("pointerdown", touch));
    link.dispatchEvent(new PointerEvent("pointerup", touch));
    await new Promise((resolve) => setTimeout(resolve, 50));
    const target = document.elementFromPoint(x, y);
    target?.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true, clientX: x, clientY: y }),
    );
    await settle();
    expect(location.hash).toBe("#menu-link-target");
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("goes nowhere while disabled, whatever presses it", async () => {
    render(() => <Jump disabled />);
    await open();
    const link = screen.getByRole("menuitem", { name: "Jump" });
    expect(link.getAttribute("aria-disabled")).toBe("true");
    expect(link.hasAttribute("href")).toBe(false);
    link.click();
    await settle();
    expect(location.hash).toBe("");
  });
});

describe("inside a Modal", () => {
  it("puts the panel where a click on its item lands, and the item answers", async () => {
    const [picked, setPicked] = createSignal("");
    render(() => (
      <Modal open onClose={() => {}} label="Test dialog">
        <DropdownMenu>
          <DropdownMenuTrigger>Open menu</DropdownMenuTrigger>
          <DropdownMenuContent variant="accent">
            <DropdownMenuItem onSelect={() => setPicked("copy")}>Copy message</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <div style={{ height: "160px" }} />
      </Modal>
    ));
    await open();
    const item = screen.getByRole("menuitem", { name: "Copy message" });
    const rect = item.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    expect(item === hit || item.contains(hit)).toBe(true);
    expect(item.closest("dialog")).not.toBeNull();
    await userEvent.click(item);
    expect(picked()).toBe("copy");
  });

  it("takes Escape for itself, and leaves the modal open", async () => {
    const onClose = vi.fn();
    render(() => (
      <Modal open onClose={onClose} label="Test dialog">
        <DropdownMenu>
          <DropdownMenuTrigger>Open menu</DropdownMenuTrigger>
          <DropdownMenuContent variant="accent">
            <DropdownMenuItem>Copy message</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <div style={{ height: "160px" }} />
      </Modal>
    ));
    const dialog = document.querySelector("dialog")!;
    await openByKeyboard();
    expect(screen.getByRole("menu")).toBeTruthy();
    await userEvent.keyboard("{Escape}");
    await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 20)));
    expect(screen.queryByRole("menu")).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(dialog.matches(":modal")).toBe(true);
    expect(dialog.hasAttribute("data-closing")).toBe(false);
  });

  it("mounts into the upper of two open modals, where the click lands", async () => {
    const [picked, setPicked] = createSignal("");
    render(() => (
      <>
        <Modal open onClose={() => {}} label="Lower dialog">
          <p>Behind</p>
        </Modal>
        <Modal open onClose={() => {}} label="Upper dialog">
          <DropdownMenu>
            <DropdownMenuTrigger>Open menu</DropdownMenuTrigger>
            <DropdownMenuContent variant="accent">
              <DropdownMenuItem onSelect={() => setPicked("copy")}>Copy message</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <div style={{ height: "160px" }} />
        </Modal>
      </>
    ));
    await open();
    const item = screen.getByRole("menuitem", { name: "Copy message" });
    expect(item.closest("dialog")?.getAttribute("aria-label")).toBe("Upper dialog");
    const rect = item.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    expect(item === hit || item.contains(hit)).toBe(true);
    await userEvent.click(item);
    expect(picked()).toBe("copy");
  });
});

describe("where the panel renders, and what a modal menu does to the page", () => {
  it("renders into the container it is given, over an open modal's own", async () => {
    const host = document.createElement("div");
    render(() => (
      <Modal open onClose={() => {}} label="Test dialog">
        {host}
        <DropdownMenu>
          <DropdownMenuTrigger>Open menu</DropdownMenuTrigger>
          <DropdownMenuContent container={host}>
            <DropdownMenuItem>Copy message</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </Modal>
    ));
    await openByKeyboard();
    const panel = screen.getByRole("menu");
    expect(host.contains(panel)).toBe(true);
    expect(panel.parentElement).not.toBe(document.querySelector("dialog"));
  });

  it("renders in place beside its trigger when container is null, as a popover in the top layer", async () => {
    render(() => (
      <section aria-label="Holder">
        <DropdownMenu>
          <DropdownMenuTrigger>Open menu</DropdownMenuTrigger>
          <DropdownMenuContent container={null}>
            <DropdownMenuItem>Rename</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </section>
    ));
    await openByKeyboard();
    const panel = screen.getByRole("menu");
    expect(screen.getByRole("region", { name: "Holder" }).contains(panel)).toBe(true);
    expect(panel.matches(":popover-open")).toBe(true);
  });

  it("makes the page outside it inert and locks its scroll while open with modal set, and frees both on Escape", async () => {
    render(() => (
      <div>
        <p>Outside the menu</p>
        <DropdownMenu modal>
          <DropdownMenuTrigger>Open menu</DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem>Rename</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    ));
    const outside = screen.getByText("Outside the menu");
    const scroller = document.scrollingElement as HTMLElement;
    expect(outside.closest("[inert]")).toBeNull();
    expect(scroller.style.overflow).toBe("");
    await openByKeyboard();
    await vi.waitFor(() => expect(outside.closest("[inert]")).not.toBeNull());
    expect(scroller.style.overflow).toBe("hidden");
    expect(screen.getByRole("menu").closest("[inert]")).toBeNull();
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await vi.waitFor(() => expect(outside.closest("[inert]")).toBeNull());
    expect(scroller.style.overflow).toBe("");
  });
});

describe("the accent variant", () => {
  function Accent(props: { theme?: "dark" | "light" }) {
    return (
      <DropdownMenu>
        <DropdownMenuTrigger>Open menu</DropdownMenuTrigger>
        <DropdownMenuContent variant="accent" style={props.theme ? CIRE[props.theme] : undefined}>
          <DropdownMenuGroup>
            <DropdownMenuLabel tone="eyebrow">Appearance</DropdownMenuLabel>
            <DropdownMenuItem>Security &amp; passkeys</DropdownMenuItem>
            <DropdownMenuItem>Sign out</DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }

  it("closes at once on Escape, with focus back on the trigger", async () => {
    render(() => <Accent />);
    await openByKeyboard();
    expect(screen.getByRole("menu")).toBeTruthy();
    await userEvent.keyboard("{Escape}");
    await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 20)));
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Open menu" }));
  });

  for (const theme of ["dark", "light"] as const) {
    it(`reads at 4.5:1 at rest, highlighted and in its group label, on cire's ${theme} ramp`, async () => {
      render(() => <Accent theme={theme} />);
      await openByKeyboard();
      const panel = screen.getByRole("menu");
      const panelStyle = getComputedStyle(panel);
      const ground = CIRE[theme]["--ui-ground"];
      const raised = panelStyle.backgroundColor;
      const highlighted = screen.getByRole("menuitem", { name: "Security & passkeys" });
      const idle = screen.getByRole("menuitem", { name: "Sign out" });
      const label = screen.getByText("Appearance");
      expect(highlighted.hasAttribute("data-highlighted")).toBe(true);
      const ratio = (el: Element, layers: string[]) =>
        contrast(paint([...layers, getComputedStyle(el).color]), paint(layers));
      const wash = getComputedStyle(highlighted).backgroundColor;
      expect(ratio(highlighted, [ground, raised, wash])).toBeGreaterThanOrEqual(4.5);
      expect(ratio(idle, [ground, raised])).toBeGreaterThanOrEqual(4.5);
      expect(ratio(label, [ground, raised])).toBeGreaterThanOrEqual(4.5);
    });
  }

  it("pops open from its trigger, and holds still for a reader who turned motion down", async () => {
    render(() => <Accent />);
    await open();
    const moving = getComputedStyle(screen.getByRole("menu"));
    expect(moving.animationName).toBe("ui-enter");
    expect(moving.getPropertyValue("--ui-enter-scale").trim()).toBe(
      getComputedStyle(document.documentElement).getPropertyValue("--ui-scale-enter").trim(),
    );
    await userEvent.keyboard("{Escape}");
    await settle();
    await emulateMedia({ reducedMotion: "reduce" });
    await open();
    expect(getComputedStyle(screen.getByRole("menu")).animationName).toBe("none");
  });

  it("pops at the app's own pace and easing, read before the contract's", async () => {
    const root = document.documentElement.style;
    root.setProperty("--dur-fast", "77ms");
    root.setProperty("--ease-out", "linear");
    try {
      render(() => <Accent />);
      await open();
      const panel = getComputedStyle(screen.getByRole("menu"));
      expect(panel.animationName).toBe("ui-enter");
      expect(panel.animationDuration).toBe("0.077s");
      expect(panel.animationTimingFunction).toBe("linear");
    } finally {
      root.removeProperty("--dur-fast");
      root.removeProperty("--ease-out");
    }
  });

  const SeparatedAccent = () => (
    <DropdownMenu>
      <DropdownMenuTrigger>Open menu</DropdownMenuTrigger>
      <DropdownMenuContent variant="accent">
        <DropdownMenuItem>Rename</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem>Delete</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  it("draws its separator as the hairline fill, inset, with no border", async () => {
    render(() => <SeparatedAccent />);
    await openByKeyboard();
    const rule = getComputedStyle(screen.getByRole("separator"));
    expect([rule.borderTopWidth, rule.height, rule.marginLeft]).toEqual(["0px", "1px", "4px"]);
    expect(rule.backgroundColor).toBe("rgb(220, 220, 228)");
  });

  it("draws its separator as a top border in a contrast theme, which drops the fill", async () => {
    await emulateMedia({ forcedColors: "active" });
    render(() => <SeparatedAccent />);
    await openByKeyboard();
    await page.screenshot({
      path: "__screenshots__/dropdown-menu.browser.test.tsx/accent-separator-forced.png",
      element: screen.getByRole("menu"),
    });
    const rule = getComputedStyle(screen.getByRole("separator"));
    expect([rule.borderTopWidth, rule.height]).toEqual(["1px", "1px"]);
  });

  it("rings a row reached by the keyboard, and never fades the ring in", async () => {
    render(() => <Accent />);
    await openByKeyboard();
    const row = screen.getByRole("menuitem", { name: "Security & passkeys" });
    expect(document.activeElement).toBe(row);
    const style = getComputedStyle(row);
    expect(style.outlineStyle).toBe("solid");
    expect(style.outlineWidth).toBe("2px");
    expect(style.outlineColor).toBe("rgb(47, 75, 216)");
    const properties = style.transitionProperty.split(",").map((p) => p.trim());
    expect(properties).not.toContain("all");
    expect(properties).not.toContain("outline");
    expect(properties).not.toContain("outline-color");
  });
});

describe("the touch row the guest site's link menu draws", () => {
  it("fills for the keyboard, and not for a press that focuses it", async () => {
    render(() => (
      <div class={MENU_TOUCH.panel} style={CIRE.light}>
        <a href="#one" class={MENU_TOUCH.row}>
          Google Calendar
        </a>
        <button type="button">After</button>
      </div>
    ));
    const link = screen.getByRole("link", { name: "Google Calendar" });
    const idle = getComputedStyle(link).backgroundColor;
    await userEvent.click(link);
    await userEvent.unhover(link);
    await settle();
    expect(document.activeElement).toBe(link);
    expect(getComputedStyle(link).backgroundColor).toBe(idle);
    link.blur();
    screen.getByRole("button", { name: "After" }).focus();
    await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
    await settle();
    expect(document.activeElement).toBe(link);
    expect(getComputedStyle(link).backgroundColor).not.toBe(idle);
    expect(link.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
  });

  it("keeps a focus outline where a contrast theme drops the fill", async () => {
    await emulateMedia({ forcedColors: "active" });
    render(() => (
      <div class={MENU_TOUCH.panel}>
        <a href="#one" class={MENU_TOUCH.row}>
          Google Calendar
        </a>
        <button type="button">After</button>
      </div>
    ));
    const link = screen.getByRole("link", { name: "Google Calendar" });
    screen.getByRole("button", { name: "After" }).focus();
    await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
    expect(document.activeElement).toBe(link);
    expect(getComputedStyle(link).outlineStyle).not.toBe("none");
  });
});

describe("the corner of cire's rows", () => {
  function Rows() {
    return (
      <>
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger>Open menu</DropdownMenuTrigger>
          <DropdownMenuContent variant="accent">
            <DropdownMenuItem>Security &amp; passkeys</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <div class={MENU_TOUCH.panel}>
          <a href="#one" class={MENU_TOUCH.row}>
            Google Calendar
          </a>
        </div>
      </>
    );
  }

  const corners = () =>
    [
      screen.getByRole("menuitem", { name: "Security & passkeys" }),
      screen.getByRole("link", { name: "Google Calendar" }),
    ].map((row) => getComputedStyle(row).borderTopLeftRadius);

  it("rounds both at the app's small corner while it maps no menu-row corner", async () => {
    document.documentElement.style.setProperty("--ui-radius-sm", "3px");
    render(() => <Rows />);
    await openByKeyboard();
    expect(corners()).toEqual(["3px", "3px"]);
  });

  it("rounds both at the menu-row corner once the app maps one", async () => {
    const root = document.documentElement.style;
    root.setProperty("--ui-radius-sm", "3px");
    root.setProperty("--ui-radius-menu-row", "9px");
    render(() => <Rows />);
    await openByKeyboard();
    expect(corners()).toEqual(["9px", "9px"]);
  });
});

describe("a handle on the menu", () => {
  it("opens the menu from a plain button outside it, onto its first row", async () => {
    let menu: DropdownMenuHandleValue | undefined;
    render(() => (
      <div>
        <button type="button" onClick={() => menu?.open("first")}>
          Row actions
        </button>
        <DropdownMenu>
          <DropdownMenuHandle ref={(m) => (menu = m)} />
          <DropdownMenuContent variant="accent">
            <DropdownMenuItem>Edit</DropdownMenuItem>
            <DropdownMenuItem>Remove</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    ));
    expect(menu).toBeDefined();
    screen.getByRole("button", { name: "Row actions" }).focus();
    await userEvent.keyboard("{Enter}");
    await settle();
    expect(screen.getByRole("menu")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Edit" }));
  });
});

const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

async function settled(panel: HTMLElement) {
  await Promise.allSettled(panel.getAnimations().map((animation) => animation.finished));
  await frame();
}

describe("an accent menu closing", () => {
  it("leaves the page within one frame, while a row is mid colour-transition", async () => {
    const root = document.documentElement.style;
    root.setProperty("--dur-fast", "2s");
    try {
      render(() => (
        <DropdownMenu>
          <DropdownMenuTrigger>Open menu</DropdownMenuTrigger>
          <DropdownMenuContent variant="accent">
            <DropdownMenuItem>Rename</DropdownMenuItem>
            <DropdownMenuItem>Share</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ));
      await openByKeyboard();
      await userEvent.keyboard("{ArrowDown}");
      const panel = screen.getByRole("menu");
      const row = screen.getByRole("menuitem", { name: "Share" });
      await vi.waitFor(() => expect(document.activeElement).toBe(row));
      expect(
        row
          .getAnimations()
          .some((run) => run instanceof CSSTransition && run.playState === "running"),
      ).toBe(true);
      row.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
      await frame();
      expect(panel.isConnected).toBe(false);
    } finally {
      root.removeProperty("--dur-fast");
    }
  });
});

describe("a default menu closing", () => {
  it("leaves though its exit animation never ends, and a paused animation sits on it", async () => {
    render(() => (
      <DropdownMenu>
        <DropdownMenuTrigger>Open menu</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem>Rename</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    ));
    await open();
    const panel = screen.getByRole("menu");
    await settled(panel);
    panel.style.animationIterationCount = "infinite";
    const paused = panel.animate([{ outlineColor: "red" }, { outlineColor: "blue" }], 60_000);
    paused.pause();
    let exit: string | undefined;
    const listen = (event: AnimationEvent) => {
      if (event.target === panel && event.animationName === "ui-exit") {
        exit = getComputedStyle(panel).animationIterationCount;
      }
    };
    document.addEventListener("animationstart", listen, true);
    try {
      await userEvent.keyboard("{Escape}");
      await vi.waitFor(() => expect(panel.isConnected).toBe(false), { timeout: 2000 });
      expect(exit).toBe("infinite");
    } finally {
      document.removeEventListener("animationstart", listen, true);
      paused.cancel();
    }
  });
});

describe("the menu's placement", () => {
  it("meets its trigger's bottom edge by default, and stands a gutter off when given one", async () => {
    render(() => (
      <div style={{ padding: "80px", display: "flex", gap: "160px" }}>
        <DropdownMenu placement="bottom-start">
          <DropdownMenuTrigger>Open menu</DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem>Rename</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <DropdownMenu placement="bottom-start" gutter={6}>
          <DropdownMenuTrigger>Open the spaced menu</DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem>Share</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    ));
    const snug = screen.getByRole("button", { name: "Open menu" }).getBoundingClientRect();
    const spaced = screen
      .getByRole("button", { name: "Open the spaced menu" })
      .getBoundingClientRect();
    await open();
    let panel = screen.getByRole("menu");
    await settled(panel);
    expect(panel.getBoundingClientRect().top).toBeCloseTo(snug.bottom, 0);
    expect(panel.getBoundingClientRect().left).toBeCloseTo(snug.left, 0);
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await open("Open the spaced menu");
    panel = screen.getByRole("menu");
    await settled(panel);
    expect(panel.getBoundingClientRect().top - spaced.bottom).toBeCloseTo(6, 0);
  });

  it("lines up with its trigger's end where a start would run past the window's 8px edge", async () => {
    render(() => (
      <div style={{ position: "absolute", right: "40px", top: "100px" }}>
        <DropdownMenu placement="bottom-start">
          <DropdownMenuTrigger>Open menu</DropdownMenuTrigger>
          <DropdownMenuContent class="w-60">
            <DropdownMenuItem>Rename</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    ));
    await open();
    const panel = screen.getByRole("menu");
    await settled(panel);
    expect(panel.dataset.align).toBe("end");
    expect(panel.getBoundingClientRect().right).toBeCloseTo(
      screen.getByRole("button", { name: "Open menu" }).getBoundingClientRect().right,
      0,
    );
  });

  it("works the flip out again when it reopens before its exit has finished, and holds it through the exit", async () => {
    const root = document.documentElement.style;
    root.setProperty("--ui-dur-exit", "2s");
    try {
      let menu: DropdownMenuHandleValue | undefined;
      render(() => (
        <div style={{ position: "absolute", left: "40px", top: "100px" }}>
          <DropdownMenu placement="bottom-start">
            <DropdownMenuHandle ref={(m) => (menu = m)} />
            <DropdownMenuTrigger>Open menu</DropdownMenuTrigger>
            <DropdownMenuContent class="w-60">
              <DropdownMenuItem>Rename</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      ));
      const trigger = screen.getByRole("button", { name: "Open menu" });
      const holder = trigger.parentElement!;
      menu!.open(true);
      let panel = await screen.findByRole("menu");
      await settled(panel);
      expect(panel.dataset.align).toBe("start");
      menu!.close();
      holder.style.left = "auto";
      holder.style.right = "40px";
      flush();
      expect(menu!.isOpen()).toBe(false);
      expect(menu!.contentPresent()).toBe(true);
      menu!.open(true);
      panel = screen.getByRole("menu");
      await settled(panel);
      expect(panel.dataset.align).toBe("end");
      expect(panel.getBoundingClientRect().right).toBeCloseTo(
        trigger.getBoundingClientRect().right,
        0,
      );
      holder.style.right = "auto";
      holder.style.left = "40px";
      menu!.close();
      await frame();
      expect(menu!.contentPresent()).toBe(true);
      expect(screen.getByRole("menu").dataset.align).toBe("end");
    } finally {
      root.removeProperty("--ui-dur-exit");
    }
  });

  it("opens at the point it is given as its anchor", async () => {
    let menu: DropdownMenuHandleValue | undefined;
    render(() => (
      <DropdownMenu placement="bottom-start" anchor={{ x: 120, y: 90 }}>
        <DropdownMenuHandle ref={(m) => (menu = m)} />
        <DropdownMenuContent>
          <DropdownMenuItem>Rename</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    ));
    menu!.open(true);
    const panel = await screen.findByRole("menu");
    await settled(panel);
    expect(panel.getBoundingClientRect().left).toBeCloseTo(120, 0);
    expect(panel.getBoundingClientRect().top).toBeCloseTo(90, 0);
  });

  it("reads its anchor's rectangle again on each open, and follows it", async () => {
    let menu: DropdownMenuHandleValue | undefined;
    let rect = { x: 100, y: 80, width: 40, height: 20 };
    const anchor = { getBoundingClientRect: () => rect };
    render(() => (
      <DropdownMenu placement="bottom-start" anchor={anchor}>
        <DropdownMenuHandle ref={(m) => (menu = m)} />
        <DropdownMenuContent>
          <DropdownMenuItem>Rename</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    ));
    menu!.open(true);
    let panel = await screen.findByRole("menu");
    await settled(panel);
    expect(panel.getBoundingClientRect().left).toBeCloseTo(100, 0);
    expect(panel.getBoundingClientRect().top).toBeCloseTo(100, 0);
    menu!.close();
    await vi.waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    rect = { x: 180, y: 200, width: 40, height: 20 };
    menu!.open(true);
    panel = await screen.findByRole("menu");
    await settled(panel);
    expect(panel.getBoundingClientRect().left).toBeCloseTo(180, 0);
    expect(panel.getBoundingClientRect().top).toBeCloseTo(220, 0);
  });
});

describe("the menu's placement, once open", () => {
  it("measures its anchor as it opens, and not again for a pointer moving or a key pressed on it", async () => {
    let menu: DropdownMenuHandleValue | undefined;
    let reads = 0;
    const anchor = {
      getBoundingClientRect: () => {
        reads += 1;
        return { x: 100, y: 80, width: 40, height: 20 };
      },
    };
    render(() => (
      <DropdownMenu placement="bottom-start" anchor={anchor}>
        <DropdownMenuHandle ref={(m) => (menu = m)} />
        <DropdownMenuContent>
          <DropdownMenuItem>Rename</DropdownMenuItem>
          <DropdownMenuItem>Share</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    ));
    menu!.open(true);
    const panel = await screen.findByRole("menu");
    await settled(panel);
    const measured = reads;
    expect(measured).toBeGreaterThan(0);
    for (let step = 0; step < 4; step++) {
      panel.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerType: "mouse" }));
      panel.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    }
    await Promise.resolve();
    expect(reads).toBe(measured);
  });
});

describe("a menu with disabled rows", () => {
  let menu: DropdownMenuHandleValue | undefined;

  function Gapped() {
    return (
      <DropdownMenu>
        <DropdownMenuHandle ref={(m) => (menu = m)} />
        <DropdownMenuTrigger>Open menu</DropdownMenuTrigger>
        <DropdownMenuContent variant="accent">
          <DropdownMenuItem disabled>Archive</DropdownMenuItem>
          <DropdownMenuItem>Rename</DropdownMenuItem>
          <DropdownMenuItem disabled>Move</DropdownMenuItem>
          <DropdownMenuItem>Share</DropdownMenuItem>
          <DropdownMenuItem disabled>Delete</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }

  const landsOn = (name: string) =>
    vi.waitFor(() => {
      const row = screen.getByRole("menuitem", { name });
      expect(document.activeElement).toBe(row);
      expect([...document.querySelectorAll("[data-highlighted]")]).toEqual([row]);
    });

  async function press(key: string, name: string) {
    await userEvent.keyboard(key);
    await landsOn(name);
  }

  it("moves by the arrows, Home and End past them, wrapping both ways", async () => {
    render(() => <Gapped />);
    const trigger = screen.getByRole("button", { name: "Open menu" });
    trigger.focus();
    await userEvent.keyboard("{Enter}");
    await landsOn("Rename");
    await press("{ArrowDown}", "Share");
    await press("{ArrowDown}", "Rename");
    await press("{ArrowUp}", "Share");
    await press("{ArrowUp}", "Rename");
    await press("{End}", "Share");
    await press("{Home}", "Rename");
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(document.activeElement).toBe(trigger));
    await userEvent.keyboard("{ArrowUp}");
    await landsOn("Share");
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(document.activeElement).toBe(trigger));
    await userEvent.keyboard("{ArrowDown}");
    await landsOn("Rename");
  });

  it("moves by PageDown to the last usable row and by PageUp to the first", async () => {
    render(() => <Gapped />);
    screen.getByRole("button", { name: "Open menu" }).focus();
    await userEvent.keyboard("{Enter}");
    await landsOn("Rename");
    const ends = ["Archive", "Delete"].map((name) => screen.getByRole("menuitem", { name }));
    expect(ends.map((row) => row.hasAttribute("data-disabled"))).toEqual([true, true]);
    await press("{PageDown}", "Share");
    await press("{PageDown}", "Share");
    await press("{PageUp}", "Rename");
    await press("{PageUp}", "Rename");
  });

  it("opens from a handle on the first or the last usable row", async () => {
    render(() => <Gapped />);
    menu!.open("first");
    await landsOn("Rename");
    menu!.close();
    await vi.waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    menu!.open("last");
    await landsOn("Share");
  });

  it("moves by the arrows and End past rows nobody can see", async () => {
    render(() => (
      <DropdownMenu>
        <DropdownMenuTrigger>Open menu</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem>Rename</DropdownMenuItem>
          <DropdownMenuItem style="display: none">Secret</DropdownMenuItem>
          <DropdownMenuItem>Share</DropdownMenuItem>
          <DropdownMenuItem style="display: none">Extra</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    ));
    screen.getByRole("button", { name: "Open menu" }).focus();
    await userEvent.keyboard("{Enter}");
    await landsOn("Rename");
    expect(screen.getAllByRole("menuitem", { hidden: true })).toHaveLength(4);
    await press("{ArrowDown}", "Share");
    await press("{ArrowDown}", "Rename");
    await press("{End}", "Share");
    await press("{ArrowUp}", "Rename");
  });
});

describe("a caller's handlers on the panel", () => {
  it("runs the caller's key handler first, and a key it prevents moves nothing", async () => {
    const keys: string[] = [];
    render(() => (
      <DropdownMenu>
        <DropdownMenuTrigger>Open menu</DropdownMenuTrigger>
        <DropdownMenuContent
          onKeyDown={(event) => {
            keys.push(event.key);
            if (event.key === "ArrowDown") event.preventDefault();
          }}
        >
          <DropdownMenuItem>Rename</DropdownMenuItem>
          <DropdownMenuItem>Share</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    ));
    await openByKeyboard();
    const first = screen.getByRole("menuitem", { name: "Rename" });
    await vi.waitFor(() => expect(document.activeElement).toBe(first));
    await userEvent.keyboard("{ArrowDown}");
    await frame();
    expect(keys).toEqual(["ArrowDown"]);
    expect(document.activeElement).toBe(first);
    await userEvent.keyboard("{End}");
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Share" })),
    );
    expect(keys).toEqual(["ArrowDown", "End"]);
  });

  it("runs the caller's focus handler when a row takes focus", async () => {
    const focused: (string | null)[] = [];
    render(() => (
      <DropdownMenu>
        <DropdownMenuTrigger>Open menu</DropdownMenuTrigger>
        <DropdownMenuContent
          onFocusIn={(event) => focused.push((event.target as HTMLElement).textContent)}
        >
          <DropdownMenuItem>Rename</DropdownMenuItem>
          <DropdownMenuItem>Share</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    ));
    await openByKeyboard();
    await vi.waitFor(() => expect(focused).toEqual(["Rename"]));
    await userEvent.keyboard("{ArrowDown}");
    await vi.waitFor(() => expect(focused).toEqual(["Rename", "Share"]));
  });
});

describe("typing a row's first letters", () => {
  const TYPEAHEAD_RESET_MS = 500;
  // WARNING: dropdown-menu.tsx's TYPEAHEAD_WAIT forgets the typed letters 500 ms after the last key, so a shorter wait carries them into the next query.
  const waitPastTypeaheadReset = () =>
    new Promise((resolve) => setTimeout(resolve, TYPEAHEAD_RESET_MS + 100));

  function Lettered() {
    return (
      <DropdownMenu>
        <DropdownMenuTrigger>Open menu</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem>Copy</DropdownMenuItem>
          <DropdownMenuItem disabled>Delete</DropdownMenuItem>
          <DropdownMenuItem>Duplicate</DropdownMenuItem>
          <DropdownMenuItem disabled>Move</DropdownMenuItem>
          <DropdownMenuItem>Copy link</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }

  const focused = (name: string) => {
    const row = screen.getByRole("menuitem", { name });
    expect(document.activeElement).toBe(row);
    expect([...document.querySelectorAll("[data-highlighted]")]).toEqual([row]);
  };

  async function opened() {
    render(() => <Lettered />);
    screen.getByRole("button", { name: "Open menu" }).focus();
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => focused("Copy"));
  }

  it("lands on the next usable row that starts with them, passing a disabled one", async () => {
    await opened();
    expect(screen.getByRole("menuitem", { name: "Delete" }).hasAttribute("data-disabled")).toBe(
      true,
    );
    await userEvent.keyboard("d");
    await vi.waitFor(() => focused("Duplicate"));
  });

  it("stays where it was when only a disabled row starts with them", async () => {
    await opened();
    await userEvent.keyboard("d");
    await vi.waitFor(() => focused("Duplicate"));
    await waitPastTypeaheadReset();
    expect(screen.getByRole("menuitem", { name: "Move" }).hasAttribute("data-disabled")).toBe(true);
    await userEvent.keyboard("m");
    focused("Duplicate");
  });

  it("leaves letters no row starts with to the page, the first and the ones after it", async () => {
    await opened();
    const row = screen.getByRole("menuitem", { name: "Copy" });
    const press = (key: string) =>
      row.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    expect(press("z")).toBe(true);
    expect(press("q")).toBe(true);
    focused("Copy");
  });

  it("keeps a longer query to itself when it matches nothing, and moves nowhere", async () => {
    render(() => (
      <DropdownMenu>
        <DropdownMenuTrigger>Open menu</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem>Copy</DropdownMenuItem>
          <DropdownMenuItem>Duplicate</DropdownMenuItem>
          <DropdownMenuItem>Export</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    ));
    screen.getByRole("button", { name: "Open menu" }).focus();
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => focused("Copy"));
    await userEvent.keyboard("de");
    expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Duplicate" }));
  });

  it("reads a space inside a name as part of it, and chooses nothing", async () => {
    const chosen = vi.fn();
    render(() => (
      <DropdownMenu>
        <DropdownMenuTrigger>Open menu</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem onSelect={chosen}>Copy</DropdownMenuItem>
          <DropdownMenuItem disabled>Copy draft</DropdownMenuItem>
          <DropdownMenuItem onSelect={chosen}>Copy link</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    ));
    screen.getByRole("button", { name: "Open menu" }).focus();
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => focused("Copy"));
    await userEvent.keyboard("copy l");
    await vi.waitFor(() => focused("Copy link"));
    expect(chosen).not.toHaveBeenCalled();
    expect(screen.getByRole("menu")).toBeTruthy();
  });
});

describe("a menu that holds its own open state", () => {
  it("stays open when its caller cancels a close, and closes once the caller lets it", async () => {
    let refuse = true;
    const reasons: string[] = [];
    render(() => (
      <DropdownMenu
        onOpenChange={(opened, details) => {
          reasons.push(details.reason);
          if (!opened && refuse) details.cancel();
        }}
      >
        <DropdownMenuTrigger>Open menu</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem>Rename</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    ));
    await openByKeyboard();
    await userEvent.keyboard("{Escape}");
    expect(screen.getByRole("menu").hasAttribute("data-open")).toBe(true);
    expect(reasons).toContain("escape-key");
    refuse = false;
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  });

  it("reads defaultOpen once, so a later change neither opens nor closes it", async () => {
    const [start, setStart] = createSignal(true);
    render(() => (
      <div style={{ padding: "40px", display: "flex", gap: "200px" }}>
        <DropdownMenu defaultOpen={start()}>
          <DropdownMenuTrigger>Open menu</DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem>Rename</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <p>Outside the menu</p>
      </div>
    ));
    const twoFrames = async () => {
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
    };
    const panel = await vi.waitFor(() => screen.getByRole("menu"));
    setStart(false);
    flush();
    await twoFrames();
    expect(panel.hasAttribute("data-open")).toBe(true);
    await userEvent.click(screen.getByText("Outside the menu"));
    await vi.waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    setStart(true);
    flush();
    await twoFrames();
    expect(screen.queryByRole("menu")).toBeNull();
  });
});

for (const variant of ["default", "accent"] as const) {
  describe(`where focus goes once the ${variant} menu has closed`, () => {
    let menu: DropdownMenuHandleValue | undefined;

    it("goes back to the trigger after a mouse press outside, not to the page", async () => {
      const done = completions();
      render(() => (
        <div style={{ padding: "40px", display: "flex", gap: "200px" }}>
          <DropdownMenu onOpenChangeComplete={done.onOpenChangeComplete}>
            <DropdownMenuTrigger>Open menu</DropdownMenuTrigger>
            <DropdownMenuContent variant={variant}>
              <DropdownMenuItem>Rename</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <p>Outside the menu</p>
        </div>
      ));
      const trigger = screen.getByRole("button", { name: "Open menu" });
      await open();
      await userEvent.click(screen.getByText("Outside the menu"));
      await vi.waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
      expect(await done.closed).toBe(trigger);
      expect(document.activeElement).toBe(trigger);
    });

    it("goes to the element given as finalFocus, for a menu a handle opened", async () => {
      const [back, setBack] = createSignal<HTMLButtonElement>();
      const done = completions();
      render(() => (
        <div style={{ padding: "40px", display: "flex", gap: "200px" }}>
          <DropdownMenu onOpenChangeComplete={done.onOpenChangeComplete}>
            <DropdownMenuHandle ref={(m) => (menu = m)} />
            <DropdownMenuTrigger>Open menu</DropdownMenuTrigger>
            <DropdownMenuContent variant={variant} finalFocus={back()}>
              <DropdownMenuItem>Rename</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <button type="button" ref={setBack}>
            Row actions
          </button>
          <p>Outside the menu</p>
        </div>
      ));
      menu!.open(true);
      await vi.waitFor(() => expect(screen.getByRole("menu")).toBeTruthy());
      await done.opened;
      await userEvent.click(screen.getByText("Outside the menu"));
      await vi.waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
      await done.closed;
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Row actions" }));
    });

    it("stays on a text field that a touch outside the menu focused", async () => {
      const done = completions();
      render(() => (
        <div style={{ padding: "40px", display: "flex", gap: "200px" }}>
          <DropdownMenu onOpenChangeComplete={done.onOpenChangeComplete}>
            <DropdownMenuTrigger>Open menu</DropdownMenuTrigger>
            <DropdownMenuContent variant={variant}>
              <DropdownMenuItem>Rename</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <input aria-label="Search guests" />
        </div>
      ));
      await open();
      const field = screen.getByRole("textbox", { name: "Search guests" });
      const { x, y } = field.getBoundingClientRect();
      const at = {
        bubbles: true,
        cancelable: true,
        composed: true,
        clientX: x + 4,
        clientY: y + 4,
      };
      field.dispatchEvent(new PointerEvent("pointerdown", { ...at, pointerType: "touch" }));
      field.dispatchEvent(new PointerEvent("pointerup", { ...at, pointerType: "touch" }));
      field.focus();
      field.dispatchEvent(new MouseEvent("click", { ...at, detail: 1 }));
      await vi.waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
      await done.closed;
      expect(document.activeElement).toBe(field);
    });

    it("keeps focus where its own close callback put it, after an Escape", async () => {
      const done = completions();
      render(() => (
        <>
          <DropdownMenu
            onOpenChangeComplete={(opened) => {
              if (!opened) screen.getByRole("button", { name: "Next step" }).focus();
              done.onOpenChangeComplete(opened);
            }}
          >
            <DropdownMenuTrigger>Open menu</DropdownMenuTrigger>
            <DropdownMenuContent variant={variant}>
              <DropdownMenuItem>Rename</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <button type="button">Next step</button>
        </>
      ));
      await openByKeyboard();
      await userEvent.keyboard("{Escape}");
      await vi.waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
      await done.closed;
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Next step" }));
    });

    describe("for a menu a handle opened, with no finalFocus", () => {
      let done = completions();

      function Opened() {
        return (
          <div style={{ padding: "40px", display: "flex", gap: "200px" }}>
            <button type="button" onClick={() => menu!.open(true)}>
              Row actions
            </button>
            <DropdownMenu onOpenChangeComplete={(opened) => done.onOpenChangeComplete(opened)}>
              <DropdownMenuHandle ref={(m) => (menu = m)} />
              <DropdownMenuTrigger>Open menu</DropdownMenuTrigger>
              <DropdownMenuContent variant={variant}>
                <DropdownMenuItem>Rename</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <button type="button">After</button>
            <p>Outside the menu</p>
          </div>
        );
      }

      async function openFromRow() {
        done = completions();
        render(() => <Opened />);
        const trigger = screen.getByRole("button", { name: "Open menu" });
        const visits = vi.fn();
        trigger.addEventListener("focus", visits);
        await userEvent.click(screen.getByRole("button", { name: "Row actions" }));
        await vi.waitFor(() => expect(screen.getByRole("menu")).toBeTruthy());
        await done.opened;
        return visits;
      }

      const backOnRow = async (visits: ReturnType<typeof vi.fn>) => {
        await vi.waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
        await done.closed;
        expect(document.activeElement).toBe(screen.getByRole("button", { name: "Row actions" }));
        return visits;
      };

      it("gives focus back to what had it before, after an Escape", async () => {
        const visits = await openFromRow();
        await userEvent.keyboard("{Escape}");
        expect(await backOnRow(visits)).not.toHaveBeenCalled();
      });

      it("gives focus back to what had it before, after a chosen row", async () => {
        const visits = await openFromRow();
        await userEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
        expect(await backOnRow(visits)).not.toHaveBeenCalled();
      });

      it("gives focus back to what had it before, after a press outside", async () => {
        const visits = await openFromRow();
        await userEvent.click(screen.getByText("Outside the menu"));
        expect(await backOnRow(visits)).not.toHaveBeenCalled();
      });

      it("moves on from the trigger on Tab, as UI SDK sends focus there first", async () => {
        const visits = await openFromRow();
        await userEvent.tab();
        await vi.waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
        await done.closed;
        expect(document.activeElement).toBe(screen.getByRole("button", { name: "After" }));
        expect(visits).toHaveBeenCalled();
      });
    });

    it("moves on from finalFocus on Tab, as Tab would from there, for a menu with no trigger", async () => {
      const [back, setBack] = createSignal<HTMLButtonElement>();
      const done = completions();
      render(() => (
        <div style={{ padding: "40px", display: "flex", gap: "200px" }}>
          <button type="button" ref={setBack} onClick={() => menu!.open(true)}>
            Row actions
          </button>
          <button type="button">After</button>
          <DropdownMenu anchor={{ x: 60, y: 120 }} onOpenChangeComplete={done.onOpenChangeComplete}>
            <DropdownMenuHandle ref={(m) => (menu = m)} />
            <DropdownMenuContent variant={variant} finalFocus={back()}>
              <DropdownMenuItem>Rename</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      ));
      await userEvent.click(screen.getByRole("button", { name: "Row actions" }));
      await vi.waitFor(() => expect(screen.getByRole("menu")).toBeTruthy());
      await done.opened;
      await userEvent.tab();
      await vi.waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
      await done.closed;
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "After" }));
    });

    it("falls back to what had focus before, when finalFocus has left the page and there is no trigger", async () => {
      const [back, setBack] = createSignal<HTMLButtonElement>();
      const [kept, setKept] = createSignal(true);
      const done = completions();
      render(() => (
        <div style={{ padding: "40px", display: "flex", gap: "200px" }}>
          <button type="button" onClick={() => menu!.open(true)}>
            Row actions
          </button>
          <DropdownMenu anchor={{ x: 60, y: 120 }} onOpenChangeComplete={done.onOpenChangeComplete}>
            <DropdownMenuHandle ref={(m) => (menu = m)} />
            <DropdownMenuContent variant={variant} finalFocus={back()}>
              <DropdownMenuItem>Rename</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Show when={kept()}>
            <button type="button" ref={setBack}>
              Household
            </button>
          </Show>
          <p>Outside the menu</p>
        </div>
      ));
      await userEvent.click(screen.getByRole("button", { name: "Row actions" }));
      await vi.waitFor(() => expect(screen.getByRole("menu")).toBeTruthy());
      await done.opened;
      setKept(false);
      flush();
      expect(back()?.isConnected).toBe(false);
      await userEvent.click(screen.getByText("Outside the menu"));
      await vi.waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
      await done.closed;
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Row actions" }));
    });
  });
}

describe("a menu its caller holds open", () => {
  it("stays open through an Escape its caller ignores, and reports one close when the caller closes it", async () => {
    const [shown, setShown] = createSignal(false);
    const done = vi.fn<(opened: boolean) => void>();
    let heardClose: (() => void) | undefined;
    let heardOpen: (() => void) | undefined;
    const reasons: string[] = [];
    render(() => (
      <DropdownMenu
        open={shown()}
        onOpenChange={(opened, details) => {
          if (opened) setShown(true);
          else reasons.push(details.reason);
        }}
        onOpenChangeComplete={(opened) => {
          done(opened);
          if (opened) heardOpen?.();
          else heardClose?.();
        }}
      >
        <DropdownMenuTrigger>Open menu</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem>Rename</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    ));
    await openByKeyboard();
    expect(screen.getByRole("menu")).toBeTruthy();
    await userEvent.keyboard("{Escape}");
    expect(screen.getByRole("menu").hasAttribute("data-open")).toBe(true);
    expect(reasons).toEqual(["escape-key"]);
    const closed = new Promise<void>((resolve) => (heardClose = resolve));
    setShown(false);
    flush();
    await vi.waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await closed;
    const reopened = new Promise<void>((resolve) => (heardOpen = resolve));
    setShown(true);
    flush();
    await reopened;
    expect(done.mock.calls.map(([opened]) => opened)).toEqual([true, false, true]);
  });
});

describe("a menu whose trigger leaves the layout", () => {
  it("closes itself, as UI SDK does for an anchor nobody can see", async () => {
    const reasons: string[] = [];
    render(() => (
      <DropdownMenu
        onOpenChange={(opened, details) => {
          if (!opened) reasons.push(details.reason);
        }}
      >
        <DropdownMenuTrigger>Open menu</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem>Rename</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    ));
    await openByKeyboard();
    screen.getByRole("button", { name: "Open menu" }).style.display = "none";
    await vi.waitFor(() => expect(screen.queryByRole("menu")).toBeNull(), { timeout: 3000 });
    expect(reasons).toEqual(["anchor-hidden"]);
  });
});

describe("the menu's close callback", () => {
  it("runs once the menu has closed: by Escape, by a chosen row and by a press outside", async () => {
    const done = vi.fn();
    render(() => (
      <div style={{ padding: "40px", display: "flex", gap: "200px" }}>
        <DropdownMenu onOpenChangeComplete={done}>
          <DropdownMenuTrigger>Open menu</DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem>Rename</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <p>Outside the menu</p>
      </div>
    ));
    const closes = () => done.mock.calls.filter(([opened]) => opened === false).length;
    await openByKeyboard();
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(closes()).toBe(1));
    await open();
    await userEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
    await vi.waitFor(() => expect(closes()).toBe(2));
    await open();
    await userEvent.click(screen.getByText("Outside the menu"));
    await vi.waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await vi.waitFor(() => expect(closes()).toBe(3));
  });

  it("runs before a handle that waited a frame for the panel to leave opens the menu again", async () => {
    const heard: (boolean | "reopened")[] = [];
    let menu: DropdownMenuHandleValue | undefined;
    render(() => (
      <DropdownMenu
        anchor={{ x: 60, y: 120 }}
        onOpenChangeComplete={(opened) => heard.push(opened)}
      >
        <DropdownMenuHandle ref={(m) => (menu = m)} />
        <DropdownMenuContent>
          <DropdownMenuItem>Rename</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    ));
    const reopen = (frames = 60) => {
      if (!menu!.isOpen() && menu!.contentPresent() && frames > 0) {
        requestAnimationFrame(() => reopen(frames - 1));
        return;
      }
      heard.push("reopened");
      menu!.open(true);
    };
    menu!.open(true);
    await vi.waitFor(() => expect(heard).toEqual([true]));
    await userEvent.keyboard("{Escape}");
    expect(menu!.contentPresent()).toBe(true);
    reopen();
    await vi.waitFor(() => expect(heard).toEqual([true, false, "reopened", true]));
    expect(screen.getByRole("menu")).toBeTruthy();
  });

  it("reports no close that an open cut short before the panel had left", async () => {
    const heard: (boolean | "reopened")[] = [];
    let menu: DropdownMenuHandleValue | undefined;
    render(() => (
      <DropdownMenu
        anchor={{ x: 60, y: 120 }}
        onOpenChangeComplete={(opened) => heard.push(opened)}
      >
        <DropdownMenuHandle ref={(m) => (menu = m)} />
        <DropdownMenuContent>
          <DropdownMenuItem>Rename</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    ));
    menu!.open(true);
    await vi.waitFor(() => expect(heard).toEqual([true]));
    await userEvent.keyboard("{Escape}");
    expect(menu!.contentPresent()).toBe(true);
    heard.push("reopened");
    menu!.open(true);
    await vi.waitFor(() => expect(heard).toEqual([true, "reopened", true]));
    expect(screen.getByRole("menu")).toBeTruthy();
    menu!.close();
    await vi.waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await vi.waitFor(() => expect(heard).toContain(false));
    expect(heard).toEqual([true, "reopened", true, false]);
  });
});

describe("a menu inside a framed Modal", () => {
  it("is not clipped by the frame: a press lands on its row", async () => {
    const pressed = vi.fn();
    render(() => (
      <Modal open onClose={() => {}} label="Framed" frame>
        <DropdownMenu>
          <DropdownMenuTrigger>More</DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem onSelect={pressed}>Rename</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </Modal>
    ));

    await userEvent.click(screen.getByRole("button", { name: "More" }));
    const row = await screen.findByRole("menuitem", { name: "Rename" });
    await vi.waitFor(() => {
      expect(row.closest("[popover]")?.matches(":popover-open")).toBe(true);
      const rect = row.getBoundingClientRect();
      const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      expect(row.contains(hit)).toBe(true);
    });
    await userEvent.click(row);
    expect(pressed).toHaveBeenCalledTimes(1);
  });
});
