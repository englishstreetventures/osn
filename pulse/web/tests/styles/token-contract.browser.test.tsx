import { Badge } from "@shared/ui/ui/badge";
import { Button } from "@shared/ui/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@shared/ui/ui/dialog";
import { Modal } from "@shared/ui/ui/modal";
import { ModalHeader, ModalTitle } from "@shared/ui/ui/modal-parts";
import { render, screen } from "@tools/solid-testing";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { commands, userEvent } from "vitest/browser";

import "../../src/app.css";

function token(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function paint(value: string): string {
  const probe = document.createElement("div");
  probe.style.color = value;
  document.body.append(probe);
  const computed = getComputedStyle(probe).color;
  probe.remove();
  return computed;
}

beforeAll(() => {
  document.documentElement.classList.remove("dark");

  const stop = document.createElement("style");
  stop.textContent = "*, *::before, *::after { transition: none !important; }";
  document.head.append(stop);
});

afterEach(() => {
  document.documentElement.classList.remove("dark");
});

describe("the contract reaches the pixel", () => {
  it("emits CSS for a contract utility at all", () => {
    const { getByRole } = render(() => <Button>Save</Button>);
    const background = getComputedStyle(getByRole("button")).backgroundColor;
    expect(background).not.toBe("rgba(0, 0, 0, 0)");
    expect(background).not.toBe("transparent");
  });

  it("paints the default button with `--primary`, NOT with the coral", () => {
    const { getByRole } = render(() => <Button>Save</Button>);
    const background = getComputedStyle(getByRole("button")).backgroundColor;

    expect(background).toBe(paint(token("--primary")));
    expect(background).not.toBe(paint(token("--pulse-accent")));
  });

  it("paints its label with the app's own `--primary-foreground`", () => {
    const { getByRole } = render(() => <Button>Save</Button>);
    expect(getComputedStyle(getByRole("button")).color).toBe(paint(token("--primary-foreground")));
  });

  it("follows `.dark`, because the mapping is aliases rather than literals", () => {
    const { getByRole } = render(() => <Button>Save</Button>);
    const button = getByRole("button");
    const light = getComputedStyle(button).backgroundColor;

    document.documentElement.classList.add("dark");
    const dark = getComputedStyle(button).backgroundColor;

    expect(dark).not.toBe(light);
    expect(dark).toBe(paint(token("--primary")));
  });

  it("gives the destructive button legible ink in dark mode", () => {
    document.documentElement.classList.add("dark");
    const { getByRole } = render(() => <Button variant="destructive">Delete</Button>);
    const style = getComputedStyle(getByRole("button"));

    expect(style.color).toBe(paint(token("--destructive-foreground")));
    expect(style.color).not.toBe("rgb(255, 255, 255)");
  });

  it("keeps component defaults at zero specificity, so a call site still wins", () => {
    const { getByRole } = render(() => <Button class="bg-ui-danger">Save</Button>);
    expect(getComputedStyle(getByRole("button")).backgroundColor).toBe(paint(token("--ui-danger")));
  });
  it("emits `text-success` and `text-warn`, which the app had no utility for", () => {
    document.documentElement.classList.remove("dark");
    const probeSuccess = document.createElement("span");
    probeSuccess.className = "text-success";
    const probeWarn = document.createElement("span");
    probeWarn.className = "text-warn";
    document.body.append(probeSuccess, probeWarn);

    expect(getComputedStyle(probeSuccess).color).toBe(paint(token("--toast-accent-success")));
    expect(getComputedStyle(probeWarn).color).toBe(paint(token("--toast-accent-warn")));
  });

  it("moves both with the theme, which the palette colours they replaced did not", () => {
    const probe = document.createElement("span");
    probe.className = "text-success";
    document.body.append(probe);

    document.documentElement.classList.remove("dark");
    const light = getComputedStyle(probe).color;
    document.documentElement.classList.add("dark");
    const dark = getComputedStyle(probe).color;

    expect(dark).not.toBe(light);
  });
});

describe("the badge's weight", () => {
  it("sets pulse's three badges at 600, because pulse maps no title weight", () => {
    const { getAllByTestId } = render(() => (
      <div>
        <Badge variant="secondary" treatment="eyebrow" data-testid="badge">
          Music
        </Badge>
        <Badge variant="outline" data-testid="badge">
          Free
        </Badge>
        <Badge variant="outline" treatment="eyebrow" data-testid="badge">
          Modified
        </Badge>
      </div>
    ));
    expect(getAllByTestId("badge").map((badge) => getComputedStyle(badge).fontWeight)).toEqual([
      "600",
      "600",
      "600",
    ]);
  });
});

describe("focus in a contrast theme", () => {
  afterEach(async () => {
    await commands.emulateMedia({ forcedColors: "none" });
  });

  it("outlines a button reached from the keyboard, where the theme drops its ring", async () => {
    await commands.emulateMedia({ forcedColors: "active" });
    const { getByRole } = render(() => (
      <div>
        <button type="button">Before</button>
        <Button>Save</Button>
      </div>
    ));
    getByRole("button", { name: "Before" }).focus();
    await userEvent.keyboard("{Tab}");
    const button = getByRole("button", { name: "Save" });
    expect(document.activeElement).toBe(button);
    expect(button.matches(":focus-visible")).toBe(true);
    const style = getComputedStyle(button);
    expect([style.outlineStyle, style.outlineWidth]).toEqual(["solid", "2px"]);
    expect(style.outlineColor).not.toBe("rgba(0, 0, 0, 0)");
  });
});

describe("the dialog title's weight", () => {
  it("sets the share sheet's title at 600, because pulse maps no title weight", async () => {
    render(() => (
      <Dialog defaultOpen>
        <DialogContent presentation="sheet">
          <DialogHeader>
            <DialogTitle>Share event</DialogTitle>
          </DialogHeader>
        </DialogContent>
      </Dialog>
    ));
    const title = await screen.findByRole("heading", { name: "Share event" });
    expect(getComputedStyle(title).fontWeight).toBe("600");
  });

  it("sets a Modal's title, the guest list's and More filters', at the same 600", async () => {
    render(() => (
      <Modal open onClose={() => {}} labelledBy="weight-title" surface="surface" class="p-0">
        <ModalHeader>
          <ModalTitle id="weight-title">Guest list</ModalTitle>
        </ModalHeader>
      </Modal>
    ));
    const title = await screen.findByRole("heading", { name: "Guest list" });
    expect(getComputedStyle(title).fontWeight).toBe("600");
    expect(getComputedStyle(title).fontSize).toBe(token("--ui-text-md"));
  });
});
