import { render, cleanup, fireEvent, waitFor, within } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
import { describe, it, expect, vi, afterEach } from "vitest";

import { EventSheet, type EventPanel } from "../../src/components/EventSheet";
import type { EventSummary, FamilyMember } from "../../src/components/types";
import { browserCloses } from "../test-support/browser-close";

vi.mock("@shared/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const event: EventSummary = {
  id: "event-1",
  name: "Mehndi",
  description: "Henna evening",
  startAt: "2026-09-18T16:00:00+10:00",
  endAt: "2026-09-18T22:00:00+10:00",
  timezone: "Australia/Sydney",
  address: "12 Banksia Lane",
  dressCodeDescription: null,
  dressCodePalette: null,
  pinterestUrl: null,
  mapsUrl: null,
  sortOrder: 0,
  imageUrl: null,
};

const priya: FamilyMember = {
  guestId: "guest-priya",
  firstName: "Priya",
  lastName: "Sharma",
  nickname: null,
  eventIds: ["event-1"],
};

function open(panel: EventPanel, extra: { closed?: boolean; onClose?: () => void } = {}) {
  return render(() => (
    <EventSheet
      event={event}
      panel={panel}
      siteUrl="https://invite.example.com/abc"
      members={[priya]}
      apiUrl="https://api.test"
      closed={extra.closed}
      closedOn="Sunday 1 September 2999"
      onClose={extra.onClose ?? (() => {})}
    />
  ));
}

