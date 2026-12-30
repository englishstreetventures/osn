import { createAutoSize } from "@cire/ui/lib/auto-size";
import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import { cleanup, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";

import "../../src/styles/global.css";

import EnquiryThread from "../../src/components/EnquiryThread";
import type { EnquiryListItem } from "../../src/lib/enquiries-store";

const enquiry: EnquiryListItem = {
  id: "enq_1",
  weddingId: "wed_1",
  directoryVendorId: "dv_1",
  vendorId: "v_1",
  zapChatId: null,
  routing: "thread",
  emailCarriesAddress: false,
  emailed: false,
  emailFailed: false,
  emailedUnclaimed: false,
  senderLeft: false,
  status: "open",
  createdBy: "p_organiser",
  quotedMinor: null,
  lastMessageAt: isoToEpochMilliseconds("2026-10-14T09:00:00Z"),
  createdAt: isoToEpochMilliseconds("2026-10-14T09:00:00Z"),
  updatedAt: isoToEpochMilliseconds("2026-10-14T09:00:00Z"),
  vendorName: "Blue Roses",
  category: "florals",
};

function Framed(props: {
  onFrame: (el: HTMLElement) => void;
  quotedMinor?: number;
  asked?: boolean;
}) {
  const size = createAutoSize();
  return (
    <div
      ref={(el) => {
        props.onFrame(el);
        size.frame(el);
      }}
      style={{ width: "360px" }}
    >
      <div ref={size.content} class="flow-root">
        <EnquiryThread
          enquiry={{
            ...enquiry,
            quotedMinor: props.quotedMinor ?? null,
            ...(props.quotedMinor && {
              details: { events: [{ date: "2027-03-06" }], area: "Bowral", guestCount: 140 },
            }),
          }}
          messages={[
            {
              id: "msg_1",
              side: "vendor",
              mine: false,
              senderName: "Priya Raman",
              body: "We have your date free.",
              createdAt: isoToEpochMilliseconds("2026-10-14T09:00:00Z"),
            },
          ]}
          ended={null}
          loading={false}
          error={null}
          ownProfileId="p_organiser"
          currency="AUD"
          canEdit
          onBack={() => {}}
          onDelete={() => {}}
          onSend={vi.fn().mockResolvedValue(undefined)}
          inBudget={null}
          choice={props.asked ? { alike: [], other: [] } : null}
          busy={false}
          out={null}
          refusal={null}
          onAddToBudget={() => {}}
          onLinkLine={() => {}}
          onNewLine={() => {}}
          onCancelChoice={() => {}}
        />
      </div>
    </div>
  );
}

afterEach(() => cleanup());

describe("EnquiryThread inside the module's auto-sized frame", () => {
  it("hands the frame's height back after three wrapped lines are typed", async () => {
    let frame: HTMLElement | undefined;
    render(() => <Framed onFrame={(el) => (frame = el)} />);
    const box = screen.getByRole("textbox", { name: "Reply" }) as HTMLTextAreaElement;
    const oneLine = box.getBoundingClientRect().height;

    const heldHeights: string[] = [];
    const watcher = new MutationObserver(() => {
      if (frame?.style.height) heldHeights.push(frame.style.height);
    });
    watcher.observe(frame!, { attributes: true, attributeFilter: ["style"] });

    await userEvent.type(
      box,
      "Could you send a quote for the ceremony arch, twelve table posies " +
        "and the bridal bouquet, all in white and pale gold please?",
    );

    const line = parseFloat(getComputedStyle(box).lineHeight);
    expect(box.getBoundingClientRect().height).toBeGreaterThanOrEqual(oneLine + 2 * line);
    await waitFor(() => expect(heldHeights.length).toBeGreaterThan(0));

    await waitFor(
      () => {
        expect(frame!.style.height).toBe("");
        expect(frame!.style.overflow).toBe("");
      },
      { timeout: 2000 },
    );
    watcher.disconnect();
    expect(frame!.getBoundingClientRect().height).toBe(
      frame!.firstElementChild!.getBoundingClientRect().height,
    );
  });

  it.each([
    ["closed", false],
    ["open", true],
  ])("keeps 16px round the quote with the budget question %s", async (_, asked) => {
    render(() => <Framed onFrame={() => {}} quotedMinor={480_000} asked={asked} />);
    await document.fonts.ready;
    await Promise.all(document.getAnimations().map((animation) => animation.finished));
    const card = document.querySelector("[data-quote-card]")!;
    const quote = card.parentElement!;
    const box = (el: Element) => el.getBoundingClientRect();
    const below = asked
      ? document.querySelector("[data-line-choice] form")!
      : quote.nextElementSibling!;
    expect(box(card).top - box(quote.previousElementSibling!).bottom).toBeCloseTo(16, 0);
    expect(box(below).top - box(card).bottom).toBeCloseTo(16, 0);
    const details = quote.nextElementSibling!;
    expect(details.textContent).toContain("Sent with your enquiry");
    expect(box(details).top - box(quote).bottom).toBeCloseTo(16, 0);
  });
});
