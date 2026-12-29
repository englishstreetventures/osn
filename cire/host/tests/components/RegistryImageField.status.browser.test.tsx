import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));

import RegistryImageField from "../../src/components/RegistryImageField";
import { createLinkPreviews } from "../../src/lib/link-preview";

afterEach(() => {
  cleanup();
  authFetch.mockReset();
});

const heightWithout = (region: HTMLElement) => {
  const parent = region.parentElement!;
  const shown = region.style.display;
  region.style.display = "none";
  const { height } = parent.getBoundingClientRect();
  region.style.display = shown;
  return height;
};

describe("RegistryImageField's status lines, as laid out", () => {
  for (const width of [390, 1280]) {
    it(`take no space while silent, and a line of their own once they speak, at ${width}px`, async () => {
      await page.viewport(width, 900);
      authFetch.mockReturnValue(new Promise(() => {}));
      render(() => (
        <RegistryImageField
          weddingId="wed_1"
          imageKey={null}
          onChange={() => {}}
          idPrefix="t"
          previews={createLinkPreviews(() => authFetch())}
        />
      ));
      fireEvent.click(screen.getByRole("button", { name: "Use a shop link" }));
      const regions = await waitFor(() => {
        const found = screen.getAllByRole("status");
        expect(found).toHaveLength(2);
        return found;
      });
      for (const region of regions) {
        expect(region.textContent).toBe("");
        expect(region.parentElement!.getBoundingClientRect().height).toBe(heightWithout(region));
      }

      fireEvent.input(screen.getByLabelText("Shop link"), {
        target: { value: "https://shop.example/pan" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Find pictures" }));

      const line = await waitFor(() => screen.getByText("Looking for pictures on that page…"));
      expect(regions).toContain(line);
      expect(line.parentElement!.getBoundingClientRect().height).toBeGreaterThan(
        heightWithout(line),
      );
    });
  }
});
