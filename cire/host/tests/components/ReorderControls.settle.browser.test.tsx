import {
  closestCenter,
  createSortable,
  createSortableList,
  DragDropProvider,
  maybeTransformStyle,
  SortableProvider,
} from "@shared/sortable";
import type { JSX } from "@solidjs/web";
import { cleanup, render, screen } from "@tools/solid-testing";
import { createSignal, flush, For } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cdp, commands, page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  apiUrl: (path: string) => `https://api.test${path}`,
  isAuthExpired: () => false,
  redirectToLogin: () => {},
}));

import RegistryView from "../../src/components/RegistryView";
import ReorderControls from "../../src/components/ReorderControls";
import {
  __resetRegistryCache,
  type RegistryItem,
  type RegistrySnapshot,
  setCachedRegistry,
} from "../../src/lib/registry-store";

const ARTIFACTS = "../../.vitest/attachments/sortable-settle";
const MOTION_SCALE = "10";

const LABELS: Record<string, string> = {
  a: "Ceremony",
  b: "Drinks",
  c: "Dinner",
  d: "Dancing",
};

function List(props: { style?: JSX.CSSProperties }) {
  const [ids, setIds] = createSignal(["a", "b", "c", "d"]);
  const list = createSortableList({
    ids,
    labelFor: (id) => LABELS[String(id)]!,
    noun: "event",
    onMove: (from, to) => {
      const next = [...ids()];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved!);
      setIds(next);
    },
  });
  return (
    <div data-box style={props.style}>
      <DragDropProvider {...list.dragHandlers} collisionDetector={closestCenter}>
        <ul class="flex w-80 flex-col gap-1 p-4">
          <SortableProvider ids={ids()}>
            <For each={ids()}>
              {(id, i) => {
                const sortable = createSortable(id);
                return (
                  <li
                    ref={sortable.ref}
                    data-row={id}
                    style={maybeTransformStyle(sortable.transform())}
                    class={[
                      "border-border bg-surface/10 relative flex h-12 items-center gap-2 rounded-sm border px-2",
                      {
                        "border-gold/60 bg-surface/80 z-10 shadow-(--elev-2)":
                          sortable.isActiveDraggable(),
                      },
                    ]}
                  >
                    <ReorderControls
                      sortable={sortable}
                      item={list.item(id, i, () => ids().length)}
                    />
                    <span class="text-text grow">{LABELS[id]}</span>
                  </li>
                );
              }}
            </For>
          </SortableProvider>
        </ul>
      </DragDropProvider>
    </div>
  );
}

const row = (id: string) => document.querySelector(`[data-row="${id}"]`) as HTMLElement;
const gripIn = (el: Element) =>
  el.querySelector('button[aria-label^="Reorder "]') as HTMLButtonElement;
const grip = (id: string) => gripIn(row(id));
const order = () =>
  [...document.querySelectorAll("[data-row]")].map((el) => el.getAttribute("data-row"));

const centre = (el: Element) => {
  const r = el.getBoundingClientRect();
  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
};

async function mouse(
  type: "mouseMoved" | "mousePressed" | "mouseReleased",
  at: { x: number; y: number },
) {
  await cdp().send("Input.dispatchMouseEvent", {
    type,
    x: at.x,
    y: at.y,
    button: "left",
    buttons: type === "mouseReleased" ? 0 : 1,
    clickCount: type === "mouseMoved" ? 0 : 1,
  });
}

function nextPointer() {
  const pointer = { id: -1 };
  document.addEventListener("pointerdown", (e) => (pointer.id = e.pointerId), { once: true });
  return pointer;
}

const end = (type: "pointerup" | "pointercancel", pointer: { id: number }) =>
  document.dispatchEvent(new PointerEvent(type, { pointerId: pointer.id, bubbles: true }));

const transitionOf = (el: HTMLElement, property: string) =>
  el.getAnimations().find((a) => a instanceof CSSTransition && a.transitionProperty === property);

