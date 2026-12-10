import { cleanup, fireEvent, render, screen } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  GIFT_CARD_IMAGE_ASPECT,
  GIFT_CARD_IMAGE_CLASS,
  GiftRegistryItemCard,
} from "../../../src/components/gift-registry/GiftRegistryItemCard";
import type { GiftRegistryHouseholdClaim } from "../../../src/lib/gift-registry";
import type { GiftRegistryItem } from "../../../src/lib/gift-registry-read";

const ITEM: GiftRegistryItem = {
  id: "gi-1",
  kind: "product",
  title: "Copper pan",
  description: "For the kitchen.",
  imageName: null,
  imageCrop: null,
  externalUrl: null,
  priceMinor: null,
  quantityWanted: 1,
  quantityClaimed: 0,
  category: null,
  sortOrder: 0,
};

function renderCard(
  overrides: {
    item?: Partial<GiftRegistryItem>;
    claim?: GiftRegistryHouseholdClaim;
    canClaim?: boolean;
    preview?: boolean;
    busy?: boolean;
    imageBase?: string | null;
    onClaim?: (body: unknown) => Promise<boolean>;
    onRelease?: () => void;
  } = {},
) {
  const onClaim = vi.fn(overrides.onClaim ?? (async () => true));
  const onRelease = vi.fn(overrides.onRelease ?? (() => {}));
  const result = render(() => (
    <GiftRegistryItemCard
      item={{ ...ITEM, ...overrides.item }}
      currency="AUD"
      imageBase={overrides.imageBase ?? null}
      claim={overrides.claim}
      canClaim={overrides.canClaim ?? true}
      preview={overrides.preview}
      busy={overrides.busy ?? false}
      onClaim={onClaim}
      onRelease={onRelease}
    />
  ));
  return { ...result, onClaim, onRelease };
}

afterEach(cleanup);

describe("privacy: nothing about any other household", () => {
  it("says nothing about what other households have taken", () => {
    const { container } = renderCard({
      item: { quantityWanted: 2, quantityClaimed: 1 },
    });

    expect(screen.getByRole("button", { name: "Reserve" })).toBeTruthy();
    expect(container.textContent).not.toMatch(/1 of 2|left|All reserved|Available/);
    expect(container.querySelector("[data-gift-mine]")).toBeNull();
    expect(container.textContent).not.toMatch(/reserved by/i);
  });

  it("marks a gift nobody can still reserve with a disabled control, naming no one", () => {
    const { container } = renderCard({ item: { quantityWanted: 1, quantityClaimed: 1 } });

    const reserved = screen.getByRole("button", { name: "Reserved" }) as HTMLButtonElement;
    expect(reserved.disabled).toBe(true);
    expect(container.textContent).not.toMatch(/another guest|reserved by|All reserved/i);
  });

  it("dims the picture of a gift that is gone, and only the picture", () => {
    const imageBase = "https://api.test/api/invite/anita-and-ben/registry/image/registry-abc";
    const free = renderCard({ imageBase });
    expect((free.container.querySelector("img") as HTMLImageElement).className).not.toMatch(
      /opacity-/,
    );

    cleanup();
    const { container } = renderCard({
      imageBase,
      item: { quantityWanted: 1, quantityClaimed: 1 },
    });
    expect((container.querySelector("img") as HTMLImageElement).className).toContain("opacity-50");
    expect((container.querySelector("h3") as HTMLElement).className).not.toMatch(/opacity-/);
  });

  it("echoes back only THIS household's own display name", () => {
    const { container } = renderCard({
      item: { quantityWanted: 2, quantityClaimed: 2 },
      claim: {
        itemId: "gi-1",
        quantity: 2,
        status: "reserved",
        note: "hidden from the list",
        displayName: "The Ashworths",
      },
    });

    const mine = container.querySelector("[data-gift-mine]");
    expect(mine?.textContent).toContain("You reserved 2 of these");
    expect(mine?.textContent).toContain("The Ashworths");
    expect(container.textContent).not.toContain("hidden from the list");
  });

  it("says a single reservation as one, in a sentence", () => {
    const { container } = renderCard({
      claim: {
        itemId: "gi-1",
        quantity: 1,
        status: "reserved",
        note: null,
        displayName: "The Ashworths",
      },
    });

    expect(container.querySelector("[data-gift-mine]")?.textContent).toBe(
      "You reserved this as The Ashworths.",
    );
  });
});

describe("the shop link", () => {
  it("renders an https link that hands the shop no opener handle", () => {
    const { container } = renderCard({ item: { externalUrl: "https://shop.example/pan" } });
    const link = container.querySelector("a") as HTMLAnchorElement | null;
    expect(link?.getAttribute("href")).toBe("https://shop.example/pan");
    expect(link?.getAttribute("target")).toBe("_blank");
    expect(link?.getAttribute("rel")).toBe("noopener noreferrer");
    expect(link?.textContent).toBe("View this gift (opens in a new tab)");
  });

  it("renders NO link for a non-https url, whatever the column says", () => {
    for (const externalUrl of [
      "javascript:alert(1)",
      "http://shop.example/pan",
      "data:text/html,<script>alert(1)</script>",
      "https://shop.example@evil.test/",
    ]) {
      const { container, unmount } = renderCard({ item: { externalUrl } });
      expect(container.querySelector("a")).toBeNull();
      unmount();
    }
  });
});

