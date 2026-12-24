import { resetToasts } from "@shared/toast";
import { cleanup, render } from "@tools/solid-testing";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cdp, userEvent } from "vitest/browser";

import { noteClaimed } from "../../src/components/claim-session";
import AtelierInvitePage from "../../src/frames/atelier/InvitePage";
import ClassicInvitePage from "../../src/frames/classic/InvitePage";
import GalaInvitePage from "../../src/frames/gala/InvitePage";
import { withSession } from "../test-support/claim-fetch";
import { wearFrame } from "../test-support/frame-sheet";

const SAVED = "Your RSVP for Mehndi has been saved.";
const TOAST = "Your RSVP for Mehndi has been recorded.";
const WAIT = { timeout: 8000, interval: 20 };

const reply = {
  guestId: "priya",
  eventId: "mehndi",
  status: "attending",
  dietary: "",
  dietaryPresets: [],
  consentCurrent: true,
};

const claim = {
  publicId: "SHARMA-JOY-RK97",
  familyName: "Sharma",
  members: [
    {
      guestId: "priya",
      firstName: "Priya",
      lastName: "Sharma",
      nickname: null,
      eventIds: ["mehndi"],
    },
  ],
  events: [
    {
      id: "mehndi",
      name: "Mehndi",
      description: "",
      startAt: "2027-09-18T16:00:00+10:00",
      endAt: "2027-09-18T22:00:00+10:00",
      timezone: "Australia/Sydney",
      address: null,
      dressCodeDescription: null,
      dressCodePalette: null,
      pinterestUrl: null,
      mapsUrl: null,
      sortOrder: 0,
      imageUrl: null,
    },
  ],
  rsvps: [],
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

interface AXNode {
  nodeId: string;
  ignored: boolean;
  role?: { value: string };
  name?: { value: string };
  properties?: { name: string; value: { value: unknown } }[];
  childIds?: string[];
}

interface Frame {
  frame: { id: string; url: string };
  childFrames?: Frame[];
}

async function exposedRegions() {
  const session = cdp();
  const { frameTree } = (await session.send("Page.getFrameTree")) as { frameTree: Frame };
  const find = (node: Frame): Frame | undefined =>
    node.frame.url === location.href ? node : node.childFrames?.map(find).find(Boolean);
  const own = find(frameTree);
  if (!own) throw new Error(`no frame at ${location.href}`);
  const { nodes } = (await session.send("Accessibility.getFullAXTree", {
    frameId: own.frame.id,
  })) as { nodes: AXNode[] };
  const byId = new Map(nodes.map((node) => [node.nodeId, node]));
  const textOf = (node: AXNode): string =>
    node.role?.value === "StaticText"
      ? (node.name?.value ?? "")
      : (node.childIds ?? [])
          .map((id) => byId.get(id))
          .map((child) => (child ? textOf(child) : ""))
          .join("");
  return nodes
    .filter((node) => !node.ignored && node.role?.value === "status")
    .map((node) => ({
      live: node.properties?.find((p) => p.name === "live")?.value.value,
      text: textOf(node),
    }));
}

const respond = () =>
  [...document.querySelectorAll<HTMLButtonElement>("[data-event-card] button")].find((b) =>
    /^(Respond|RSVP given)$/.test(b.textContent ?? ""),
  )!;

describe.each([
  ["classic", ClassicInvitePage],
  ["gala", GalaInvitePage],
  ["atelier", AtelierInvitePage],
] as const)("the saved RSVP in Chrome's accessibility tree, on %s", (frameId, InvitePage) => {
  beforeAll(() => wearFrame(frameId));

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    resetToasts();
  });

  it("changes the region's words only while the region is exposed, after focus is back on the card", async () => {
    noteClaimed();
    vi.stubGlobal(
      "fetch",
      withSession(claim, ((input: Parameters<typeof fetch>[0]) => {
        const url = String(input instanceof Request ? input.url : input);
        return Promise.resolve(
          url.endsWith("/api/rsvp") ? json({ rsvps: [reply] }) : json({}, 404),
        );
      }) as typeof fetch),
    );
    render(() => <InvitePage apiUrl="https://api.test" slug="sharma" />);
    await vi.waitFor(() => expect(respond()).toBeTruthy(), WAIT);

    let speak!: (at: { modal: boolean; focus: Element | null }) => void;
    const spoken = new Promise<Parameters<typeof speak>[0]>((resolve) => {
      speak = resolve;
    });
    const observer = new MutationObserver(() => {
      const said = [...document.querySelectorAll('[role="status"]')].some(
        (el) => el.textContent === SAVED,
      );
      if (said) {
        speak({
          modal: document.querySelector(":modal") !== null,
          focus: document.activeElement,
        });
      }
    });
    observer.observe(document.body, { subtree: true, childList: true, characterData: true });

    try {
      await userEvent.click(respond());
      await vi.waitFor(() => expect(document.querySelector("dialog form")).toBeTruthy(), WAIT);
      expect(await exposedRegions(), "a region outside the open sheet is exposed").toEqual([]);

      const attending = [...document.querySelectorAll<HTMLButtonElement>("dialog button")].find(
        (b) => b.textContent === "Attending",
      )!;
      await userEvent.click(attending);
      await userEvent.click(document.querySelector("dialog button[type='submit']")!);
      const atChange = await spoken;
      const regions = await exposedRegions();

      expect(atChange).toEqual({ modal: false, focus: respond() });
      expect(
        regions.filter((r) => r.text.includes("RSVP for")),
        "the page's region is live, and the toast on screen beside it is not",
      ).toEqual([
        { live: "polite", text: SAVED },
        { live: undefined, text: `Success:${TOAST}` },
      ]);
    } finally {
      observer.disconnect();
    }
  });
});