const settling = (el: HTMLElement) => transitionOf(el, "transform");

const shown = (el: HTMLElement) => {
  const m = new DOMMatrixReadOnly(getComputedStyle(el).transform);
  return { x: m.m41, y: m.m42 };
};

const look = (el: HTMLElement) => {
  flush();
  const style = getComputedStyle(el);
  return { shadow: style.boxShadow, fill: style.backgroundColor, edge: style.borderTopColor };
};

function computedTiming(duration: string, easing: string, within: Element = document.body) {
  const probe = document.createElement("div");
  probe.style.transition = `transform var(${duration}) var(${easing})`;
  within.append(probe);
  const style = getComputedStyle(probe);
  const out = { duration: style.transitionDuration, easing: style.transitionTimingFunction };
  probe.remove();
  return out;
}

async function dragUp(handle: Element) {
  const from = centre(handle);
  await mouse("mouseMoved", from);
  await mouse("mousePressed", from);
  await mouse("mouseMoved", { x: from.x + 10, y: from.y - 10 });
  await mouse("mouseMoved", { x: from.x + 24, y: from.y - 30 });
  const dragged = handle.closest("li")!;
  return { at: { x: from.x + 24, y: from.y - 30 }, box: dragged.getBoundingClientRect() };
}

const dragDrinksUp = () => dragUp(grip("b"));

async function settleDrinks() {
  const { at } = await dragDrinksUp();
  await mouse("mouseReleased", at);
  const run = settling(row("b"))!;
  run.pause();
  run.currentTime = Number(run.effect!.getComputedTiming().duration) / 10;
  const seen = row("b").getBoundingClientRect();
  const slot = { top: seen.top - shown(row("b")).y, left: seen.left - shown(row("b")).x };
  expect(Math.abs(seen.top - slot.top), "caught too late to show a jump").toBeGreaterThan(4);
  return { seen, slot };
}

beforeEach(() => {
  document.documentElement.style.setProperty("--motion-scale", MOTION_SCALE);
});

afterEach(async () => {
  cleanup();
  document.documentElement.style.removeProperty("--motion-scale");
  await commands.emulateMedia({ reducedMotion: "no-preference", colorScheme: "light" });
});