describe("the reserve ceiling", () => {
  it("offers up to `remaining` for a household with no claim yet", () => {
    const { container } = renderCard({ item: { quantityWanted: 3, quantityClaimed: 1 } });
    fireEvent.click(screen.getByRole("button", { name: "Reserve" }));
    const input = container.querySelector('input[type="number"]') as HTMLInputElement;
    expect(input.max).toBe("2");
    expect(input.value).toBe("1");
  });

  it("adds this household's own claim back in, because the claim is an upsert", () => {
    const { container } = renderCard({
      item: { quantityWanted: 2, quantityClaimed: 2 },
      claim: { itemId: "gi-1", quantity: 2, status: "reserved", note: null, displayName: null },
    });
    expect(screen.queryByRole("button", { name: "Reserved" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    const input = container.querySelector('input[type="number"]') as HTMLInputElement;
    expect(input.max).toBe("2");
    expect(input.value).toBe("2");
  });

  it("swaps the live control for the disabled one when nothing is left and we hold none", () => {
    renderCard({ item: { quantityWanted: 1, quantityClaimed: 1 } });
    expect(screen.queryByRole("button", { name: "Reserve" })).toBeNull();
    expect((screen.getByRole("button", { name: "Reserved" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it("shows a signed-out guest no controls while the gift is still free", () => {
    const { container } = renderCard({ canClaim: false });
    expect(container.querySelectorAll("button")).toHaveLength(0);
  });
});

describe("the ceiling hint", () => {
  it("says what the ceiling is, beside the box that enforces it", () => {
    const { container } = renderCard({ item: { quantityWanted: 3, quantityClaimed: 1 } });
    fireEvent.click(screen.getByRole("button", { name: "Reserve" }));

    const input = container.querySelector('input[type="number"]') as HTMLInputElement;
    const hint = screen.getByText("You can reserve up to 2.");
    expect(input.max).toBe("2");
    expect(input.getAttribute("aria-describedby")).toBe(hint.id);
    expect(input.closest("label")?.textContent).not.toContain("You can reserve");
  });

  it("says nothing on a single-quantity gift, and describes nothing", () => {
    const { container } = renderCard();
    fireEvent.click(screen.getByRole("button", { name: "Reserve" }));

    const input = container.querySelector('input[type="number"]') as HTMLInputElement;
    expect(input.max).toBe("1");
    expect(container.textContent).not.toContain("You can reserve");
    expect(input.getAttribute("aria-describedby")).toBeNull();
  });
});

describe("the claim form", () => {
  it("sends the trimmed fields and nulls what the guest left blank", async () => {
    const { container, onClaim } = renderCard({ item: { quantityWanted: 2 } });
    fireEvent.click(screen.getByRole("button", { name: "Reserve" }));

    const quantity = container.querySelector('input[type="number"]') as HTMLInputElement;
    fireEvent.input(quantity, { target: { value: "2" } });
    const name = container.querySelector('input[type="text"]') as HTMLInputElement;
    fireEvent.input(name, { target: { value: "  The Ashworths  " } });

    fireEvent.submit(container.querySelector("form") as HTMLFormElement);
    await Promise.resolve();

    expect(onClaim).toHaveBeenCalledWith({
      quantity: 2,
      note: null,
      displayName: "The Ashworths",
    });
  });

  it("KEEPS the form open when the claim did not land, so the words are not thrown away", async () => {
    const { container } = renderCard({ onClaim: async () => false });
    fireEvent.click(screen.getByRole("button", { name: "Reserve" }));
    const name = container.querySelector('input[type="text"]') as HTMLInputElement;
    fireEvent.input(name, { target: { value: "The Ashworths" } });

    fireEvent.submit(container.querySelector("form") as HTMLFormElement);
    await Promise.resolve();
    await Promise.resolve();

    expect(container.querySelector("form")).toBeTruthy();
    expect((container.querySelector('input[type="text"]') as HTMLInputElement).value).toBe(
      "The Ashworths",
    );
  });

  it("sends 1, not 0, when the guest empties the quantity box", async () => {
    const { container, onClaim } = renderCard({ item: { quantityWanted: 2 } });
    fireEvent.click(screen.getByRole("button", { name: "Reserve" }));
    const quantity = container.querySelector('input[type="number"]') as HTMLInputElement;

    fireEvent.input(quantity, { target: { value: "" } });
    expect(quantity.value).toBe("");

    fireEvent.submit(container.querySelector("form") as HTMLFormElement);
    await Promise.resolve();

    expect(onClaim).toHaveBeenCalledWith({ quantity: 1, note: null, displayName: null });
    expect(quantity.value).toBe("1");
  });

  it("bounds what it sends into 1…ceiling, whatever the box says", async () => {
    const { container, onClaim } = renderCard({
      item: { quantityWanted: 2 },
      onClaim: async () => false,
    });
    fireEvent.click(screen.getByRole("button", { name: "Reserve" }));
    const quantity = container.querySelector('input[type="number"]') as HTMLInputElement;
    const form = container.querySelector("form") as HTMLFormElement;

    for (const [typed, sent] of [
      ["0", 1],
      ["-3", 1],
      ["abc", 1],
      ["2.7", 2],
      ["9", 2],
    ] as const) {
      onClaim.mockClear();
      fireEvent.input(quantity, { target: { value: typed } });
      fireEvent.submit(form);
      await Promise.resolve();
      await Promise.resolve();
      expect(onClaim).toHaveBeenCalledWith({ quantity: sent, note: null, displayName: null });
      expect(quantity.value).toBe(String(sent));
    }
  });

  it("closes an open form when the ceiling falls to zero under it", () => {
    const [gift, setGift] = createSignal<GiftRegistryItem>({
      ...ITEM,
      quantityWanted: 2,
      quantityClaimed: 1,
    });
    const { container } = render(() => (
      <GiftRegistryItemCard
        item={gift()}
        currency="AUD"
        imageBase={null}
        claim={undefined}
        canClaim={true}
        busy={false}
        onClaim={async () => false}
        onRelease={() => {}}
      />
    ));

    fireEvent.click(screen.getByRole("button", { name: "Reserve" }));
    expect(container.querySelector("form")).toBeTruthy();

    setGift({ ...ITEM, quantityWanted: 2, quantityClaimed: 2 });
    flush();

    expect(container.querySelector("form")).toBeNull();
    expect(screen.queryByRole("button", { name: "Confirm" })).toBeNull();
  });

  it("is inline, never a fixed overlay — a transformed ancestor would trap one", () => {
    const { container } = renderCard();
    fireEvent.click(screen.getByRole("button", { name: "Reserve" }));
    const form = container.querySelector("form") as HTMLFormElement;
    expect(form.className).not.toMatch(/\bfixed\b/);
    expect(container.querySelector(".fixed")).toBeNull();
  });
});

describe("release", () => {
  it("offers release only to a household that holds a claim", () => {
    renderCard();
    expect(screen.queryByRole("button", { name: "Release" })).toBeNull();

    cleanup();
    const { onRelease } = renderCard({
      claim: { itemId: "gi-1", quantity: 1, status: "reserved", note: null, displayName: null },
    });
    fireEvent.click(screen.getByRole("button", { name: "Release" }));
    expect(onRelease).toHaveBeenCalledOnce();
  });
});

describe("in the organiser's preview", () => {
  it("shows Reserve as a guest would see it, and offers nothing that writes", () => {
    const { onClaim, onRelease } = renderCard({
      canClaim: false,
      preview: true,
      claim: { itemId: "gi-1", quantity: 1, status: "reserved", note: null, displayName: null },
      item: { quantityWanted: 2, quantityClaimed: 1 },
    });
    const reserve = screen.getByRole("button", { name: "Reserve" }) as HTMLButtonElement;
    expect(reserve.disabled).toBe(true);
    fireEvent.click(reserve);
    expect(screen.queryByRole("button", { name: "Change" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Release" })).toBeNull();
    expect(onClaim).not.toHaveBeenCalled();
    expect(onRelease).not.toHaveBeenCalled();
  });

  it("still says Reserved, and only that, for a gift nobody can take", () => {
    renderCard({ canClaim: false, preview: true, item: { quantityWanted: 1, quantityClaimed: 1 } });
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Reserved"]);
  });
});

describe("the image", () => {
  it("asks the registry image route for the right variants", () => {
    const { container } = renderCard({
      imageBase: "https://api.test/api/invite/anita-and-ben/registry/image/registry-abc",
    });
    const img = container.querySelector("img") as HTMLImageElement;
    expect(img.getAttribute("src")).toContain("variant=card");
    expect(img.getAttribute("srcset")).toContain("variant=thumb 320w");
    expect(img.getAttribute("srcset")).toContain("variant=card 800w");
    expect(img.getAttribute("alt")).toBe("");
    expect(img.getAttribute("loading")).toBe("lazy");
  });

  it("renders no image element at all when the item has none", () => {
    const { container } = renderCard({ imageBase: null });
    expect(container.querySelector("img")).toBeNull();
  });

  it("keeps GIFT_CARD_IMAGE_CLASS and GIFT_CARD_IMAGE_ASPECT in step", () => {
    const match = /aspect-(\d+)\/(\d+)\b/.exec(GIFT_CARD_IMAGE_CLASS);
    expect(match).not.toBeNull();
    const [, width, height] = match as RegExpExecArray;
    expect(Number(width) / Number(height)).toBeCloseTo(GIFT_CARD_IMAGE_ASPECT, 6);
  });
});
