import { cleanup, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commands, page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";
import ProfileMenu from "../../src/components/ProfileMenu";
import { setThemePreference } from "../../src/lib/preferences";

const SESSION = {
  osnProfileId: "usr_1",
  email: "alex@example.com",
  handle: "alex",
  displayName: "Alex Host",
  avatarUrl: null,
  expiresAt: "2099-01-01T00:00:00Z",
};

function resolved(property: "animationDuration" | "animationTimingFunction", token: string) {
  const probe = document.createElement("div");
  probe.style[property] = `var(${token})`;
  document.body.append(probe);
  const value = getComputedStyle(probe)[property];
  probe.remove();
  return value;
}

function transitionAnimations() {
  return document
    .getAnimations()
    .filter((a) => (a.effect as KeyframeEffect | null)?.pseudoElement?.startsWith("::view-"));
}

async function openMenu() {
  render(() => (
    <ProfileMenu
      session={SESSION}
      onSecurity={() => {}}
      onRemoveData={() => {}}
      onSignOut={() => {}}
    />
  ));
  const trigger = await screen.findByRole("button", { name: /account menu/i });
  await userEvent.click(trigger);
  const menu = await waitFor(() => screen.getByRole("menu"));
  await Promise.all(menu.getAnimations().map((a) => a.finished));
  return menu;
}

const option = (name: string) => screen.getByRole("menuitemradio", { name });

function holdHalfway() {
  const running = transitionAnimations();
  for (const a of running) {
    a.pause();
    a.currentTime = Number(a.effect!.getComputedTiming().duration) / 2;
  }
  return running;
}

function holdFirstFade() {
  const begin = document.startViewTransition.bind(document);
  let held: Promise<Animation[]> | undefined;
  const start = vi.spyOn(document, "startViewTransition").mockImplementationOnce((update) => {
    const transition = begin(update);
    held = transition.ready.then(holdHalfway);
    return transition;
  });
  return { start, held: () => held! };
}

async function unhandledRejections(body: () => Promise<void>): Promise<unknown[]> {
  const caught: unknown[] = [];
  const onRejection = (event: PromiseRejectionEvent) => {
    caught.push(event.reason);
    event.preventDefault();
  };
  window.addEventListener("unhandledrejection", onRejection);
  try {
    await body();
    await new Promise((resolve) => setTimeout(resolve, 50));
  } finally {
    window.removeEventListener("unhandledrejection", onRejection);
  }
  return caught;
}

beforeEach(() => setThemePreference("dark"));

afterEach(async () => {
  vi.restoreAllMocks();
  for (const a of transitionAnimations()) a.finish();
  cleanup();
  await commands.emulateMedia({ reducedMotion: "no-preference" });
});

describe("a theme change cross-fades the page", () => {
  it("runs the root snapshots on --dur-base and --ease-in-out, and ends with them", async () => {
    await openMenu();
    const { start, held } = holdFirstFade();

    await userEvent.click(option("Light"));

    expect(start).toHaveBeenCalledOnce();
    const transition = start.mock.results[0]!.value as ViewTransition;
    const running = await held();
    expect(document.documentElement.dataset.theme).toBe("light");

    const baseMs = parseFloat(resolved("animationDuration", "--dur-base")) * 1000;
    const inOut = resolved("animationTimingFunction", "--ease-in-out");
    const byPseudo = new Map(running.map((a) => [(a.effect as KeyframeEffect).pseudoElement, a]));
    for (const pseudo of ["::view-transition-old(root)", "::view-transition-new(root)"]) {
      const snapshot = byPseudo.get(pseudo);
      expect(snapshot, `${pseudo} animates`).toBeDefined();
      expect(snapshot!.effect!.getComputedTiming().duration).toBe(baseMs);
      expect(getComputedStyle(document.documentElement, pseudo).animationTimingFunction).toBe(
        inOut,
      );
    }
    const ends = running.map((a) => Number(a.effect!.getComputedTiming().endTime));
    expect(Math.max(...ends)).toBe(baseMs);

    for (const a of running) a.play();
    await transition.finished;
  });

  it("holds a press made during the fade, keeps the menu open, and frees the pointer with the fade", async () => {
    const menu = await openMenu();
    const { start, held } = holdFirstFade();

    await userEvent.click(option("Light"));
    const first = start.mock.results[0]!.value as ViewTransition;
    const running = await held();

    const dark = option("Dark");
    const box = dark.getBoundingClientRect();
    const centre = [box.x + box.width / 2, box.y + box.height / 2] as const;
    expect(document.elementFromPoint(...centre)).toBe(document.documentElement);
    const focused = document.activeElement;
    expect(menu.contains(focused)).toBe(true);

    const clicked: EventTarget[] = [];
    const onClick = (event: MouseEvent) => clicked.push(event.target!);
    window.addEventListener("click", onClick, true);
    try {
      await userEvent.click(dark, { force: true });
    } finally {
      window.removeEventListener("click", onClick, true);
    }
    expect(menu.isConnected).toBe(true);
    expect(clicked).toEqual([document.documentElement]);
    expect(document.activeElement).toBe(focused);
    expect(dark.getAttribute("aria-checked")).toBe("false");
    expect(start).toHaveBeenCalledOnce();

    for (const a of running) a.play();
    await first.finished;
    expect(document.elementFromPoint(...centre)?.closest('[role="menuitemradio"]')).toBe(dark);

    await userEvent.click(dark);
    expect(start).toHaveBeenCalledTimes(2);
    await (start.mock.results[1]!.value as ViewTransition).finished;
    expect(menu.isConnected).toBe(true);
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(dark.getAttribute("aria-checked")).toBe("true");

    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(menu.isConnected).toBe(false));
    const later = new PointerEvent("pointerdown", { bubbles: true, cancelable: true });
    expect(document.documentElement.dispatchEvent(later), "press after the fades").toBe(true);
  });

  it("takes no press mid-fade even with pointer-events: none on the overlay", async () => {
    const rule = document.createElement("style");
    rule.textContent = "::view-transition { pointer-events: none; }";
    document.head.append(rule);
    try {
      await openMenu();
      const { start, held } = holdFirstFade();
      await userEvent.click(option("Light"));
      const transition = start.mock.results[0]!.value as ViewTransition;
      const running = await held();

      const box = option("Dark").getBoundingClientRect();
      expect(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)).toBe(
        document.documentElement,
      );

      for (const a of running) a.play();
      await transition.finished;
    } finally {
      rule.remove();
    }
  });

  it("lands on the last of two quick choices, and the skipped fade raises nothing", async () => {
    await openMenu();
    const start = vi.spyOn(document, "startViewTransition");

    const rejections = await unhandledRejections(async () => {
      setThemePreference("light", { fade: true });
      setThemePreference("dark", { fade: true });
      expect(start).toHaveBeenCalledTimes(2);
      await Promise.all(start.mock.results.map((r) => (r.value as ViewTransition).finished));
    });

    expect(rejections).toEqual([]);
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(option("Dark").getAttribute("aria-checked")).toBe("true");
  });

  it("lands the choice, and raises nothing, when the viewport changes mid-fade", async () => {
    const size = { width: window.innerWidth, height: window.innerHeight };
    await openMenu();
    const start = vi.spyOn(document, "startViewTransition");

    try {
      const rejections = await unhandledRejections(async () => {
        setThemePreference("light", { fade: true });
        await page.viewport(size.width + 100, size.height);
        await (start.mock.results[0]!.value as ViewTransition).finished;
      });

      expect(rejections).toEqual([]);
      expect(document.documentElement.dataset.theme).toBe("light");
    } finally {
      await page.viewport(size.width, size.height);
    }
  });
});

describe("a theme change with no cross-fade", () => {
  it("changes at once under reduced motion, with no transition", async () => {
    await commands.emulateMedia({ reducedMotion: "reduce" });
    await openMenu();
    const start = vi.spyOn(document, "startViewTransition");

    await userEvent.click(option("Light"));

    expect(start).not.toHaveBeenCalled();
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(transitionAnimations()).toEqual([]);
  });

  it("changes at once, with no error, where the browser has no view transitions", async () => {
    Object.defineProperty(document, "startViewTransition", {
      value: undefined,
      configurable: true,
    });
    const errors: unknown[] = [];
    const onError = (event: ErrorEvent) => errors.push(event.error);
    window.addEventListener("error", onError);
    try {
      await openMenu();
      await userEvent.click(option("Light"));
      expect(document.documentElement.dataset.theme).toBe("light");
      expect(option("Light").getAttribute("aria-checked")).toBe("true");
    } finally {
      window.removeEventListener("error", onError);
      delete (document as { startViewTransition?: unknown }).startViewTransition;
    }
    expect(errors).toEqual([]);
  });
});
