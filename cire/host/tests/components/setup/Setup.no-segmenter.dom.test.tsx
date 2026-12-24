import { cleanup, waitFor } from "@tools/solid-testing";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";

vi.mock("@shared/rp-auth/solid", async () => {
  const { signedInMock } = await import("../../test-support/setup-api");
  return signedInMock();
});
vi.mock("@shared/toast", async () => {
  const { toastsMock } = await import("../../test-support/setup-api");
  return toastsMock();
});
vi.mock("@shared/realtime/solid", () => ({ useTopic: () => {} }));

import { loadSetup } from "../../../src/components/setup/load-setup";
import { inSetup } from "../../test-support/setup-api";
import { openPortal, question, resetPortal } from "../../test-support/setup-portal";

const { Segmenter } = Intl;
const put = (value: typeof Segmenter | undefined) =>
  Object.defineProperty(Intl, "Segmenter", { value, configurable: true, writable: true });

beforeAll(() => void put(undefined));
afterAll(() => void put(Segmenter));
afterEach(() => {
  cleanup();
  resetPortal();
});

it("opens, with both names on the card, in a browser with no Intl.Segmenter", async () => {
  await loadSetup();
  openPortal("/#/w/wed_a/setup/names", { weddings: [inSetup("plan")] });
  await question("Whose wedding is it?");
  await waitFor(() => expect(document.querySelector(".sc-names")?.textContent).toBe("Mia & Sam"));
});