describe("a dropped row settles into its slot", () => {
  it.each([
    { name: "desktop-dark", width: 1280, height: 900, scheme: "dark" as const },
    { name: "phone-light", width: 390, height: 844, scheme: "light" as const },
  ])(
    "starts the settle at the release offset, lifted, and ends at none at rest ($name)",
    async ({ name, width, height, scheme }) => {
      await page.viewport(width, height);
      await commands.emulateMedia({ colorScheme: scheme });
      render(() => <List />);

      const { at, box: released } = await dragDrinksUp();
      const lifted = look(row("b"));
      expect(lifted.shadow, "the stand-in row is not lifted while dragged").not.toBe("none");
      await mouse("mouseReleased", at);

      expect(order()).toEqual(["b", "a", "c", "d"]);
      const run = settling(row("b"));
      expect(run, "the row jumped into its slot").toBeDefined();
      run!.pause();
      run!.currentTime = 0;

      const tokens = computedTiming("--dur-base", "--ease-out");
      expect(getComputedStyle(row("b")).transitionDuration).toBe(tokens.duration);
      expect(getComputedStyle(row("b")).transitionTimingFunction).toBe(tokens.easing);

      const first = shown(row("b"));
      expect(Math.abs(first.x)).toBeGreaterThan(4);
      expect(Math.abs(first.y)).toBeGreaterThan(4);
      expect(look(row("b"))).toEqual(lifted);

      const ceremony = row("a").getBoundingClientRect();
      const overlap = {
        x: ceremony.left + ceremony.width / 2,
        y: (ceremony.top + released.bottom) / 2,
      };
      expect(released.bottom).toBeGreaterThan(ceremony.top);
      expect(row("b").contains(document.elementFromPoint(overlap.x, overlap.y))).toBe(true);
      await page.screenshot({ path: `${ARTIFACTS}/first-frame-${name}.png` });

      run!.finish();
      await run!.finished;
      const slot = row("b").getBoundingClientRect();
      expect(first.x).toBeCloseTo(released.left - slot.left, 0);
      expect(first.y).toBeCloseTo(released.top - slot.top, 0);
      expect(getComputedStyle(row("b")).transform).toBe("none");
      expect(row("b").style.transform).toBe("");
      expect(row("b").style.transition).toBe("");
      expect(look(row("b")).shadow).toBe("none");
      expect(look(row("b")).fill).not.toBe(lifted.fill);
    },
  );

  it("lands at once under reduced motion", async () => {
    await page.viewport(1280, 900);
    await commands.emulateMedia({ reducedMotion: "reduce" });
    render(() => <List />);

    const pointer = nextPointer();
    const { at } = await dragDrinksUp();
    end("pointerup", pointer);

    expect(order()).toEqual(["b", "a", "c", "d"]);
    expect(settling(row("b"))).toBeUndefined();
    expect(row("b").style.transform).toBe("");
    expect(row("b").style.transition).toBe("");
    expect(getComputedStyle(row("b")).transform).toBe("none");
    await mouse("mouseReleased", at);
    await vi.waitFor(
      () => {
        expect(transitionOf(row("b"), "box-shadow"), "the shadow is still easing").toBeUndefined();
        expect(look(row("b")).shadow, "the landed row still looks lifted").toBe("none");
      },
      { timeout: 2000 },
    );
  });

  it("is caught mid-settle by a new drag without a jump", async () => {
    await page.viewport(1280, 900);
    render(() => <List />);
    const { seen } = await settleDrinks();

    const press = centre(grip("b"));
    await mouse("mouseMoved", press);
    await mouse("mousePressed", press);
    expect(settling(row("b"))).toBeUndefined();
    let box = row("b").getBoundingClientRect();
    expect(box.top).toBeCloseTo(seen.top, 0);
    expect(box.left).toBeCloseTo(seen.left, 0);
    expect(look(row("b")).shadow).not.toBe("none");

    await mouse("mouseMoved", { x: press.x, y: press.y + 10 });
    box = row("b").getBoundingClientRect();
    expect(box.top).toBeCloseTo(seen.top + 10, 0);
    expect(box.left).toBeCloseTo(seen.left, 0);

    await mouse("mouseReleased", { x: press.x, y: press.y + 10 });
    expect(order()).toEqual(["a", "b", "c", "d"]);
    const again = settling(row("b"));
    expect(again).toBeDefined();
    again!.finish();
    await again!.finished;
    expect(getComputedStyle(row("b")).transform).toBe("none");
    expect(row("b").style.transition).toBe("");
  });

  it.each(["pointerup", "pointercancel"] as const)(
    "eases a settling row it was pressed on back to its slot when the press ends unmoved (%s)",
    async (type) => {
      await page.viewport(1280, 900);
      render(() => <List />);
      const { seen, slot } = await settleDrinks();

      const pointer = nextPointer();
      const press = centre(grip("b"));
      await mouse("mouseMoved", press);
      await mouse("mousePressed", press);
      end(type, pointer);

      expect(order()).toEqual(["b", "a", "c", "d"]);
      const run = settling(row("b"));
      expect(run, "the caught row was left off its slot").toBeDefined();
      run!.pause();
      run!.currentTime = 0;
      expect(shown(row("b")).y).toBeCloseTo(seen.top - slot.top, 0);
      expect(shown(row("b")).x).toBeCloseTo(seen.left - slot.left, 0);
      run!.finish();
      await run!.finished;
      expect(getComputedStyle(row("b")).transform).toBe("none");
      expect(row("b").style.transform).toBe("");
      expect(row("b").style.transition).toBe("");
      expect(look(row("b")).shadow).toBe("none");
      await mouse("mouseReleased", press);
    },
  );

  it("snaps another settling row to its slot before a new drag measures the list", async () => {
    await page.viewport(1280, 900);
    render(() => <List />);
    const { at } = await dragDrinksUp();
    await mouse("mouseReleased", at);
    expect(order()).toEqual(["b", "a", "c", "d"]);
    const run = settling(row("b"))!;
    run.pause();
    run.currentTime = 0;
    expect(Math.abs(shown(row("b")).y)).toBeGreaterThan(4);

    const press = centre(grip("c"));
    await mouse("mouseMoved", press);
    await mouse("mousePressed", press);
    expect(settling(row("b"))).toBeUndefined();
    expect(shown(row("b")).x).toBeCloseTo(0, 5);
    expect(shown(row("b")).y).toBeCloseTo(0, 5);
    expect(look(row("b")).shadow).toBe("none");

    const stride = row("a").offsetTop - row("b").offsetTop;
    await mouse("mouseMoved", { x: press.x, y: press.y - 10 });
    await mouse("mouseMoved", { x: press.x, y: press.y - 40 });
    expect(shown(row("a")).y).toBeCloseTo(stride, 0);
    await mouse("mouseReleased", { x: press.x, y: press.y - 40 });
    expect(order()).toEqual(["b", "c", "a", "d"]);
  });

  it("eases a cancelled drag back to the slot it left", async () => {
    await page.viewport(1280, 900);
    render(() => <List />);
    const pointer = nextPointer();

    const { at, box: released } = await dragDrinksUp();
    end("pointercancel", pointer);

    expect(order(), "a cancel is not a drop").toEqual(["a", "b", "c", "d"]);
    const run = settling(row("b"));
    expect(run, "the row jumped back").toBeDefined();
    run!.pause();
    run!.currentTime = 0;
    const first = shown(row("b"));
    run!.finish();
    await run!.finished;
    const slot = row("b").getBoundingClientRect();
    expect(first.x).toBeCloseTo(released.left - slot.left, 0);
    expect(first.y).toBeCloseTo(released.top - slot.top, 0);
    expect(getComputedStyle(row("b")).transform).toBe("none");
    await mouse("mouseReleased", at);
  });

  it("writes no transform for a keyboard move", async () => {
    await page.viewport(1280, 900);
    render(() => <List />);

    grip("b").focus();
    await userEvent.keyboard("{ArrowUp}");

    expect(order()).toEqual(["b", "a", "c", "d"]);
    expect(row("b").style.transform).toBe("");
    expect(row("b").getAnimations()).toHaveLength(0);
  });
});