function panelOf(name: EventPanel): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-panel="${name}"]`);
}

function badge(name: "Give RSVP" | "See details" | "View your RSVP"): HTMLButtonElement {
  return within(document.querySelector("dialog")!).getByRole("button", {
    name,
  }) as HTMLButtonElement;
}

function scroller(): HTMLElement {
  return document.querySelector("dialog")!.lastElementChild as HTMLElement;
}

function headingsNaming(text: string, root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6")].filter((h) =>
    (h.textContent ?? "").includes(text),
  );
}

function fieldsetFor(name: string): HTMLElement {
  for (const l of document.querySelectorAll("legend")) {
    if ((l.textContent ?? "").includes(name)) return l.closest("fieldset") as HTMLElement;
  }
  throw new Error(`fieldset for ${name} not found`);
}

describe("EventSheet", () => {
  afterEach(() => {
    cleanup();
    document.documentElement.style.overflow = "";
    document.documentElement.style.scrollbarGutter = "";
  });

  it("hands the details its site origin, for the calendar invite's link", () => {
    const { getByRole, getByText } = open("details");
    fireEvent.click(getByRole("button", { name: /add to calendar/i }));
    const google = getByText("Google Calendar") as HTMLAnchorElement;
    expect(new URL(google.href).searchParams.get("details")).toContain(
      "Invite: https://invite.example.com/abc",
    );
  });

  it("hands the details the household, for who is invited", () => {
    const { getByText } = render(() => (
      <EventSheet
        event={event}
        panel="details"
        siteUrl="https://invite.example.com/abc"
        members={[priya, { ...priya, guestId: "guest-ravi", firstName: "Ravi", eventIds: [] }]}
        apiUrl="https://api.test"
        onClose={() => {}}
      />
    ));
    expect(getByText("Who's invited")).toBeTruthy();
    expect(getByText(/^Priya$/)).toBeTruthy();
  });

  it("opens on the details when asked, and mounts nothing of the RSVP form", () => {
    const { getByRole, queryByRole } = open("details");

    expect(getByRole("heading", { name: "Details, Mehndi" })).toBeTruthy();
    expect(queryByRole("button", { name: "Save" })).toBeNull();
    expect(panelOf("rsvp")).toBeNull();
  });

  it("opens on the RSVP form when asked, and mounts nothing of the details", () => {
    const { getByRole, queryByRole } = open("rsvp");

    expect(getByRole("heading", { name: "Respond, Mehndi" })).toBeTruthy();
    expect(queryByRole("button", { name: /add to calendar/i })).toBeNull();
    expect(panelOf("details")).toBeNull();
  });

  it("titles the sheet in its bar, with one title per panel", () => {
    const { getByRole, queryByRole } = open("details");
    const bar = scroller().firstElementChild as HTMLElement;
    const details = getByRole("heading", { name: "Details, Mehndi" });
    expect(queryByRole("heading", { name: "Respond, Mehndi" })).toBeNull();
    expect(details.tagName).toBe("H2");
    expect(bar.contains(details)).toBe(true);
    expect(details.getAttribute("tabindex")).toBe("-1");
    expect(document.querySelector("dialog")!.getAttribute("aria-labelledby")).toBe(details.id);
    expect(headingsNaming("Mehndi", panelOf("details")!)).toEqual([]);

    fireEvent.click(badge("Give RSVP"));
    const respond = getByRole("heading", { name: "Respond, Mehndi" });
    expect(respond).not.toBe(details);
    expect(respond.tagName).toBe("H2");
    expect(bar.contains(respond)).toBe(true);
    expect(details.hidden).toBe(true);
    expect(document.querySelector("dialog")!.getAttribute("aria-labelledby")).toBe(respond.id);
    expect(headingsNaming("Mehndi", panelOf("rsvp")!)).toEqual([]);
  });

  it("keeps the reply given so far across a visit to the details", () => {
    open("rsvp");
    const form = document.querySelector("form");
    const attending = within(fieldsetFor("Priya")).getByText("Attending");
    fireEvent.click(attending);
    expect(attending.getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(badge("See details"));
    fireEvent.click(badge("Give RSVP"));

    expect(document.querySelector("form")).toBe(form);
    expect(within(fieldsetFor("Priya")).getByText("Attending").getAttribute("aria-pressed")).toBe(
      "true",
    );
  });

  it("slides in only a panel the guest switched to, not the one the sheet opened on", () => {
    open("details");
    expect(panelOf("details")!.className).not.toContain("animate-panel-from");

    fireEvent.click(badge("Give RSVP"));
    expect(panelOf("rsvp")!.className).toContain("animate-panel-from-end");

    fireEvent.click(badge("See details"));
    expect(panelOf("details")!.className).toContain("animate-panel-from-start");
  });

  it("closes the whole sheet from either panel", async () => {
    const onClose = vi.fn();
    const { getByRole } = open("details", { onClose });

    fireEvent.click(badge("Give RSVP"));
    fireEvent.click(getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.click(badge("See details"));
    browserCloses(document.querySelector("dialog")!);
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(2));
  });

  describe("the badge beside the close button", () => {
    it("sits in the sheet's chrome, outside both panels and the form", () => {
      const { getByRole } = open("rsvp");
      const see = badge("See details");
      expect(see.closest("form")).toBeNull();
      expect(see.closest("[data-panel]")).toBeNull();
      expect(getByRole("button", { name: "Close" }).parentElement!.contains(see)).toBe(true);
    });

    it.each([
      ["ignores a tap", 1, "rsvp"],
      ["takes a key press", 0, "details"],
    ] as const)("%s on the badge while the panel just chosen arrives", (_, detail, onScreen) => {
      open("details");
      fireEvent.click(badge("Give RSVP"), { detail });
      fireEvent.click(badge("See details"), { detail });
      expect({ details: !panelOf("details")!.hidden, rsvp: !panelOf("rsvp")!.hidden }).toEqual({
        details: onScreen === "details",
        rsvp: onScreen === "rsvp",
      });
    });

    it("sits in a bar ahead of both panels in the scroller, so they scroll under it", () => {
      open("details");
      const bar = scroller().firstElementChild as HTMLElement;
      expect(bar.contains(badge("Give RSVP"))).toBe(true);
      expect(
        bar.contains(
          within(document.querySelector("dialog")!).getByRole("button", { name: "Close" }),
        ),
      ).toBe(true);
      expect(bar.contains(panelOf("details"))).toBe(false);
      expect(bar.compareDocumentPosition(panelOf("details")!)).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING,
      );
    });

    it("stays on the form once RSVPs have closed — the details still are", () => {
      const { getByRole, queryByRole } = open("rsvp", { closed: true });
      expect(badge("See details").disabled).toBe(false);
      expect(getByRole("heading", { name: "Your RSVP, Mehndi" })).toBeTruthy();
      expect(queryByRole("heading", { name: "Respond, Mehndi" })).toBeNull();
    });

    it("is withdrawn from the form while a save is in flight and once it has saved", async () => {
      let resolve!: (r: Response) => void;
      vi.stubGlobal(
        "fetch",
        vi.fn(() => new Promise<Response>((r) => (resolve = r))),
      );
      const { getByRole } = open("rsvp");
      const see = () => badge("See details");
      expect(see().disabled).toBe(false);

      fireEvent.click(within(fieldsetFor("Priya")).getByText("Attending"));
      fireEvent.click(document.querySelector("button[type='submit']") as HTMLElement);
      await waitFor(() => expect(see().disabled).toBe(true));

      resolve(
        new Response(JSON.stringify({ rsvps: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
      await waitFor(() => expect(getByRole("button", { name: "Saved" })).toBeTruthy());
      expect(see().disabled).toBe(true);
      vi.unstubAllGlobals();
    });

    it("keeps focus on the badge when the deadline relabels it for a household that replied", () => {
      const [closed, setClosed] = createSignal(false);
      render(() => (
        <EventSheet
          event={event}
          panel="details"
          siteUrl="https://invite.example.com/abc"
          members={[priya]}
          apiUrl="https://api.test"
          closed={closed()}
          replied
          onClose={() => {}}
        />
      ));
      const give = badge("Give RSVP");
      give.focus();

      setClosed(true);
      flush();

      expect(badge("View your RSVP")).toBe(give);
      expect(document.activeElement).toBe(give);
    });

    it("leaves focus where the guest put it when the deadline takes a badge they were not on", () => {
      const [closed, setClosed] = createSignal(false);
      const { getByRole } = render(() => (
        <EventSheet
          event={event}
          panel="details"
          siteUrl="https://invite.example.com/abc"
          members={[priya]}
          apiUrl="https://api.test"
          closed={closed()}
          onClose={() => {}}
        />
      ));
      const calendar = getByRole("button", { name: /add to calendar/i });
      calendar.focus();

      setClosed(true);

      expect(document.activeElement).toBe(calendar);
    });
  });

  describe("past the RSVP deadline", () => {
    it("offers no way into the RSVP form, and says the replies have closed", () => {
      const { queryByRole, getByRole } = open("details", { closed: true });

      expect(queryByRole("button", { name: "Give RSVP" })).toBeNull();
      expect(queryByRole("button", { name: "View your RSVP" })).toBeNull();
      expect(getByRole("status").textContent).toBe(
        "RSVPs closed on Sunday 1 September 2999. To reply now, please contact the couple directly.",
      );
    });

    it("takes a household that replied from the details to its reply, read-only", () => {
      const { getByRole } = render(() => (
        <EventSheet
          event={event}
          panel="details"
          siteUrl="https://invite.example.com/abc"
          members={[priya]}
          existingRsvps={[
            {
              guestId: "guest-priya",
              eventId: "event-1",
              status: "declined",
              dietary: "",
              dietaryPresets: [],
              consentCurrent: false,
            },
          ]}
          apiUrl="https://api.test"
          closed
          replied
          closedOn="Sunday 1 September 2999"
          onClose={() => {}}
        />
      ));

      expect(getByRole("status").textContent).toBe(
        "RSVPs closed on Sunday 1 September 2999. To change your household's reply, please contact the couple directly.",
      );

      fireEvent.click(badge("View your RSVP"));
      expect(getByRole("heading", { name: "Your RSVP, Mehndi" })).toBeTruthy();

      expect(within(fieldsetFor("Priya")).getByText("Not attending")).toBeTruthy();
      expect(document.querySelector("button[type='submit']")).toBeNull();
    });

    it("says nothing in that line while the replies are open", () => {
      const { getByRole } = open("details");
      expect(getByRole("status").textContent).toBe("");
    });

    it("keeps focus inside the dialog when the deadline takes the RSVP button from under it", () => {
      const [closed, setClosed] = createSignal(false);
      const { getByRole } = render(() => (
        <EventSheet
          event={event}
          panel="details"
          siteUrl="https://invite.example.com/abc"
          members={[priya]}
          apiUrl="https://api.test"
          closed={closed()}
          onClose={() => {}}
        />
      ));
      badge("Give RSVP").focus();

      setClosed(true);
      flush();

      expect(document.activeElement).toBe(getByRole("heading", { name: "Details, Mehndi" }));
    });

    it("lands that focus on the details, not on the RSVP form hidden behind them", () => {
      const [closed, setClosed] = createSignal(false);
      const { getByRole } = render(() => (
        <EventSheet
          event={event}
          panel="rsvp"
          siteUrl="https://invite.example.com/abc"
          members={[priya]}
          apiUrl="https://api.test"
          closed={closed()}
          onClose={() => {}}
        />
      ));
      fireEvent.click(badge("See details"));
      badge("Give RSVP").focus();

      setClosed(true);
      flush();

      expect(document.activeElement).toBe(getByRole("heading", { name: "Details, Mehndi" }));
    });

    it("lands focus in the form, not on the details hidden behind it, when Save goes", async () => {
      const [closed, setClosed] = createSignal(false);
      render(() => (
        <EventSheet
          event={event}
          panel="details"
          siteUrl="https://invite.example.com/abc"
          members={[priya]}
          apiUrl="https://api.test"
          closed={closed()}
          onClose={() => {}}
        />
      ));
      fireEvent.click(badge("Give RSVP"));
      (document.querySelector("button[type='submit']") as HTMLButtonElement).focus();

      setClosed(true);

      await waitFor(() => expect(document.querySelector("button[type='submit']")).toBeNull());
      const focused = document.activeElement as HTMLElement;
      expect(focused.textContent).toBe("Close");
      expect(focused.closest("[data-panel]")?.getAttribute("data-panel")).toBe("rsvp");
    });
  });

  it("paints the sheet in the theme it is given, through the allow-list", () => {
    render(() => (
      <EventSheet
        event={event}
        panel="details"
        siteUrl="https://invite.example.com/abc"
        members={[priya]}
        apiUrl="https://api.test"
        themeVars={{
          "--invite-section-bg": "var(--color-surface-raised)",
          "background-image": "url(https://evil.example/x)",
        }}
        onClose={() => {}}
      />
    ));

    const dialog = document.querySelector("dialog")!;
    expect(dialog.style.getPropertyValue("--invite-section-bg")).toBe(
      "var(--color-surface-raised)",
    );
    expect(dialog.style.getPropertyValue("background-image")).toBe("");
  });
});
