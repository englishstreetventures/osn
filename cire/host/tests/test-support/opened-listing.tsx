import { screen, within } from "@tools/solid-testing";
import type { Mock } from "vitest";

import { renderOrganiserPage } from "./organiser-page";
import { settle } from "./picture-each";
import { BARN, calendar, json } from "./vendor-listings";

export const CONTACT = { email: "hello@rosewood-barn.example", phone: "02 5550 0101" };

/** Photos of one flat colour each, by the id that names it. */
export const FLAT = { pale: "#ffffff", mid: "#8d8d8d", dark: "#000000" } as const;
export const flatPhoto = (tone: keyof typeof FLAT) =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><path d="M0 0h800v600H0z" fill="${FLAT[tone]}"/></svg>`,
  )}`;

export interface Browsed {
  rows: object[];
  photos: object[];
  packages: object[];
}

/** Answers Browse with `given`, whose listings all open on its photos and packages. */
export function answerBrowse(authFetch: Mock, given: Browsed): void {
  authFetch.mockImplementation(async (url: string) => {
    const path = new URL(url, location.href).pathname.split("/wed_1")[1] ?? "";
    if (path === "/directory") return json({ listings: given.rows, total: given.rows.length });
    if (path.endsWith("/contact")) {
      return json({ contact: CONTACT, photos: given.photos, packages: given.packages });
    }
    if (path.endsWith("/availability")) return json({ availability: calendar() });
    if (path === "/enquiries") return json({ enquiries: [], nextCursor: null });
    if (path === "/vendors") return json({ vendors: [] });
    if (path === "/tasks") return json({ tasks: [] });
    if (path === "/rsvps") return json({ events: [] });
    if (path === "/events" || path === "/guests") return json([]);
    if (path === "/settings") return json({ wedding: { id: "wed_1", currency: "AUD" } });
    return json({});
  });
}

export const renderBrowse = () =>
  renderOrganiserPage({ module: "vendors", sub: "browse", tier: "ivory" });

/** Opens a listing from its card, and answers once its contact details are in. */
export async function openListing(name = BARN.name) {
  const card = (await screen.findByText(name, { selector: "li *" })).closest("li")!;
  within(card).getByRole("button", { name: "View" }).click();
  const dialog = await screen.findByRole("dialog", { name });
  await within(dialog).findByText(CONTACT.email);
  await Promise.all([...document.images].map((image) => image.decode().catch(() => {})));
  await settle();
  return { dialog, within: within(dialog) };
}