describe("a page without the app's motion tokens", () => {
  it("settles on the shared contract's `--ui-dur-base` and `--ui-ease-out`", async () => {
    await page.viewport(1280, 900);
    render(() => <List style={{ "--dur-base": "initial", "--ease-out": "initial" }} />);

    const pointer = nextPointer();
    const { at } = await dragDrinksUp();
    end("pointerup", pointer);

    const run = settling(row("b"));
    expect(run, "no settle without the app's tokens").toBeDefined();
    const box = document.querySelector("[data-box]")!;
    const shared = computedTiming("--ui-dur-base", "--ui-ease-out", box);
    expect(shared.duration, "the probe read the app's rung").not.toBe(
      computedTiming("--dur-base", "--ease-out").duration,
    );
    expect(getComputedStyle(row("b")).transitionDuration).toBe(shared.duration);
    expect(getComputedStyle(row("b")).transitionTimingFunction).toBe(shared.easing);
    run!.finish();
    await run!.finished;
    await mouse("mouseReleased", at);
  });

  it("lands at once and leaves nothing inline when neither set of tokens is there", async () => {
    await page.viewport(1280, 900);
    render(() => (
      <List
        style={{
          "--dur-base": "initial",
          "--ease-out": "initial",
          "--ui-dur-base": "initial",
          "--ui-ease-out": "initial",
        }}
      />
    ));

    const pointer = nextPointer();
    const { at } = await dragDrinksUp();
    end("pointerup", pointer);

    expect(order()).toEqual(["b", "a", "c", "d"]);
    expect(settling(row("b"))).toBeUndefined();
    expect(row("b").style.transition).toBe("");
    expect(getComputedStyle(row("b")).transform).toBe("none");
    expect(look(row("b")).shadow).toBe("none");
    await mouse("mouseReleased", at);
  });
});

describe("the registry, a portal list", () => {
  const item = (id: string, title: string, sortOrder: number): RegistryItem => ({
    id,
    weddingId: "wed_1",
    kind: "product",
    title,
    description: null,
    imageKey: null,
    imageCrop: null,
    externalUrl: null,
    priceMinor: null,
    quantityWanted: 1,
    quantityClaimed: 0,
    allowPartial: false,
    targetMinor: null,
    category: null,
    sortOrder,
    createdAt: 1,
    updatedAt: 1,
  });

  beforeEach(() => {
    const snapshot = {
      settings: {
        weddingId: "wed_1",
        published: false,
        headline: null,
        message: null,
        cashGiftsEnabled: false,
        shippingAddress: null,
        shippingVisibleFrom: null,
        stripeConnected: false,
        stripeChargesEnabled: false,
        stripeConnectedByOsnProfileId: null,
        moneyGiftsBlockedBy: "stripe_not_ready",
        stripeAccountGeneration: null,
        updatedAt: null,
      },
      items: [
        item("it_a", "Copper pan", 0),
        item("it_b", "Wine fridge", 1),
        item("it_c", "Kettle", 2),
      ],
      gifts: [],
      giftsHasMore: false,
      giftSummary: null,
      currency: "GBP",
      contributionsPrimaryMinor: 0,
      contributionsOtherCurrencyCount: 0,
      takesPayments: true,
    } satisfies RegistrySnapshot;
    setCachedRegistry("wed_1", snapshot);
    authFetch.mockImplementation(() =>
      Promise.resolve(
        new Response(JSON.stringify(snapshot), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );
  });

  afterEach(() => {
    authFetch.mockReset();
    __resetRegistryCache();
  });

  it("puts the dropped row in its new slot before it settles, and keeps it lifted until it lands", async () => {
    await page.viewport(1280, 900);
    render(() => (
      <div class="bg-bg text-text p-6">
        <RegistryView weddingId="wed_1" weddingSlug="wed-1" view="list" canEdit={true} />
      </div>
    ));
    const list = await screen.findByTestId("registry-items");
    const names = () =>
      [...list.querySelectorAll(":scope > li")].map(
        (li) => li.querySelector("span.text-text")?.textContent,
      );
    const giftRow = (name: string) =>
      [...list.querySelectorAll<HTMLElement>(":scope > li")].find((li) =>
        li.textContent?.includes(name),
      )!;
    expect(names()).toEqual(["Copper pan", "Wine fridge", "Kettle"]);

    const { at, box: released } = await dragUp(gripIn(giftRow("Wine fridge")));
    const lifted = look(giftRow("Wine fridge"));
    await mouse("mouseReleased", at);

    expect(names()).toEqual(["Wine fridge", "Copper pan", "Kettle"]);
    const moved = giftRow("Wine fridge");
    const run = settling(moved);
    expect(run, "the row jumped into its slot").toBeDefined();
    run!.pause();
    run!.currentTime = 0;
    const first = shown(moved);
    expect(look(moved), "the row lost its lifted look before it landed").toEqual(lifted);
    await page.screenshot({ path: `${ARTIFACTS}/registry-first-frame-desktop-light.png` });

    run!.finish();
    await run!.finished;
    const slot = moved.getBoundingClientRect();
    expect(first.x).toBeCloseTo(released.left - slot.left, 0);
    expect(first.y).toBeCloseTo(released.top - slot.top, 0);
    expect(getComputedStyle(moved).transform).toBe("none");
    expect(look(moved).shadow).toBe("none");
  });
});
